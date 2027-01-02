import { mountSuspended } from "@nuxt/test-utils/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  computed,
  defineComponent,
  h,
  nextTick,
  reactive,
  ref,
  toRef,
} from "vue";
import ReservationMessages from "~/components/Reservation/Messages.vue";
import { addReservationMessages } from "../../i18n/runtime/reservation";
import type { FollowedReservation, Reservation } from "../../shared/domain";

/** What the guest reads about messages to this device (#748). */
addReservationMessages();

const state = ref("off");
const hasFailed = ref(false);
const isBusy = ref(false);
const press = vi.fn();
let hearNews: (now: FollowedReservation) => void;
let tap: () => void;
vi.mock("../../app/composables/useTableMessages", () => ({
  useTableMessages: (...args: unknown[]) => {
    hearNews = args[3] as typeof hearNews;
    tap = args[4] as typeof tap;
    return { state, hasFailed, isBusy, press };
  },
}));

/** As the tile has them (`Reservation/MessagesTile.vue`). */
const Window = defineComponent({
  props: ["status", "reservation", "now"],
  setup(props) {
    const messages = reactive(
      useReservationMessages(
        props.status,
        toRef(() => props.reservation),
        toRef(() => props.now),
      ),
    );
    return () => h(ReservationMessages, { messages: messages as never });
  },
});

const START = "2027-01-08T19:00:00+01:00";
async function shown(
  values: Partial<Reservation> = {},
  {
    now = "2027-01-05T12:00:00+01:00",
    calendar = true,
    kept = "0123456789abcdef" as string | null,
  } = {},
) {
  const reload = vi.fn();
  const page = await mountSuspended(Window, {
    attachTo: document.body,
    props: {
      reservation: {
        state: "requested",
        startsAt: START,
        ...values,
      } as Reservation,
      now: new Date(now),
      status: {
        messages: computed(() => ({ key: "k", calendar })),
        opening: ref(1),
        tableRef: computed(() => null),
        keptId: ref(kept),
        reload,
      } as never,
    },
  });
  return {
    page,
    reload,
    text: () => page.text().replace(/\s+/g, " "),
    button: () => page.find("button"),
  };
}
beforeEach(() => {
  state.value = "off";
  hasFailed.value = isBusy.value = false;
  press.mockClear();
});

