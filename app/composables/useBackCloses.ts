const KEY = "shopbiteWindow";

/**
 * The browser's "back" closes a window on the page (`SbSheet`) instead of
 * leaving the page, as guests on a phone expect it. While the window is open
 * the history has one more entry of the same address and state; closing it
 * any other way takes that entry away again. The router hears nothing of
 * either: it stays where it is.
 */
export function useBackCloses(open: Ref<boolean>): void {
  let mine: string | undefined;
  let address = "";
  let isGone = false;
  const isOnTop = () => !!mine && history.state?.[KEY] === mine;

  function heard(event: PopStateEvent) {
    if (!mine) return;
    // a link to another table: the router's, and the window goes
    if (location.href === address) event.stopImmediatePropagation();
    mine = undefined;
    open.value = false;
    if (isGone) window.removeEventListener("popstate", heard, true);
  }
  function takeAway() {
    if (isOnTop()) history.back();
    else mine = undefined;
  }

  watch(open, (is) => {
    if (import.meta.server) return;
    if (!is) return takeAway();
    mine = `${performance.now()}`;
    address = location.href;
    history.pushState({ ...history.state, [KEY]: mine }, "");
  });
  // the capturing listener is called before the router's
  onMounted(() => window.addEventListener("popstate", heard, true));
  onBeforeUnmount(() => {
    isGone = true;
    takeAway();
    // else once its entry is gone
    if (!mine) window.removeEventListener("popstate", heard, true);
  });
}
