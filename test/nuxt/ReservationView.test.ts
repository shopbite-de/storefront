import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { computed, nextTick, ref } from "vue";
import ReservationView from "~/components/Reservation/View.vue";
import { addReservationMessages } from "../../i18n/runtime/reservation";
import { forgetShopTime } from "~/utils/shopClock";
import type { Reservation } from "../../shared/domain";

/**
 * The ticket of a table (#759), by its link (#714) and in the account (#746).
 *
 * | state                    | band     | title                    | its sentences                               | tiles                                | below it                       | quiet link   |
 * | ------------------------ | -------- | ------------------------ | ------------------------------------------- | ------------------------------------ | ------------------------------ | ------------ |
 * | loading                  | grey     | Ihr Tisch                | Einen Moment bitte.                         | Link, Anrufen                        | no mail, the link finds it     |              |
 * | requested                | tint     | Anfrage ist da           | until when; Noch nicht reserviert.          | Erinnern, Link, Anrufen              | the same                       | zurückziehen |
 * | requested, time is over  | tint     | Anfrage ist da           | Noch nicht reserviert.                      | the same                             | the same                       | zurückziehen |
 * | expired (answered late)  | grey     | Nicht bestätigt          | nicht rechtzeitig; nicht reserviert         | the same                             | Bitte rufen Sie uns an.        | if allowed   |
 * | confirmed                | full     | Ihr Tisch ist reserviert | Wir freuen uns auf Sie.                     | Erinnern, Kalender, Link, Anrufen    | no mail, the link finds it     | stornieren   |
 * | moved by the restaurant  | full     | the same                 | the same                                    | the same                             | the old entry may be there     | stornieren   |
 * | the visit is on          | full     | the same                 | the same                                    | Link, Anrufen                        | no mail, the link finds it     |              |
 * | declined                 | grey     | Abgelehnt                | klappt es leider nicht; may call            | Neu anfragen, Anrufen                | another time?                  |              |
 * | cancelled, by anybody    | grey     | Storniert                | kein Tisch mehr reserviert                  | Neu anfragen, Anrufen                | another time?, or: the entry   |              |
 * | over (also never came)   | grey     | Vorbei                   | Dieser Termin ist vorbei.                   | Neu anfragen, Anrufen                |                                |              |
 * | not found, incomplete,   | grey     | what is wrong            | (where the table would be)                  | Neu anfragen, Anrufen                |                                |              |
 * | forgotten                |          |                          |                                             |                                      |                                |              |
 * | off                      | grey     | Ihr Tisch                | no requests online                          | Anrufen                              |                                |              |
 * | failed, offline          | grey     | Ihr Tisch                | (where the table would be: once more)       | Link, Anrufen                        | no mail, the link finds it     |              |
 *
 * It tells no more than the shop has told: nobody knows from the answer who has
 * cancelled, or whether a guest has come. Without a number there is no
 * "Anrufen", without requests no "Neu anfragen", in the account no "Link",
 * and with a feature in preview switched off its tile is missing.
 */
const shop = vi.hoisted(() => ({
  phone: "0123 456",
  reservations: {} as object | null,
}));
mockNuxtImport("useShopContact", () => () => ref({ telephone: shop.phone }));
mockNuxtImport("useShopConfig", () => () => ({
  config: ref({ reservations: shop.reservations }),
  timeZone: ref("Europe/Berlin"),
}));
vi.mock("../../app/composables/useTableMessages", () => ({
  useTableMessages: () => ({
    state: ref("off"),
    hasFailed: ref(false),
    isBusy: ref(false),
    press: () => {},
  }),
}));
addReservationMessages();

const FILE = "/api/reservations/calendar/v1.a.b.c";
const NOW = "2027-01-05T12:00:00+01:00";
const CODE = "x".repeat(43);
const table = (values: Partial<Reservation> = {}) =>
  ({
    state: "requested",
    timeZone: "Europe/Berlin",
    day: "2027-01-08",
    startsAt: "2027-01-08T19:00:00+01:00",
    endsAt: "2027-01-08T21:00:00+01:00",
    people: 2,
    tables: [
      { name: "4", room: "Terrasse" },
      { name: "5", room: "Terrasse" },
    ],
    answerBy: null,
    canCancel: true,
    ...values,
  }) as Reservation;
