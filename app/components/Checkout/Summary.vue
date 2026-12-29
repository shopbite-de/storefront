<script setup lang="ts">
import { shopLocale } from "#shopbite-locale";
import type { CartMessage, CheckoutSelection } from "../../../shared/domain";
import QuickView from "~/components/Cart/QuickView.vue";
import { useIntervalFn } from "@vueuse/core";

// `leave`: the last dish went away, and the checkout with the focus in it
const emit = defineEmits<{ leave: [] }>();

const { t } = useI18n();

const {
  selectedShippingMethod,
  selection,
  refreshSelection,
  followShown,
  confirmSelection,
  paymentReplacement,
  forgetPaymentReplacement,
} = useCheckoutMethods();
const {
  cart,
  total,
  isEmpty,
  isUnsure: isCartUnsure,
  refresh: refreshCart,
} = useCartData();
const { changes: cartChanges } = useCartChanges();
const changeText = useCartChangeText();
const { orderer, refresh: refreshOrderer } = useCheckoutOrderer();
// a login or an account registration in the checkout (ADR 0001, step 6)
const { isLoggedIn } = useCustomer();
const { acceptsOrders, refresh, checkAcceptsOrders } = useShopConfig();
const { trackOrder } = useTrackEvent();
const { placeOrder } = usePlaceOrder();
const { isLoading: isLoadingOpeningHours, hasFailed: hasOpeningHoursFailed } =
  useOpeningHoursData();
const {
  isShippingMethodBlocked,
  isPaymentMethodBlocked,
  ensureAvailableCheckoutMethods,
} = useCheckoutMethodGuard();
// a saved address, whatever component shows the shipping methods
useRulesFollower();

// The one-page checkout (#443): errors show in the form, next to the order
// button.
const { message: orderError } = useCheckoutOrderMessage();
const tellsChanges = computed(
  () => orderError.value?.title === t("order.summary.cartChanged.title"),
);
const answer = useTemplateRef<HTMLElement>("answer");
/**
 * Below the edge of the screen the guest would only see that nothing
 * happened. More than once: a card higher than the screen sticks to its top
 * and moves only when the column next to it ends.
 */
function showAnswer() {
  for (let scrolls = 0; scrolls < 20; scrolls++) {
    const before = window.scrollY;
    answer.value?.scrollIntoView({ block: "nearest", behavior: "instant" });
    if (window.scrollY === before) return;
  }
}
// by its title: the time that a message names goes on with the clock, and the
// guest may be elsewhere on the page by then
watch(
  () => orderError.value?.title,
  (title) => {
    // once it is painted: a message at a dish pushes the rows below it, and
    // together with the scrolling that counts as a larger layout shift
    if (title) requestAnimationFrame(() => requestAnimationFrame(showAnswer));
  },
  { flush: "post" },
);
/** The newest one about a blocked method. */
const blockedMessage = shallowRef<CheckoutOrderMessage | null>(null);

function reportError(message: CheckoutOrderMessage) {
  orderError.value = message;
}

function reportBlocked(title: string, description: string) {
  reportError({ title, description });
  blockedMessage.value = orderError.value;
}

/** Read out with that message: the cart does not say it once more. */
const changesTold = shallowRef<readonly CartMessage[]>([]);
function reportCartChanged(changes: readonly CartMessage[]) {
  // with the last dish gone the page says so in the empty checkout
  if (isEmpty.value) return;
  changesTold.value = [...changesTold.value, ...changes];
  reportError({
    title: t("order.summary.cartChanged.title"),
    description: [
      ...changes.map((change) => changeText(change)),
      t("order.summary.cartChanged.description"),
    ].join(" "),
  });
}

function reportChanged(
  what: "totalChanged" | "changeNotSaved" | "paymentReplaced" | "timeChanged",
) {
  reportError({
    title: t(`order.summary.${what}.title`),
    description: t(`order.summary.${what}.description`),
  });
}

/**
 * A change was not saved, or only the backend knew: shows what it has and
 * leaves the next press to the guest.
 */
