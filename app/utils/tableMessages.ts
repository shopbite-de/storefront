import {
  TOPIC,
  type WorkerAnswer,
  type WorkerRequest,
} from "../../worker/tableMessages/protocol";
import { shopNow } from "./shopClock";

/** The page of a table leaves room for the offer of messages (#748). */
export const ROOM_FOR_MESSAGES = "table-messages";
/** And for an entry in the guest's calendar (#747). */
export const ROOM_FOR_CALENDAR = "table-calendar";

/**
 * What a page knows of the messages to this device without the service worker,
 * which has the last word (`worker/tableMessages/subscription.ts`, also for
 * where the two can differ). Set with the press, before the worker is asked:
 * - until when there are tables with messages (ms), as the worker has said;
 * - `STARTED`: a start was asked for, and its answer has not come;
 * - `LEAVING`: somebody leaves the device, and the worker has not said yet
 *   that the messages have ended;
 * - none: nothing to do.
 * The latter two are moments long ago, so the next page asks the worker.
 */
const MARK = "shopbite-messages";
const STARTED = 1;
const LEAVING = 0;

/** A press that an update of the worker has cut off with a reload. */
export const PRESSED_KEY = "shopbite-messages-pressed";

function readMark(): number | null {
  try {
    const mark = localStorage.getItem(MARK);
    return mark === null ? null : Number(mark);
  } catch {
    return null;
  }
}
/** False: no page keeps it. */
function writeMark(mark: number | null): boolean {
  try {
    if (mark === null) localStorage.removeItem(MARK);
    else localStorage.setItem(MARK, String(mark));
    return true;
  } catch {
    return false;
  }
}

/** What the worker has answered, unless it does not know itself. */
export function markMessages({ until, problem }: WorkerAnswer): void {
  if (until || !problem) writeMark(until || null);
}

let leaves = 0;
/**
 * The guest has pressed. The answer tells whether that still holds: nobody has
 * left the device since, here or in another tab.
 */
export function startMessages(): () => boolean {
  const before = leaves;
  const isMarked = writeMark(readMark() || STARTED);
  return () => before === leaves && (!isMarked || !!readMark());
}

/**
 * Tells the worker, which goes on after the page is gone. Without a mark too
 * when messages are allowed: the browser may have emptied the storage.
 */
function tell(request: WorkerRequest): void {
  if (import.meta.server) return;
  const isAllowed =
    "Notification" in window && Notification.permission === "granted";
  if (!isAllowed && readMark() === null) return;
  if (request.do === "leave") writeMark(LEAVING);
  void navigator.serviceWorker
    ?.getRegistration()
    .then((registration) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = ({ data }) => {
        markMessages(data as WorkerAnswer);
        port1.close();
      };
      registration?.active?.postMessage({ topic: TOPIC, request }, [port2]);
    })
    .catch(() => {});
}

/**
 * Somebody leaves this device: a logout, or a deleted account. At the press
 * and not with its answer, because the messages have to end without one too.
 */
export function endMessages(): void {
  leaves++;
  tell({ do: "leave" });
  try {
    sessionStorage.removeItem(PRESSED_KEY);
  } catch {
    // no storage: nothing to resume
  }
}
/** Of any other customer who was logged in here. */
export const endMessagesOfOthers = (customer: string) =>
  tell({ do: "arrive", customer });
/** This device keeps the table no more. */
export const endMessagesOf = (kept: string) => tell({ do: "forget", kept });
/** On every page: after the last visit nothing of it stays on the device. */
export function endPastMessages(): void {
  const mark = readMark();
  if (mark === null || mark >= shopNow().getTime()) return;
  tell({ do: mark === LEAVING ? "leave" : "past" });
}
