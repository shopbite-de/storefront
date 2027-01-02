/// <reference lib="webworker" />
import { browserMemory } from "./memory";
import {
  openTable,
  showMessage,
  type OpenPage,
  type Paths,
  type Shown,
} from "./notifications";
import { TOPIC, type WorkerRequest } from "./protocol";
import { Refusal, tableSubscription, type Subscription } from "./subscription";
import type { Words } from "./words";

/**
 * The shop's service worker, as far as it is about messages to guests (#748).
 * `modules/table-messages.ts` bundles this and has the worker of
 * `@vite-pwa/nuxt` import it: one worker, whose cache knows nothing of it. Only
 * listeners; nothing runs, is stored or asked for before a page or the push
 * service says something.
 */
declare const self: ServiceWorkerGlobalScope;
/** Set at build time. */
declare const __SHOPBITE_SHOP__: Readonly<{
  language: string;
  words: Words;
  /** From the shop's root, as in `#shopbite-locale`. */
  paths: Paths;
}>;

const shop = __SHOPBITE_SHOP__;
const memory = browserMemory(indexedDB);
/** Where the shop is, which may be below another path. */
const at = (path: string) => new URL(`.${path}`, self.registration.scope).href;
/** The server's limit is 10 s for each of its requests. */
const ASK_MS = 15_000;

const base64url = (bytes: ArrayBuffer | null) =>
  bytes &&
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

const subscriptionOf = (one: PushSubscription): Subscription => ({
  endpoint: one.endpoint,
  key: base64url(one.options.applicationServerKey),
  p256dh: base64url(one.getKey("p256dh")) ?? "",
  auth: base64url(one.getKey("auth")) ?? "",
  end: () => one.unsubscribe(),
});

async function ask(path: string, body: Record<string, unknown>) {
  // the session was sealed anew by a request of the page: it goes again
  for (let tries = 0; ; tries++) {
    const response = await fetch(at(`/api/${path}`), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ASK_MS),
    }).catch(() => {
      throw new Refusal(null);
    });
    const answer = await response.json().catch(() => null);
    if (response.ok && typeof answer?.reference === "string") return answer;
    const { code, details } = Object(answer?.data) as {
      code?: unknown;
      details?: Record<string, unknown>;
    };
    if (code === "stale_session" && tries < 2) continue;
    // a server that does not answer, or a proxy before it
    const isRefusal = typeof code === "string" && response.status < 500;
    throw new Refusal(isRefusal ? code : null, details);
  }
}

const shown = async (tag?: string) =>
  (await self.registration.getNotifications(
    tag ? { tag } : {},
  )) as readonly Shown[];

const subscription = tableSubscription({
  memory,
  ask,
  isAllowed: () => Notification.permission === "granted",
  async current() {
    const one = await self.registration.pushManager?.getSubscription();
    return one ? subscriptionOf(one) : null;
  },
  subscribe: async (key) =>
    subscriptionOf(
      await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      }),
    ),
  async clear(reference) {
    const tags = reference && [reference, `${reference}-reminder`];
    for (const one of await shown()) {
      if (!tags || tags.includes(one.tag ?? "")) one.close();
    }
  },
});

self.addEventListener("message", (event) => {
  const { topic, request } = Object(event.data) as {
    topic?: unknown;
    request?: WorkerRequest;
  };
  const [port] = event.ports;
  if (topic !== TOPIC || !request || !port) return;
  event.waitUntil(
    subscription.answer(request).then((answer) => port.postMessage(answer)),
  );
});

self.addEventListener("push", (event) => {
  let data: unknown = null;
  try {
    data = event.data?.json();
  } catch {
    // no JSON: shown as any other that cannot be read
  }
  event.waitUntil(
    showMessage(data, {
      memory,
      words: shop.words,
      language: shop.language,
      shown,
      show: (title, options) =>
        self.registration.showNotification(title, {
          icon: at("/logo-192.png"),
          ...options,
        }),
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    openTable(Object(event.notification.data).reference, {
      memory,
      paths: shop.paths,
      pages: async () =>
        (await self.clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        })) as unknown as readonly OpenPage[],
      open: (path) => self.clients.openWindow(at(path)),
    }),
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  (event as ExtendableEvent).waitUntil(subscription.renewed());
});
