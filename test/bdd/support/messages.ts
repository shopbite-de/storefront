import {
  chromium,
  expect,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
  type Worker,
} from "@playwright/test";

/*
 * Messages to the guest's device (#748) in a browser of their own: the whole
 * Chromium, because its headless shell has no notifications, with the push
 * service taken out. That one is Google's, and has no place in a test: what
 * the worker gets from `pushManager` is made here, and a message is handed to
 * its listener as the browser does. The rest is the real thing: the shop's
 * worker, its memory, its requests and what the browser shows.
 */
export async function contextWithMessages(
  options: BrowserContextOptions,
): Promise<BrowserContext> {
  const browser = await chromium.launch({ channel: "chromium" });
  const context = await browser.newContext(options);
  await context.grantPermissions(["notifications"]);
  // it is the guest's to give: the page is told so until the question
  await context.addInitScript(() => {
    const key = "bdd-permission";
    Object.defineProperty(Notification, "permission", {
      get: () => localStorage.getItem(key) ?? "default",
    });
    Notification.requestPermission = async () => {
      const answer = localStorage.getItem("bdd-guest-says") ?? "granted";
      const asked = Number(localStorage.getItem("bdd-asked") ?? 0);
      localStorage.setItem("bdd-asked", String(asked + 1));
      if (answer !== "default") localStorage.setItem(key, answer);
      return answer as NotificationPermission;
    };
  });
  context.on("serviceworker", (worker) => void takePushServiceOut(worker));
  return context;
}

type Fakes = {
  subscription: { endpoint: string } | null;
  opened: string[];
  focused: string[];
};

const takePushServiceOut = (worker: Worker) =>
  worker
    .evaluate(() => {
      const self = globalThis as unknown as Fakes & {
        PushManager: { prototype: object };
        WindowClient: { prototype: object };
        clients: object;
      };
      if (self.opened) return;
      Object.assign(self, { subscription: null, opened: [], focused: [] });
      const bytes = (length: number) => new Uint8Array(length).buffer;
      let count = 0;
      Object.assign(self.PushManager.prototype, {
        getSubscription: async () => self.subscription,
        subscribe: async ({
          applicationServerKey,
        }: {
          applicationServerKey: string;
        }) => {
          const binary = atob(
            applicationServerKey.replaceAll("-", "+").replaceAll("_", "/"),
          );
          const key = Uint8Array.from(binary, (sign) => sign.charCodeAt(0));
          self.subscription ??= {
            endpoint: `https://push.example.com/device-${Math.random().toString(36).slice(2)}-${++count}`,
            options: { applicationServerKey: key.buffer },
            getKey: (name: string) => bytes(name === "auth" ? 16 : 65),
            unsubscribe: async () => {
              self.subscription = null;
              return true;
            },
          } as never;
          return self.subscription;
        },
      });
      // both need a tap by a hand
      Object.defineProperty(self.clients, "openWindow", {
        value: async (url: string) => void self.opened.push(url),
      });
      Object.assign(self.WindowClient.prototype, {
        async focus(this: { url: string }) {
          self.focused.push(this.url);
        },
      });
    })
    // it was the one before an update
    .catch(() => {});

export async function workerOf(page: Page): Promise<Worker> {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await expect.poll(() => page.context().serviceWorkers().length).toBe(1);
  const [worker] = page.context().serviceWorkers();
  await takePushServiceOut(worker!);
  return worker!;
}

/** Where messages for this browser go; null: nowhere. */
export const endpointOf = async (page: Page): Promise<string | null> =>
  (await workerOf(page)).evaluate(
    () => (globalThis as unknown as Fakes).subscription?.endpoint ?? null,
  );

/** What the push service hands to the browser. */
export const deliver = async (page: Page, message: unknown): Promise<void> =>
  (await workerOf(page)).evaluate(
    async (data) => {
      const event = new (
        globalThis as unknown as {
          PushEvent: new (type: string, init: object) => Event;
        }
      ).PushEvent("push", { data });
      const waits: Promise<unknown>[] = [];
      Object.assign(event, {
        waitUntil: (task: Promise<unknown>) => void waits.push(task),
      });
      globalThis.dispatchEvent(event);
      await Promise.all(waits);
    },
    typeof message === "string" ? message : JSON.stringify(message),
  );

type Shown = { title: string; body: string; tag: string };
export const shownMessages = async (page: Page): Promise<Shown[]> =>
  (await workerOf(page)).evaluate(async () => {
    const { registration } = globalThis as unknown as {
      registration: ServiceWorkerRegistration;
    };
    return (await registration.getNotifications()).map(
      ({ title, body, tag }) => ({ title, body, tag }),
    );
  });

/** A tap on the newest one: the address that opens, or the page in front. */
export const tapMessage = async (
  page: Page,
): Promise<{ opened?: string; focused?: string }> =>
  (await workerOf(page)).evaluate(async () => {
    const self = globalThis as unknown as Fakes & {
      registration: ServiceWorkerRegistration;
      NotificationEvent: new (type: string, init: object) => Event;
    };
    self.opened.length = self.focused.length = 0;
    const [notification] = await self.registration.getNotifications();
    const event = new self.NotificationEvent("notificationclick", {
      notification,
    });
    const waits: Promise<unknown>[] = [];
    Object.assign(event, {
      waitUntil: (task: Promise<unknown>) => void waits.push(task),
    });
    globalThis.dispatchEvent(event);
    await Promise.all(waits);
    return { opened: self.opened[0], focused: self.focused[0] };
  });
