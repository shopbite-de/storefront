import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mockNuxtImport,
  mountSuspended,
  registerEndpoint,
} from "@nuxt/test-utils/runtime";
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { nextTick, ref } from "vue";
import AccountLayout from "~/layouts/account.vue";
import OverviewPage from "~/pages/konto/index.vue";
import ListPage from "~/pages/konto/reservierungen.vue";
import TablePage from "~/pages/konto/reservierung/[id].vue";
import RequestDetails from "~/components/TableRequest/Details.vue";
import type {
  AccountReservation,
  AccountReservationPage,
  ReservationState,
} from "../../shared/domain";
import { addReservationMessages } from "../../i18n/runtime/reservation";

/**
 * A customer's table reservations in the account (#746). The server's side
 * is the table in `test/unit/accountReservations.spec.ts`; how one of them
 * waits, fails and is cancelled is the one in `useReservation.test.ts`.
 *
 * Whether the account shows them:
 *
 * | login    | restaurant takes requests | the list says         | link and card        | asked |
 * | -------- | ------------------------- | --------------------- | -------------------- | ----- |
 * | none     | any                       |                       | to the login         | no    |
 * | customer | yes                       | nothing yet, or failed| yes, at first paint  | once  |
 * | customer | yes                       | any                   | yes                  | once  |
 * | customer | no                        | nothing yet, or failed| no                   | once  |
 * | customer | no                        | none to come          | no                   | once  |
 * | customer | no                        | some to come          | yes, link: next page | once  |
 * | customer | no                        | older plugin, or off  | no                   | once  |
 * | customer | yes                       | older plugin, or off  | gone with next page  | once  |
 * | customer | unknown (read failed)     |                       | as it was            |       |
 *
 * The list:
 *
 * | state   | event                       | then                                   |
 * | ------- | --------------------------- | -------------------------------------- |
 * | loading | answered                    | to come first, then past ones          |
 * | loading | answered, none              | says so, and how one gets there        |
 * | loading | failed, late, a login page  | says so, can be tried again            |
 * | loading | off, guests cannot ask      | says so                                |
 * | loading | off, guests can ask (older  | none yet, and the way to ask; not that |
 * |         | plugin)                     | tables asked for would be here         |
 * | any     | nobody is logged in         | nothing is asked, also on coming back  |
 * | loading | login has ended             | the customer is asked for: to the login|
 * | shown   | comes back within 15 s      | nothing                                |
 * | shown   | comes back later            | read again; a failure changes nothing  |
 * | shown   | another page                | the old one until the new one is there |
 * | shown   | tables, but none it can read| says so, and whom to ask               |
 * | shown   | fewer pages than asked for  | the last one                           |
 * | any     | an older answer arrives     | dropped                                |
 * | any     | another customer, logged out| nothing of the one before              |
 * | shown   | cancelled on its page       | so in the list as well                 |
 *
 * One of them: every state has its words and its place, and only those to come
 * name a table. Without a login nothing is asked, and nothing shown that the
 * server had.
 *
 * The form says that the account stays as it is to a customer only.
 */
const { api, navigate } = vi.hoisted(() => ({
  api: vi.fn(),
  navigate: vi.fn(),
}));
mockNuxtImport("$fetch", () => api);
mockNuxtImport("navigateTo", () => navigate);
const { shop } = vi.hoisted(() => ({
  shop: { config: null as unknown as { value: unknown } },
}));
mockNuxtImport("useShopConfig", () => () => ({
  config: (shop.config ??= ref()),
  timeZone: ref("Europe/Berlin"),
}));
mockNuxtImport("useShopContact", () => () => ref({ telephone: "0123 456" }));
registerEndpoint("/api/account/addresses", () => []);

const LIST = "/api/account/reservations";
const ada = { id: "ada", guest: false, firstName: "Ada", lastName: "Muster" };
const ben = { ...ada, id: "ben", firstName: "Ben" };
const OFFER = { reservations: { largestGroup: 6, daysAhead: 60 } };

