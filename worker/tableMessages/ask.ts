import { Refusal } from "./subscription";

/** The server's limit is 10 s for each of its requests. */
const ASK_MS = 15_000;
/** As the pages wait (`STALE_RETRY_MS` in `app/utils/bffWrite.ts`). */
const STALE_RETRY_MS = 150;
const STALE_RETRIES = 2;

/** Asks the BFF, whose refusals are `Refusal`s. */
export async function ask(url: string, body: Record<string, unknown>) {
  for (let tries = 0; ; tries++) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ASK_MS),
    }).catch(() => {
      throw new Refusal(null);
    });
    const answer = await response.json().catch(() => null);
    if (response.ok && typeof answer?.reference === "string") return answer;
    const { code, details } = Object(answer?.data) as {
      code?: unknown;
      details?: Record<string, unknown>;
    };
    // the session was sealed anew by a request of the page, whose cookie is
    // on its way: it goes again
    if (code === "stale_session" && tries < STALE_RETRIES) {
      await new Promise((resolve) => setTimeout(resolve, STALE_RETRY_MS));
      continue;
    }
    // a server that does not answer, or a proxy before it
    const isRefusal = typeof code === "string" && response.status < 500;
    throw new Refusal(isRefusal ? code : null, details);
  }
}
