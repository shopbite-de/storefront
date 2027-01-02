import {
  TOPIC,
  type WorkerAnswer,
  type WorkerRequest,
} from "../../worker/tableMessages/protocol";

/** The worker's own requests end at 15 s; it may have several tables to send. */
const ANSWER_MS = 45_000;
/** A worker that knows of messages answers a greeting at once. */
const GREETING_MS = 2_000;
/** A new one comes, with all the files of the shop. */
const UPDATE_MS = 20_000;

const after = (ms: number) =>
  new Promise<null>((resolve) => setTimeout(() => resolve(null), ms));

function ask(
  worker: ServiceWorker,
  request: WorkerRequest,
  ms: number,
): Promise<WorkerAnswer | null> {
  const { port1, port2 } = new MessageChannel();
  const answer = new Promise<WorkerAnswer>((resolve) => {
    port1.onmessage = ({ data }) => resolve(data as WorkerAnswer);
  });
  worker.postMessage({ topic: TOPIC, request }, [port2]);
  return Promise.race([answer, after(ms)]).finally(() => port1.close());
}

/**
 * The worker, once it knows of messages: a device may still have the one from
 * before, which would show nothing for a message. Null: not in time.
 */
async function knowingWorker(): Promise<ServiceWorker | null> {
  const ends = Date.now() + UPDATE_MS;
  const ready = await Promise.race([
    navigator.serviceWorker.ready,
    after(UPDATE_MS),
  ]);
  for (let isFirst = true; ready && Date.now() < ends; isFirst = false) {
    const { active } = ready;
    if (active && (await ask(active, { do: "greet" }, GREETING_MS))) {
      return active;
    }
    if (isFirst)
      await Promise.race([ready.update().catch(() => {}), after(5_000)]);
    await after(500);
  }
  return null;
}

/** What the page of a table asks for; null: there is no answer. */
export async function askWorker(
  request: WorkerRequest,
): Promise<WorkerAnswer | null> {
  const holds = request.do === "start" ? startMessages() : () => true;
  const worker = await knowingWorker();
  // that may have taken a while, and the worker would know of no leave
  if (!holds()) return null;
  const answer = worker && (await ask(worker, request, ANSWER_MS));
  if (answer) markMessages(answer);
  return answer;
}