const confirmed = (values: Partial<Reservation> = {}) =>
  table({ state: "confirmed", ...values });
const ended = (state: Reservation["state"]) =>
  table({ state, tables: [], canCancel: false });

type Options = {
  problem?: string;
  calendar?: Partial<{ file: string; isChanged: boolean; isLeft: boolean }>;
  hasCalendar?: boolean;
  hasMessages?: boolean;
  isLoading?: boolean;
  cancel?: () => Promise<boolean>;
  props?: Record<string, unknown>;
};
const pages: VueWrapper[] = [];
function statusOf(reservation: Reservation | null, options: Options) {
  const { hasCalendar = true, hasMessages = true } = options;
  const isOpen = ["requested", "confirmed", "expired"].includes(
    reservation?.state ?? "",
  );
  return {
    reservation: ref(reservation),
    problem: ref(options.problem ?? null),
    cancelProblem: ref<string | null>(null),
    keptId: ref("k".repeat(16)),
    isLoading: ref(!!options.isLoading),
    isCancelling: ref(false),
    opening: ref(1),
    tableRef: computed(() => null),
    messages: computed(() =>
      hasMessages && isOpen ? { key: "k", calendar: hasCalendar } : null,
    ),
    calendar: ref({
      hasRoom: hasCalendar,
      file: null as string | null,
      isChanged: false,
      isLeft: false,
      ...options.calendar,
    }),
    hasRoomForMessages: computed(() => hasMessages),
    hasRoomForCalendar: computed(() => hasCalendar),
    cancel: options.cancel ?? vi.fn(async () => true),
    reload: vi.fn(),
    entryAsked: vi.fn(),
  };
}
async function open(reservation: Reservation | null, options: Options = {}) {
  const status = statusOf(reservation, options);
  const page = await mountSuspended(ReservationView, {
    attachTo: document.body,
    props: { status: status as never, code: CODE, ...options.props },
  });
  pages.push(page);
  await vi.dynamicImportSettled();
  await nextTick();
  return { page, status };
}
const plain = (text: string) => text.replace(/\s+/g, " ").trim();
/** Of the band, without the unseen words that only keep the room. */
const band = (page: VueWrapper) => {
  const said = page.get("[role=status]");
  const words = said.element.cloneNode(true) as HTMLElement;
  for (const unseen of words.querySelectorAll(".invisible")) unseen.remove();
  return {
    title: page.get("h1").text(),
    texts: [...words.querySelectorAll("p")].map((p) => plain(p.textContent!)),
  };
};
const tiles = (page: VueWrapper) =>
  page
    .findAll(".border-dashed a, .border-dashed button")
    .map((one) => plain(one.text()));
const note = (page: VueWrapper) => {
  const below = page.find("div[aria-live=polite]");
  return below.exists() ? below.findAll("p").map((p) => plain(p.text())) : null;
};
const quiet = (page: VueWrapper) =>
  page
    .findAll("button")
    .map((one) => plain(one.text()))
    .filter((text) => /stornieren|zurückziehen/.test(text));

beforeEach(() => {
  forgetShopTime();
  vi.useFakeTimers({
    now: new Date(NOW),
    toFake: ["Date", "setInterval", "clearInterval"],
  });
  shop.phone = "0123 456";
  shop.reservations = {};
});
afterEach(() => {
  for (const page of pages.splice(0)) page.unmount();
  vi.useRealTimers();
});

const NO_MAIL = [
  "Wir schicken keine E-Mail. Mit dem Link finden Sie diese Seite wieder.",
];
const ANOTHER = ["Möchten Sie es zu einer anderen Zeit versuchen?"];
const OPEN = ["Erinnern", "Link", "Anrufen"];
const ENDED = ["Neu anfragen", "Anrufen"];
const notice = { title: "Nicht gefunden", texts: ["Kein Tisch.", "Anruf."] };

