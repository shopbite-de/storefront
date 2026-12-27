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
  }>[];
  hint: string;
}>;

/**
 * What the time choice of the checkout will most likely show once the
 * browser has loaded the live hours (#653), so its loading state keeps that
 * room free and nothing below moves. Only the room: the guest is offered
 * nothing from it. `null` while the feature is off, on a day without a
 * time, or without the hours.
 */
export function useDeliveryTimeRoom() {
  return useState<DeliveryTimeRoom | null>("delivery-time-room", () => null);
}

/**
 * Works the room out on the server, from its caches. Called by the checkout
 * page: the form itself is not in the server's HTML, it waits for the cart.
 */
export function prepareDeliveryTimeRoom(): void {
  if (import.meta.client) return;
  const room = useDeliveryTimeRoom();
  const laterToday = useLaterToday();
  const { timeZone } = useShopConfig();
  const schedule = shallowRef<ServiceSchedule | null>(null);
  const { openings, describeOpening, isForAfterOpening, helperText } =
    useDeliveryTime(ref(new Date()), undefined, schedule);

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
    room.value = {
      isForAfterOpening: isForAfterOpening.value,
      openings: openings.value.map((opening) => ({
        value: String(opening.key),
        ...describeOpening(opening),
      })),
      hint: helperText.value,
    };
  });
}
