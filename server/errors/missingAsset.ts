/**
 * A missing file under `/_nuxt/` (a chunk of an earlier deploy, a scanner
 * looking for source maps) gets Nitro's plain 404 (#390). Nuxt's own error
 * handler, which comes next, would render the whole error page for it
 * unless the request asks for JSON; a script tag does not.
 *
 * Registered before that handler by `modules/missing-assets.ts`.
 */
export default defineNitroErrorHandler(
  async (error, event, { defaultHandler }) => {
    if (error.statusCode !== 404) return;
    const { baseURL, buildAssetsDir } = useRuntimeConfig(event).app;
    const assets = `/${baseURL}/${buildAssetsDir}/`.replace(/\/+/g, "/");
    // not event.path: h3 has cut the base URL off it by now
    if (!getRequestURL(event).pathname.startsWith(assets)) return;

    const { headers, status, statusText, body } = await defaultHandler(
      error,
      event,
      { json: true },
    );
    setResponseHeaders(event, headers);
    setResponseStatus(event, status, statusText);
    return send(event, JSON.stringify(body, null, 2));
  },
);
