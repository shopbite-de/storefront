import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mountSuspended, mockNuxtImport } from "@nuxt/test-utils/runtime";
import { nextTick, ref, type Ref } from "vue";
import DeliveryTimeSelect from "~/components/Checkout/DeliveryTimeSelect.vue";
import { shopTimeMoved } from "~/utils/shopClock";

// The time field follows the selected shipping method (shopbite#6):
// lead time and wording of delivery or pickup.
const { lead } = vi.hoisted(() => ({
  lead: {
    fulfillment: "delivery" as "delivery" | "pickup",
    leadTime: 45 as number | null,
    isMethodKnown: true,
    // the refs of the mounted component, to switch the method
    current: null as null | {
      fulfillment: Ref<"delivery" | "pickup">;
      leadTime: Ref<number | null>;
      isMethodKnown: Ref<boolean>;
    },
  },
}));

mockNuxtImport("useShippingLeadTime", () => () => {
  // the component and its time window follow the same method
  lead.current ??= {
    fulfillment: ref(lead.fulfillment),
    leadTime: ref(lead.leadTime),
    isMethodKnown: ref(lead.isMethodKnown),
  };
  // what the kitchen needs, for orders with days ahead
  return { ...lead.current, kitchenTime: lead.current.leadTime };
});

const { hours } = vi.hoisted(() => ({ hours: { isLoaded: true } }));

mockNuxtImport("useOpeningHoursData", () => () => ({
  isLoaded: ref(hours.isLoaded),
  hasFailed: ref(false),
  retry: vi.fn(),
}));

/** Open 11:00 to 22:00 every day, in Berlin. */
const DAILY = {
  timeZone: "Europe/Berlin",
  openingHours: {
    intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      interval: { opens: { minutes: 660 }, closes: { minutes: 1320 } },
    })),
  },
  holidays: [],
};

const { schedule } = vi.hoisted(() => ({
  schedule: { current: null as unknown },
}));

mockNuxtImport("useServiceSchedule", () => () => ({
  schedule: ref(schedule.current),
}));

const mounted: { unmount: () => void }[] = [];

async function mountSelect() {
  lead.current = null;
  const wrapper = await mountSuspended(DeliveryTimeSelect);
  mounted.push(wrapper);
  return wrapper;
}

// they share the shop's configuration: each one left would follow a change
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

/** What the guest reads, without the texts that only keep their room. */
function visible(wrapper: Awaited<ReturnType<typeof mountSelect>>): string {
  const root = wrapper.element.cloneNode(true) as HTMLElement;
  root.querySelectorAll(".invisible").forEach((kept) => kept.remove());
  return root.textContent!;
}

beforeEach(() => {
  schedule.current = DAILY;
  lead.isMethodKnown = true;
  sessionStorage.clear();
});