describe("messages to this device", () => {
  it.each([
    [
      "requested",
      "2027-01-05T12:00",
      "unsere Antwort, dazu Erinnerungen 24 und 2 Stunden vorher.",
    ],
    [
      "expired",
      "2027-01-05T12:00",
      "unsere Antwort, dazu Erinnerungen 24 und 2 Stunden vorher.",
    ],
    [
      "requested",
      "2027-01-08T12:00",
      "unsere Antwort, dazu eine Erinnerung 2 Stunden vorher.",
    ],
    ["requested", "2027-01-08T18:00", "unsere Antwort."],
    [
      "confirmed",
      "2027-01-05T12:00",
      "Erinnerungen 24 und 2 Stunden vorher, und wenn sich etwas ändert.",
    ],
    [
      "confirmed",
      "2027-01-08T12:00",
      "eine Erinnerung 2 Stunden vorher, und wenn sich etwas ändert.",
    ],
    ["confirmed", "2027-01-08T18:00", "wenn sich etwas ändert."],
  ] as const)(
    "promise only what comes: %s at %s",
    async (stands, now, what) => {
      const { text } = await shown(
        { state: stands },
        { now: `${now}:00+01:00` },
      );
      expect(text()).toBe(`Benachrichtigen Sie michAuf diesem Gerät: ${what}`);
      // only newer plugins send a message for that
      expect(text()).not.toMatch(/stornier|absag/i);
    },
  );

  it.each([
    // answered tonight, which is less than a day before
    ["2027-01-07T20:00", "dazu eine Erinnerung 2 Stunden vorher."],
    ["2027-01-08T18:00", "unsere Antwort."],
    // the answer is late
    ["2027-01-04T20:00", "dazu Erinnerungen 24 und 2 Stunden vorher."],
  ])("promise no reminder before the answer: %s", async (until, what) => {
    const { text } = await shown({ answerBy: `${until}:00+01:00` });
    expect(text()).toContain(what);
  });

  it("are a switch with one name and its state", async () => {
    const { button } = await shown();
    expect(button().attributes()).toMatchObject({
      role: "switch",
      "aria-checked": "false",
    });
    await button().trigger("click");
    expect(press).toHaveBeenCalledOnce();
    isBusy.value = true;
    await nextTick();
    // it keeps the focus: no `disabled`
    expect(button().attributes()).toMatchObject({
      "aria-disabled": "true",
      "aria-busy": "true",
    });
    expect(button().attributes("disabled")).toBeUndefined();
    await button().trigger("click");
    expect(press).toHaveBeenCalledOnce();
    isBusy.value = false;
    state.value = "on";
    await nextTick();
    expect(button().attributes("aria-checked")).toBe("true");
  });

  it("say from the server what they are, without a switch", async () => {
    state.value = "unknown";
    const { text, button, page } = await shown();
    const said = page.findAll("p").at(-1)!.element;
    expect(text()).toMatch(/^Benachrichtigen Sie michAuf diesem Gerät: unsere/);
    expect(button().exists()).toBe(false);
    state.value = "off";
    await nextTick();
    expect(button().exists()).toBe(true);
    // another element would be painted once more, after the scripts
    expect(page.findAll("p").at(-1)!.element).toBe(said);
  });

  it("say once that a press has failed", async () => {
    const { page, text } = await shown();
    expect(page.find('[role="alert"]').exists()).toBe(false);
    hasFailed.value = true;
    await nextTick();
    expect(page.find('[role="alert"]').text()).toBe(
      "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal.",
    );
    expect(text()).not.toContain("Auf diesem Gerät");
  });

  it("give the focus to the reason when the switch goes", async () => {
    const { page, button } = await shown();
    button().element.focus();
    state.value = "blocked";
    await nextTick();
    await nextTick();
    expect(button().exists()).toBe(false);
    expect(document.activeElement?.textContent).toContain("gesperrt");
    page.unmount();
  });

  it.each([
    [
      "iphone",
      "requested",
      true,
      /„Zum Home-Bildschirm“.*sobald er bestätigt ist\.$/,
    ],
    [
      "iphone",
      "confirmed",
      true,
      /Oder tragen Sie den Termin in den Kalender ein\.$/,
    ],
    [
      "iphone",
      "confirmed",
      false,
      /^Auf dem iPhone bekommen Sie .* nur, wenn.*bei ihm ein\.$/,
    ],
    ["unsupported", "confirmed", true, /^Dieser Browser kann.*Kalender ein\.$/],
    ["blocked", "confirmed", true, /können Sie sie erlauben\.$/],
  ] as const)("say what helps: %s, %s", async (is, stands, calendar, words) => {
    state.value = is;
    const { text, button } = await shown({ state: stands }, { calendar });
    expect(text()).toMatch(words);
    expect(button().exists()).toBe(false);
  });

  it("have the page ask again when the shop says something else", async () => {
    const { reload } = await shown();
    hearNews({ state: "requested", startsAt: START } as Reservation);
    expect(reload).not.toHaveBeenCalled();
    hearNews({ state: "confirmed", startsAt: START } as Reservation);
    hearNews({
      state: "requested",
      startsAt: "2027-01-08T20:00:00+01:00",
    } as Reservation);
    expect(reload).toHaveBeenCalledTimes(2);
    // the device keeps the table from now on, and the page does not know yet
    const link = await shown({}, { kept: null });
    hearNews({
      state: "requested",
      startsAt: START,
      kept: "0123456789abcdef",
    } as FollowedReservation);
    expect(link.reload).toHaveBeenCalledOnce();
    // in the account there is none to wait for
    const account = await shown({}, { kept: null });
    hearNews({ state: "requested", startsAt: START } as Reservation);
    expect(account.reload).not.toHaveBeenCalled();
    // a tap on a message: what it says may be newer than the page
    tap();
    expect(account.reload).toHaveBeenCalledOnce();
  });
});
