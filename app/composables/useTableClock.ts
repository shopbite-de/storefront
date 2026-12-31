export const SERVER_MOMENT_KEY = "server-moment";

const JUMP_MS = 60_000;

/** The time by the server's moment; undefined when it rendered no page. */
let byServer: (() => number) | undefined;

/** As the page starts: a sleep from here on is told from a wrong clock. */
export function noteServerMoment(moment: number | undefined): void {
  // the steady clock has run since the page was asked for
  byServer = moment ? countOnFrom(moment + performance.now()) : undefined;
}

/**
 * The time at the restaurant for the form for a table (#727), as long as the
 * page is there and not only its first step. Until a live answer has told the
 * shop's time it counts on from the moment of the server's render, not by the
 * device's clock alone, which may believe in another day. Only a first page
 * the server did not render has no such moment.
 *
 * `onJump`: an answer says that the time is another one than the form went
 * by. Time that goes by, also in a sleep, is none.
 */
export function useTableClock(onJump: () => void) {
  const beforeAnswer = () => byServer?.() ?? Date.now();
  const read = () =>
    isShopTimeKnown.value ? shopNow().getTime() : beforeAnswer();

  const moment = useState<number | undefined>(SERVER_MOMENT_KEY);
  const isServersPage = import.meta.server || useNuxtApp().isHydrating;
  // the browser takes the server's page over as it is
  const now = shallowRef(new Date((isServersPage && moment.value) || read()));
  const look = () => {
    now.value = new Date(read());
  };
  followShopClock(look, 60_000);

  // the first answer, then those that move the time
  watch(
    isShopTimeKnown,
    () => {
      look();
      if (Math.abs(now.value.getTime() - beforeAnswer()) >= JUMP_MS) onJump();
    },
    { flush: "sync" },
  );
  watch(
    shopTimeMoved,
    () => {
      if (isShopTimeKnown.value) onJump();
    },
    { flush: "sync" },
  );

  return { now };
}