function reportNotSaved() {
  reportChanged("changeNotSaved");
  // not waited for: the button is free, a press compares the total again
  refreshCart().catch(() => {});
}

function loadOrderer() {
  refreshOrderer().catch((error) => {
    console.error("[checkout][orderer]", error);
  });
}

// The switch that accepts orders stays live (?fresh=1); the lead times are
// loaded live once after hydration (useLiveShopData).
onMounted(() => {
  refresh();
  loadOrderer();
  if (!selection.value) {
    refreshSelection().catch((error) => {
      console.error("[checkout][selection]", error);
    });
  }
  ensureAvailableCheckoutMethods().catch((error) => {
    console.error("[checkout][ensureAvailableCheckoutMethods]", error);
  });
});

// a login or logout changes who orders and their methods
watch(isLoggedIn, () => {
  loadOrderer();
  refreshSelection().catch((error) => {
    console.error("[checkout][selection]", error);
  });
});

useIntervalFn(() => refresh(), 10_000);
followShopClock(() => {
  clock.value = shopNow();
}, 10_000);

const shippingMethodName = computed(
  () =>
    selectedShippingMethod.value?.name ||
    t("order.summary.fallbackShippingMethod"),
);

// the wished time with its service date, as the order carries it
const clock = ref(shopNow());
/** The opening the time is in, as the time field has it (#694). */
const selectedOpening = ref<number | null>(null);
const {
  wishedTimeFor,
  opensAgain,
  openings,
  openingOf,
  describeTime,
  earliestLeft,
  earliestDay,
  isPreorder,
  preorderDays,
  isKnown,
  daysAhead,
  dayOf,
  longestDescription,
} = useDeliveryTime(clock, selectedOpening);
const { shownFulfillment, isMethodKnown } = useShippingLeadTime();
// without days ahead the methods do not say that one needs a whole day
watch(isPreorder, (is) => {
  if (is) refreshNuxtData(SHIPPING_METHODS_KEY);
});

const REFUSALS = {
  holiday: "order.summary.timeOver.holiday",
  too_far: "order.summary.timeOver.tooFar",
  closed: "order.summary.timeOver.closed",
} as const;
/** Why the server refused the time, while the message says so. */
const refusedFor = ref<keyof typeof REFUSALS | null>(null);

/**
 * The time field, with the same clock, asks for the new time or moves on to
 * the earliest one: the message names that and stays until the guest
 * chooses or orders, or until the time is possible again.
 */
function reportTimeOver(
  isStillOffered: boolean,
  reason: keyof typeof REFUSALS | null = null,
) {
  refusedFor.value = reason;
  reportError({
    title: t("order.summary.timeOver.title"),
    description: isStillOffered
      ? t("order.summary.timeOver.description")
      : overWords.value,
  });
  judgeRefusal();
}

/**
 * The server knows more than this page (a holiday entered meanwhile, #694):
 * the time field gets what is possible now, the message says the reason.
 */
async function reportTimeRefused(reason: unknown) {
  await refreshShopData().catch(() => {});
  clock.value = shopNow();
  reportTimeOver(
    false,
    typeof reason === "string" && Object.hasOwn(REFUSALS, reason)
      ? (reason as keyof typeof REFUSALS)
      : null,
  );
}

/** The moment of a press that is refused for the cart. */
const refusedAt = ref(shopNow());
const { openings: openingsThen } = useDeliveryTime(refusedAt);
/** The time field filled the time in, nobody chose it. */
const isTimePreselected = ref(false);

/**
 * The cart is another one, and the time may have moved on as well: the field
 * then goes on with the clock at once, so that the next press is not refused
 * for the time (#660, #687). Not when the guest chose the time and its
 * opening is left: the answer says nothing of the time, so it stays, and the
 * next press orders it or says that it is over.
 */
function refuseForCart(report: () => void) {
  refusedAt.value = shopNow();
  const opening = openingOf(selectedDeliveryTime.value)?.key;
  const isOver =
    opening !== undefined &&
    !openingsThen.value.some(({ key }) => key === opening);
  if (isOver || isTimePreselected.value) clock.value = refusedAt.value;
  // nothing to order again for today; the dishes tell of their change
  if (!openingsThen.value.length && !isEmpty.value) reportTimeOver(false);
  else report();
}

