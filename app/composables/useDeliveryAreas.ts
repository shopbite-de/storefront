import type {
  Customer,
  DeliveryArea,
  DeliveryRefusal,
  Orderer,
  ShippingMethod,
  ShopConfig,
} from "../../shared/domain";
import { SHIPPING_METHODS_KEY } from "./useShippingMethods";
import { SHOP_CONFIG_KEY } from "./useShopConfig";

/** The area is only information: a slow answer is not worth a wait. */
const AREA_TIMEOUT_MS = 2500;

// one address in the browser
const order = answerOrder();

/**
 * Delivery areas in cart and checkout, from what the page has loaded
 * anyway: the areas come with the shop's configuration (only while they
 * are in effect: the backend's switch and the storefront's), whether the
 * cart can be delivered and at which fee with the cart. Without areas
 * nothing of this shows and `checkAddress` asks nothing.
 */
export function useDeliveryAreas() {
  const { t } = useI18n();
  const { getFormattedMoney } = useCommercePrice();
  const { data: shop } = useNuxtData<ShopConfig | null>(SHOP_CONFIG_KEY);
  const { data: methods } = useNuxtData<readonly ShippingMethod[] | null>(
    SHIPPING_METHODS_KEY,
  );
  const {
    cart,
    messages,
    isLoading: isCartLoading,
    refresh: refreshCart,
  } = useCartData();
  // the session's guest or customer: their address is known
  const customer = useState<Customer | null | undefined>("customer");
  const orderer = useState<Orderer | null | undefined>("checkout-orderer");
  /** The area of the delivery address, once `checkAddress` has asked. */
  const addressArea = useState<DeliveryArea | null>(
    "checkout-delivery-area",
    () => null,
  );

  /** Whether the area is being asked for. */
  const areaPending = useState("checkout-delivery-area-pending", () => false);

  const areas = computed(() => shop.value?.deliveryAreas ?? []);
  const inEffect = computed(() => areas.value.length > 0);
  const isDelivery = computed(
    () =>
      inEffect.value &&
      shippingLeadTime(methods.value, cart.value?.shippingMethodId)
        .fulfillment === "delivery",
  );
  /** The cart is to be delivered, nobody knows where to yet. */
  const awaitsAddress = computed(
    () => isDelivery.value && !customer.value && !orderer.value,
  );

  /**
   * Whether the cart is priced for the address of who orders now: the
   * orderer's, or in the menu, where no orderer is loaded, the customer's.
   * The cart names its address itself, so one from before a login, a
   * logout or a changed address, late or never reloaded, does not match.
   */
  const isForCurrentAddress = computed(() => {
    const to = cart.value?.deliveredTo;
    if (!to) return false;
    if (!orderer.value) return to.customerId === customer.value?.id;
    const { customer: who, deliveryAddress } = orderer.value;
    return (
      to.customerId === who.id &&
      to.postalCode === deliveryAddress.postalCode &&
      to.city === deliveryAddress.city
    );
  });

  const refusal = computed<DeliveryRefusal | null>(() =>
    inEffect.value && isForCurrentAddress.value
      ? (messages.value.find((message) => message.delivery)?.delivery ?? null)
      : null,
  );
  /** The cart's delivery costs are the fee of the address's area. */
  const feeKnown = computed(
    () =>
      isForCurrentAddress.value && (!refusal.value || !!refusal.value.minimum),
  );
  /** A delivery whose fee is not known to be the address's. */
  const feeUnknown = computed(() => isDelivery.value && !feeKnown.value);
  /** Nothing to say about the address yet. */
  const isChecking = computed(
    () =>
      isDelivery.value &&
      !!orderer.value &&
      (isForCurrentAddress.value
        ? areaPending.value && !refusal.value
        : isCartLoading.value),
  );
  /** Why the cart cannot be delivered, in the guest's words. */
  const refusalText = computed(() => {
    if (!refusal.value) return null;
    const { postalCode, city, minimum } = refusal.value;
    return minimum
      ? {
          title: t("order.deliveryAreas.missing", {
            amount: getFormattedMoney(minimum.missing),
          }),
          description: t("order.deliveryAreas.minimum", {
            area: minimum.areaName,
            amount: getFormattedMoney(minimum.value),
          }),
        }
      : {
          title: t("order.deliveryAreas.outside", {
            place: `${postalCode} ${city}`.trim(),
          }),
          description: null,
        };
  });

  async function askArea(): Promise<void> {
    // an answer about the address before counts no more
    order.outdate();
    const counts = order.ask();
    addressArea.value = null;
    areaPending.value = true;
    const answer = await $fetch<{ area: DeliveryArea | null }>(
      "/api/checkout/delivery-area",
      { retry: 0, timeout: AREA_TIMEOUT_MS },
    ).catch(() => null);
    if (!counts()) return;
    addressArea.value = answer?.area ?? null;
    areaPending.value = false;
  }

  /**
   * Asks for the area of the address the page shows now and, when the
   * address has just `changed`, for the cart with its fee. Never rejects:
   * the cart decides about the order.
   */
  async function checkAddress({ changed = false } = {}): Promise<void> {
    if (!inEffect.value) return;
    await Promise.all([
      askArea(),
      changed ? refreshCart().catch(() => {}) : undefined,
    ]);
  }

  return {
    areas,
    inEffect,
    isDelivery,
    awaitsAddress,
    feeUnknown,
    isChecking,
    addressArea: computed(() => (orderer.value ? addressArea.value : null)),
    refusal,
    refusalText,
    checkAddress,
  };
}