describe("the ticket of a table", () => {
  it.each<
    [
      string,
      Reservation | null,
      Options,
      {
        title: string;
        texts: string[];
        tiles: string[];
        note: string[] | null;
        quiet: string[];
      },
    ]
  >([
    [
      "loading",
      null,
      { isLoading: true, hasMessages: false },
      {
        title: "Ihr Tisch",
        texts: ["Einen Moment bitte."],
        tiles: ["Link", "Anrufen"],
        note: NO_MAIL,
        quiet: [],
      },
    ],
    [
      "requested",
      table({ answerBy: "2027-01-05T18:30:00+01:00" }),
      {},
      {
        title: "Anfrage ist da",
        texts: ["Wir antworten bis 18:30 Uhr.", "Noch nicht reserviert."],
        tiles: OPEN,
        note: NO_MAIL,
        quiet: ["Anfrage zurückziehen"],
      },
    ],
    [
      "requested, and its time is over",
      table({ answerBy: "2027-01-05T11:59:00+01:00" }),
      {},
      {
        title: "Anfrage ist da",
        texts: ["Noch nicht reserviert."],
        tiles: OPEN,
        note: NO_MAIL,
        quiet: ["Anfrage zurückziehen"],
      },
    ],
    [
      "expired",
      table({ state: "expired" }),
      {},
      {
        title: "Nicht bestätigt",
        texts: [
          "Wir haben nicht rechtzeitig geantwortet.",
          "Ein Tisch ist nicht reserviert.",
        ],
        tiles: OPEN,
        note: ["Bitte rufen Sie uns an."],
        quiet: ["Anfrage zurückziehen"],
      },
    ],
    [
      "confirmed",
      confirmed(),
      { calendar: { file: FILE } },
      {
        title: "Ihr Tisch ist reserviert",
        texts: ["Wir freuen uns auf Sie."],
        tiles: ["Erinnern", "Kalender", "Link", "Anrufen"],
        note: NO_MAIL,
        quiet: ["Reservierung stornieren"],
      },
    ],
    [
      "moved by the restaurant",
      confirmed(),
      { calendar: { file: FILE, isChanged: true } },
      {
        title: "Ihr Tisch ist reserviert",
        texts: ["Wir freuen uns auf Sie."],
        tiles: ["Erinnern", "Kalender", "Link", "Anrufen"],
        note: [
          "Besuch geändert. Im Kalender steht vielleicht noch der alte Termin.",
          "Bitte erst löschen, dann neu eintragen.",
        ],
        quiet: ["Reservierung stornieren"],
      },
    ],
    [
      "on at the moment",
      confirmed({ startsAt: "2027-01-05T11:30:00+01:00", canCancel: false }),
      { calendar: { file: FILE }, hasMessages: false },
      {
        title: "Ihr Tisch ist reserviert",
        texts: ["Wir freuen uns auf Sie."],
        tiles: ["Link", "Anrufen"],
        note: NO_MAIL,
        quiet: [],
      },
    ],
    [
      "declined",
      ended("declined"),
      {},
      {
        title: "Abgelehnt",
        texts: ["Dieses Mal klappt es leider nicht.", "Rufen Sie uns gern an."],
        tiles: ENDED,
        note: ANOTHER,
        quiet: [],
      },
    ],
    [
      "cancelled",
      ended("cancelled"),
      {},
      {
        title: "Storniert",
        texts: ["Für Sie ist kein Tisch mehr reserviert."],
        tiles: ENDED,
        note: ANOTHER,
        quiet: [],
      },
    ],
    [
      "cancelled, and in the calendar",
      ended("cancelled"),
      { calendar: { isLeft: true } },
      {
        title: "Storniert",
        texts: ["Für Sie ist kein Tisch mehr reserviert."],
        tiles: ENDED,
        note: ["Termin im Kalender? Bitte dort selbst löschen."],
        quiet: [],
      },
    ],
    [
      "over",
      ended("over"),
      {},
      {
        title: "Vorbei",
        texts: ["Dieser Termin ist vorbei."],
        tiles: ENDED,
        note: [],
        quiet: [],
      },
    ],
    [
      "not there",
      null,
      { problem: "unknown", props: { notice } },
      {
        title: "Nicht gefunden",
        texts: [],
        tiles: ENDED,
        note: null,
        quiet: [],
      },
    ],
    [
      "not to be loaded",
      null,
      { problem: "failed", hasMessages: false },
      {
        title: "Ihr Tisch",
        texts: [],
        tiles: ["Link", "Anrufen"],
        note: NO_MAIL,
        quiet: [],
      },
    ],
  ])("when it is %s", async (_, reservation, options, shown) => {
    const { page } = await open(reservation, options);
    expect({
      ...band(page),
      tiles: tiles(page),
      note: note(page),
      quiet: quiet(page),
    }).toEqual(shown);
    // one heading, which is there in every state and takes the focus
    expect(page.findAll("h1")).toHaveLength(1);
    expect(page.get("h1").attributes("tabindex")).toBe("-1");
  });

  it("has nothing of a shop without number, requests, calendar and messages", async () => {
    shop.phone = "";
    shop.reservations = null;
    const off = { hasCalendar: false, hasMessages: false };
    expect(tiles((await open(confirmed(), off)).page)).toEqual(["Link"]);
    const declined = (await open(ended("declined"), off)).page;
    expect(tiles(declined)).toEqual([]);
    expect(declined.find(".border-dashed").exists()).toBe(true);
    expect(band(declined).texts).toEqual([
      "Dieses Mal klappt es leider nicht.",
    ]);
    expect(note(declined)).toEqual([]);
    // no number, so nobody is told to call
    const late = (await open(table({ state: "expired" }), off)).page;
    expect(note(late)).toEqual(NO_MAIL);
    // in the account not even a link: no empty row either
    const props = { code: undefined };
    const account = (await open(confirmed(), { ...off, props })).page;
    expect(account.find(".border-dashed").exists()).toBe(false);
  });

  it("offers no new request when the restaurant takes none any more", async () => {
    const off = { title: "Ihr Tisch", texts: ["Keine Anfragen."] };
    const { page } = await open(null, {
      problem: "off",
      props: { notice: off },
    });
    expect(tiles(page)).toEqual(["Anrufen"]);
  });

  it("finds the page by the account there, and has no link to copy", async () => {
    const { page } = await open(confirmed(), { props: { code: undefined } });
    expect(tiles(page)).toEqual(["Erinnern", "Anrufen"]);
    expect(note(page)).toEqual([
      "Wir schicken keine E-Mail. In Ihrem Konto finden Sie diese Seite wieder.",
    ]);
  });

  it("names what its tiles do", async () => {
    const { page } = await open(confirmed(), { calendar: { file: FILE } });
    const names = page
      .findAll(".border-dashed a, .border-dashed button")
      .map((one) => one.attributes("aria-label") ?? plain(one.text()));
    expect(names).toEqual([
      "Erinnern lassen",
      "In den Kalender",
      "Link kopieren",
      "Anrufen: 0123 456",
    ]);
    // the word on a tile is in its name (WCAG 2.5.3)
    for (const [i, word] of tiles(page).entries()) {
      expect(names[i]!.toLowerCase()).toContain(word.toLowerCase());
    }
  });
});