/** Counts what the guest chooses in the time field. */
let timesChosen = 0;

function onTimeChosen() {
  timesChosen++;
  forgetTimeOver();
}

/** The time of the last press. */
const pressedTime = ref("");
/** Its opening: which day it was for (#694). */
const pressedOpening = ref<number | null>(null);
const isPressForLaterDay = ref(false);
const isPressWithDaysAhead = ref(false);
/** Its shipping method, or the one the order went out with. */
const pressedMethod = ref<string | null>(null);
/** It was for a later day, and the shop takes orders for today only by now. */
const isDayLost = computed(
  () =>
    !isPreorder.value &&
    isPressForLaterDay.value &&
    pressedOpening.value !== null &&
    daysAhead(pressedOpening.value) !== 0,
);
/** The time field says that what is chosen now is for today. */
const isOnlyToday = ref(false);

/** Why the time of the last press is not possible any more, and what is. */
const overWords = computed(() => {
  // a request failed: this page cannot say what is left
  if (isPressWithDaysAhead.value && !isKnown.value) {
    return t(
      refusedFor.value
        ? REFUSALS[refusedFor.value]
        : "order.summary.timeOver.description",
    );
  }
  if (isDayLost.value) {
    return earliestLeft.value
      ? t("order.summary.timeOver.onlyToday", { time: earliestLeft.value })
      : t("order.summary.timeOver.onlyTodayNoneLeft");
  }
  if (
    isPressForLaterDay.value &&
    pressedOpening.value !== null &&
    !openings.value.length
  ) {
    return t("order.summary.timeOver.dayGone", {
      day: dayOf(pressedOpening.value),
    });
  }
  if (refusedFor.value && openings.value.length) {
    return t(REFUSALS[refusedFor.value]);
  }
  if (
    isPreorder.value &&
    pressedOpening.value !== null &&
    daysAhead(pressedOpening.value) > preorderDays.value
  ) {
    return t(REFUSALS.too_far);
  }
  return earliestLeft.value && earliestDay.value
    ? t("order.summary.timeOver.earliestOn", {
        day: earliestDay.value,
        time: earliestLeft.value,
      })
    : earliestLeft.value
      ? t("order.summary.timeOver.earliest", { time: earliestLeft.value })
      : t("order.summary.timeOver.noneLeft");
});

const isTimeOverTold = () =>
  orderError.value?.title === t("order.summary.timeOver.title");

// the message stays while the clock goes on: the time it names goes with it
watch(overWords, (description) => {
  if (isTimeOverTold()) {
    orderError.value = { ...orderError.value!, description };
  }
});

function forgetTimeOver() {
  if (
    isTimeOverTold() ||
    orderError.value?.title === t("order.summary.timeChanged.title")
  ) {
    orderError.value = null;
  }
}

// on a day with several openings the guest reads right above the button for
// which one the order is; its room is kept while the hours load
const room = useDeliveryTimeRoom();
const showsChosenTime = computed(() =>
  isLoadingOpeningHours.value
    ? room.value?.opensAgain === true
    : (opensAgain.value || isPreorder.value || isOnlyToday.value) &&
      openings.value.length > 0,
);
const chosenTime = computed(() => {
  const time = selectedDeliveryTime.value;
  const opening = isValidTime.value ? describeTime(time) : null;
  return opening
    ? t(`order.fulfillment.${shownFulfillment.value}.chosenTime`, {
        opening,
        time,
      })
    : t("order.summary.noTimeChosen");
});
/** The longest it may become with another day (#694). */
const longestChosenTime = computed(() => {
  const opening = longestDescription.value || room.value?.days?.longest;
  return opening
    ? t(`order.fulfillment.${shownFulfillment.value}.chosenTime`, {
        opening,
        time: "00:00",
      })
    : "";
});

