import { test } from "@playwright/test";
import { createBackend } from "../bdd/support/backends";

/**
 * The restaurant of the accessibility checks: the memory backend's demo
 * restaurant, open now whenever the suite runs and again in the evening, so
 * the checkout offers both (test/bdd/seam). Fails with what to do when the
 * build has no test seams.
 */
test("the demo restaurant is open", async ({ request }) => {
  await createBackend("memory", request).start({
    hours: "lunch-and-dinner",
  });
});
