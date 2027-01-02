import {
  TOPIC,
  type WorkerAnswer,
  type WorkerRequest,
} from "../../worker/tableMessages/protocol";

/** The card of a table leaves room for the offer of messages (#748). */
export const ROOM_FOR_MESSAGES = "table-messages";

/**
 * Until when this device gets messages about tables (ms), as the service
 * worker has said: every page may have to end them, and one without this mark
 * says nothing to the worker.
 */
const MARK = "shopbite-messages";

export function markMessages(until: number): void {
  try {
    if (until) localStorage.setItem(MARK, String(until));
    else localStorage.removeItem(MARK);
  } catch {
    // no storage: then there is no subscription either
  }
}

function hasMessages(): boolean {
  try {
    return localStorage.getItem(MARK) !== null;
  } catch {
    return false;
  }
}

/** Tells the worker, which goes on after the page is gone. */
function tell(request: WorkerRequest): void {
  if (import.meta.server || !hasMessages()) return;
  void navigator.serviceWorker?.getRegistration().then((registration) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) => {
      markMessages((data as WorkerAnswer).until);
      port1.close();
    };
    registration?.active?.postMessage({ topic: TOPIC, request }, [port2]);
  });
}

/**
 * Somebody leaves this device: a logout, or a deleted account. At the press
 * and not with its answer, because the messages have to end without one too.
 */
export const endMessages = () => tell({ do: "leave" });
/** Of any other customer who was logged in here. */
export const endMessagesOfOthers = (customer: string) =>
  tell({ do: "arrive", customer });
/** This device keeps the table no more. */
export const endMessagesOf = (kept: string) => tell({ do: "forget", kept });
/** After the last visit: nothing of it stays on the device. */
export function endPastMessages(now = Date.now()): void {
  try {
    const until = Number(localStorage.getItem(MARK) ?? Infinity);
    if (until < now) endMessages();
  } catch {
    // no storage
  }
}
