/**
 * PATCH /api/_test/orders: the restaurant sets the status of an order it
 * took (`{ number, status }`), as the receipt printer and the backoffice do
 * in Shopware. Test seam only (`modules/test-seams.ts`).
 */
import { createError, defineEventHandler, readBody } from "h3";
import { useRuntimeConfig } from "nitropack/runtime";
import { parseOrderStatus } from "./scenario";
import { setOrderStatus } from "./state";

export default defineEventHandler(async (event) => {
  if (useRuntimeConfig(event).shopBite.backend !== "memory") {
    throw createError({ statusCode: 404 });
  }
  try {
    const { number, status } = parseOrderStatus(
      await readBody(event).catch(() => undefined),
    );
    setOrderStatus(number, status);
  } catch (error) {
    throw createError({
      statusCode: 400,
      statusMessage: (error as Error).message,
    });
  }
  return { ok: true };
});