let count = 0;
function entry(
  state: ReservationState = "requested",
  values: Partial<AccountReservation> = {},
): AccountReservation {
  const isOpen = ["requested", "confirmed"].includes(state);
  return {
    id: String(++count).padStart(32, "0"),
    isUpcoming: isOpen || state === "expired",
    state,
    timeZone: "Europe/Berlin",
    day: "2027-01-08",
    startsAt: "2027-01-08T19:00:00+01:00",
    endsAt: "2027-01-08T21:00:00+01:00",
    people: 2,
    tables: isOpen ? [{ name: "4", room: "Terrasse" }] : [],
    answerBy: null,
    canCancel: isOpen,
    ...values,
  } as AccountReservation;
}
const listOf = (
  reservations: AccountReservation[],
  values: Partial<AccountReservationPage> = {},
): AccountReservationPage => ({
  reservations,
  total: reservations.length,
  upcoming: reservations.filter(({ isUpcoming }) => isUpcoming).length,
  page: 1,
  limit: 20,
  ...values,
});
const failure = (code: string, statusCode = 409) =>
  Object.assign(new Error(code), { statusCode, data: { data: { code } } });
const lost = () => new TypeError("Failed to fetch");

/** What the server answers by path; a function is asked each time. */
let answers: Record<string, unknown>;
const asked = (path = LIST) =>
  api.mock.calls.filter(([called]) => called === path).length;

const pages: VueWrapper[] = [];
async function mount(component: unknown, route = "/konto") {
  const page = await mountSuspended(component as never, {
    route,
    attachTo: document.body,
  });
  pages.push(page);
  await flushPromises();
  return page;
}
const text = (page: VueWrapper) => page.text().replace(/\s+/g, " ");
const login = (customer: unknown) => {
  useState("customer").value = customer;
};
const button = (page: VueWrapper, label: string) =>
  page.findAll("button").find((one) => one.text().includes(label))!;
const comeBack = async () => {
  document.dispatchEvent(new Event("visibilitychange"));
  await flushPromises();
};

beforeEach(() => {
  api.mockReset();
  navigate.mockReset();
  answers = { [LIST]: listOf([]) };
  api.mockImplementation(async (path: string, init: unknown) => {
    const answer = answers[path];
    const value = typeof answer === "function" ? await answer(init) : answer;
    if (value instanceof Error) throw value;
    return value;
  });
  shop.config = ref(OFFER);
  useState("account-reservations").value = undefined;
  useState("kept-reservations").value = undefined;
  useState("account-addresses").value = [];
  login(ada);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  while (pages.length) pages.pop()!.unmount();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
  login(null);
});

describe("whether the account shows reservations", () => {
  const TAKES = { yes: OFFER, no: {} };
  const SAYS: Record<string, unknown> = {
    none: listOf([]),
    "past ones": listOf([entry("over")]),
    "some to come": listOf([entry()]),
    off: failure("reservations_off"),
    failed: lost(),
  };
  const shows = async () => {
    const layout = await mount(AccountLayout);
    const overview = await mount(OverviewPage);
    const link = () => text(layout).includes("Reservierungen");
    const card = () => text(overview).includes("Meine Reservierungen");
    return { link, card };
  };

  describe.each(Object.keys(TAKES) as (keyof typeof TAKES)[])(
    "the restaurant takes requests: %s",
    (takes) => {
      it.each(Object.keys(SAYS))("the list says: %s", async (says) => {
        shop.config = ref(TAKES[takes]);
        let answer!: () => void;
        answers[LIST] = () =>
          new Promise((resolve) => (answer = () => resolve(SAYS[says])));
        const first = await shows();
        const isEarly = takes === "yes";
        expect([first.link(), first.card()]).toEqual([isEarly, isEarly]);
        expect(asked()).toBe(1);
        answer();
        await flushPromises();
        // nothing moves while the guest reads: the card comes last, at most
        const isLate = takes === "no" && says === "some to come";
        expect(first.link()).toBe(isEarly);
        expect(first.card()).toBe(isEarly || isLate);

        const next = await shows();
        const isThere = (isEarly && says !== "off") || isLate;
        expect([next.link(), next.card()]).toEqual([isThere, isThere]);
      });
    },
  );

  it("leads to the login without one, and asks nothing", async () => {
    login(null);
    const layout = await mount(AccountLayout);
    expect(navigate).toHaveBeenCalledWith({ name: "anmelden" });
    expect(text(layout)).not.toContain("Reservierungen");
    expect(asked()).toBe(0);
  });

  it("stays when the configuration cannot be read", async () => {
    const { card } = await shows();
    shop.config.value = undefined;
    await nextTick();
    expect(card()).toBe(true);
  });
});