describe("the visit on the ticket", () => {
  const facts = async (values: Partial<Reservation>) =>
    plain((await open(table(values))).page.text());

  it("has day, time, people and tables", async () => {
    const text = await facts({ people: 1 });
    expect(text).toContain("19:00 Uhr");
    expect(text).toContain("Freitag, 8. Januar");
    expect(text).toContain("1 Person");
    expect(text).toContain("Tisch 4 + 5, Terrasse");
  });

  it("names the night of a visit after midnight as the checkout does", async () => {
    const { page } = await open(
      table({
        startsAt: "2027-01-09T00:30:00+01:00",
        endsAt: "2027-01-09T01:30:00+01:00",
      }),
    );
    const night = page
      .findAll("p")
      .find((one) => one.text() === "In der Nacht auf Samstag, 9. Januar")!;
    expect(night.classes()).not.toContain("sr-only");
    expect(page.get("[aria-hidden=true].w-\\[4\\.875rem\\]").text()).toMatch(
      /Januar\s*9\s*Samstag/,
    );
  });

  it.each([
    ["2027-01-08T18:30", "Wir antworten bis Freitag, 8. Januar, 18:30 Uhr."],
    // the visit itself is no moment to promise
    ["2027-01-08T19:00", "Wir antworten, bevor Ihr Besuch beginnt."],
    [
      "2027-01-07T00:10",
      "Wir antworten bis 00:10 Uhr in der Nacht auf Donnerstag, 7. Januar.",
    ],
  ])("says until when the answer comes: %s", async (until, words) => {
    const { page } = await open(table({ answerBy: `${until}:00+01:00` }));
    expect(band(page).texts[0]).toBe(words);
  });

  it("promises no answer any more once its time is over", async () => {
    const { page } = await open(
      table({ answerBy: "2027-01-05T12:10:00+01:00" }),
    );
    expect(band(page).texts).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    expect(band(page).texts).toEqual(["Noch nicht reserviert."]);
  });
});

