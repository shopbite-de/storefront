import type { ShopConfig } from "../../shared/domain";
import { shopContact, type SiteContact } from "../utils/shopContact";
import { SHOP_CONFIG_KEY } from "./useShopConfig";

/** Per app: the contact data the server rendered the page with. */
const rendered = new WeakMap<object, SiteContact>();

/**
 * Address, telephone and Google Business Profile link of the shop (#298),
 * wherever a page shows them; `shopContact()` decides where they come from.
 *
 * It reads the shop configuration that app.vue and error.vue load
 * (`useShopConfig`) and never asks for it itself: a component that mounts
 * during the browser's live load would cut that off. When the live load
 * fails, the last good values stay.
 *
 * A component may hydrate after the live load (the footer, once it scrolls
 * into view): until it is mounted it shows what the server rendered.
 */
export function useShopContact() {
  const { site } = useRuntimeConfig().public;
  const nuxtApp = useNuxtApp();
  const { data: config } = useNuxtData<ShopConfig | null>(SHOP_CONFIG_KEY);
  const current = computed(() => shopContact(site, config.value));

  // the header is part of every page and hydrates with it
  if (import.meta.client && nuxtApp.isHydrating && !rendered.has(nuxtApp)) {
    rendered.set(nuxtApp, current.value);
  }
  const mounted = ref(false);
  onMounted(() => {
    mounted.value = true;
  });

  return computed(
    () => (!mounted.value && rendered.get(nuxtApp)) || current.value,
  );
}
