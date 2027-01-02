import type { ShopConfig } from "../../../shared/domain";
import { answerBackendData, shopConfigData } from "../../utils/shopData";

/** What only the server needs stays out of every page. */
const forPages = async (config: Promise<ShopConfig>): Promise<ShopConfig> => {
  const { tableMessages: _, ...rest } = await config;
  return rest;
};

/**
 * The restaurant's configuration (ShopConfig): whether it accepts orders, time zone, contact data.
 * Cached for server-side rendering; `?fresh=1` asks the backend (ADR 0001).
 */
export default defineEventHandler((event) =>
  answerBackendData(event, {
    name: shopConfigData.name,
    cached: () => forPages(shopConfigData.cached()),
    fresh: () => forPages(shopConfigData.fresh()),
  }),
);
