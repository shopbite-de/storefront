import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mountSuspended, mockNuxtImport } from "@nuxt/test-utils/runtime";
import { nextTick, ref, type Ref } from "vue";
import DeliveryTimeSelect from "~/components/Checkout/DeliveryTimeSelect.vue";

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
  return lead.current;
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

async function mountSelect() {
  lead.current = null;
  return await mountSuspended(DeliveryTimeSelect);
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
    const text = wrapper.text();

    expect(wrapper.get("label").text()).toContain("Wunschlieferzeit");
    expect(text).toContain("Lieferzeit ca. 45 Minuten");
    expect(text).toContain("Heute sind keine Lieferzeiten mehr verfügbar.");
    expect(text).not.toContain("Abhol");
  });

  it("asks for the pickup time with the pickup lead time", async () => {
    lead.fulfillment = "pickup";
    lead.leadTime = 20;

    const wrapper = await mountSelect();
    const text = wrapper.text();

    expect(wrapper.get("label").text()).toContain("Wunschabholzeit");
    expect(text).toContain("Abholbereit in ca. 20 Minuten");
    expect(text).toContain("Heute sind keine Abholzeiten mehr verfügbar.");
    expect(text).not.toContain("Lieferzeit");
  });

  it("leaves out the lead time hint while it is unknown", async () => {
    lead.leadTime = null;

    const wrapper = await mountSelect();

    expect(wrapper.text()).not.toContain("ca.");
  });
});

// Switching the shipping method moves the time to a valid 5-minute slot.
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

  it("moves a chosen pickup time to the next delivery slot", async () => {
    lead.fulfillment = "pickup";
    lead.leadTime = 15;
    const wrapper = await mountSelect();
    expect(timeInput(wrapper).element.value).toBe("16:30");
    await timeInput(wrapper).setValue("16:30");

    await switchTo("delivery", 30);

    expect(timeInput(wrapper).element.value).toBe("16:45");
    expect(wrapper.text()).not.toContain("5-Minuten-Schritten");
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

  it("offers times after midnight until the late-night opening closes", async () => {
    // Friday 17:00–24:00 and Saturday 00:00–01:30, as the domain keeps it
    schedule.current = {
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
    const wrapper = await mountSelect();
    const input = wrapper.get<HTMLInputElement>('input[type="time"]');

    expect(input.element.value).toBe("00:20");
    expect(input.attributes("min")).toBe("00:20");
    expect(input.attributes("max")).toBe("01:30");
    expect(wrapper.emitted("update:valid")!.at(-1)).toEqual([true]);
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

    it("moves on in the same opening when the time has passed", async () => {
      const first = await at("12:00");
      await input(first).setValue("12:45");
      first.unmount();
      const wrapper = await at("12:40");
      expect(chosen(wrapper)).toEqual([LUNCH]);
      expect(input(wrapper).element.value).toBe("13:10");
      expect(sessionStorage).toHaveLength(0);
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

    it("keeps nothing with one opening a day", async () => {
      schedule.current = DAILY;
      const wrapper = await at("12:00");
      await input(wrapper).setValue("13:00");
      expect(sessionStorage).toHaveLength(0);
    });
  });

  it("takes the checkout's clock at once", async () => {
    setTime("13:50");
    lead.current = null;
    const wrapper = await mountSuspended(DeliveryTimeSelect, {
      props: { clock: new Date() },
    });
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
   * | openings today | chosen time                | the line              |
   * | -------------- | -------------------------- | --------------------- |
   * | several        | the kitchen starts now     | in about 30 minutes   |
   * | several        | the kitchen starts later   | at about that time    |
   * | several        | the same, its start passes | in about 30 minutes   |
   * | several        | none, or not possible      | in about 30 minutes   |
   * | one            | any                        | in about 30 minutes   |
   */
  describe("the line below the time", () => {
    const IN_30 = "Lieferzeit ca. 30 Minuten, zu Stoßzeiten";
    const visible = (wrapper: Select) => {
      const root = wrapper.element.cloneNode(true) as HTMLElement;
      root.querySelectorAll(".invisible").forEach((kept) => kept.remove());
      return root.textContent!;
    };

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
      const wrapper = await at("15:00");
      expect(visible(wrapper)).toContain("Lieferung ca. 17:30 Uhr");
      await until("16:28");
      expect(visible(wrapper)).toContain("Lieferung ca. 17:30 Uhr");
      await until("16:29"); // the minute after it
      expect(visible(wrapper)).toContain(IN_30);
    });

    it("says in about how many minutes while a new time is asked for", async () => {
      const wrapper = await at("13:50");
      await until("14:05");
      expect(asks(wrapper)).toBe(true);
      expect(visible(wrapper)).toContain(IN_30);
    });

    it("keeps the room of the other one", async () => {
      const wrapper = await at("09:00");
      expect(wrapper.get(".invisible").text()).toContain(IN_30);
    });
  });
});

/**
 * With one opening a day the checkout reads as it did before orders for
 * later today (#687): the expected texts are those of the switch off. Only a
 * page left open is not as before: an order never moves to another opening.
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
    ["19T09:00", DAILY, "11:00", "Nächster möglicher Zeitraum: 11:00 – 22:00"],
    [
      "19T12:00",
      DAILY,
      "12:30",
      "Frühestmöglich ab 12:30 (heute), erlaubt: 11:00 – 22:00",
    ],
    ["19T22:30", DAILY, null, "Heute sind keine Lieferzeiten mehr verfügbar."],
    ["19T12:00", NIGHT, "17:00", "Nächster möglicher Zeitraum: 17:00 – 01:30"],
    [
      "19T23:50",
      NIGHT,
      "00:20",
      "Frühestmöglich ab 00:20, erlaubt: 17:00 – 01:30",
    ],
    [
      "20T00:20",
      NIGHT,
      "00:50",
      "Frühestmöglich ab 00:50 (heute), erlaubt: 00:00 – 01:30",
    ],
    [
      "19T12:00",
      CLOSED,
      null,
      "Heute (Donnerstag) ist Ruhetag. Bitte an einem anderen Tag bestellen.",
    ],
  ])("at %s it has no other words", async (now, hours, time, hint) => {
    schedule.current = hours;
    setTime(now);
    const wrapper = await mountSelect();
    const text = wrapper.text().replaceAll(/\s+/g, " ");
    expect(text).toBe(`Wunschlieferzeit ${hint}${LEAD}`);
    expect(wrapper.emitted("update:modelValue")?.at(-1)?.[0] ?? null).toBe(
      time,
    );
    expect(wrapper.emitted("update:valid")!.at(-1)).toEqual([time !== null]);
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
      expect(wrapper.emitted("ask") ?? []).toHaveLength(isAsked ? 1 : 0);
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
    useState("delivery-time-room").value = ROOM;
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
    useState("delivery-time-room").value = ROOM;
    const wrapper = await mountSelect();

    expect(wrapper.get("[aria-busy=true]").text()).toContain("Öffnungszeiten");
    const room = wrapper.get("[data-testid=delivery-time-room]");
    expect(room.text()).toContain("Heute Abend");
    expect(room.classes()).toContain("invisible");
    expect(room.attributes()).toMatchObject({ "aria-hidden": "true" });
    expect(room.attributes()).toHaveProperty("inert");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
  });

  it("is the line of before without it", async () => {
    const wrapper = await mountSelect();

    expect(wrapper.get("[aria-busy=true]").text()).toContain("Öffnungszeiten");
    expect(wrapper.find("[data-testid=delivery-time-room]").exists()).toBe(
      false,
    );
  });
});
