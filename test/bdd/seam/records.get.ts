/**
 * GET /api/_test/mails: what the memory backend would have e-mailed in the
 * current scenario; GET /api/_test/orders: the orders it took (number and
 * e-mail); GET /api/_test/held: how many payment methods it holds now
 * (`holdsPaymentMethod`); GET /api/_test/reservations: the requests for a
 * table it took. Test seam only (`modules/test-seams.ts`).
 */
import { createError, defineEventHandler, getRequestURL } from "h3";
import { useRuntimeConfig } from "nitropack/runtime";
import {
  heldPaymentMethods,
  outbox,
  placedOrders,
  tableRequests,
} from "./state";

export default defineEventHandler((event) => {
  if (useRuntimeConfig(event).shopBite.backend !== "memory") {
    throw createError({ statusCode: 404 });
  }
  const { pathname } = getRequestURL(event);
  if (pathname.endsWith("/held")) return { held: heldPaymentMethods() };
  if (pathname.endsWith("/reservations")) return { requests: tableRequests() };
  return pathname.endsWith("/orders")
    ? { orders: placedOrders }
    : { mails: outbox };
});
