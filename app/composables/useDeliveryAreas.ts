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
  const { cart, messages, refresh: refreshCart } = useCartData();
  // the session's guest or customer: their address is known
  const customer = useState<Customer | null | undefined>("customer");
  const orderer = useState<Orderer | null | undefined>("checkout-orderer");
  /** The area of the delivery address, once `checkAddress` has asked. */
  const addressArea = useState<DeliveryArea | null>(
    "checkout-delivery-area",
    () => null,
  );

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

  const refusal = computed<DeliveryRefusal | null>(() =>
    inEffect.value
      ? (messages.value.find((message) => message.delivery)?.delivery ?? null)
      : null,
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

  /**
   * Asks for the area of an address the backend has just learnt and for
   * the cart with its fee. Never rejects: the cart decides about the order.
   */
  async function checkAddress(): Promise<void> {
    if (!inEffect.value) return;
    const [answer] = await Promise.allSettled([
      $fetch<{ area: DeliveryArea | null }>("/api/checkout/delivery-area"),
      refreshCart(),
    ]);
    addressArea.value =
      answer.status === "fulfilled" ? answer.value.area : null;
  }

  return {
    areas,
    inEffect,
    isDelivery,
    awaitsAddress,
    addressArea: computed(() => (orderer.value ? addressArea.value : null)),
    refusal,
    refusalText,
    checkAddress,
  };
}
