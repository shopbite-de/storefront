/**
 * PATCH /api/_test/reservations: the restaurant answers the newest request
 * for a table (`{ answer }`: confirmed, declined, expired, cancelled or
 * moved by an hour), has no reservations at all for a while (off, on), or an
 * older plugin without tables in accounts (older), as its staff does in
 * Shopware; or a storefront's switch is off (uncalendared, unmessaged) until
 * the next scenario. Test seam only (`modules/test-seams.ts`).
 */
import { createError, defineEventHandler, readBody } from "h3";
import { useRuntimeConfig } from "nitropack/runtime";
import { parseTableAnswer } from "./scenario";
import { answerTableRequest } from "./state";

export default defineEventHandler(async (event) => {
  if (useRuntimeConfig(event).shopBite.backend !== "memory") {
    throw createError({ statusCode: 404 });
  }
  try {
    const answer = parseTableAnswer(
      await readBody(event).catch(() => undefined),
    );
    answerTableRequest(answer);
  } catch (error) {
    throw createError({
      statusCode: 400,
      statusMessage: (error as Error).message,
    });
  }
  return { ok: true };
});
