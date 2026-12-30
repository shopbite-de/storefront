import type { RouteLocationRaw } from "vue-router";

/** A link of the shop's content (hero, gallery). */
export type ContentLink = {
  label: string;
  to: string;
  target?: string;
  /** The link to reserve a table, or not; without it the label tells. */
  reservation?: boolean;
};

const TABLE = /tisch|table|reserv|book/i;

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
