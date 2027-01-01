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
    /** The longest the field's hint may be while this opening is chosen. */
    hint: string;
  }>[];
  /** The choice of a day (#694), while the restaurant takes such orders. */
  days?: Readonly<{
    hint: string;
    longest: string;
    /** The day of each opening left (`openingDay`), one entry per opening. */
    openingDays: readonly number[];
    /** The day the form begins with; null while one has to be chosen. */
    preselected: number | null;
  }>;
  /** Today has several openings: the time stands above the order button. */
  opensAgain: boolean;
}>;

/**
 * The rooms by lead time, `null` for one without a time left: which openings
 * are left depends on the shipping method, and the server does not know the
 * visitor's (#745). `UNKNOWN` is the one before a method is known.
 */
type Rooms = Readonly<Record<string, DeliveryTimeRoom | null>>;
const UNKNOWN = "";
const useRooms = () => useState<Rooms | null>("delivery-time-room", () => null);

/** Methods with the same lead time share a room. */
const roomKey = (leadTime: number | null, kitchenTime: number | null) =>
  `${leadTime}/${kitchenTime}`;

/**
 * What the time choice of the checkout will most likely show once the
 * browser has loaded the live hours (#653), so its loading state keeps that
 * room free and nothing below moves. Only the room: the guest is offered
 * nothing from it. `null` on a day without a time, or without the hours.
 */
export function useDeliveryTimeRoom(): Readonly<Ref<DeliveryTimeRoom | null>> {
  const rooms = useRooms();
  const { leadTime, kitchenTime, isMethodKnown } = useShippingLeadTime();
  return computed(() => {
    const all = rooms.value;
    if (!all) return null;
    const key = roomKey(leadTime.value, kitchenTime.value);
    const isListed = isMethodKnown.value && key in all;
    return all[isListed ? key : UNKNOWN] ?? null;
  });
}

/**
 * Works the rooms out on the server, from its caches. Called by the checkout
 * page: the form itself is not in the server's HTML, it waits for the cart.
 */
export function prepareDeliveryTimeRoom(): void {
  if (import.meta.client) return;
  const nuxtApp = useNuxtApp();
  const { timeZone } = useShopConfig();
  const { shippingMethods, refresh: loadMethods } = useShippingMethods();
  const { t } = useI18n();
  const schedule = shallowRef<ServiceSchedule | null>(null);
  const now = ref(new Date());

  /** Of a method, or before one is known. */
  function roomFor(methodId?: string): DeliveryTimeRoom | null {
    const {
      openings,
      describeOpening,
      opensAgain,
      isForAfterOpening,
      helperText,
      nextHelperText,
      isPreorder,
      needsDay,
      nextOpening,
      longestDescription,
    } = useDeliveryTime(now, undefined, schedule, methodId);
    if (!openings.value.length) return null;
    return {
      isForAfterOpening: isForAfterOpening.value,
      // of later days only the height counts, the same for each of them
      openings: (isPreorder.value
        ? openings.value.slice(0, 1)
        : openings.value
      ).map((opening) => ({
        value: String(opening.key),
        ...describeOpening(opening),
        // the first one's is the longest, and its room stays for each
        hint: nextHelperText.value ?? helperText.value,
      })),
      ...(isPreorder.value && {
        days: {
          hint: needsDay.value
            ? `${t("order.deliveryTime.day.nothingToday")} ${t("order.deliveryTime.day.chooseAnother")}`
            : t("order.deliveryTime.day.hint"),
          longest: longestDescription.value,
          openingDays: openings.value.map(({ key }) => openingDay(key)),
          preselected: nextOpening.value
            ? openingDay(nextOpening.value.key)
            : null,
        },
      }),
      opensAgain: opensAgain.value || isPreorder.value,
    };
  }

  onServerPrefetch(async () => {
    try {
      const [openingHours, holidays] = await Promise.all([
        loadShopData<OpeningHours>("/api/shop/opening-hours", false),
        loadShopData<readonly Holiday[]>("/api/shop/holidays", false),
        // the app asks for them as well: the same request
        shippingMethods.value ?? loadMethods({ dedupe: "defer" }),
      ]);
      schedule.value = { timeZone: timeZone.value, openingHours, holidays };
    } catch {
      return; // the browser asks again and says so
    }
    // only now: the state is in the page's payload
    nuxtApp.runWithContext(() => {
      const rooms: Record<string, DeliveryTimeRoom | null> = {
        [UNKNOWN]: roomFor(),
      };
      for (const { id } of shippingMethods.value ?? []) {
        const { leadTime, kitchenTime } = useShippingLeadTime(id);
        rooms[roomKey(leadTime.value, kitchenTime.value)] ??= roomFor(id);
      }
      useRooms().value = rooms;
    });
  });
}
