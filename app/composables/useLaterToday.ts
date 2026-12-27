import type { ShopConfigAnswer } from "../utils/shopConfigAnswer";
import { SHOP_CONFIG_KEY } from "./useShopConfig";

/**
 * Whether guests can order for a later opening of the same day (#653, in
 * preview): the server says so with the shop's configuration, which every
 * page has loaded. `false` until then.
 */
export function useLaterToday(): ComputedRef<boolean> {
  const { data } = useNuxtData<ShopConfigAnswer>(SHOP_CONFIG_KEY);
  return computed(() => data.value?.laterToday === true);
}