describe("DeliveryTimeSelect wording per fulfillment", () => {
  beforeEach(() => {
    lead.fulfillment = "delivery";
    lead.leadTime = 45;
    // today's opening has ended: no times are left
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-19T23:00:00+01:00"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks for the delivery time with the delivery lead time", async () => {
    const wrapper = await mountSelect();
    const text = visible(wrapper);

    expect(wrapper.get("label").text()).toContain("Wunschlieferzeit");
    expect(text).toContain("Heute sind keine Lieferzeiten mehr verfügbar.");
    expect(text).not.toContain("Abhol");
    // nothing is ready in so many minutes while closed (#707)
    expect(text).not.toContain(" ca. ");
    vi.setSystemTime(new Date("2026-11-19T12:00:00+01:00"));
    expect(visible(await mountSelect())).toContain("Lieferzeit ca. 45 Minuten");
  });

  it("asks for the pickup time with the pickup lead time", async () => {
    lead.fulfillment = "pickup";
    lead.leadTime = 20;

    const wrapper = await mountSelect();
    const text = visible(wrapper);

    expect(wrapper.get("label").text()).toContain("Wunschabholzeit");
    expect(text).toContain("Heute sind keine Abholzeiten mehr verfügbar.");
    expect(text).not.toContain("Lieferzeit");
    expect(text).not.toContain(" ca. ");
    vi.setSystemTime(new Date("2026-11-19T12:00:00+01:00"));
    expect(visible(await mountSelect())).toContain(
      "Abholbereit in ca. 20 Minuten",
    );
  });

  it("leaves out the lead time hint while it is unknown", async () => {
    lead.leadTime = null;

    const wrapper = await mountSelect();

    expect(wrapper.text()).not.toContain("ca.");
  });
});

// Switching the shipping method moves a time that was filled in to a valid
// 5-minute slot, never one the guest typed (#708).
describe("DeliveryTimeSelect after a shipping method switch", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 16:13 in Berlin, whatever the visitor's clock says
    vi.setSystemTime(new Date("2026-11-19T16:13:20+01:00"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function switchTo(fulfillment: "delivery" | "pickup", minutes: number) {
    lead.current!.fulfillment.value = fulfillment;
    lead.current!.leadTime.value = minutes;
    await nextTick();
    await nextTick();
  }

  function timeInput(wrapper: Awaited<ReturnType<typeof mountSelect>>) {
    return wrapper.get<HTMLInputElement>('input[type="time"]');
  }

  it("keeps a typed pickup time too early for a delivery, and says so", async () => {
    lead.fulfillment = "pickup";
    lead.leadTime = 15;
    const wrapper = await mountSelect();
    expect(timeInput(wrapper).element.value).toBe("16:30");
    await timeInput(wrapper).setValue("16:30");

    await switchTo("delivery", 30);

    expect(wrapper.emitted("update:modelValue")!.at(-1)).toEqual(["16:30"]);
    expect(visible(wrapper)).toContain("Zu früh. Frühestens ab 16:43.");
    expect(wrapper.emitted("update:valid")!.at(-1)).toEqual([false]);

    await switchTo("pickup", 15);
    expect(wrapper.emitted("update:modelValue")!.at(-1)).toEqual(["16:30"]);
    expect(wrapper.emitted("update:valid")!.at(-1)).toEqual([true]);
  });

  it("moves the prefilled delivery time to the earlier pickup slot", async () => {
    lead.fulfillment = "delivery";
    lead.leadTime = 30;
    const wrapper = await mountSelect();
    expect(timeInput(wrapper).element.value).toBe("16:45");

    await switchTo("pickup", 15);

    expect(timeInput(wrapper).element.value).toBe("16:30");
    expect(wrapper.emitted("update:valid")!.at(-1)).toEqual([true]);
  });

  it("keeps a later time the guest chose", async () => {
    lead.fulfillment = "delivery";
    lead.leadTime = 30;
    const wrapper = await mountSelect();
    await timeInput(wrapper).setValue("18:00");

    await switchTo("pickup", 15);
    expect(timeInput(wrapper).element.value).toBe("18:00");
    await switchTo("delivery", 30);
    expect(timeInput(wrapper).element.value).toBe("18:00");
  });
});

describe("DeliveryTimeSelect in a late-night opening", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Friday 23:50 in Berlin
    vi.setSystemTime(new Date("2026-11-20T23:50:00+01:00"));
    lead.fulfillment = "delivery";
    lead.leadTime = 30;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // Friday 17:00–24:00 and Saturday 00:00–01:30, as the domain keeps it
  const LATE = {
    timeZone: "Europe/Berlin",
    openingHours: {
      intervals: [
        {
          weekday: 5,
          interval: { opens: { minutes: 1020 }, closes: { minutes: 1440 } },
        },
        {
          weekday: 6,
          interval: { opens: { minutes: 0 }, closes: { minutes: 90 } },
        },
      ],
    },
    holidays: [],
  };

  it("offers times after midnight until the late-night opening closes", async () => {
    schedule.current = LATE;
    const wrapper = await mountSelect();
    const input = wrapper.get<HTMLInputElement>('input[type="time"]');

    expect(input.element.value).toBe("00:20");
    expect(input.attributes("min")).toBe("00:20");
    expect(input.attributes("max")).toBe("01:30");
    expect(wrapper.emitted("update:valid")!.at(-1)).toEqual([true]);
  });

  // typed at 22:50, and the page is still open at 00:10 (#708)
  it.each([
    ["23:30", "Schon vorbei. Frühestens ab 00:40."],
    ["17:00", "Schon vorbei. Frühestens ab 00:40."],
    ["00:20", "Zu früh. Frühestens ab 00:40."],
    ["02:00", "Spätestens bis 01:30."],
    ["16:00", "Spätestens bis 01:30."],
  ])("says after midnight of %s: %s", async (time, reason) => {
    schedule.current = LATE;
    vi.setSystemTime(new Date("2026-11-21T00:10:00+01:00"));
    for (const preorderDays of [0, 7]) {
      useNuxtApp().payload.data["shop-config"] = {
        acceptsOrders: true,
        preorderDays,
      };
      const wrapper = await mountSelect();
      const field = wrapper.get("input");
      // this DOM empties a field with a time out of its range, no browser does
      Object.defineProperty(field.element, "value", {
        value: time,
        writable: true,
      });
      await field.trigger("input");
      expect(wrapper.get("#delivery-time-error").text()).toContain(reason);
    }
    useNuxtApp().payload.data["shop-config"] = undefined;
  });
});

/**
 * Orders for a later opening of today (#653). Lunch 11:30 to
 * 14:30, dinner 17:30 to 23:00; delivery takes 30 minutes, pickup 15.
 *
 * | now                 | method            | offered       | preselected      |
 * | ------------------- | ----------------- | ------------- | ---------------- |
 * | before lunch        | both              | lunch, dinner | lunch, 11:30     |
 * | in lunch            | both              | lunch, dinner | lunch, now + lead |
 * | 14:01 to 14:15      | delivery          | dinner        | dinner, 17:30    |
 * | 14:01 to 14:15      | pickup            | lunch, dinner | lunch, now + lead |
 * | between the two     | both              | dinner        | dinner, 17:30    |
 * | in dinner           | both              | dinner        | now + lead       |
 * | after dinner        | both              | none          | none             |
 * | after midnight, in  | both              | last night's  | now + lead       |
 * | last night's opening|                   |               |                  |
 * | its opening is over | the same          | what is left  | none: asked      |
 * | opening not         | changed           | what is left  | none: asked      |
 * | possible with it    |                   |               |                  |
 */
describe("DeliveryTimeSelect with orders for later today (#653)", () => {
  const TWICE = {
    ...DAILY,
    openingHours: {
      intervals: [1, 2, 3, 4, 5, 6, 7].flatMap((weekday) => [
        {
          weekday,
          interval: { opens: { minutes: 690 }, closes: { minutes: 870 } },
        },
        {
          weekday,
          interval: { opens: { minutes: 1050 }, closes: { minutes: 1380 } },
        },
      ]),
    },
  };
  const SHOP_CONFIG = "shop-config";

  beforeEach(() => {
    schedule.current = TWICE;
    lead.fulfillment = "delivery";
    lead.leadTime = 30;
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    useNuxtApp().payload.data[SHOP_CONFIG] = undefined;
  });

  const setTime = (time: string) =>
    vi.setSystemTime(new Date(`2026-11-19T${time}:20+01:00`));

  type Select = Awaited<ReturnType<typeof mountSelect>>;
  const at = async (time: string) => {
    setTime(time);
    return mountSelect();
  };
  /** The clock of the page moves on once a minute. */
  const until = async (time: string) => {
    setTime(time);
    vi.advanceTimersByTime(60_000);
    setTime(time);
    await nextTick();
    await nextTick();
  };
  const switchTo = async (
    fulfillment: "delivery" | "pickup",
    minutes: number | null,
  ) => {
    lead.current!.fulfillment.value = fulfillment;
    lead.current!.leadTime.value = minutes;
    lead.current!.isMethodKnown.value = true;
    await nextTick();
    await nextTick();
  };
  const input = (wrapper: Select) =>
    wrapper.get<HTMLInputElement>('input[type="time"]');
  /** This DOM empties a field with a time out of its range, no browser does. */
  const type = async (wrapper: Select, time: string) => {
    const { element } = input(wrapper);
    Object.defineProperty(element, "value", { value: time, writable: true });
    await input(wrapper).trigger("input");
  };
  /** The time in the field, for the same reason not read from it. */
  const shown = (wrapper: Select) =>
    (wrapper.emitted("update:modelValue")?.at(-1)?.[0] as string | null) ?? "";
  const radios = (wrapper: Select) => wrapper.findAll('[role="radio"]');
  const offered = (wrapper: Select) =>
    radios(wrapper).map((radio) => radio.text());
  const chosen = (wrapper: Select) =>
    radios(wrapper)
      .filter((radio) => radio.attributes("aria-checked") === "true")
      .map((radio) => radio.text());
  const isValid = (wrapper: Select) =>
    wrapper.emitted("update:valid")!.at(-1)![0];
  const asks = (wrapper: Select) =>
    wrapper.find('[role="alert"]').exists() &&
    wrapper.get('[role="alert"]').text().includes("nicht mehr möglich");

  const LUNCH = "Heute Mittagbis 14:30 Uhr";
  const DINNER = "Heute Abend17:30 bis 23:00 Uhr";

  it("offers both openings and preselects now", async () => {
    const wrapper = await at("12:00");
    expect(offered(wrapper)).toEqual([LUNCH, DINNER]);
    expect(chosen(wrapper)).toEqual([LUNCH]);
    expect(input(wrapper).element.value).toBe("12:30");
    expect(isValid(wrapper)).toBe(true);
    // named for a screen reader
    const group = wrapper.get('[role="radiogroup"]');
    expect(
      wrapper.get(`[id="${group.attributes("aria-labelledby")}"]`).text(),
    ).toBe("Zeitraum");
    expect(wrapper.text()).not.toContain("gerade geschlossen");
  });

  it("gives the evening its own earliest and latest time", async () => {
    const wrapper = await at("12:00");
    await radios(wrapper)[1]!.trigger("click");
    await nextTick();
    expect(chosen(wrapper)).toEqual([DINNER]);
    expect(input(wrapper).element.value).toBe("17:30");
    expect(input(wrapper).attributes()).toMatchObject({
      min: "17:30",
      max: "23:00",
    });
    expect(wrapper.emitted("update:modelValue")!.at(-1)).toEqual(["17:30"]);
    expect(isValid(wrapper)).toBe(true);
    await input(wrapper).setValue("19:15");
    expect(isValid(wrapper)).toBe(true);
    await input(wrapper).setValue("23:30");
    expect(isValid(wrapper)).toBe(false);
  });

  it("says before the first opening that the order is for later", async () => {
    const wrapper = await at("09:00");
    expect(offered(wrapper)).toEqual([
      "Heute Mittag11:30 bis 14:30 Uhr",
      DINNER,
    ]);
    expect(input(wrapper).element.value).toBe("11:30");
    expect(wrapper.text()).toContain(
      "Wir haben gerade geschlossen. Sie bestellen jetzt, wir liefern nach der Öffnung zu Ihrer Wunschzeit.",
    );
  });

  /** The box with that notice: what it says, and the texts whose room it keeps. */
  const box = (wrapper: Select) => {
    const element = wrapper
      .findAll('[role="status"]')
      .find((one) => one.text().includes("gerade geschlossen"));
    return (
      element && {
        isShown: !element.classes("invisible"),
        says: element.get("span").text(),
        room: element.findAll("span.invisible").length,
        element: element.element,
      }
    );
  };

  it("says in the same box that the restaurant has opened (#707)", async () => {
    const wrapper = await at("11:20");
    const before = box(wrapper)!;
    expect(before).toMatchObject({ isShown: true, room: 2 });
    expect(before.says).toContain("gerade geschlossen");
    await until("11:35");
    // the same element, so a screen reader hears the change
    expect(box(wrapper)).toEqual({
      isShown: true,
      says: "Wir haben jetzt geöffnet.",
      room: 2,
      element: before.element,
    });
    // closed again until dinner
    await until("15:00");
    expect(box(wrapper)!.says).toContain("gerade geschlossen");
    // a page opened while it is open says nothing
    expect(box(await at("11:40"))).toBeUndefined();
  });

  it("does not say so while ordering is paused, or closed for today", async () => {
    const config = (acceptsOrders: boolean) => {
      useNuxtApp().payload.data[SHOP_CONFIG] = { acceptsOrders };
    };
    config(true);
    const wrapper = await at("11:20");
    config(false);
    await until("11:35");
    const room = { isShown: false, says: "", room: 2 };
    expect(box(wrapper)).toMatchObject(room);
    config(true);
    await nextTick();
    expect(box(wrapper)!.says).toBe("Wir haben jetzt geöffnet.");
    await until("23:10");
    expect(box(wrapper)).toMatchObject(room);
  });

  it("has no choice with one opening left, and says it is closed", async () => {
    lead.fulfillment = "pickup";
    lead.leadTime = 15;
    const wrapper = await at("15:00");
    expect(radios(wrapper)).toHaveLength(0);
    expect(input(wrapper).element.value).toBe("17:30");
    expect(wrapper.text()).toContain("holen nach der Öffnung");
  });

  it("offers the evening alone in the last minutes of lunch", async () => {
    const wrapper = await at("14:05");
    expect(radios(wrapper)).toHaveLength(0);
    expect(input(wrapper).element.value).toBe("17:30");
    // the restaurant is open: for a pickup lunch is still possible
    expect(wrapper.text()).not.toContain("gerade geschlossen");
    await switchTo("pickup", 15);
    expect(chosen(wrapper)).toEqual([LUNCH]);
    expect(input(wrapper).element.value).toBe("14:20");
  });

  it("offers nothing after the last opening", async () => {
    const wrapper = await at("22:40");
    expect(radios(wrapper)).toHaveLength(0);
    expect(input(wrapper).attributes("disabled")).toBeDefined();
    expect(isValid(wrapper)).toBe(false);
    expect(asks(wrapper)).toBe(false);
  });

  it("asks for a new time once the opening is over", async () => {
    const wrapper = await at("13:50");
    expect(input(wrapper).element.value).toBe("14:20");
    await until("14:05");
    expect(asks(wrapper)).toBe(true);
    expect(input(wrapper).element.value).toBe("");
    expect(wrapper.emitted("update:modelValue")!.at(-1)).toEqual([null]);
    expect(isValid(wrapper)).toBe(false);
    // and keeps asking
    await until("14:20");
    expect(asks(wrapper)).toBe(true);
    await input(wrapper).setValue("18:00");
    expect(asks(wrapper)).toBe(false);
    expect(isValid(wrapper)).toBe(true);
    await until("14:40");
    expect(input(wrapper).element.value).toBe("18:00");
  });

  it("keeps the evening while lunch ends", async () => {
    const wrapper = await at("13:50");
    await radios(wrapper)[1]!.trigger("click");
    await until("14:05");
    expect(asks(wrapper)).toBe(false);
    expect(input(wrapper).element.value).toBe("17:30");
    expect(isValid(wrapper)).toBe(true);
    // and follows the earliest time in it
    await until("17:12");
    expect(input(wrapper).element.value).toBe("17:45");
  });

  /** The line in the place of the cards, and whether their room is kept. */
  const inPlace = (wrapper: Select) => ({
    line: wrapper
      .findAll("p")
      .find((one) => one.text().startsWith("Jetzt nur noch möglich"))
      ?.text(),
    hasRoom: wrapper.find('[inert][role="radiogroup"]').exists(),
  });
  const EVENING_LEFT =
    "Jetzt nur noch möglich: Heute Abend, 17:30 bis 23:00 Uhr";

  it("keeps the place of the cards when lunch ends, so nothing moves (#745)", async () => {
    const wrapper = await at("13:50");
    expect(inPlace(wrapper)).toEqual({ line: undefined, hasRoom: false });
    await radios(wrapper)[1]!.trigger("click");
    await until("14:05");
    expect(inPlace(wrapper)).toEqual({ line: EVENING_LEFT, hasRoom: true });
    // a page opened then has nothing of it
    expect(inPlace(await at("14:05"))).toEqual({
      line: undefined,
      hasRoom: false,
    });
  });

  it("gives up that place when the next day begins", async () => {
    const wrapper = await at("13:50");
    await until("14:05");
    vi.setSystemTime(new Date("2026-11-20T12:00:20+01:00"));
    vi.advanceTimersByTime(60_000);
    await nextTick();
    await nextTick();
    expect(offered(wrapper)).toEqual([LUNCH, DINNER]);
    expect(inPlace(wrapper)).toEqual({ line: undefined, hasRoom: false });
  });

  it("follows the earliest time while the guest chooses nothing", async () => {
    const wrapper = await at("12:00");
    await until("12:12");
    expect(chosen(wrapper)).toEqual([LUNCH]);
    expect(input(wrapper).element.value).toBe("12:45");
  });

  it("keeps the opening when the shipping method changes", async () => {
    const wrapper = await at("12:00");
    await radios(wrapper)[1]!.trigger("click");
    await input(wrapper).setValue("19:15");
    await switchTo("pickup", 15);
    expect(chosen(wrapper)).toEqual([DINNER]);
    expect(input(wrapper).element.value).toBe("19:15");
  });

  it("asks when the new method takes too long for the opening", async () => {
    lead.fulfillment = "pickup";
    lead.leadTime = 15;
    const wrapper = await at("14:05");
    await input(wrapper).setValue("14:30");
    await switchTo("delivery", 30);
    expect(asks(wrapper)).toBe(true);
    expect(isValid(wrapper)).toBe(false);
    // changed back: the time is possible again
    await switchTo("pickup", 15);
    expect(asks(wrapper)).toBe(false);
    expect(chosen(wrapper)).toEqual([LUNCH]);
    expect(input(wrapper).element.value).toBe("14:30");
  });

  it("does not ask when the lead time arrives after the page", async () => {
    lead.leadTime = null;
    lead.isMethodKnown = false;
    const wrapper = await at("13:58");
    expect(input(wrapper).element.value).toBe("14:30");
    await switchTo("delivery", 45);
    expect(asks(wrapper)).toBe(false);
    expect(input(wrapper).element.value).toBe("17:30");
  });

  it("asks when the method before had no lead time", async () => {
    lead.fulfillment = "pickup";
    lead.leadTime = null;
    const wrapper = await at("13:58");
    expect(input(wrapper).element.value).toBe("14:30");
    await switchTo("delivery", 45);
    expect(asks(wrapper)).toBe(true);
    expect(input(wrapper).element.value).toBe("");
  });

  it("does not speak of ordering now while ordering is paused", async () => {
    useNuxtApp().payload.data[SHOP_CONFIG] = {
      acceptsOrders: false,
    };
    expect((await at("15:00")).text()).not.toContain("Sie bestellen jetzt");
  });

  describe("on the way back to the checkout", () => {
    /** Chooses the evening at 19:15 and leaves. */
    const chooseEvening = async () => {
      const wrapper = await at("12:00");
      await radios(wrapper)[1]!.trigger("click");
      await input(wrapper).setValue("19:15");
      wrapper.unmount();
    };

    it("still has the evening and the time", async () => {
      await chooseEvening();
      const wrapper = await at("12:20");
      expect(chosen(wrapper)).toEqual([DINNER]);
      expect(input(wrapper).element.value).toBe("19:15");
      expect(wrapper.emitted("update:modelValue")!.at(-1)).toEqual(["19:15"]);
      expect(isValid(wrapper)).toBe(true);
    });

    it("keeps an opening chosen without another time", async () => {
      const first = await at("12:00");
      await radios(first)[1]!.trigger("click");
      first.unmount();
      expect(chosen(await at("12:20"))).toEqual([DINNER]);
    });

    it("preselects now for a guest who chose nothing", async () => {
      (await at("12:00")).unmount();
      const wrapper = await at("12:20");
      expect(chosen(wrapper)).toEqual([LUNCH]);
      expect(input(wrapper).element.value).toBe("12:50");
    });

    it("keeps the time in the same opening when it has passed", async () => {
      const first = await at("12:00");
      await input(first).setValue("12:45");
      first.unmount();
      const wrapper = await at("12:40");
      expect(chosen(wrapper)).toEqual([LUNCH]);
      expect(shown(wrapper)).toBe("12:45");
      expect(isValid(wrapper)).toBe(false);
      expect(visible(wrapper)).toContain("Zu früh. Frühestens ab 13:10.");
      expect(sessionStorage).toHaveLength(1);
    });

    it("asks when the opening is over, and forgets it", async () => {
      const first = await at("12:00");
      await input(first).setValue("14:00");
      first.unmount();
      const wrapper = await at("14:10");
      expect(asks(wrapper)).toBe(true);
      expect(input(wrapper).element.value).toBe("");
      expect(sessionStorage).toHaveLength(0);
    });

    it("waits for the lead time before it gives up a time", async () => {
      lead.fulfillment = "pickup";
      lead.leadTime = 15;
      const first = await at("14:05");
      await input(first).setValue("14:30");
      first.unmount();
      lead.leadTime = null;
      lead.isMethodKnown = false;
      const wrapper = await at("14:06");
      expect(input(wrapper).element.value).toBe("17:30");
      await switchTo("pickup", 15);
      expect(asks(wrapper)).toBe(false);
      expect(input(wrapper).element.value).toBe("14:30");
    });

    it("replaces a choice after midnight, when today opens once", async () => {
      const interval = (opens: number, closes: number) => ({
        opens: { minutes: opens },
        closes: { minutes: closes },
      });
      // Thursday lunch, and dinner until 03:00; Friday only dinner
      schedule.current = {
        ...TWICE,
        openingHours: {
          intervals: [
            { weekday: 4, interval: interval(690, 870) },
            { weekday: 4, interval: interval(1050, 1440) },
            { weekday: 5, interval: interval(0, 180) },
            { weekday: 5, interval: interval(1050, 1380) },
          ],
        },
      };
      // chosen on Thursday evening (this DOM empties a time field whose
      // range runs past midnight, a browser does not)
      const opening = Date.UTC(2026, 10, 19) / 60_000 + 1050;
      sessionStorage.setItem(
        "shopbite-wished-time",
        JSON.stringify({ opening, time: "00:45" }),
      );
      vi.setSystemTime(new Date("2026-11-20T00:05:20+01:00"));
      const second = await mountSelect();
      expect(input(second).element.value).toBe("00:45");
      await input(second).setValue("02:00");
      second.unmount();
      expect(input(await mountSelect()).element.value).toBe("02:00");
    });

    it("knows nothing of it on another day", async () => {
      await chooseEvening();
      vi.setSystemTime(new Date("2026-11-20T12:00:20+01:00"));
      const wrapper = await mountSelect();
      expect(chosen(wrapper)).toEqual([LUNCH]);
      expect(asks(wrapper)).toBe(false);
    });

    it.each(["{", "7", '{"opening":"x","time":"19:15"}', '{"opening":1}'])(
      "ignores %s in the tab's storage",
      async (value) => {
        sessionStorage.setItem("shopbite-wished-time", value);
        expect(chosen(await at("12:00"))).toEqual([LUNCH]);
      },
    );
  });

  /**
   * What a reload leaves of the time (#692). Kept for the tab: the opening the
   * guest chose, the time in it, and whether the page filled that in. With one
   * opening a day: the next table (#716).
   *
   * | event                    | nobody chose    | opening chosen,  | time typed         |
   * |                          |                 | time filled in   |                    |
   * | ------------------------ | --------------- | ---------------- | ------------------ |
   * | reload                   | the earliest of | the earliest in  | the typed one      |
   * |                          | the first       | that opening     |                    |
   * | then another method      | its earliest    | its earliest     | the typed one      |
   * | then the clock moves on  | the earliest    | the earliest     | the typed one      |
   * | the clock passes the     | the earliest    | the earliest     | the typed one, not |
   * | time, then a reload      |                 |                  | possible (#708)    |
   * | its opening ends on the  | asks            | asks             | asks               |
   * | reloaded page            |                 |                  |                    |
   * | its opening ends, then a | the next        | asks, forgotten  | asks, forgotten    |
   * | reload                   | opening's       |                  |                    |
   * | ... and another method   | that one's      | its earliest     | the typed one      |
   * | makes it possible again  | earliest        |                  |                    |
   * | reload on another day    | the earliest    | the earliest of  | the earliest of    |
   * |                          |                 | the first        | the first          |
   * | the shop's time is not   | the earliest    | the earliest in  | the typed one      |
   * | the device's             |                 | that opening     |                    |
   * | order refused for the    | follows at once | follows at once  | stays              |
   * | cart (1)                 |                 |                  |                    |
   * | order refused for the    | the earliest    | the earliest     | stays, not         |
   * | time (1)                 |                 |                  | possible (#708)    |
   * | order placed (1)         | nothing kept    | forgotten        | forgotten          |
   * | the typed time is not    | -               | -                | the typed one,     |
   * | possible, then a reload  |                 |                  | not possible       |
   * | ... and another method   | -               | -                | the typed one      |
   * | makes it possible        |                 |                  |                    |
   * | value of an older        | -               | as typed         | the typed one      |
   * | version                  |                 |                  |                    |
   * | storage blocked, reload  | the earliest    | as nobody chose  | as nobody chose    |
   * | another tab              | has a storage of its own: knows nothing of it |        |
   * | its cart is gone (2)     | nothing kept    | forgotten        | forgotten          |
   *
   * (1) in CheckoutTimeOver.test.ts. (2) in rememberedTimeOfCart.test.ts.
   *
   * An older version did not keep whether the time was filled in. Such a value
   * counts as typed: at worst the next press is refused for the time and the
   * one after orders, while the other way round a time the guest typed would
   * be another one without a word.
   */
  describe("a time after a reload (#692)", () => {
    const KEY = "shopbite-wished-time";
    const DAY = Date.UTC(2026, 10, 19) / 60_000;

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    const pick = async (wrapper: Select, index: number) => {
      await radios(wrapper)[index]!.trigger("click");
      await nextTick();
    };
    const value = (wrapper: Select) => input(wrapper).element.value;

    /** What the guest did before the reload, at 12:00. */
    const BEFORE = {
      nothing: async () => {},
      opening: async (wrapper: Select) => {
        await pick(wrapper, 1);
        await pick(wrapper, 0);
      },
      typed: async (wrapper: Select) => {
        await input(wrapper).setValue("13:00");
      },
      older: async () => {
        sessionStorage.setItem(
          KEY,
          JSON.stringify({ opening: DAY + 690, time: "13:00" }),
        );
      },
    };
    const reloadedAt = async (time: string, state: keyof typeof BEFORE) => {
      const first = await at("12:00");
      await BEFORE[state](first);
      first.unmount();
      return at(time);
    };
    const pickup = () => switchTo("pickup", 15);

    const ASKS = "";
    /** Typed, and by now before the earliest time. */
    const TOO_EARLY = "13:00!";
    type Row = [
      event: string,
      reload: string,
      then: () => Promise<void>,
      ...Record<"nothing" | "opening" | "typed", string>[],
    ];
    const row = (nothing: string, opening: string, typed: string) => ({
      nothing,
      opening,
      typed,
    });
    const ROWS: Row[] = [
      ["reload", "12:00", async () => {}, row("12:30", "12:30", "13:00")],
      ["another method", "12:00", pickup, row("12:15", "12:15", "13:00")],
      [
        "the clock moves on",
        "12:00",
        () => until("12:12"),
        row("12:45", "12:45", "13:00"),
      ],
      [
        "both",
        "12:12",
        async () => {
          await pickup();
          await until("12:20");
        },
        row("12:40", "12:40", "13:00"),
      ],
      [
        "the clock had passed the time",
        "12:40",
        async () => {},
        row("13:10", "13:10", TOO_EARLY),
      ],
      [
        "its opening ends after it",
        "12:40",
        () => until("14:05"),
        row(ASKS, ASKS, ASKS),
      ],
      [
        "its opening had ended",
        "14:05",
        async () => {},
        row("17:30", ASKS, ASKS),
      ],
      [
        "the shop's time is another than the device's",
        "12:00",
        async () => {
          setTime("12:12");
          shopTimeMoved.value++;
          await nextTick();
        },
        row("12:45", "12:45", "13:00"),
      ],
    ];
    const STATES = ["nothing", "opening", "typed", "older"] as const;

    it.each(
      ROWS.flatMap(([event, reload, then, expected]) =>
        STATES.map(
          (state) =>
            [
              state,
              event,
              reload,
              then,
              // read as typed
              expected![state === "older" ? "typed" : state],
            ] as const,
        ),
      ),
    )("%s: %s", async (state, _, reload, then, expected) => {
      const wrapper = await reloadedAt(reload, state);
      await then();
      expect(shown(wrapper)).toBe(expected.replace("!", ""));
      expect(asks(wrapper)).toBe(expected === ASKS);
      expect(isValid(wrapper)).toBe(
        expected !== ASKS && expected !== TOO_EARLY,
      );
      if (expected === ASKS) expect(sessionStorage).toHaveLength(0);
    });

    it.each(STATES)("%s: a second reload changes nothing", async (state) => {
      (await reloadedAt("12:00", state)).unmount();
      const wrapper = await at("12:12");
      await pickup();
      const isTyped = state === "typed" || state === "older";
      expect(value(wrapper)).toBe(isTyped ? "13:00" : "12:30");
    });

    it.each(STATES)("%s: another day knows nothing of it", async (state) => {
      (await reloadedAt("12:00", state)).unmount();
      vi.setSystemTime(new Date("2026-11-20T12:00:20+01:00"));
      const wrapper = await mountSelect();
      expect(value(wrapper)).toBe("12:30");
      expect(asks(wrapper)).toBe(false);
      // and what is filled in instead is no choice
      vi.setSystemTime(new Date("2026-11-20T12:11:20+01:00"));
      vi.advanceTimersByTime(60_000);
      await nextTick();
      await nextTick();
      expect(shown(wrapper)).toBe("12:45");
      expect(isValid(wrapper)).toBe(true);
    });

    it("keeps the evening, and its earliest time follows", async () => {
      const first = await at("12:00");
      await pick(first, 1);
      first.unmount();
      const wrapper = await at("12:20");
      expect(chosen(wrapper)).toEqual([DINNER]);
      expect(value(wrapper)).toBe("17:30");
      await until("17:12");
      expect(value(wrapper)).toBe("17:45");
      wrapper.unmount();
      // passed as well: still that opening's earliest, and still kept
      const again = await at("17:20");
      expect(value(again)).toBe("17:50");
      expect(sessionStorage).toHaveLength(1);
    });

    it("tells the page whether somebody chose the time", async () => {
      const preselected = async (state: keyof typeof BEFORE) =>
        (await reloadedAt("12:00", state)).emitted("preselect")!.at(-1);
      expect(await preselected("opening")).toEqual([true]);
      expect(await preselected("typed")).toEqual([false]);
      expect(await preselected("older")).toEqual([false]);
    });

    it("is typed once the guest types after picking the opening", async () => {
      const first = await reloadedAt("12:00", "opening");
      await input(first).setValue("12:30");
      first.unmount();
      const wrapper = await at("12:00");
      await pickup();
      expect(value(wrapper)).toBe("12:30");
    });

    it("is filled in once the guest picks an opening after typing", async () => {
      const first = await reloadedAt("12:00", "typed");
      await BEFORE.opening(first);
      first.unmount();
      const wrapper = await at("12:00");
      await pickup();
      expect(value(wrapper)).toBe("12:15");
    });

    it.each([
      ["filled in", "14:25"],
      ["typed", "14:30"],
      ["of an older version", "14:30"],
    ])(
      "comes back with a method that makes it possible again: %s",
      async (kind, expected) => {
        lead.fulfillment = "pickup";
        lead.leadTime = 15;
        const first = await at("14:03");
        await pick(first, 1);
        await pick(first, 0);
        expect(value(first)).toBe("14:20");
        if (kind === "typed") await input(first).setValue("14:30");
        first.unmount();
        if (kind === "of an older version") {
          sessionStorage.setItem(
            KEY,
            JSON.stringify({ opening: DAY + 690, time: "14:30" }),
          );
        }
        lead.fulfillment = "delivery";
        lead.leadTime = 30;
        const wrapper = await at("14:06");
        expect(asks(wrapper)).toBe(true);
        await pickup();
        expect(asks(wrapper)).toBe(false);
        expect(value(wrapper)).toBe(expected);
        // and is kept again as what it is
        wrapper.unmount();
        lead.fulfillment = "pickup";
        lead.leadTime = 15;
        expect(value(await at("14:06"))).toBe(expected);
      },
    );

    it("keeps a time that is not possible, with its error", async () => {
      const first = await at("12:00");
      await pick(first, 1);
      await type(first, "16:00");
      first.unmount();
      for (const now of ["12:12", "12:20"]) {
        const wrapper = await at(now);
        expect(chosen(wrapper)).toEqual([DINNER]);
        expect(shown(wrapper)).toBe("16:00");
        expect(visible(wrapper)).toContain("Zu früh. Frühestens ab 17:30.");
        expect(wrapper.emitted("preselect")!.at(-1)).toEqual([false]);
        wrapper.unmount();
      }
    });

    it("comes back as typed also when it never was possible", async () => {
      lead.fulfillment = "pickup";
      lead.leadTime = 15;
      const first = await at("14:03");
      await type(first, "16:00");
      first.unmount();
      lead.fulfillment = "delivery";
      lead.leadTime = 30;
      const wrapper = await at("14:06");
      expect(asks(wrapper)).toBe(true);
      await pickup();
      expect(shown(wrapper)).toBe("16:00");
      expect(isValid(wrapper)).toBe(false);
      expect(wrapper.emitted("preselect")!.at(-1)).toEqual([false]);
    });

    it("is kept as typed once another method makes it possible", async () => {
      const first = await at("12:00");
      await type(first, "12:20");
      await pickup();
      expect(isValid(first)).toBe(true);
      first.unmount();
      lead.fulfillment = "pickup";
      lead.leadTime = 15;
      const wrapper = await at("12:00");
      expect(value(wrapper)).toBe("12:20");
      expect(wrapper.emitted("preselect")!.at(-1)).toEqual([false]);
    });

    it.each(["opening", "typed"] as const)(
      "starts anew without a storage: %s",
      async (state) => {
        const blocked = () => {
          throw new DOMException("blocked", "SecurityError");
        };
        vi.stubGlobal("sessionStorage", {
          getItem: blocked,
          setItem: blocked,
          removeItem: blocked,
        });
        const wrapper = await reloadedAt("12:00", state);
        expect(value(wrapper)).toBe("12:30");
        expect(isValid(wrapper)).toBe(true);
      },
    );

    it.each(['"yes"', "1", "null", "{}"])(
      "counts as typed with %s for filled in",
      async (isFilledIn) => {
        sessionStorage.setItem(
          KEY,
          `{"opening":${DAY + 690},"time":"13:00","isFilledIn":${isFilledIn}}`,
        );
        expect(value(await at("12:00"))).toBe("13:00");
      },
    );
  });

  /**
   * The same with one opening a day (#716), from 11:00 to 22:00, opened at
   * 12:00 with a delivery in 30 minutes. Only a typed time is kept: there is no
   * opening to choose, so a time filled in is nobody's choice. "!": it stays,
   * with the reason at the field. "asks" and "none" as in the table of #708.
   * Every row begins with a reload.
   *
   * | event                      | nobody chose, or   | typed  | typed, not |
   * |                            | typed and emptied  |        | possible   |
   * | -------------------------- | ------------------ | ------ | ---------- |
   * | -                          | 12:30              | 13:00  | 22:30!     |
   * | a second reload            | 12:30              | 13:00  | 22:30!     |
   * | a faster method            | 12:15              | 13:00  | 22:30!     |
   * | a method too slow for it   | 13:15              | 13:00! | 22:30!     |
   * | ... and back               | 12:30              | 13:00  | 22:30!     |
   * | too slow for all of today  | none               | none   | none       |
   * | ... and back               | 12:30              | 13:00  | 22:30!     |
   * | the clock moves on         | 12:45              | 13:00  | 22:30!     |
   * | the clock passes it        | 13:10              | 13:00! | 22:30!     |
   * | it had passed before       | 13:10              | 13:00! | 22:30!     |
   * | the shop's time is later   | 13:10              | 13:00! | 22:30!     |
   * | the opening ends           | none               | none   | none       |
   * | it had ended before        | none               | none   | none       |
   * | ... and a faster method    | 21:55              | 13:00! | 22:30!     |
   * | makes it possible again    |                    |        |            |
   * | the next day comes         | asks               | asks   | asks       |
   * | it had come before         | 12:30              | 12:30  | 12:30      |
   * | ordering is paused,        | 12:30              | 13:00  | 22:30!     |
   * | and goes on                |                    |        |            |
   * | storage blocked            | 12:30              | 12:30  | 12:30      |
   *
   * An order placed or refused: `CheckoutTimeOver.test.ts`. The cart it was
   * chosen for is gone: `rememberedTimeOfCart.test.ts`.
   */
  describe("a time after a reload with one opening a day (#716)", () => {
    const STATES = {
      "nobody chose": async () => {},
      "typed and emptied": async (wrapper: Select) => {
        await type(wrapper, "13:00");
        await type(wrapper, "");
      },
      typed: (wrapper: Select) => type(wrapper, "13:00"),
      "typed, not possible": (wrapper: Select) => type(wrapper, "22:30"),
    };
    type State = keyof typeof STATES;

    const NEXT_DAY = "2026-11-20T12:00:20+01:00";
    const useMethod = (
      fulfillment: "delivery" | "pickup",
      minutes: number,
    ): void => {
      lead.fulfillment = fulfillment;
      lead.leadTime = minutes;
    };
    const pause = (isPaused: boolean) => {
      useNuxtApp().payload.data[SHOP_CONFIG] = { acceptsOrders: !isPaused };
      return nextTick();
    };
    const reload = async (wrapper: Select, time = "12:00") => {
      wrapper.unmount();
      return at(time);
    };

    beforeEach(() => {
      schedule.current = DAILY;
      useNuxtApp().payload.data[SHOP_CONFIG] = { acceptsOrders: true };
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    /** From the open page to the one after the reload and the event. */
    type Event = (wrapper: Select) => Promise<Select>;
    const afterReload =
      (...steps: (() => unknown)[]): Event =>
      async (first) => {
        const wrapper = await reload(first);
        for (const step of steps) await step();
        return wrapper;
      };
    const delivery = (minutes: number) => () => switchTo("delivery", minutes);
    const pickup = () => switchTo("pickup", 15);

    const ROWS: [string, Event, string, string, string][] = [
      ["a reload", afterReload(), "12:30", "13:00", "22:30!"],
      [
        "a second reload",
        async (first) => reload(await reload(first)),
        ...(["12:30", "13:00", "22:30!"] as const),
      ],
      ["a faster method", afterReload(pickup), "12:15", "13:00", "22:30!"],
      [
        "a method too slow for it",
        afterReload(delivery(75)),
        ...(["13:15", "13:00!", "22:30!"] as const),
      ],
      [
        "a method too slow for it, and back",
        afterReload(delivery(75), delivery(30)),
        ...(["12:30", "13:00", "22:30!"] as const),
      ],
      [
        "too slow for all of today",
        afterReload(delivery(700)),
        ...(["none", "none", "none"] as const),
      ],
      [
        "too slow for all of today, and back",
        afterReload(delivery(700), delivery(30)),
        ...(["12:30", "13:00", "22:30!"] as const),
      ],
      [
        "the clock moves on",
        afterReload(() => until("12:12")),
        ...(["12:45", "13:00", "22:30!"] as const),
      ],
      [
        "the clock passes it",
        afterReload(() => until("12:39")),
        ...(["13:10", "13:00!", "22:30!"] as const),
      ],
      [
        "it had passed before",
        (first) => reload(first, "12:40"),
        ...(["13:10", "13:00!", "22:30!"] as const),
      ],
      [
        "the shop's time is later",
        afterReload(() => {
          setTime("12:40");
          shopTimeMoved.value++;
          return nextTick();
        }),
        ...(["13:10", "13:00!", "22:30!"] as const),
      ],
      [
        "the opening ends",
        afterReload(() => until("21:40")),
        ...(["none", "none", "none"] as const),
      ],
      [
        "it had ended before",
        (first) => reload(first, "21:40"),
        ...(["none", "none", "none"] as const),
      ],
      [
        "it had ended before, and a faster method",
        async (first) => {
          const wrapper = await reload(first, "21:40");
          await pickup();
          return wrapper;
        },
        ...(["21:55", "13:00!", "22:30!"] as const),
      ],
      [
        "the next day comes",
        afterReload(
          () => until("21:40"),
          async () => {
            vi.setSystemTime(new Date(NEXT_DAY));
            vi.advanceTimersByTime(60_000);
            await nextTick();
            await nextTick();
          },
        ),
        ...(["asks", "asks", "asks"] as const),
      ],
      [
        "the next day had come before",
        async (first) => {
          first.unmount();
          vi.setSystemTime(new Date(NEXT_DAY));
          return mountSelect();
        },
        ...(["12:30", "12:30", "12:30"] as const),
      ],
      [
        "ordering is paused, and goes on",
        async (first) => {
          await pause(true);
          const wrapper = await reload(first);
          await pause(false);
          return wrapper;
        },
        ...(["12:30", "13:00", "22:30!"] as const),
      ],
    ];
    /** As in the table. */
    const read = (wrapper: Select) => {
      const time = shown(wrapper);
      if (!time) {
        expect(isValid(wrapper)).toBe(false);
        if (asks(wrapper)) return "asks";
        expect(visible(wrapper)).toContain("keine Lieferzeiten mehr verfügbar");
        return "none";
      }
      const hasReason = wrapper.find("#delivery-time-error").exists();
      expect(isValid(wrapper)).toBe(!hasReason);
      expect(asks(wrapper)).toBe(false);
      return hasReason ? `${time}!` : time;
    };

    it.each(
      ROWS.flatMap(([name, event, unchosen, typed, impossible]) =>
        Object.entries({
          "nobody chose": unchosen,
          "typed and emptied": unchosen,
          typed,
          "typed, not possible": impossible,
        }).map(
          ([state, expected]) =>
            [state as State, name, expected, event] as const,
        ),
      ),
    )("%s: %s: %s", async (state, _, expected, event) => {
      const first = await at("12:00");
      await STATES[state](first);
      const wrapper = await event(first);
      expect(read(wrapper)).toBe(expected);
      // a time nobody typed never counts as the guest's
      if (!state.startsWith("typed,") && state !== "typed") {
        expect(sessionStorage).toHaveLength(0);
      }
    });

    it("tells the page whether somebody chose the time", async () => {
      const first = await at("12:00");
      const before = await reload(first);
      expect(before.emitted("preselect")!.at(-1)).toEqual([true]);
      await type(before, "13:00");
      const after = await reload(before);
      expect(after.emitted("preselect")!.at(-1)).toEqual([false]);
    });

    it("keeps nothing of a typed time on the next day", async () => {
      const first = await at("12:00");
      await type(first, "13:00");
      first.unmount();
      vi.setSystemTime(new Date(NEXT_DAY));
      await mountSelect();
      expect(sessionStorage).toHaveLength(0);
    });

    it("comes back once the method of the reload is fast enough", async () => {
      const first = await at("12:00");
      await type(first, "13:00");
      useMethod("delivery", 700);
      const wrapper = await reload(first);
      expect(read(wrapper)).toBe("none");
      await delivery(30)();
      expect(read(wrapper)).toBe("13:00");
    });

    it("waits for the lead time before it gives up a time", async () => {
      useMethod("pickup", 15);
      const first = await at("21:30");
      await type(first, "21:55");
      lead.leadTime = null;
      lead.isMethodKnown = false;
      const wrapper = await reload(first, "21:31");
      await switchTo("pickup", 15);
      expect(shown(wrapper)).toBe("21:55");
      expect(isValid(wrapper)).toBe(true);
    });

    it("keeps a time after midnight in the opening of last night", async () => {
      // 17:00 to 01:30, split at midnight as the domain keeps it
      schedule.current = {
        ...DAILY,
        openingHours: {
          intervals: [1, 2, 3, 4, 5, 6, 7].flatMap((weekday) => [
            {
              weekday,
              interval: { opens: { minutes: 1020 }, closes: { minutes: 1440 } },
            },
            {
              weekday,
              interval: { opens: { minutes: 0 }, closes: { minutes: 90 } },
            },
          ]),
        },
      };
      const first = await at("23:40");
      await type(first, "01:15");
      expect(shown(await reload(first, "23:50"))).toBe("01:15");
      vi.setSystemTime(new Date("2026-11-20T00:20:20+01:00"));
      const wrapper = await mountSelect();
      expect(shown(wrapper)).toBe("01:15");
      expect(isValid(wrapper)).toBe(true);
    });

    /** The shop's time is found to be another one, with the page open. */
    const correctTime = async () => {
      setTime("12:12");
      shopTimeMoved.value++;
      await nextTick();
    };

    it.each(["ordered", "another cart"])(
      "is not taken up again once dropped: %s, then the shop's time",
      async (why) => {
        const first = await at("12:00");
        await type(first, "13:00");
        const wrapper = await reload(first);
        expect(read(wrapper)).toBe("13:00");
        // of the branch: not there before this ticket
        const { dropTime, dropTimeOfCart } = await import("~/utils/newCart");
        if (why === "ordered") dropTime();
        else dropTimeOfCart();
        await correctTime();
        expect(sessionStorage).toHaveLength(0);
        expect(read(wrapper)).toBe("12:45");
      },
    );

    it("is taken up again after the shop's time when it was not dropped", async () => {
      const first = await at("12:00");
      await type(first, "13:00");
      const wrapper = await reload(first);
      await correctTime();
      expect(read(wrapper)).toBe("13:00");
      expect(sessionStorage).toHaveLength(1);
    });

    it("starts anew on an open checkout when its cart is gone", async () => {
      const wrapper = await at("12:00");
      await type(wrapper, "13:00");
      const { dropTimeOfCart } = await import("~/utils/newCart");
      dropTimeOfCart();
      await nextTick();
      expect(read(wrapper)).toBe("12:30");
      await until("12:12");
      expect(read(wrapper)).toBe("12:45");
      expect(sessionStorage).toHaveLength(0);
    });

    it("starts anew without a storage", async () => {
      const blocked = () => {
        throw new DOMException("blocked", "SecurityError");
      };
      vi.stubGlobal("sessionStorage", {
        getItem: blocked,
        setItem: blocked,
        removeItem: blocked,
      });
      const first = await at("12:00");
      await type(first, "13:00");
      expect(read(await reload(first))).toBe("12:30");
    });
  });

  /**
   * A time outside the opening shows its error and stays as the guest typed
   * it (#692): moved into the opening, the button would order a time nobody
   * chose. The same for one that was possible (#708).
   */
  describe("a typed time that is not possible", () => {
    it.each([
      ["another method", () => switchTo("pickup", 15)],
      ["the clock", () => until("12:12")],
    ])("stays with its error after %s", async (_, change) => {
      for (const time of ["16:00", "12:05", "12:58"]) {
        const wrapper = await at("12:00");
        await type(wrapper, time);
        expect(isValid(wrapper)).toBe(false);
        await change();
        expect(input(wrapper).element.value).toBe(time);
        expect(isValid(wrapper)).toBe(false);
        expect(input(wrapper).attributes("aria-invalid")).toBe("true");
        wrapper.unmount();
        sessionStorage.clear();
        lead.fulfillment = "delivery";
        lead.leadTime = 30;
      }
    });

    it("counts as possible once a method makes it so", async () => {
      const wrapper = await at("12:00");
      await type(wrapper, "12:20");
      expect(isValid(wrapper)).toBe(false);
      await switchTo("pickup", 15);
      expect(input(wrapper).element.value).toBe("12:20");
      expect(isValid(wrapper)).toBe(true);
      await switchTo("delivery", 30);
      expect(shown(wrapper)).toBe("12:20");
      expect(isValid(wrapper)).toBe(false);
    });
  });

  /**
   * What becomes of the time (#708), opened at 12:00 with a delivery in 30
   * minutes; lunch ends at 14:30, dinner is from 17:30. "!": it stays, with
   * the reason at the field. "asks": taken back, and the page asks for a new
   * one. "none": taken back, nothing is left today, and the hint says so.
   * Only the guest's next choice replaces a time they typed. "Typed for
   * dinner": in the opening of the evening, which was picked before.
   *
   * | event                       | filled in | typed     | typed for | typed,       |
   * |                             |           |           | dinner    | not possible |
   * | --------------------------- | --------- | --------- | --------- | ------------ |
   * | -                           | 12:30     | 12:45     | 19:15     | 16:00!       |
   * | a faster method             | 12:15     | 12:45     | 19:15     | 16:00!       |
   * | a method too slow for it    | 13:00     | 12:45!    | 19:15     | 16:00!       |
   * | ... and back                | 12:30     | 12:45     | 19:15     | 16:00!       |
   * | too slow for its opening    | asks      | asks      | 19:15     | asks         |
   * | ... and back                | 12:30     | 12:45     | 19:15     | 16:00!       |
   * | too slow for all of today   | none      | none      | none      | none         |
   * | ... and back                | 12:30     | 12:45     | 19:15     | 16:00!       |
   * | the clock passes it         | 12:50     | 12:45!    | 19:15     | 16:00!       |
   * | the shop's time is later    | 12:50     | 12:45!    | 19:15     | 16:00!       |
   * | its opening passes          | asks      | asks      | 19:15     | asks         |
   * | ... and a faster method     | 14:20     | 12:45!    | 19:15     | 16:00!       |
   * | makes that possible again   |           |           |           |              |
   *
   * The same after a reload, and with a time of a later day; that one, filled
   * in, stands still while it is possible (`orderForLaterDay.test.ts`). When
   * the shop learns at the press that the time is over: the rows of the clock
   * and of the opening (`CheckoutTimeOver.test.ts`).
   */
  describe("a time while the method and the clock change (#708)", () => {
    const pick = (wrapper: Select, index: number) =>
      radios(wrapper)[index]!.trigger("click");
    const STATES = {
      "filled in": async (wrapper: Select) => {
        await pick(wrapper, 1);
        await pick(wrapper, 0);
      },
      typed: (wrapper: Select) => type(wrapper, "12:45"),
      "typed for dinner": async (wrapper: Select) => {
        await pick(wrapper, 1);
        await type(wrapper, "19:15");
      },
      "typed, not possible": (wrapper: Select) => type(wrapper, "16:00"),
    };
    const delivery = (minutes: number) => () => switchTo("delivery", minutes);
    const pickup = () => switchTo("pickup", 15);
    const ROWS: [string, (() => Promise<void>)[], ...string[]][] = [
      ["nothing", [], "12:30", "12:45", "19:15", "16:00!"],
      ["a faster method", [pickup], "12:15", "12:45", "19:15", "16:00!"],
      ["too slow for it", [delivery(60)], "13:00", "12:45!", "19:15", "16:00!"],
      [
        "too slow for it, and back",
        [delivery(60), delivery(30)],
        ...["12:30", "12:45", "19:15", "16:00!"],
      ],
      [
        "too slow for its opening",
        [delivery(160)],
        ...["asks", "asks", "19:15", "asks"],
      ],
      [
        "too slow for its opening, and back",
        [delivery(160), delivery(30)],
        ...["12:30", "12:45", "19:15", "16:00!"],
      ],
      [
        "too slow for all of today",
        [delivery(700)],
        ...["none", "none", "none", "none"],
      ],
      [
        "too slow for all of today, and back",
        [delivery(700), delivery(30)],
        ...["12:30", "12:45", "19:15", "16:00!"],
      ],
      [
        "the clock passes it",
        [() => until("12:19")],
        ...["12:50", "12:45!", "19:15", "16:00!"],
      ],
      [
        "the shop's time is later",
        [
          async () => {
            setTime("12:20");
            shopTimeMoved.value++;
            await nextTick();
          },
        ],
        ...["12:50", "12:45!", "19:15", "16:00!"],
      ],
      [
        "its opening passes",
        [() => until("14:04")],
        ...["asks", "asks", "19:15", "asks"],
      ],
      [
        "its opening passes, and a faster method",
        [() => until("14:04"), pickup],
        ...["14:20", "12:45!", "19:15", "16:00!"],
      ],
    ];
    /** As in the table. */
    const read = (wrapper: Select) => {
      const time = shown(wrapper);
      if (!time) {
        expect(isValid(wrapper)).toBe(false);
        if (asks(wrapper)) return "asks";
        expect(visible(wrapper)).toContain("keine Lieferzeiten mehr verfügbar");
        return "none";
      }
      const hasReason = wrapper.find("#delivery-time-error").exists();
      expect(isValid(wrapper)).toBe(!hasReason);
      expect(asks(wrapper)).toBe(false);
      return hasReason ? `${time}!` : time;
    };

    it.each(
      ROWS.flatMap(([event, steps, ...times]) =>
        Object.keys(STATES).flatMap((state, index) =>
          ["on the open page", "after a reload"].map(
            (page) =>
              [
                state as keyof typeof STATES,
                event,
                page,
                times[index]!,
                steps,
              ] as const,
          ),
        ),
      ),
    )("%s: %s, %s: %s", async (state, _, page, expected, steps) => {
      let wrapper = await at("12:00");
      await STATES[state](wrapper);
      if (page === "after a reload") {
        wrapper.unmount();
        wrapper = await at("12:00");
      }
      for (const step of steps) await step();
      expect(read(wrapper)).toBe(expected);
    });

    it("has the typed time also after a reload with the slow method", async () => {
      const first = await at("12:00");
      await STATES["typed for dinner"](first);
      await delivery(700)();
      first.unmount();
      lead.leadTime = 700;
      const wrapper = await at("12:01");
      expect(read(wrapper)).toBe("none");
      await delivery(30)();
      expect(read(wrapper)).toBe("19:15");
    });

    it("follows the earliest time again once the guest empties the field", async () => {
      const wrapper = await at("12:00");
      await type(wrapper, "12:45");
      await type(wrapper, "");
      await until("12:19");
      expect(read(wrapper)).toBe("12:50");
      await until("12:29");
      expect(read(wrapper)).toBe("13:00");
    });

    it("keeps the room of the hint under the reason", async () => {
      const wrapper = await at("12:00");
      const hint = wrapper.get("#delivery-time-hint").text();
      await type(wrapper, "16:00");
      expect(wrapper.get("#delivery-time-error .invisible").text()).toBe(hint);
    });
  });

  it("takes the checkout's clock at once", async () => {
    setTime("13:50");
    lead.current = null;
    const wrapper = await mountSuspended(DeliveryTimeSelect, {
      props: { clock: new Date() },
    });
    mounted.push(wrapper);
    setTime("14:05");
    await wrapper.setProps({ clock: new Date() });
    await nextTick();
    expect(asks(wrapper)).toBe(true);
  });

  it("asks nothing about another opening after midnight", async () => {
    schedule.current = {
      ...TWICE,
      openingHours: {
        intervals: [
          {
            weekday: 4,
            interval: { opens: { minutes: 1020 }, closes: { minutes: 1440 } },
          },
          {
            weekday: 5,
            interval: { opens: { minutes: 0 }, closes: { minutes: 90 } },
          },
          {
            weekday: 5,
            interval: { opens: { minutes: 1050 }, closes: { minutes: 1380 } },
          },
        ],
      },
    };
    const wrapper = await at("23:40");
    await input(wrapper).setValue("01:00");
    vi.setSystemTime(new Date("2026-11-20T00:10:00+01:00"));
    vi.advanceTimersByTime(60_000);
    await nextTick();
    await nextTick();
    expect(radios(wrapper)).toHaveLength(0);
    expect(asks(wrapper)).toBe(false);
    expect(input(wrapper).element.value).toBe("01:00");
  });

  /**
   * The line below the time (#687), by when the kitchen has to start: the
   * wished time minus the lead time minus 30 minutes, as on the order's page.
   *
   * With one opening a day (#702) and with several (#707).
   *
   * | the restaurant | chosen time                | the line              |
   * | -------------- | -------------------------- | --------------------- |
   * | open           | the kitchen starts now     | in about 30 minutes   |
   * | open           | the kitchen starts later   | at about that time    |
   * | open           | the same, its start passes | in about 30 minutes   |
   * | open           | none, or not possible      | in about 30 minutes   |
   * | closed         | any                        | at about that time    |
   * | closed         | none, or not possible      | empty                 |
   * | closed, opens  | any                        | in about 30 minutes,  |
   * |                |                            | or that time, as open |
   */
  describe("the line below the time", () => {
    const IN_30 = "Lieferzeit ca. 30 Minuten, zu Stoßzeiten";

    it.each([
      ["12:00", null, IN_30],
      ["12:00", "13:00", IN_30],
      ["12:00", "13:05", "Lieferung ca. 13:05 Uhr, zu Stoßzeiten"],
      ["12:00", "19:15", "Lieferung ca. 19:15 Uhr, zu Stoßzeiten"],
      ["12:00", "16:00", IN_30],
      ["09:00", null, "Lieferung ca. 11:30 Uhr, zu Stoßzeiten"],
      ["18:00", "21:00", "Lieferung ca. 21:00 Uhr, zu Stoßzeiten"],
    ])("at %s for %s: %s", async (now, time, line) => {
      const wrapper = await at(now);
      if (time && time > "14:30" && now < "14:30") {
        await radios(wrapper)[1]!.trigger("click");
      }
      if (time) await input(wrapper).setValue(time);
      const text = visible(wrapper);
      expect(text).toContain(line);
      expect(text.match(/ ca\. /g)).toHaveLength(1);
    });

    it("follows the shipping method", async () => {
      const wrapper = await at("12:00");
      await input(wrapper).setValue("13:00");
      expect(visible(wrapper)).toContain(IN_30);
      await switchTo("pickup", 15);
      expect(visible(wrapper)).toContain("Abholbereit ca. 13:00 Uhr");
      expect(visible(wrapper)).not.toContain("Minuten,");
    });

    it("changes on an open page once the kitchen has to start", async () => {
      const wrapper = await at("12:00");
      await type(wrapper, "14:00");
      expect(visible(wrapper)).toContain("Lieferung ca. 14:00 Uhr");
      await until("12:58");
      expect(visible(wrapper)).toContain("Lieferung ca. 14:00 Uhr");
      await until("12:59"); // the minute after it
      expect(visible(wrapper)).toContain(IN_30);
    });

    // lunch opens at 11:30, dinner at 17:30 (#707)
    it.each([
      ["11:05", "delivery", null, "Lieferung ca. 11:35 Uhr"],
      ["11:05", "pickup", null, "Abholbereit ca. 11:30 Uhr"],
      ["11:05", "delivery", "11:45", "Lieferung ca. 11:45 Uhr"],
      ["17:20", "delivery", null, "Lieferung ca. 17:50 Uhr"],
      ["17:20", "pickup", null, "Abholbereit ca. 17:35 Uhr"],
      ["17:20", "delivery", "17:55", "Lieferung ca. 17:55 Uhr"],
      ["11:05", "delivery", "11:30", null],
      ["17:20", "pickup", "16:00", null],
      ["17:20", "pickup", "", null],
      ["23:30", "delivery", null, null],
      ["23:30", "pickup", null, null],
    ] as const)(
      "names no minutes while closed: at %s, %s for %s: %s",
      async (now, fulfillment, time, line) => {
        lead.fulfillment = fulfillment;
        lead.leadTime = fulfillment === "pickup" ? 15 : 30;
        setTime(now);
        // on the minute: the earliest times are those of the table
        vi.setSystemTime(new Date(`2026-11-19T${now}:00+01:00`));
        const wrapper = await mountSelect();
        if (time !== null) await type(wrapper, time);
        const text = visible(wrapper);
        if (line) expect(text).toContain(line);
        expect(text.match(/ ca\. /g) ?? []).toHaveLength(line ? 1 : 0);
        // the line keeps its room
        const kept = wrapper.findAll(".invisible").map((one) => one.text());
        expect(kept.join()).toContain("Lieferzeit ca. ");
        expect(kept.join()).toContain("Abholbereit in ca. ");
      },
    );

    it("names the time of an opening that begins within the hour", async () => {
      const interval = (opens: number, closes: number) => ({
        weekday: 4,
        interval: { opens: { minutes: opens }, closes: { minutes: closes } },
      });
      schedule.current = {
        ...TWICE,
        openingHours: { intervals: [interval(690, 870), interval(900, 1380)] },
      };
      lead.leadTime = 15;
      // lunch until 14:30, the kitchen starts with this one at 15:00
      const wrapper = await at("14:15");
      await radios(wrapper)[1]!.trigger("click");
      await input(wrapper).setValue("15:00");
      expect(visible(wrapper)).toContain("Lieferung ca. 15:00 Uhr");
    });

    // the hint of a later opening is short, the one after 11:30 the longest
    it("keeps the room of the longest hint, whatever is chosen", async () => {
      const LONGEST = "Frühestmöglich ab 11:30 (heute), erlaubt: 11:30 – 14:30";
      const kept = (wrapper: Select) =>
        wrapper
          .findAll("#delivery-time-hint .invisible")
          .map((one) => one.text());
      const wrapper = await at("11:05");
      lead.current!.leadTime.value = 15;
      await nextTick();
      expect(visible(wrapper)).toContain("Nächster möglicher Zeitraum");
      expect(kept(wrapper)).toEqual([LONGEST]);
      await radios(wrapper)[1]!.trigger("click");
      expect(visible(wrapper)).toContain("Möglich von 17:30 bis 23:00 Uhr");
      expect(kept(wrapper)).toEqual([LONGEST]);
      // at lunch it is the hint itself
      sessionStorage.clear();
      const later = await at("12:00");
      expect(kept(later)).toEqual([]);
      await radios(later)[1]!.trigger("click");
      expect(kept(later)).toEqual([LONGEST]);
    });

    it("names the minutes from the opening on", async () => {
      const wrapper = await at("17:20");
      expect(visible(wrapper)).toContain("Lieferung ca. 17:50 Uhr");
      await until("17:29"); // the minute after it
      expect(visible(wrapper)).toContain(IN_30);
    });

    it("names no minutes once lunch is over and a time is asked for", async () => {
      const wrapper = await at("13:50");
      await until("14:31");
      expect(asks(wrapper)).toBe(true);
      expect(visible(wrapper)).not.toContain(" ca. ");
    });

    it("says in about how many minutes while a new time is asked for", async () => {
      const wrapper = await at("13:50");
      await until("14:04");
      expect(asks(wrapper)).toBe(true);
      expect(visible(wrapper)).toContain(IN_30);
    });

    it("keeps the room of the other one", async () => {
      const wrapper = await at("09:00");
      const kept = wrapper.findAll(".invisible").map((one) => one.text());
      expect(kept.join()).toContain(IN_30);
    });
  });
});

/**
 * With one opening a day the checkout has no choice of an opening and says
 * nothing about one. While closed the line below the time names the time
 * (#702), or nothing (#707), and an order never moves to another opening on a page left open.
 *
 * | the page was opened | event                       | the field          |
 * | ------------------- | --------------------------- | ------------------ |
 * | in the opening      | the clock moves on in it    | the earliest time  |
 * | in the opening      | midnight, it goes on        | the earliest time  |
 * | in the opening      | it is over, none left today | none, not possible |
 * | in the opening      | it is over, another follows | none: asked        |
 * | after it, no time   | the next day comes          | its earliest time  |
 * | when it is over     | -                           | the next opening's |
 */
describe("DeliveryTimeSelect with one opening a day", () => {
  const day = (weekday: number, opens: number, closes: number) => ({
    weekday,
    interval: { opens: { minutes: opens }, closes: { minutes: closes } },
  });
  const WEEK = [1, 2, 3, 4, 5, 6, 7];
  /** 17:00 to 01:30, split at midnight as the domain keeps it. */
  const NIGHT = {
    ...DAILY,
    openingHours: {
      intervals: WEEK.flatMap((weekday) => [
        day(weekday, 1020, 1440),
        day(weekday, 0, 90),
      ]),
    },
  };
  /** Thursday, 19 November, is a day off. */
  const CLOSED = {
    ...DAILY,
    openingHours: {
      intervals: WEEK.filter((weekday) => weekday !== 4).map((weekday) =>
        day(weekday, 660, 1320),
      ),
    },
  };
  const LEAD =
    "Lieferzeit ca. 30 Minuten, zu Stoßzeiten kann es etwas länger dauern.";
  const at = (time: string) =>
    `Lieferung ca. ${time} Uhr, zu Stoßzeiten kann es etwas länger dauern.`;

  beforeEach(() => {
    lead.fulfillment = "delivery";
    lead.leadTime = 30;
    useNuxtApp().payload.data["shop-config"] = { acceptsOrders: true };
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    useNuxtApp().payload.data["shop-config"] = undefined;
  });

  const setTime = (time: string) =>
    vi.setSystemTime(new Date(`2026-11-${time}:20+01:00`));

  it.each([
    [
      "19T09:00",
      DAILY,
      "11:00",
      "Nächster möglicher Zeitraum: 11:00 – 22:00",
      at("11:00"),
    ],
    [
      "19T12:00",
      DAILY,
      "12:30",
      "Frühestmöglich ab 12:30 (heute), erlaubt: 11:00 – 22:00",
      LEAD,
    ],
    [
      "19T22:30",
      DAILY,
      null,
      "Heute sind keine Lieferzeiten mehr verfügbar.",
      "",
    ],
    [
      "19T12:00",
      NIGHT,
      "17:00",
      "Nächster möglicher Zeitraum: 17:00 – 01:30",
      at("17:00"),
    ],
    [
      "19T23:50",
      NIGHT,
      "00:20",
      "Frühestmöglich ab 00:20, erlaubt: 17:00 – 01:30",
      LEAD,
    ],
    [
      "20T00:20",
      NIGHT,
      "00:50",
      "Frühestmöglich ab 00:50 (heute), erlaubt: 00:00 – 01:30",
      LEAD,
    ],
    [
      "19T12:00",
      CLOSED,
      null,
      "Heute (Donnerstag) ist Ruhetag. Bitte an einem anderen Tag bestellen.",
      "",
    ],
  ])("at %s it has no other words", async (now, hours, time, hint, line) => {
    schedule.current = hours;
    setTime(now);
    const wrapper = await mountSelect();
    const text = visible(wrapper).replaceAll(/\s+/g, " ").trim();
    expect(text).toBe(`Wunschlieferzeit ${hint}${line}`);
    expect(wrapper.emitted("update:modelValue")?.at(-1)?.[0] ?? null).toBe(
      time,
    );
    expect(wrapper.emitted("update:valid")!.at(-1)).toEqual([time !== null]);
  });

  /**
   * Every state of the line (#702). Open from 11:00; delivery takes 30
   * minutes, pickup 15; one hour before the opening the kitchen starts.
   */
  it.each([
    ["hours before", "09:00", "delivery", null, "Lieferung ca. 11:00 Uhr"],
    ["hours before", "09:00", "pickup", null, "Abholbereit ca. 11:00 Uhr"],
    ["for the evening", "09:00", "delivery", "19:15", "Lieferung ca. 19:15"],
    ["for the evening", "09:00", "pickup", "19:15", "Abholbereit ca. 19:15"],
    ["right before", "10:45", "delivery", null, "Lieferung ca. 11:15 Uhr"],
    ["right before", "10:45", "pickup", null, "Abholbereit ca. 11:00 Uhr"],
    ["open", "11:00", "delivery", null, "Lieferzeit ca. 30 Minuten"],
    ["open", "11:00", "pickup", null, "Abholbereit in ca. 15 Minuten"],
    ["open", "12:00", "delivery", "19:15", "Lieferung ca. 19:15 Uhr"],
  ] as const)(
    "%s, at %s for %s at %s: %s",
    async (_, now, fulfillment, time, line) => {
      schedule.current = DAILY;
      setTime(`19T${now}`);
      lead.fulfillment = fulfillment;
      lead.leadTime = fulfillment === "pickup" ? 15 : 30;
      const wrapper = await mountSelect();
      if (time) await wrapper.get("input").setValue(time);
      expect(visible(wrapper)).toContain(line);
      expect(visible(wrapper).match(/ ca\. /g)).toHaveLength(1);
    },
  );

  it.each([
    ["delivery", "10:00"],
    ["pickup", "10:00"],
    ["delivery", ""],
    ["pickup", ""],
  ] as const)(
    "promises nothing before the opening for %s at '%s'",
    async (fulfillment, time) => {
      schedule.current = DAILY;
      setTime("19T09:00");
      lead.fulfillment = fulfillment;
      lead.leadTime = fulfillment === "pickup" ? 15 : 30;
      const wrapper = await mountSelect();
      const field = wrapper.get("input");
      // this DOM empties a field with a time out of its range, no browser does
      Object.defineProperty(field.element, "value", {
        value: time,
        writable: true,
      });
      await field.trigger("input");
      expect(visible(wrapper).includes("Frühestens ab 11:00")).toBe(!!time);
      expect(visible(wrapper)).not.toContain(" ca. ");
      // the line keeps its room
      expect(
        wrapper
          .findAll(".invisible")
          .some((kept) => / ca\. /.test(kept.text())),
      ).toBe(true);
    },
  );

  it("names the time before the opening also with days ahead", async () => {
    useNuxtApp().payload.data["shop-config"] = {
      acceptsOrders: true,
      preorderDays: 3,
    };
    schedule.current = DAILY;
    setTime("19T10:15");
    expect(visible(await mountSelect())).toContain("Lieferung ca. 11:00 Uhr");
  });

  it("keeps the room of every line, and of the hint after the opening", async () => {
    schedule.current = DAILY;
    const room = (wrapper: Awaited<ReturnType<typeof mountSelect>>) =>
      wrapper.findAll(".invisible").map((kept) => kept.text());
    const lines = [
      expect.stringContaining("Lieferzeit ca. 30 Minuten"),
      expect.stringContaining("Lieferung ca. 00:00 Uhr"),
      expect.stringContaining("Abholbereit in ca. 30 Minuten"),
      expect.stringContaining("Abholbereit ca. 00:00 Uhr"),
    ];
    setTime("19T09:00");
    expect(room(await mountSelect())).toEqual([
      "Frühestmöglich ab 11:00 (heute), erlaubt: 11:00 – 22:00",
      ...lines,
    ]);
    setTime("19T12:00");
    expect(room(await mountSelect())).toEqual(lines);
    // the method is not known yet
    lead.leadTime = null;
    lead.isMethodKnown = false;
    expect(room(await mountSelect())).toEqual(lines);
  });

  // several events: the opening ends, the day changes, the guest had chosen;
  // the clock moves on a minute after the time given
  it.each([
    ["the same opening", "19T18:00", null, "19T18:10", DAILY, "18:45", false],
    ["midnight in it", "19T23:20", null, "20T00:05", NIGHT, "00:40", false],
    ["none left today", "19T18:00", null, "19T22:10", DAILY, null, false],
    ["the day after", "19T18:00", null, "20T09:00", DAILY, null, true],
    ["a chosen time", "19T18:00", "19:15", "20T09:00", DAILY, null, true],
    ["last night's end", "19T23:20", null, "20T01:03", NIGHT, null, true],
    ["no time before", "19T22:40", null, "20T09:00", DAILY, "11:00", false],
  ])(
    "moves to no other opening on a page left open: %s",
    async (_, opened, chosen, now, hours, time, isAsked) => {
      schedule.current = hours;
      setTime(opened);
      const wrapper = await mountSelect();
      if (chosen) await wrapper.get("input").setValue(chosen);
      setTime(now);
      vi.advanceTimersByTime(60_000);
      await nextTick();
      await nextTick();
      expect(wrapper.find('[role="alert"]').exists()).toBe(isAsked);
      expect(wrapper.emitted("update:modelValue")!.at(-1)![0]).toBe(time);
      expect(wrapper.emitted("update:valid")!.at(-1)).toEqual([time !== null]);
    },
  );

  it("shows no empty line for a method without a lead time", async () => {
    schedule.current = DAILY;
    setTime("19T12:00");
    lead.leadTime = null;
    expect((await mountSelect()).find(".invisible").exists()).toBe(false);
    // its room is kept until the method is known
    lead.isMethodKnown = false;
    expect((await mountSelect()).find(".invisible").exists()).toBe(true);
  });
});

// The server knows from its caches what will be here (useDeliveryTimeRoom):
// the form below must not move when the live hours arrive.
describe("DeliveryTimeSelect while the hours load (#653)", () => {
  const ROOM = {
    isForAfterOpening: false,
    openings: [
      {
        value: "660",
        label: "Heute Mittag",
        description: "bis 14:30 Uhr",
        hint: "Hinweis am Mittag",
      },
      {
        value: "1050",
        label: "Heute Abend",
        description: "17:30 bis 23:00",
        hint: "Hinweis am Abend",
      },
    ],
    opensAgain: true,
  };

  beforeEach(() => {
    hours.isLoaded = false;
    schedule.current = null;
  });

  afterEach(() => {
    hours.isLoaded = true;
    useState("delivery-time-room").value = null;
  });

  it("keeps the room of the opening chosen before", async () => {
    useState("delivery-time-room").value = { "": ROOM };
    const text = async () =>
      (await mountSelect()).get("[data-testid=delivery-time-room]").text();
    expect(await text()).toContain("Hinweis am Mittag");
    sessionStorage.setItem(
      "shopbite-wished-time",
      '{"opening":1050,"time":"19:15"}',
    );
    expect(await text()).toContain("Hinweis am Abend");
  });

  it("keeps the room of the form free, unseen and out of reach", async () => {
    useState("delivery-time-room").value = { "": ROOM };
    const wrapper = await mountSelect();

    expect(wrapper.get("[aria-busy=true]").text()).toContain("Öffnungszeiten");
    const room = wrapper.get("[data-testid=delivery-time-room]");
    expect(room.text()).toContain("Heute Abend");
    // every line below the time (#702)
    expect(room.text()).toContain("Lieferung ca. 00:00 Uhr");
    expect(room.text()).toContain("Abholbereit in ca.");
    expect(room.classes()).toContain("invisible");
    expect(room.attributes()).toMatchObject({ "aria-hidden": "true" });
    expect(room.attributes()).toHaveProperty("inert");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
  });

  describe("with orders for other days (#745)", () => {
    const TODAY = 1000;
    const key = (day: number, opens: number) => day * 1440 + opens;
    const roomOfDays = (preselected: number | null) => ({
      ...ROOM,
      openings: ROOM.openings.slice(1),
      days: {
        hint: "Hinweis zum Tag",
        longest: "am Samstag, 21. November",
        // one left today, two tomorrow, one on the day after
        openingDays: [TODAY, TODAY + 1, TODAY + 1, TODAY + 2],
        preselected,
      },
    });
    const cardsIn = async () =>
      (await mountSelect()).findAll(
        '[data-testid=delivery-time-room] [role="radio"]',
      ).length;
    const remember = (opening: number) =>
      sessionStorage.setItem(
        "shopbite-wished-time",
        JSON.stringify({ opening, time: "19:15", isLaterDay: true }),
      );
    afterEach(() => sessionStorage.clear());

    it.each([
      ["today with one opening", TODAY, 0],
      ["today with two", TODAY + 1, 2],
      ["no day", null, 0],
    ])("keeps the room of what comes: %s", async (_, preselected, count) => {
      useState("delivery-time-room").value = { "": roomOfDays(preselected) };
      expect(await cardsIn()).toBe(count);
    });

    it.each([
      ["with two openings", 1, 2],
      ["with one", 2, 0],
      ["that is gone", 9, 0],
    ])("keeps that of the day chosen before: %s", async (_, ahead, count) => {
      remember(key(TODAY + ahead, 1050));
      useState("delivery-time-room").value = { "": roomOfDays(TODAY + 1) };
      expect(await cardsIn()).toBe(count);
    });
  });

  it("keeps the room that goes with the shipping method (#745)", async () => {
    const withOne = { ...ROOM, openings: ROOM.openings.slice(1) };
    useState("delivery-time-room").value = {
      "": withOne,
      "15/15": ROOM,
      "90/90": null,
    };
    const roomWith = async (minutes: number, isKnown = true) => {
      lead.leadTime = minutes;
      lead.isMethodKnown = isKnown;
      const wrapper = await mountSelect();
      lead.isMethodKnown = true;
      const room = wrapper.find("[data-testid=delivery-time-room]");
      return room.exists() && room.findAll('[role="radio"]').length;
    };
    expect(await roomWith(15)).toBe(2);
    // one the server did not know, and none known yet
    expect(await roomWith(20)).toBe(0);
    expect(await roomWith(15, false)).toBe(0);
    // nothing is left with it
    expect(await roomWith(90)).toBe(false);
    lead.leadTime = 30;
  });

  it("is the line of before without it", async () => {
    const wrapper = await mountSelect();

    expect(wrapper.get("[aria-busy=true]").text()).toContain("Öffnungszeiten");
    expect(wrapper.find("[data-testid=delivery-time-room]").exists()).toBe(
      false,
    );
  });
});