/**
 * The shipping or payment method may have become unavailable since the
 * cart was last loaded (availability rules, order value, address).
 * Re-check and switch before creating the order instead of failing with
 * an invalid cart. Reports problems to the customer itself.
 * See issues #240 and #276.
 */
async function hasAvailableCheckoutMethods(): Promise<boolean> {
  const write = newestWrite();
  try {
    // a method whose save got no answer may be another one than shown
    if (!(await confirmSelection())) {
      reportNotSaved();
      return false;
    }
    if (await ensureAvailableCheckoutMethods()) {
      // a method chosen or switched meanwhile: the caller checks again
      if (write !== newestWrite()) return true;
      // the cart just loaded is the one ordered: its methods are shown
      if (await confirmSelection(cart.value)) return true;
      if (write !== newestWrite()) return true;
      reportNotSaved();
      return false;
    }
    if (isShippingMethodBlocked.value) {
      const method = shippingMethodName.value;
      reportBlocked(
        t("order.summary.shippingBlocked.title", { method }),
        t("order.summary.shippingBlocked.description", { method }),
      );
      return false;
    }
    // the shipping method is fine here: the payment method is not
    reportBlocked(
      t("order.summary.noPaymentMethod.title"),
      t("order.summary.noPaymentMethod.description"),
    );
  } catch (error) {
    console.error("[checkout][ensureAvailableCheckoutMethods]", error);
    reportError({
      title: t("order.summary.checkFailed.title"),
      description: t("order.summary.checkFailed.description"),
    });
  }
  return false;
}

/**
 * Whether the restaurant accepts orders as the backend has it now
 * (uncached): the page may still show the value of the server render. The
 * ShopBite plugin refuses a paused order as well; asking first gives the
 * guest a clear message instead of a failed order.
 */
async function isCheckoutStillEnabled(): Promise<boolean> {
  const enabled = await checkAcceptsOrders();
  if (enabled) return true;
  reportError({
    title: t("order.summary.notPossible"),
    description: t(
      enabled === false
        ? "order.summary.notAccepting"
        : "order.summary.acceptingUnknown",
    ),
  });
  return false;
}

/** How often the cart is checked again because the guest changes it. */
const MAX_CHECKS = 5;

/** Whether the page now shows other methods than `agreed` (null: unknown). */
const showsOtherMethods = (agreed: CheckoutSelection) =>
  (["shippingMethodId", "paymentMethodId"] as const).some(
    (field) =>
      agreed[field] &&
      selection.value?.[field] &&
      agreed[field] !== selection.value[field],
  );

/**
 * Orders only at the total and by the methods the page showed at the press
 * (#598, #606): what loads with others is shown first, the next press
 * orders it. Only a method the guest picks meanwhile on this page counts as
 * shown too; one the guard took since the press instead of a blocked one is
 * told and left to the next press. The order
 * carries both, so the server refuses a change after this check. The cart
 * compared is the one ordered: a write sent before or during the check (a
 * method, a quantity, a voucher, from anywhere on the page) is waited for
 * and checked again, and one sent after the comparison queues behind the
 * order. A change that could not be saved while the guest waits ends the
 * attempt: it would order something else than the guest meant. So nothing
 * is awaited between the last look at the queue and `placeOrder`.
 */
