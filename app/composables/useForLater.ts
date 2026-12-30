import type { Order, ShippingMethod } from "../../shared/domain";
import { SHIPPING_METHODS_KEY } from "./useShippingMethods";

/**
 * Whether the kitchen need not start yet with an order (#653), for the pages
 * that do not follow its state themselves (`useOrderStatus`): the account's
 * list and the facts of an order. By the shop's clock, so it ends on an open
 * page too. It loads nothing: every page has the shipping methods and hours.
 */
export function useForLater(): (order: Order) => boolean {
  const { timeZone } = useShopConfig();
  const { schedule } = useServiceSchedule();
  const { data: methods } =
    useNuxtData<readonly ShippingMethod[]>(SHIPPING_METHODS_KEY);
  const now = shallowRef(shopNow());
  // "in progress" once said stays said, as on the order's own page
  const started = new Set<string>();
  watch([shopTimeMoved, methods], () => started.clear(), { flush: "sync" });
  followShopClock(() => {
    now.value = shopNow();
  }, 60_000);
  return (order) => {
    const minutes = minutesUntilKitchen(
      order,
      shippingLeadTime(methods.value, order.shippingMethod.id).minutes,
      timeZone.value,
      now.value,
      schedule.value,
    );
    if (!minutes && order.status === "in_progress") started.add(order.id);
    return minutes > 0 && !started.has(order.id);
  };
}
