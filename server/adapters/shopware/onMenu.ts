import { bypassOutageBreaker } from "../../utils/outageBreaker";
import type { AdapterLog } from "./shop";

type Filter = Readonly<Record<string, unknown>>;

/**
 * What is on the menu, as a filter on products: a product with a category
 * (the field a section's listing filters by, so a variant counts with the
 * section of its dish) or one that a dynamic section of the menu lists by
 * its product group. Extras are neither. `streamIds`, not `streams.id`:
 * only the former is in Shopware's OpenSearch mapping.
 */
export function onMenuFilter(groupIds: readonly string[]): Filter {
  const inCategory = {
    type: "not",
    operator: "and",
    queries: [{ type: "equals", field: "categoriesRo.id", value: null }],
  };
  if (!groupIds.length) return inCategory;
  return {
    type: "multi",
    operator: "or",
    queries: [
      inCategory,
      { type: "equalsAny", field: "streamIds", value: groupIds.join("|") },
    ],
  };
}

/** The groups are asked for again after this, like a dish of the cart. */
const TTL_MS = 60_000;
/** After a failure not before this. */
const RETRY_MS = 30_000;
/** A search waits for them no longer than this, counted from their start. */
const WAIT_MS = 1_000;

/**
 * The product groups of the menu's dynamic sections, for `onMenuFilter`.
 * Resolves to the last known ones when `load` fails or takes long, and to
 * null when there are none: they are never worth a failed search. So they
 * are asked for outside the outage breaker, once for all who wait; an
 * answer nobody waits for any more serves the next search.
 */
export function menuGroupsReader(
  load: () => Promise<string[]>,
  log: AdapterLog,
): () => Promise<readonly string[] | null> {
  let known: readonly string[] | null = null;
  let askAgainAt = 0;
  let running: { since: number; done: Promise<void> } | undefined;

  function start() {
    const since = Date.now();
    const done = bypassOutageBreaker(load)
      .then(
        (groupIds) => {
          known = groupIds;
          askAgainAt = Date.now() + TTL_MS;
        },
        (error: unknown) => {
          askAgainAt = Date.now() + RETRY_MS;
          log("Shopware: the menu's product groups did not load.", { error });
        },
      )
      .finally(() => {
        running = undefined;
      });
    return { since, done };
  }

  return async () => {
    if (!running && Date.now() >= askAgainAt) running = start();
    if (running) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const left = Math.max(0, running.since + WAIT_MS - Date.now());
      await Promise.race([
        running.done,
        new Promise((resolve) => (timer = setTimeout(resolve, left))),
      ]);
      clearTimeout(timer);
    }
    return known;
  };
}
