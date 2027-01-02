import type { FollowedReservation } from "../../shared/domain";
import {
  TOPIC,
  type PageQuestion,
  type TableRef,
  type WorkerRequest,
} from "../../worker/tableMessages/protocol";

/**
 * - `unknown`: not looked yet; nothing can be said
 * - `off`, `on`: the switch
 * - `blocked`: the guest, or the browser, does not allow messages
 * - `iphone`: only from the home screen
 * - `unsupported`: this browser has none
 */
export type MessagesState =
  "unknown" | "off" | "on" | "blocked" | "iphone" | "unsupported";

/** iPadOS calls itself a Mac. */
const isIphone = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

const PRESS_MS = 60_000;

function notePress(table: TableRef | null): void {
  try {
    if (!table) sessionStorage.removeItem(PRESSED_KEY);
    else {
      // never the code of a link
      const which = "code" in table ? null : JSON.stringify(table);
      sessionStorage.setItem(
        PRESSED_KEY,
        JSON.stringify({ at: Date.now(), which }),
      );
    }
  } catch {
    // no storage: the guest presses once more
  }
}
function wasPressed(table: TableRef): boolean {
  try {
    const { at, which } = JSON.parse(
      sessionStorage.getItem(PRESSED_KEY) ?? "{}",
    );
    return (
      Date.now() - at < PRESS_MS &&
      ("code" in table ? which === null : which === JSON.stringify(table))
    );
  } catch {
    return false;
  } finally {
    notePress(null);
  }
}

/**
 * Messages to this device about one table (#748), on the page that shows it.
 * The states and events are the table in `test/nuxt/useTableMessages.test.ts`;
 * change it there first. The subscription is the worker's
 * (`worker/tableMessages/subscription.ts`); here is what the guest sees and
 * presses. The browser's question comes with a press and never by itself.
 */
export function useTableMessages(
  table: Readonly<Ref<TableRef | null>>,
  offer: Readonly<Ref<{ key: string } | null | undefined>>,
  /** Another one is shown from now on. */
  opening: Readonly<Ref<number>>,
  /** The shop has said that the table stands otherwise than shown. */
  onNews: (now: FollowedReservation) => void,
  /** A tap on a message about it has led here. */
  onTap: () => void,
) {
  const state = ref<MessagesState>("unknown");
  const isBusy = ref(false);
  const hasFailed = ref(false);
  let turn = 0;

  const canPush = () =>
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;

  /** `isQuiet`: nobody has pressed, and the switch stays as it is meanwhile. */
  async function ask(
    what: "look" | "start" | "stop",
    isQuiet = false,
  ): Promise<void> {
    if (!table.value || !offer.value) return;
    const mine = ++turn;
    if (!isQuiet) isBusy.value = true;
    const request: WorkerRequest = {
      do: what,
      // no proxy: it goes to another thread
      table: { ...table.value },
      key: offer.value.key,
    };
    // also without the script: a new version of the shop, or no network
    const answer = await import("../utils/tableMessagesWorker")
      .then(({ askWorker }) => askWorker(request))
      .catch(() => null);
    // another table, or a later press
    if (mine !== turn) return;
    isBusy.value = false;
    notePress(null);
    if (answer?.problem === "blocked") state.value = "blocked";
    else if (answer?.problem === "unusable") state.value = "unsupported";
    else if (answer) state.value = answer.isOn ? "on" : "off";
    else if (state.value === "unknown") state.value = "off";
    // what the page found out by itself is no news to the guest
    if (!isQuiet) {
      // another state has its own words
      const isSwitch = state.value === "on" || state.value === "off";
      hasFailed.value =
        what !== "look" && isSwitch && (!answer || !!answer.problem);
    }
    if (answer?.reservation) onNews(answer.reservation);
  }

  /** What there is without asking anybody, and the worker if there may be more. */
  function look(): void {
    if (!table.value || !offer.value) return;
    if (!canPush()) {
      const isHome = (navigator as { standalone?: boolean }).standalone;
      state.value = isIphone() && !isHome ? "iphone" : "unsupported";
      return;
    }
    const { permission } = Notification;
    if (permission === "granted") {
      void ask(wasPressed(table.value) ? "start" : "look");
      return;
    }
    turn++;
    isBusy.value = false;
    state.value = permission === "denied" ? "blocked" : "off";
  }

  async function press(): Promise<void> {
    if (isBusy.value) return;
    hasFailed.value = false;
    if (state.value === "on") return ask("stop");
    const mine = ++turn;
    isBusy.value = true;
    // first of all: browsers ask only right after a press
    const permission = await Notification.requestPermission().catch(
      () => "default" as const,
    );
    if (mine !== turn) return;
    isBusy.value = false;
    if (permission === "denied") state.value = "blocked";
    if (permission !== "granted" || !table.value) return;
    notePress(table.value);
    await ask("start");
  }

  /** The guest was in the settings, or has switched in another tab. */
  function comeBack(): void {
    if (document.visibilityState !== "visible" || isBusy.value) return;
    if (state.value === "unknown" || !canPush()) return;
    const { permission } = Notification;
    const isShownAs =
      permission === "denied"
        ? state.value === "blocked"
        : permission === "default"
          ? state.value === "off"
          : state.value !== "blocked";
    if (!isShownAs) look();
    else if (state.value === "on" || state.value === "off") {
      if (permission === "granted") void ask("look", true);
    }
  }

  /** A tap on a message: the worker asks whether it leads here. */
  function answer({ data, ports }: MessageEvent): void {
    const { topic, shows } = Object(data) as Partial<PageQuestion>;
    if (topic !== TOPIC || !shows || !ports[0]) return;
    const mine = Object(table.value) as Record<string, string>;
    const isIt = (["kept", "account"] as const).some(
      (kind) =>
        mine[kind] && mine[kind] === (shows as Record<string, string>)[kind],
    );
    ports[0].postMessage(isIt);
    if (isIt) onTap();
  }

  const isAsked = computed(() => !!table.value && !!offer.value);
  onMounted(() => {
    document.addEventListener("visibilitychange", comeBack);
    navigator.serviceWorker?.addEventListener("message", answer);
    watch(
      [opening, isAsked],
      ([now], [before]) => {
        if (now !== before) {
          turn++;
          state.value = "unknown";
          isBusy.value = false;
          hasFailed.value = false;
        }
        if (isAsked.value && state.value === "unknown") look();
      },
      { immediate: true },
    );
  });
  onScopeDispose(() => {
    turn++;
    if (import.meta.server) return;
    document.removeEventListener("visibilitychange", comeBack);
    navigator.serviceWorker?.removeEventListener("message", answer);
  });

  return {
    state: readonly(state),
    isBusy: readonly(isBusy),
    hasFailed: readonly(hasFailed),
    press,
  };
}