async function handleCreateOrder() {
  // before anything here loads the cart: what the guest agreed to pay
  const shownTotal = total.value;
  const shownDishes = shownLines(cart.value?.lines ?? []);
  const shownTime = selectedDeliveryTime.value;
  const shownOpening = openingOf(shownTime)?.key;
  pressedTime.value = shownTime;
  pressedOpening.value = shownOpening ?? null;
  isPressForLaterDay.value =
    isPreorder.value &&
    shownOpening !== undefined &&
    daysAhead(shownOpening) > 0;
  isPressWithDaysAhead.value = isPreorder.value;
  pressedMethod.value = selection.value?.shippingMethodId ?? null;
  refusedFor.value = null;
  wasImpossible.value = null;
  const chosenBefore = timesChosen;
  /** The same time in another opening is another day's. */
  const isInShownOpening = () =>
    shownOpening !== undefined &&
    openingOf(shownTime, shownOpening)?.key === shownOpening &&
    // shown as today by a device whose clock is a day ahead (#694)
    (!isPreorder.value ||
      isPressForLaterDay.value ||
      daysAhead(shownOpening) <= 0);
  const shownMethods = followShown();
  const shownReplacement = paymentReplacement.value?.pick;
  const failedBefore = failedWrites();
  const shownChanges = cartChanges.value;
  /** By the shop since the press, also when the total is still the same. */
  const newChanges = () =>
    cartChanges.value.filter(
      (change) => !shownChanges.some((shown) => isSameChange(shown, change)),
    );
  isPlacingOrder.value = true;
  orderError.value = null;
  try {
    if (!(await isCheckoutStillEnabled())) return;
    let checked: Promise<unknown> | undefined;
    for (let checks = 0; checked !== newestWrite(); checks++) {
      if (checks === MAX_CHECKS) {
        reportError({
          title: t("order.summary.checkFailed.title"),
          description: t("order.summary.checkFailed.description"),
        });
        return;
      }
      checked = newestWrite();
      await checked;
      if (failedWrites() !== failedBefore) {
        reportNotSaved();
        return;
      }
      if (!(await hasAvailableCheckoutMethods())) return;
    }
    if (newChanges().length) {
      refuseForCart(() => reportCartChanged(newChanges()));
      return;
    }
    // An empty cart was ordered elsewhere: the backend names that order.
    if (!isEmpty.value) {
      if (showsOtherMethods(shownMethods())) {
        reportNotSaved();
        return;
      }
      // by the guard since the press: the guest has not seen it yet
      if (
        paymentReplacement.value &&
        paymentReplacement.value.pick !== shownReplacement
      ) {
        reportChanged("paymentReplaced");
        return;
      }
      if (!isSameMoney(total.value, shownTotal)) {
        refuseForCart(() => reportChanged("totalChanged"));
        return;
      }
      // who changed it is not certain (e.g. another tab): only that it did
      if (!isSameLines(shownLines(cart.value?.lines ?? []), shownDishes)) {
        refuseForCart(() => reportCartChanged([]));
        return;
      }
    }

    // the guest wants another time than the one pressed for
    if (
      timesChosen !== chosenBefore &&
      (selectedDeliveryTime.value !== shownTime ||
        // the same time on another day
        (isPreorder.value && selectedOpening.value !== shownOpening))
    ) {
      return reportChanged("timeChanged");
    }
    clock.value = shopNow();
    // the time shown is ordered as long as it holds, also when the field's
    // preselection has moved on; over since then: asked for again (#653)
    const wishedTime = isInShownOpening()
      ? wishedTimeFor(shownTime, shownOpening)
      : null;
    if (!wishedTime) return reportTimeOver(false);

    // the guest may have picked another one since the press
    pressedMethod.value = selection.value?.shippingMethodId ?? null;
    const placed = await placeOrder({
      wishedTime,
      shown: {
        total: shownTotal,
        lines: shownDishes.length > MAX_SHOWN_LINES ? null : shownDishes,
        ...shownMethods(),
      },
    });
    trackOrder(placed.order);
    forgetTime();
    forgetPaymentReplacement();

    // the order emptied the cart, also before a payment elsewhere
    await refreshCart().catch(() => {});
    if (placed.redirectUrl) {
      await navigateTo(placed.redirectUrl, { external: true });
      return;
    }
    if (placed.paymentFailed) {
      await navigateTo({
        name: "bestellung-id-fehler",
        params: { id: placed.order.id },
      });
      return;
    }

    navigateTo({
      name: "bestellung-id-erfolg",
      params: { id: placed.order.id },
    });
  } catch (error) {
    console.error("[checkout][createOrder]", error);
    const code = domainErrorCode(error);
    if (code === "order_not_as_shown") {
      // shown before the message: a new total or method takes it back
      await Promise.allSettled([refreshSelection(), refreshCart()]);
      if (newChanges().length) {
        refuseForCart(() => reportCartChanged(newChanges()));
        return;
      }
      const { differs } = domainErrorDetails(error);
      const isOnly = (...fields: string[]) =>
        Array.isArray(differs) &&
        differs.every((field) => fields.includes(field));
      if (isOnly("lines")) refuseForCart(() => reportCartChanged([]));
      else if (isOnly("total", "lines")) {
        refuseForCart(() => reportChanged("totalChanged"));
      } else reportChanged("changeNotSaved");
      return;
    }
    if (code === "outside_ordering_window") {
      if (isPreorder.value) {
        return await reportTimeRefused(domainErrorDetails(error).reason);
      }
      clock.value = shopNow();
      // refused though this page's clock and hours allow it: no time to name
      return reportTimeOver(isInShownOpening());
    }
    // paused after this page asked
    if (code === "ordering_closed" && isPreorder.value) {
      refresh();
      return reportError({
        title: t("order.summary.notPossible"),
        description: t("order.summary.notAccepting"),
      });
    }
    const placedId = domainErrorDetails(error).orderId;
    if (code === "order_already_placed") forgetTime();
    reportError(
      code === "order_already_placed" && typeof placedId === "string"
        ? {
            title: t("order.summary.alreadyPlaced.title"),
            description: t("order.summary.alreadyPlaced.description"),
            link: {
              to: { name: "bestellung-id", params: { id: placedId } },
              label: t("order.summary.alreadyPlaced.link"),
            },
          }
        : code === "order_status_unknown"
          ? {
              title: t("order.summary.statusUnknown.title"),
              description: t("order.summary.statusUnknown.description"),
            }
          : {
              title: t("order.summary.failed.title"),
              description: t("order.summary.failed.description"),
            },
    );
    // an empty cart would replace this page with the empty state: keep it
    // for the order already placed. Not waited for: the button is free, a
    // press compares the cart again
    if (code !== "order_already_placed") refreshCart().catch(() => {});
  } finally {
    isPlacingOrder.value = false;
  }
}

