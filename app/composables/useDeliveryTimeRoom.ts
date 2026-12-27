import type {
  Holiday,
  OpeningHours,
  ServiceSchedule,
} from "../../shared/domain";

export type DeliveryTimeRoom = Readonly<{
  isForAfterOpening: boolean;
  openings: readonly Readonly<{
    value: string;
    label: string;
    description: string;
    /** The field's hint while this opening is chosen. */
    hint: string;
  }>[];
  /** Today has several openings: the time stands above the order button. */
  opensAgain: boolean;
}>;

/**
 * What the time choice of the checkout will most likely show once the
 * browser has loaded the live hours (#653), so its loading state keeps that
 * room free and nothing below moves. Only the room: the guest is offered
 * nothing from it. `null` while the feature is off, on a day without a
 * time, or without the hours.
 */
export function useDeliveryTimeRoom(): Readonly<Ref<DeliveryTimeRoom | null>> {
  if (!useLaterToday().value) return ref(null);
  return useState<DeliveryTimeRoom | null>("delivery-time-room", () => null);
}

/**
 * Works the room out on the server, from its caches. Called by the checkout
 * page: the form itself is not in the server's HTML, it waits for the cart.
 */
export function prepareDeliveryTimeRoom(): void {
  if (import.meta.client) return;
  const nuxtApp = useNuxtApp();
  const laterToday = useLaterToday();
  const { timeZone } = useShopConfig();
  const schedule = shallowRef<ServiceSchedule | null>(null);
  const {
    openings,
    describeOpening,
    describeRange,
    opensAgain,
    isForAfterOpening,
    helperText,
  } = useDeliveryTime(ref(new Date()), undefined, schedule);

  onServerPrefetch(async () => {
    if (!laterToday.value) return;
    try {
      const [openingHours, holidays] = await Promise.all([
        loadShopData<OpeningHours>("/api/shop/opening-hours", false),
        loadShopData<readonly Holiday[]>("/api/shop/holidays", false),
      ]);
      schedule.value = { timeZone: timeZone.value, openingHours, holidays };
    } catch {
      return; // the browser asks again and says so
    }
    if (!openings.value.length) return;
    const room: DeliveryTimeRoom = {
      isForAfterOpening: isForAfterOpening.value,
      openings: openings.value.map((opening, index) => ({
        value: String(opening.key),
        ...describeOpening(opening),
        hint: index ? describeRange(opening) : helperText.value,
      })),
      opensAgain: opensAgain.value,
    };
    // only now: the state is in the page's payload, and with the feature off
    // the page stays as it was
    nuxtApp.runWithContext(() => {
      useState("delivery-time-room").value = room;
    });
  });
}