describe("after a reload of one table's page", () => {
  it.each([
    ["keeps the way while one is to come", {}, listOf([entry()]), true],
    [
      "has none with an older plugin",
      OFFER,
      failure("reservations_off"),
      false,
    ],
  ])("the account %s", async (_, takes, says, isThere) => {
    shop.config = ref(takes);
    answers[LIST] = says;
    await mount(AccountLayout, "/konto/reservierung/1");
    expect(asked()).toBe(1);
    const next = await mount(AccountLayout, "/konto/bestellungen");
    expect(text(next).includes("Reservierungen")).toBe(isThere);
  });

  it("asks once on the list's own page", async () => {
    await mount(AccountLayout, "/konto/reservierungen");
    expect(asked()).toBe(0);
  });
});

describe("the list", () => {
  const open = (route = "/konto/reservierungen") => mount(ListPage, route);

  it("has what is to come first, with the table, then the past", async () => {
    answers[LIST] = listOf([
      entry("confirmed"),
      entry("expired"),
      entry("declined"),
      entry("cancelled"),
      entry("over"),
    ]);
    const page = await open();
    const [coming, past] = page
      .findAll("section")
      .map((each) => each.text().replace(/\s+/g, " "));
    expect(coming).toMatch(
      /^Kommende.*Freitag, 8\. Januar.*19:00.*2 Personen · Tisch 4, Terrasse.*Bestätigt/,
    );
    expect(page.findAll("section")[0]!.findAll("li")).toHaveLength(2);
    expect(past).toMatch(/^Vergangen oder abgesagt/);
    expect(past).not.toContain("Tisch");
    expect(page.findAll("section")[1]!.findAll("li")).toHaveLength(3);
    expect(page.find("li a").attributes("href")).toMatch(
      /\/konto\/reservierung\/0+\d+$/,
    );
  });

  it("says when there is none", async () => {
    const page = await open();
    expect(text(page)).toContain("In Ihrem Konto steht noch kein Tisch.");
    expect(text(page)).toContain("angemeldet angefragt");
  });

  // a state this storefront does not know is left out of the answer
  it.each([1, 21])("says when none of %i can be shown", async (total) => {
    answers[LIST] = { ...listOf([]), total };
    const page = await open();
    expect(text(page)).toContain("können wir hier nicht anzeigen");
    expect(text(page)).not.toContain("noch kein Tisch");
    expect(page.findAll("section")).toHaveLength(0);
  });

  it.each([
    ["lost", lost()],
    ["busy", failure("backend_unavailable", 503)],
    ["a login page", "<html>"],
  ])("can be tried again when the answer is %s", async (_, answer) => {
    answers[LIST] = answer;
    const page = await open();
    expect(text(page)).toContain("konnten nicht geladen werden");
    expect(text(page)).not.toContain("noch kein Tisch");
    answers[LIST] = listOf([entry()]);
    await button(page, "Erneut").trigger("click");
    await flushPromises();
    expect(text(page)).not.toContain("konnten nicht geladen werden");
    expect(page.findAll("li")).toHaveLength(1);
  });

  it("gives up on an answer that does not come", async () => {
    vi.useFakeTimers();
    answers[LIST] = () => new Promise(() => {});
    const page = await open();
    expect(text(page)).toContain("werden geladen");
    await vi.advanceTimersByTimeAsync(31_000);
    expect(text(page)).toContain("konnten nicht geladen werden");
  });

  it("says when guests cannot ask for a table", async () => {
    shop.config = ref({});
    answers[LIST] = failure("reservations_off");
    const page = await open();
    expect(text(page)).toContain("keine Tischanfragen an");
    expect(text(page)).not.toContain("noch kein Tisch");
  });

  it("is empty with an older plugin while guests can ask", async () => {
    answers[LIST] = failure("reservations_off");
    const page = await open();
    expect(text(page)).toContain("In Ihrem Konto steht noch kein Tisch.");
    expect(text(page)).toContain("Tisch anfragen");
    expect(text(page)).not.toContain("keine Tischanfragen an");
    expect(text(page)).not.toContain("angemeldet angefragt");
    expect(text(page)).not.toContain("werden geladen");
  });

  it("asks nothing without a login, also on the way back", async () => {
    vi.useFakeTimers();
    login(null);
    await open();
    expect(asked()).toBe(0);
    await vi.advanceTimersByTimeAsync(16_000);
    await comeBack();
    expect(asked()).toBe(0);
  });

  it("finds out that the login has ended", async () => {
    answers[LIST] = failure("unauthenticated", 401);
    answers["/api/account"] = { customer: null };
    await open();
    expect(useCustomer().isLoggedIn.value).toBe(false);
  });

  it("reads again on the way back, and keeps what it has", async () => {
    vi.useFakeTimers();
    answers[LIST] = listOf([entry("requested")]);
    const page = await open();
    answers[LIST] = listOf([entry("confirmed")]);
    await comeBack();
    expect(asked()).toBe(1);
    await vi.advanceTimersByTimeAsync(16_000);
    await comeBack();
    expect(text(page)).toContain("Bestätigt");
    answers[LIST] = lost();
    await vi.advanceTimersByTimeAsync(16_000);
    await comeBack();
    expect(asked()).toBe(3);
    expect(text(page)).toContain("Bestätigt");
    expect(text(page)).not.toContain("konnten nicht");
  });

  it("pages, and names where it is", async () => {
    answers[LIST] = ({ query }: { query: { page: number } }) =>
      listOf([entry("over", { people: query.page + 1 })], {
        total: 45,
        page: query.page,
      });
    const page = await open("/konto/reservierungen?page=2");
    expect(text(page)).toContain("Seite 2 von 3");
    expect(text(page)).toContain("3 Personen");
    const links = page.findAll("nav a").map((link) => link.attributes("href"));
    expect(links[0]).not.toContain("page");
    expect(links[1]).toContain("page=3");
  });

  it("goes to the last page when there are fewer", async () => {
    answers[LIST] = listOf([], { total: 21, page: 9 });
    const page = await open("/konto/reservierungen?page=9");
    expect(text(page)).not.toContain("nicht anzeigen");
    expect(navigate).toHaveBeenCalledWith(
      { name: "konto-reservierungen", query: { page: 2 } },
      { replace: true },
    );
  });

  it("drops an older answer, and another customer's", async () => {
    const { load, page } = useAccountReservations();
    const waiting: ((value: unknown) => void)[] = [];
    answers[LIST] = () => new Promise((resolve) => waiting.push(resolve));
    const older = load();
    const newer = load();
    waiting[1]!(listOf([entry("confirmed")]));
    waiting[0]!(listOf([entry("requested")]));
    await Promise.all([older, newer]);
    expect(page.value?.reservations[0]?.state).toBe("confirmed");

    const late = load();
    answers["/api/account/login"] = ben;
    await useCustomer().login("ben@example.com", "secret");
    expect(page.value).toBeNull();
    waiting[2]!(listOf([entry("confirmed")]));
    await late;
    expect(page.value).toBeNull();
  });
});

