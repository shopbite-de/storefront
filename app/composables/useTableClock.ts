export const SERVER_MOMENT_KEY = "server-moment";

const JUMP_MS = 60_000;

/**
 * The time at the restaurant for the form for a table (#727), as long as the
 * page is there and not only its first step. Until a live answer has told the
 * shop's time it counts on from the moment of the server's render, never by
 * the device's clock, which may believe in another day. Only a first page the
 * server did not render has no such moment.
 *
 * `onJump`: the time turned out to be another one than the form went by.
 */
export function useTableClock(onJump: () => void) {
  const moment = useState<number | undefined>(SERVER_MOMENT_KEY);
  const read = () =>
    isShopTimeKnown.value || !moment.value
      ? shopNow().getTime()
      : // both begin when the page is asked for
        moment.value + performance.now();

  const isServersPage = import.meta.server || useNuxtApp().isHydrating;
  // the browser takes the server's page over as it is
  const now = shallowRef(new Date((isServersPage && moment.value) || read()));
  let lookedAt = performance.now();

  function look() {
    const steady = performance.now();
    const expected = now.value.getTime() + steady - lookedAt;
    lookedAt = steady;
    now.value = new Date(read());
    if (Math.abs(now.value.getTime() - expected) >= JUMP_MS) onJump();
  }
  followShopClock(look, 60_000);
  watch(isShopTimeKnown, look, { flush: "sync" });

  return { now };
}
