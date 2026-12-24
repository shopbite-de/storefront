/** The waits before the load is tried again: three times, no more. */
const RETRY_AFTER_MS = [1_000, 3_000, 10_000];

/**
 * Runs `load`, tried again when it fails. A newer run, `cancel` or leaving
 * the page ends the one before.
 */
export function useRetriedLoad(load: () => Promise<unknown>) {
  let newest = 0;
  let hasFailed = false;
  const cancel = () => {
    newest++;
  };
  onScopeDispose(cancel);

  async function run() {
    const current = ++newest;
    hasFailed = false;
    for (const wait of [0, ...RETRY_AFTER_MS]) {
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      if (current !== newest) return;
      try {
        await load();
        if (current === newest) hasFailed = false;
        return;
      } catch (error) {
        console.error("[checkout][method] cart", error);
        if (current === newest) hasFailed = true;
      }
    }
  }

  return { run, cancel, hasFailed: () => hasFailed };
}
