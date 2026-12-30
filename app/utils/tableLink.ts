import type { RouteLocationRaw } from "vue-router";

/** A link of the shop's content (hero, gallery, facts). */
export type ContentLink = {
  label: string;
  to: string;
  target?: string;
  /** The link to reserve a table, or not; without it the label tells. */
  reservation?: boolean;
};

/**
 * Whole words only: no "Stammtisch", no "Comfortable". Without a lookbehind,
 * which older Safari does not know.
 */
const TABLE =
  /(?:^|[^\p{L}\p{M}])(?:tische?|tables?|book(?:ing)?|(?:tisch|platz|online)?reserv\p{L}*)(?![\p{L}\p{M}])/iu;

/**
 * "Reserve a table" by telephone leads to the form while guests can ask
 * online (#714), and dials as before when they cannot. Its words stay, so
 * nothing moves when the switch changes on an open page.
 */
export function tableLink<T extends ContentLink>(
  link: T,
  isOnline: boolean,
): Omit<T, "to"> & { to: RouteLocationRaw } {
  const isTable =
    link.reservation ?? (/^tel:/i.test(link.to) && TABLE.test(link.label));
  return isOnline && isTable
    ? { ...link, to: { name: "reservieren" }, target: undefined }
    : link;
}
