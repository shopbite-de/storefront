import { shopLocale } from "#shopbite-locale";
import type { Order } from "../../shared/domain";

/**
 * The day an order for a later day (#694) is wished for, "Samstag, 2.
 * Januar"; null on that day itself, by the shop's clock also on a page left
 * open over midnight, and for an order for the day it was placed on.
 */
export function useWishedDay(): (
  order: Pick<Order, "isForLaterDay" | "wishedTime">,
) => string | null {
  const { timeZone } = useShopConfig();
  const now = shallowRef(shopNow());
  followShopClock(() => {
    now.value = shopNow();
  }, 60_000);
  return ({ isForLaterDay, wishedTime }) => {
    if (!isForLaterDay || !wishedTime) return null;
    const today = restaurantNow(now.value, timeZone.value).date;
    return wishedTime.date === today
      ? null
      : longDay(wishedTime.date, shopLocale.language);
  };
}