// the guest has picked again and that is saved. Not on a new total: the cart
// that the message itself loads would take it back
watch(
  [
    () => selection.value?.shippingMethodId,
    () => selection.value?.paymentMethodId,
  ],
  () => {
    if (orderError.value?.title === t("order.summary.changeNotSaved.title")) {
      orderError.value = null;
    }
  },
  { flush: "sync" },
);

// "total changed", "cart changed" and "payment replaced" are about the total
// and the methods they were said for (sync: before the message that a change leads to)
watch(
  [
    () => total.value?.amountMinor,
    () => selection.value?.shippingMethodId,
    () => selection.value?.paymentMethodId,
  ],
  () => {
    const title = orderError.value?.title;
    if (
      title === t("order.summary.totalChanged.title") ||
      tellsChanges.value ||
      title === t("order.summary.paymentReplaced.title")
    ) {
      orderError.value = null;
    }
  },
  { flush: "sync" },
);

const customerDataAvailable = computed<boolean>(() => !!orderer.value);

// Only the newest cart keeps the order button blocked: when it could not be
// loaded, e.g. after a corrected address, the press loads it and decides.
const isShippingRuledOut = computed(
  () => isShippingMethodBlocked.value && !isCartUnsure.value,
);
const isPaymentRuledOut = computed(
  () => isPaymentMethodBlocked.value && !isCartUnsure.value,
);

// what the last press said about a blocked method is over with it
watch([isShippingMethodBlocked, isPaymentMethodBlocked], (blocked) => {
  if (orderError.value === blockedMessage.value && !blocked.includes(true)) {
    orderError.value = null;
  }
});

const shippingAndPaymentSet = computed(
  () =>
    !!selection.value?.paymentMethodId && !!selection.value?.shippingMethodId,
);

const isValidToProceed = computed(
  () =>
    customerDataAvailable.value &&
    acceptsOrders.value &&
    isValidTime.value &&
    shippingAndPaymentSet.value &&
    !isShippingRuledOut.value &&
    !isPaymentRuledOut.value,
);