describe("the calendar on the ticket (#747)", () => {
  it("is offered until the visit begins, and gives the focus to the title", async () => {
    const { page } = await open(
      confirmed({ startsAt: "2027-01-05T12:10:00+01:00" }),
      { calendar: { file: FILE } },
    );
    page.get<HTMLElement>(`a[href="${FILE}"]`).element.focus();
    expect(tiles(page)[1]).toBe("Kalender");
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    await nextTick();
    expect(tiles(page)).not.toContain("Kalender");
    expect(document.activeElement).toBe(page.get("h1").element);
  });

  it("leaves the focus alone where the guest is elsewhere", async () => {
    const { page, status } = await open(confirmed(), {
      calendar: { file: FILE },
    });
    const phone = page.get<HTMLElement>("[href^='tel:']").element;
    phone.focus();
    status.reservation.value = ended("cancelled");
    status.calendar.value = { ...status.calendar.value, file: null };
    await nextTick();
    await nextTick();
    expect(document.activeElement).toBe(phone);
  });

  it("is a link to the file before any script", async () => {
    const { page } = await open(confirmed(), { calendar: { file: FILE } });
    expect(page.get(".border-dashed a").attributes("href")).toBe(FILE);
  });
});

describe("to cancel on the ticket", () => {
  const confirm = () =>
    [
      ...document.querySelectorAll<HTMLElement>('[role="alertdialog"] button'),
    ].find((one) => one.textContent?.includes("Ja, absagen"))!;

  it("asks first, and then names the new state", async () => {
    const cancel = vi.fn(async () => {
      status.reservation.value = ended("cancelled");
      return true;
    });
    const { page, status } = await open(confirmed(), { cancel });
    await vi.waitFor(() => expect(quiet(page)).toHaveLength(1));
    await page
      .findAll("button")
      .find((one) => one.text().includes("stornieren"))!
      .trigger("click");
    await flushPromises();
    expect(cancel).not.toHaveBeenCalled();
    expect(
      plain(document.querySelector('[role="alertdialog"]')!.textContent!),
    ).toContain("Freitag, 8. Januar, 19:00 Uhr");
    // Vue drops a click of the same moment as its listener
    vi.setSystemTime(Date.now() + 1_000);
    confirm().click();
    await flushPromises();
    expect(cancel).toHaveBeenCalledOnce();
    await nextTick();
    expect(document.activeElement).toBe(page.get("h1").element);
    expect(page.get("h1").text()).toBe("Storniert");
  });

  it("says that it is too late where the link was", async () => {
    const { page, status } = await open(confirmed());
    status.cancelProblem.value = "tooLate";
    await nextTick();
    expect(page.get("[role=alert]").text()).toContain("rufen Sie uns an");
    expect(quiet(page)).toEqual([]);
  });
});
