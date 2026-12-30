import { test } from "@playwright/test";
import { createBackend } from "../bdd/support/backends";

/**
 * The restaurant of the accessibility checks: the memory backend's demo
 * restaurant, open now whenever the suite runs and again in the evening, so
 * the checkout offers both (test/bdd/seam). Fails with what to do when the
 * build has no test seams.
 */
test("the demo restaurant is open", async ({ request }) => {
  const backend = createBackend("memory", request);
  await backend.start();
  // guests can ask for a table (#714): one for each test, and more
  await backend.offerTables([2, 2, 4, 4, 6, 6]);
  // a change without hours goes back to the usual ones, so they come last
  await backend.change({ hours: "lunch-and-dinner" });
});
