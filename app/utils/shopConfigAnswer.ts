import type { ShopConfig } from "../../shared/domain";

/**
 * What `GET /api/shop/config` answers. `laterToday` is there only while
 * guests can order for a later opening of the same day (#653, in preview).
 */
export type ShopConfigAnswer = ShopConfig & Readonly<{ laterToday?: true }>;
