import type { H3Event } from "h3";
import { keptReservations } from "../utils/keptReservations";

/**
 * Tells a page which reservations this device keeps (#714), from the
 * request's cookies alone; no backend is asked.
 *
 * The page hands in the event it is rendered with: for a page Nitro caches
 * that is one without cookies, while its `context` is that of the visitor
 * whose request filled the cache.
 *
 * A page that renders in the browser (`ssr: false`) gets them in a `<meta>`
 * (`app/plugins/kept-reservations.client.ts`), and nothing without one.
 */
const keptBy = (event: H3Event) =>
  event.context.shopbiteHasReservations ? keptReservations(event) : [];

const attribute = (text: string) =>
  text.replace(/[&"<>]/g, (sign) => `&#${sign.charCodeAt(0)};`);

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("request", (event) => {
    event.context.shopbiteKeptReservations = keptBy;
  });
  nitroApp.hooks.hook("render:html", (html, { event }) => {
    if (getRouteRules(event).ssr !== false) return;
    const kept = keptBy(event);
    if (!kept.length) return;
    const content = attribute(JSON.stringify(kept));
    html.head.push(`<meta name="shopbite-kept" content="${content}">`);
    // the guest's own: `server/plugins/compress-html.ts`
    event.context.shopbitePageHoldsCustomer = true;
  });
});
