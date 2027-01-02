/// <reference lib="webworker" />
import { ask } from "./ask";
import { browserMemory } from "./memory";
import {
  openTable,
  showMessage,
  type OpenPage,
  type Paths,
  type Shown,
} from "./notifications";
import { TOPIC, type WorkerRequest } from "./protocol";
import {
  NoPushService,
  tableSubscription,
  type Subscription,
} from "./subscription";
import type { Words } from "./words";

/**
 * The shop's service worker, as far as it is about messages to guests (#748).
 * `modules/support/tableMessagesWorker.ts` bundles this and has the worker
 * of `@vite-pwa/nuxt` import it: one worker, whose cache knows nothing of it. Only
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

const shown = async (tag?: string) =>
  (await self.registration.getNotifications(
    tag ? { tag } : {},
  )) as readonly Shown[];

const subscription = tableSubscription({
  memory,
  ask: (path, body) => ask(at(`/api/${path}`), body),
  isAllowed: () => Notification.permission === "granted",
  async current() {
    const one = await self.registration.pushManager?.getSubscription();
    return one ? subscriptionOf(one) : null;
  },
  async subscribe(key) {
    try {
      return subscriptionOf(
        await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        }),
      );
    } catch (error) {
      // offline it may work the next time
      throw navigator.onLine ? new NoPushService() : error;
    }
  },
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
    subscription.answer(request).then((answer) => {
      port.postMessage(answer);
      return subscription.settled();
    }),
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
    }).then((known) => (known ? subscription.seen(known) : undefined)),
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