const isPlacingOrder = ref(false);
const selectedDeliveryTime = ref("");
// DeliveryTimeSelect reports `false` during its setup (no time selected before
// the business hours load in the browser). Starting with `true` rendered the
// order button differently on the server and at hydration (#339).
const isValidTime = ref(false);

/**
 * This page found the refused time impossible, too (#698); null until it
 * knows. A request that fails later, or another shipping method, says nothing
 * about the refusal.
 */
const wasImpossible = ref<boolean | null>(null);
const canJudge = computed(
  () =>
    isPressWithDaysAhead.value &&
    isKnown.value &&
    isMethodKnown.value &&
    selection.value?.shippingMethodId === pressedMethod.value,
);
function judgeRefusal() {
  if (!canJudge.value || wasImpossible.value !== null || !isTimeOverTold()) {
    return;
  }
  wasImpossible.value =
    pressedOpening.value === null ||
    // without days ahead it finds the time in another opening, too
    openingOf(pressedTime.value, pressedOpening.value)?.key !==
      pressedOpening.value;
}
watch(canJudge, judgeRefusal);

/** The time field has the time of the last press, and it is possible. */
const isPressedPossible = computed(
  () =>
    isKnown.value &&
    isValidTime.value &&
    pressedOpening.value !== null &&
    selectedOpening.value === pressedOpening.value &&
    selectedDeliveryTime.value === pressedTime.value,
);
watch(isPressedPossible, (isPossible) => {
  if (isPossible && wasImpossible.value) forgetTimeOver();
});

const checkoutSections = [
  { id: "versand", number: 1, title: "order.shared.deliveryOrPickup" },
  { id: "zeit", number: 2, title: "order.summary.sections.time" },
  { id: "angaben", number: 3, title: "order.summary.sections.details" },
  { id: "bezahlung", number: 4, title: "order.shared.payment" },
] as const;

const checkoutButtonLabel = computed<string>(() => {
  if (!customerDataAvailable.value) {
    return t("order.summary.button.saveDetailsFirst");
  }

  // app.vue loads business hours and holidays after hydration. Until then (or
  // when that fails) an invalid time says nothing about the shop being closed
  // (#349, #355).
  if (isLoadingOpeningHours.value) {
    return t("order.summary.button.loadingHours");
  }

  if (hasOpeningHoursFailed.value) {
    return t("order.shared.hoursFailed");
  }

  // closed only when no opening of today is left: until then the time is
  // missing or not possible (#692)
  if (!isValidTime.value && !openings.value.length) {
    return t("order.summary.button.closed");
  }

  // before the time: another one would not help
  if (!acceptsOrders.value) {
    return t("order.summary.button.notAccepting");
  }

  if (!isValidTime.value) {
    return t(
      isPreorder.value && selectedOpening.value === null
        ? "order.summary.button.chooseDay"
        : "order.summary.button.chooseTime",
    );
  }

  if (isShippingRuledOut.value) {
    return t("order.summary.button.shippingBlocked", {
      method: shippingMethodName.value,
    });
  }

  if (isPaymentRuledOut.value) {
    return t("order.summary.button.noPaymentMethod");
  }

  return t("order.summary.button.placeOrder");
});
</script>

