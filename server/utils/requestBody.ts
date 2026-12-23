import type { H3Event } from "h3";

/** Bodies of the storefront's small forms (wishlist, contact) stay below. */
export const SMALL_BODY_BYTES = 64 * 1024;

const tooLarge = () =>
  createError({
    statusCode: 413,
    statusMessage: "Payload Too Large",
    data: { code: "payload_too_large" },
  });

/** The bodies `receiveBody` took in. */
const received = new WeakMap<H3Event, string | undefined>();

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * A JSON body of at most `maxBytes`, refused before it is buffered (the
 * declared length) or while it streams in (413 `payload_too_large`). A
 * body that is no JSON is answered as no body (the route's checks refuse
 * it). Inside `answerCart` and `answerVisitor` the body is received
 * already: only its size is checked. Without a stream (tests) the parsed body is taken as it is.
 */
export async function readSmallBody(
  event: H3Event,
  maxBytes: number = SMALL_BODY_BYTES,
): Promise<unknown> {
  const declared = Number(getRequestHeader(event, "content-length") ?? 0);
  if (declared > maxBytes) throw tooLarge();
  if (received.has(event)) {
    const text = received.get(event) ?? "";
    if (Buffer.byteLength(text) > maxBytes) throw tooLarge();
    return parsed(text);
  }
  const request = event.node?.req as
    (AsyncIterable<Uint8Array> & object) | undefined;
  if (!request || typeof request[Symbol.asyncIterator] !== "function") {
    return readBody(event);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw tooLarge();
    chunks.push(chunk);
  }
  if (!size) return undefined;
  return parsed(Buffer.concat(chunks).toString("utf8"));
}

/**
 * Takes in a write's body before it waits for the visitor's turn;
 * `readBody` then answers from it. Of a request that the browser gives up
 * while it waits, the body would never arrive any more: read inside the
 * turn, it kept the turn, and no later write of the visitor ran. A route
 * that caps its body reads it before (`readSmallBody`), else it is
 * buffered before the cap.
 */
export async function receiveBody(event: H3Event): Promise<void> {
  const request = event.node?.req;
  // no stream (tests), or read already
  if (!request || typeof request.on !== "function") return;
  if (request.readableEnded) return;
  received.set(event, await readRawBody(event));
}
