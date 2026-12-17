/**
 * BFF reads during server-side rendering (`useRequestFetch`) send the
 * visitor's cookies, but the Set-Cookie of their answers stays inside the
 * server. A read may seal the session anew (the backend issued a new
 * token): the process then knows a newer version than the browser has, and
 * the visitor's writes answer 409 `stale_session`. Such reads go through
 * `fetchPassingCookies`, which passes the cookies on to the page's answer.
 */

/** Hands every Set-Cookie of `headers` to `append`. */
export function passOnSetCookies(
  headers: Headers,
  append: (value: string) => void,
): void {
  for (const value of headers.getSetCookie()) append(value);
}

/**
 * `GET path` with the request's cookies during server-side rendering, its
 * Set-Cookie passed on to the page's answer; `$fetch` in the browser.
 */
export async function fetchPassingCookies<T>(
  path: string,
  options: { signal?: AbortSignal } = {},
): Promise<T> {
  if (!import.meta.server) return (await $fetch(path, options)) as T;
  const event = useRequestEvent();
  const response = await useRequestFetch().raw(path, options);
  const res = event?.node?.res;
  if (res && !res.headersSent) {
    passOnSetCookies(response.headers, (value) =>
      res.appendHeader("set-cookie", value),
    );
  }
  return response._data as T;
}
