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
  const res = useRequestEvent()?.node?.res;
  // `useRequestFetch` sends the request's headers (the cookie); its
  // `.raw` does not, so the answer's headers come from `onResponse`
  return (await useRequestFetch()(path, {
    ...options,
    onResponse({ response }) {
      if (!res || res.headersSent) return;
      passOnSetCookies(response.headers, (value) =>
        res.appendHeader("set-cookie", value),
      );
    },
  })) as T;
}
