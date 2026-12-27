import type { ShopConfigAnswer } from "../../../app/utils/shopConfigAnswer";
import { isFeatureOn } from "../../utils/previewFeature";
import { answerBackendData, shopConfigData } from "../../utils/shopData";

/**
 * The restaurant's configuration (ShopConfig): whether it accepts orders, time zone, contact data.
 * Cached for server-side rendering; `?fresh=1` asks the backend (ADR 0001).
 * While orders for a later opening of the day are on (#653, in preview) the
 * answer carries the mark `laterToday`; it is not part of the cached value.
 */
export default defineEventHandler(async (event): Promise<ShopConfigAnswer> => {
  const config = await answerBackendData(event, shopConfigData);
  return isFeatureOn("laterToday", useRuntimeConfig())
    ? { ...config, laterToday: true }
    : config;
});