describe("a list that was asked for before a cancel", () => {
  it.each(["with", "without"])(
    "does not take it back, %s a list before",
    async (before) => {
      const [one, other] = [entry("requested"), entry("confirmed")];
      if (before === "with") {
        useState("account-reservations").value = listOf([one, other]);
      }
      let answer!: (value: unknown) => void;
      answers[LIST] = () => new Promise((resolve) => (answer = resolve));
      const { load, note, page } = useAccountReservations();
      const late = load();
      note({ ...entry("cancelled"), id: one.id });
      answer(listOf([one, other], { total: 30, upcoming: 2 }));
      await late;
      expect(page.value).toMatchObject({
        total: 30,
        upcoming: 1,
        reservations: [{ state: "cancelled" }, { state: "confirmed" }],
      });
      // one that was asked for later knows better
      answers[LIST] = listOf([one]);
      await load();
      expect(page.value?.reservations[0]?.state).toBe("requested");
    },
  );
});

describe("one of them", () => {
  const open = (id: string) => mount(TablePage, `/konto/reservierung/${id}`);
  const dialog = (label: string) =>
    [
      ...document.querySelectorAll<HTMLElement>('[role="alertdialog"] button'),
    ].find((one) => one.textContent?.includes(label))!;

  it.each([
    ["requested", "Anfrage ist da", true],
    ["confirmed", "Ihr Tisch ist reserviert", true],
    ["expired", "", false],
    ["declined", "", false],
    ["cancelled", "Storniert", false],
    ["over", "", false],
  ] as const)("is shown by its id when %s", async (state, word, canCancel) => {
    const one = entry(state);
    answers[`${LIST}/${one.id}`] = one;
    const page = await open(one.id);
    expect(text(page)).toContain(word);
    expect(text(page).includes("Tisch 4")).toBe(canCancel);
    expect(!!button(page, "stornieren") || !!button(page, "zurückziehen")).toBe(
      canCancel,
    );
    // no secret, so nothing to keep or to take off this device
    expect(text(page)).not.toContain("Link kopieren");
  });

  it("is there before anything is asked when the server had it", async () => {
    const first = useState<unknown>("account-reservation");
    const one = entry("confirmed");
    first.value = one;
    const page = await open(one.id);
    expect(page.get("h1").text()).toBe("Ihr Tisch ist reserviert");
    expect(api.mock.calls.map(([path]) => path)).not.toContain(
      `${LIST}/${one.id}`,
    );
    // not kept for the next page or the next customer
    expect(first.value).toBeNull();

    // one the server had for another address is not shown at this one
    first.value = one;
    const other = { ...entry("declined"), id: "b".repeat(32) };
    answers[`${LIST}/${other.id}`] = other;
    const shown = (await open(other.id)).get("h1").text();
    expect(shown).toBe("Abgelehnt");
    expect(first.value).toBeNull();
  });

  it("is neither asked for nor shown without a login", async () => {
    login(null);
    const one = entry("confirmed");
    answers[`${LIST}/${one.id}`] = one;
    await open(one.id);
    expect(asked(`${LIST}/${one.id}`)).toBe(0);
    useState<unknown>("account-reservation").value = one;
    // the words of every state are there, for their room: the time is not
    expect(text(await open(one.id))).not.toContain("19:00");
    useState<unknown>("account-reservation").value = null;
  });

  it("is cancelled there, in the list, and on this device", async () => {
    const one = entry("requested");
    const kept = { id: "k".repeat(16), state: "requested" };
    useState("kept-reservations").value = [kept];
    useState("account-reservations").value = listOf([one]);
    answers[`${LIST}/${one.id}`] = one;
    answers[`${LIST}/${one.id}/cancel`] = {
      ...entry("cancelled"),
      id: one.id,
      told: [kept.id],
    };
    const page = await open(one.id);
    await button(page, "Anfrage zurückziehen").trigger("click");
    await flushPromises();
    dialog("Ja, absagen").click();
    await flushPromises();
    expect(asked(`${LIST}/${one.id}/cancel`)).toBe(1);
    expect(text(page)).toContain("Storniert");
    expect(document.activeElement?.tagName).toBe("H1");
    expect(useState("kept-reservations").value).toEqual([]);
    expect(useAccountReservations().page.value).toMatchObject({
      upcoming: 0,
      reservations: [{ id: one.id, state: "cancelled" }],
    });
  });

  it.each([
    ["reservations_off", 409, "keine Tischanfragen an"],
    ["not_found", 404, "In Ihrem Konto gibt es diese Reservierung"],
  ])("keeps the focus when a cancel answers %s", async (code, status, says) => {
    const one = entry("requested");
    answers[`${LIST}/${one.id}`] = one;
    answers[`${LIST}/${one.id}/cancel`] = failure(code, status);
    const page = await open(one.id);
    await button(page, "Anfrage zurückziehen").trigger("click");
    await flushPromises();
    dialog("Ja, absagen").click();
    await flushPromises();
    expect(text(page)).toContain(says);
    expect(document.activeElement?.tagName).toBe("H1");
  });

  it.each(["unknown", "a b"])("is not there for %j", async (id) => {
    answers[`${LIST}/${id}`] = failure("not_found", 404);
    const page = await open(encodeURIComponent(id));
    expect(text(page)).toContain("In Ihrem Konto gibt es diese Reservierung");
  });

  it("finds out that the login has ended", async () => {
    const one = entry();
    answers[`${LIST}/${one.id}`] = failure("unauthenticated", 401);
    answers["/api/account"] = { customer: null };
    await open(one.id);
    expect(useCustomer().isLoggedIn.value).toBe(false);
  });
});

describe("the form for a table", () => {
  it.each([
    ["a customer", ada, true],
    ["a guest's order", { ...ada, guest: true }, false],
    ["nobody", null, false],
  ])(
    "says to %s whether the account stays as it is",
    async (_, who, isSaid) => {
      addReservationMessages();
      login(who);
      const form = await mountSuspended(RequestDetails, {
        props: {
          option: {
            day: "2027-01-08",
            startsAt: "2027-01-08T19:00:00+01:00",
            endsAt: "2027-01-08T21:00:00+01:00",
            room: { id: "r1", name: "Terrasse" },
            table: { name: "4" },
          },
          people: 2,
          timeZone: "Europe/Berlin",
          problem: null,
          refusedFields: [],
          sending: false,
          settling: false,
          locked: false,
          modelValue: { name: "", phone: "", note: "" },
        },
      });
      pages.push(form);
      expect(text(form).includes("Ihr Konto bleibt, wie es ist")).toBe(isSaid);
    },
  );
});