<template>
  <div
    class="grid grid-cols-1 gap-8 font-body text-sb-ink lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-12"
  >
    <div class="flex min-w-0 flex-col gap-4">
      <section
        v-for="section in checkoutSections"
        :key="section.id"
        :aria-labelledby="`kasse-${section.id}`"
        class="rounded-sb-card border border-sb-line bg-sb-surface p-5 sm:p-7"
      >
        <h2
          :id="`kasse-${section.id}`"
          class="mb-4 flex items-baseline gap-3 font-display text-2xl leading-tight sm:text-[28px]"
        >
          <span class="text-sb-accent">{{ section.number }}</span>
          {{ $t(section.title) }}
        </h2>
        <template v-if="section.id === 'versand'">
          <CheckoutPaymentAndDelivery part="shipping" />
          <p
            v-if="isShippingRuledOut && customerDataAvailable"
            role="alert"
            class="mt-3 flex gap-3 rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
          >
            <span class="font-bold text-sb-danger" aria-hidden="true">!</span>
            <span>{{
              $t("order.summary.shippingBlocked.alert", {
                method: shippingMethodName,
              })
            }}</span>
          </p>
          <p
            v-else-if="isShippingRuledOut"
            class="mt-3 text-sm text-sb-ink-muted"
          >
            {{
              $t("order.summary.shippingBlocked.hint", {
                method: shippingMethodName,
              })
            }}
          </p>
        </template>
        <CheckoutDeliveryTimeSelect
          v-else-if="section.id === 'zeit'"
          v-model:valid="isValidTime"
          v-model="selectedDeliveryTime"
          :clock="clock"
          @update:opening="selectedOpening = $event"
          @update:only-today="isOnlyToday = $event"
          @choose="onTimeChosen"
          @preselect="isTimePreselected = $event"
        />
        <template v-else-if="section.id === 'angaben'">
          <UserDetail v-if="customerDataAvailable" :with-edit-button="true" />
          <CheckoutLoginOrRegister v-else />
        </template>
        <CheckoutPaymentAndDelivery
          v-else-if="section.id === 'bezahlung'"
          part="payment"
        />
      </section>
    </div>
    <section
      class="relative flex h-max flex-col gap-4 rounded-sb-card border border-sb-line bg-sb-surface p-6 lg:sticky lg:top-24"
      aria-labelledby="kasse-bestellung"
    >
      <h2 id="kasse-bestellung" class="font-display text-[28px] leading-none">
        {{ $t("order.shared.yourOrder") }}
      </h2>
      <CartChanges :waits="isPlacingOrder" :except="changesTold" />
      <QuickView
        :with-upsell="true"
        :with-changes="false"
        @leave="emit('leave')"
      />
      <CheckoutVoucherInput />
      <CheckoutPaymentShown announce />
      <p
        v-if="showsChosenTime"
        id="kasse-gewaehlte-zeit"
        :class="[
          'text-center font-semibold',
          longestChosenTime && 'grid *:col-start-1 *:row-start-1',
        ]"
      >
        <span :class="{ invisible: isLoadingOpeningHours }">{{
          chosenTime
        }}</span>
        <span v-if="longestChosenTime" aria-hidden="true" class="invisible">{{
          longestChosenTime
        }}</span>
      </p>
      <SbButton
        block
        wrap
        size="lg"
        class="min-h-14"
        :aria-describedby="showsChosenTime ? 'kasse-gewaehlte-zeit' : undefined"
        :disabled="!isValidToProceed"
        :loading="
          isPlacingOrder || (customerDataAvailable && isLoadingOpeningHours)
        "
        @click="handleCreateOrder"
      >
        {{
          isValidToProceed
            ? $t("order.summary.button.placeOrder")
            : checkoutButtonLabel
        }}
      </SbButton>
      <i18n-t
        keypath="order.summary.legal.text"
        tag="p"
        class="text-sm text-sb-ink-muted"
      >
        <template #terms>
          <NuxtLink
            :to="shopLocale.contentPaths.terms"
            class="font-semibold text-sb-primary-ink underline"
            >{{ $t("order.summary.legal.terms") }}</NuxtLink
          >
        </template>
        <template #privacy>
          <NuxtLink
            :to="shopLocale.contentPaths.privacy"
            class="font-semibold text-sb-primary-ink underline"
            >{{ $t("order.summary.legal.privacy") }}</NuxtLink
          >
        </template>
      </i18n-t>
      <!-- lies over the top of the footer instead of pushing it down: the
           page does not move, however late the answer comes (#660) -->
      <div
        ref="answer"
        class="checkout-answer absolute inset-x-0 top-full z-10 mt-2 scroll-my-24 rounded-sb-control bg-sb-surface"
      >
        <CheckoutOrderMessage />
      </div>
    </section>
  </div>
</template>

<style>
/* A guest who goes on to the footer's links with the keyboard sees them. */
main:has(.checkout-answer) ~ footer:focus-within {
  position: relative;
  z-index: 20;
}
</style>
