import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ask } from "../../../worker/tableMessages/ask";

/** The worker's requests to the BFF (#748). */
const answers: (() => Response)[] = [];
const sent = vi.fn(async () => answers.shift()!());
const says = (body: unknown, status = 200) =>
  answers.push(() => Response.json(body, { status }));
const stale = { data: { code: "stale_session" } };

beforeEach(() => {
  vi.useFakeTimers();
  answers.length = 0;
  sent.mockClear();
  vi.stubGlobal("fetch", sent);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("waits for the cookie of a session that was sealed anew", async () => {
  says(stale, 409);
  says(stale, 409);
  says({ reference: "r" });
  const answer = ask("/api/x", {});
  await vi.advanceTimersByTimeAsync(149);
  expect(sent).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(sent).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(150);
  expect(await answer).toEqual({ reference: "r" });
});

it("gives up after the third time", async () => {
  for (let times = 0; times < 3; times++) says(stale, 409);
  const answer = ask("/api/x", {}).catch((error) => error);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await answer).toMatchObject({ code: "stale_session" });
  expect(sent).toHaveBeenCalledTimes(3);
});

it("tells a refusal from a server that does not answer", async () => {
  says({ data: { code: "not_found" } }, 404);
  await expect(ask("/api/x", {})).rejects.toMatchObject({ code: "not_found" });
  says({ data: { code: "backend_unavailable" } }, 502);
  await expect(ask("/api/x", {})).rejects.toMatchObject({ code: null });
  // a hotspot's login page
  answers.push(() => new Response("<html>"));
  await expect(ask("/api/x", {})).rejects.toMatchObject({ code: null });
});
