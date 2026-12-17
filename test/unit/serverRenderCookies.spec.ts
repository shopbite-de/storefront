import { describe, expect, it } from "vitest";
import { passOnSetCookies } from "../../app/utils/serverRenderCookies";

/**
 * A BFF read during server-side rendering may seal the session anew (the
 * backend issued a new token). Its Set-Cookie must reach the browser with
 * the page: otherwise the process knows a newer version than the browser
 * has, and the visitor's writes answer 409 `stale_session`.
 */
describe("passOnSetCookies", () => {
  it("passes every Set-Cookie of the read's answer on to the page's answer", () => {
    const headers = new Headers();
    headers.append("set-cookie", "__Host-shopbite-session=v1.a; Path=/");
    headers.append("set-cookie", "sw-context-token=; Max-Age=0; Path=/");
    headers.set("content-type", "application/json");
    const passed: string[] = [];
    passOnSetCookies(headers, (value) => passed.push(value));
    expect(passed).toEqual([
      "__Host-shopbite-session=v1.a; Path=/",
      "sw-context-token=; Max-Age=0; Path=/",
    ]);
  });

  it("passes nothing on when the read set no cookie", () => {
    const passed: string[] = [];
    passOnSetCookies(new Headers({ "cache-control": "private" }), (value) =>
      passed.push(value),
    );
    expect(passed).toEqual([]);
  });
});
