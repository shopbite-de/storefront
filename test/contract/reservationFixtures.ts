import {
  createMemoryBackend,
  demoSeed,
  type MemoryReservationDesk,
} from "../../server/adapters/memory";
import {
  createShopwareBackend,
  type StoreApi,
  type VisitorStoreApi,
} from "../../server/adapters/shopware";
import {
  holiday,
  isDomainError,
  openingInterval,
  type Reservation,
  type TableOptions,
  type TableRequest,
  type Weekday,
} from "../../shared/domain";
import type { ReservationKey } from "../../server/ports";
import { testSession } from "./cart.contract";
import {
  NOW,
  type ReservationFixture,
  type ReservationScenario,
} from "./reservation.contract";

const ROOM = "0b1c0e3f6a5b4f0e8f0d1c2b3a495867";

function restaurant(scenario: ReservationScenario) {
  let now = NOW;
  let desk!: MemoryReservationDesk;
  const demo = demoSeed();
  const { reservations: _, ...config } = demo.shop.config;
  const shop = {
    ...demo.shop,
    config: {
      ...config,
      ...(scenario.offer && { reservations: scenario.offer }),
      ...(scenario.messageKey && {
        tableMessages: { key: scenario.messageKey },
      }),
    },
    openingHours: {
      intervals: ([1, 2, 3, 4, 5, 6, 7] as Weekday[]).flatMap((weekday) =>
        (scenario.isOpenLate
          ? [
              openingInterval("00:00", "01:30"),
              openingInterval("17:00", "24:00"),
            ]
          : [openingInterval("12:00", "22:00")]
        ).map((interval) => ({ weekday, interval })),
      ),
    },
    holidays: (scenario.holidays ?? []).map((day) =>
      holiday({ id: day, firstDay: day, lastDay: day }),
    ),
  };
  const backend = createMemoryBackend(
    {
      ...demo,
      shop,
      tables: scenario.tables.map((seats, index) => ({
        name: String(index + 1),
        room: { id: ROOM, name: "Terrasse" },
        seats,
      })),
    },
    { desk: (made) => (desk = made), now: () => now },
  );
  return {
    backend,
    shop,
    closeBook: () => desk.switchOff(true),
    forgetAccounts: () => desk.forgetAccounts(true),
    visitor: (who?: string) =>
      testSession(who && `token-of-${who.replaceAll(" ", "-")}`),
    customer: async (name: string) => {
      const session = testSession();
      const email = `${name}@example.com`;
      const login = () =>
        backend.customer.login(session, email, "a-long-password");
      await login().catch(() =>
        backend.customer.register(
          session,
          {
            email,
            password: "a-long-password",
            salutation: null,
            firstName: name,
            lastName: "Muster",
            business: false,
            billingAddress: {
              salutation: null,
              firstName: name,
              lastName: "Muster",
              company: null,
              department: null,
              street: "Musterstraße 1",
              additionalLine: null,
              postalCode: "12345",
              city: "Musterstadt",
              country: null,
              phone: null,
            },
            deliveryAddress: null,
          },
          "https://shop.example.com",
        ),
      );
      return session;
    },
    answer: desk.answer,
    wait: (minutes: number) => {
      now += minutes * 60_000;
    },
    switchOff: () => {
      delete (shop.config as { reservations?: unknown }).reservations;
    },
    received: () => desk.requests().map(({ request }) => request),
    sendWith: (key: string | null) => {
      Object.assign(shop.config, { tableMessages: key ? { key } : undefined });
    },
    devices: () => desk.requests().at(-1)!.devices,
  };
}

export const memoryReservations: ReservationFixture = {
  adapter: "memory",
  create: restaurant,
};

/** `group_too_large` → `groupTooLarge` */
const pluginWord = (word: string | null) =>
  word?.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()) ??
  null;

const pluginOptions = ({ wished, reason, options, ...rest }: TableOptions) => ({
  ...rest,
  wished: pluginWord(wished),
  reason: pluginWord(reason),
  options,
});

const pluginReservation = <T extends Reservation>({
  tables,
  answerBy,
  ...rest
}: T) => ({
  ...rest,
  tables: tables.map(({ name, room }) => ({ name, roomName: room })),
  holdUntil: answerBy,
});

/** The plugin's refusal, as ofetch throws it. */
export const pluginRefusal = (
  status: number,
  code: string,
  meta: object = {},
) =>
  Object.assign(new Error(`${status} ${code}`), {
    name: "FetchError",
    statusCode: status,
    status,
    data: { errors: [{ status: String(status), code, detail: "-", meta }] },
  });

/**
 * The plugin's Store API routes with their JSON (its README, "Table requests
 * by guests" and "In the account of a customer"), decided by the memory desk.
 * Its context tokens are the memory backend's.
 */
export const shopwareReservations: ReservationFixture = {
  adapter: "shopware",
  create: (scenario) => {
    const { backend: plugin, shop, ...restOf } = restaurant(scenario);
    const refused = (error: unknown) => {
      if (!isDomainError(error)) return error;
      const { code, details } = error;
      if (code === "reservations_off") {
        return pluginRefusal(409, "SHOPBITE__RESERVATIONS_OFF");
      }
      if (code === "reservation_not_available") {
        return pluginRefusal(
          409,
          "SHOPBITE__RESERVATION_NOT_AVAILABLE",
          pluginOptions(details.options as TableOptions),
        );
      }
      if (code === "rate_limited") {
        return pluginRefusal(429, "SHOPBITE__RESERVATION_TOO_MANY_REQUESTS", {
          retryAfter: details.retryAfterSeconds,
        });
      }
      if (code === "messages_off") {
        return pluginRefusal(409, "SHOPBITE__RESERVATION_PUSH_OFF");
      }
      if (code === "messages_key_changed") {
        return pluginRefusal(409, "SHOPBITE__RESERVATION_PUSH_KEY_CHANGED", {
          publicKey: details.key,
        });
      }
      if (code === "not_found") {
        return pluginRefusal(404, "SHOPBITE__RESERVATION_NOT_FOUND");
      }
      if (code === "unauthenticated") {
        return pluginRefusal(403, "FRAMEWORK__ROUTING_CUSTOMER_NOT_LOGGED_IN");
      }
      return pluginRefusal(409, "SHOPBITE__RESERVATION_STEP_NOT_POSSIBLE", {
        reservation: pluginReservation(details.reservation as Reservation),
      });
    };
    /** Its routes `…/push*` (the README, "Messages to guests"). */
    const push = async (
      key: ReservationKey,
      step: string | undefined,
      body: Record<string, unknown>,
    ) => {
      const { reservations } = plugin;
      const { endpoint, p256dh, auth, publicKey, language } = body as Record<
        string,
        string
      >;
      const answer = await (step === "subscribe"
        ? reservations.startMessages(key, {
            endpoint: endpoint!,
            p256dh: p256dh!,
            auth: auth!,
            language: language as "de",
            key: publicKey!,
          })
        : step === "unsubscribe"
          ? reservations.stopMessages(key, endpoint!)
          : reservations.findMessages(key, endpoint!));
      return {
        subscribed: answer.isOn,
        reference: answer.reference,
        reservation: pluginReservation(answer.reservation),
      };
    };
    const storeApi: StoreApi = {
      get: async <T>(path: string) => {
        if (path === "/context") return {} as T;
        if (path !== "/shopbite/config") throw new Error(`GET ${path}`);
        const { reservations, tableMessages } = shop.config as {
          reservations?: unknown;
          tableMessages?: { key: string };
        };
        return {
          isCheckoutEnabled: true,
          ...(reservations ? { reservations } : {}),
          ...(tableMessages && {
            reservationPush: { publicKey: tableMessages.key },
          }),
        } as T;
      },
      post: async <T>(
        path: string,
        body: Record<string, unknown>,
        options?: { headers?: Record<string, string> },
      ) => {
        const sender = { forwardedFor: options?.headers?.["x-forwarded-for"] };
        const { reservations } = plugin;
        try {
          switch (path) {
            case "/shopbite/reservation/options":
              return pluginOptions(
                await reservations.findTables(body as never, sender),
              ) as T;
            case "/shopbite/reservation": {
              const { code, ...reservation } = await reservations.request(
                { roomId: null, note: null, ...body } as TableRequest,
                sender,
              );
              return { code, ...pluginReservation(reservation) } as T;
            }
            case "/shopbite/reservation/push":
            case "/shopbite/reservation/push/subscribe":
            case "/shopbite/reservation/push/unsubscribe":
              return (await push(
                { code: body.code as string, sender },
                path.split("/")[4],
                body,
              )) as T;
            case "/shopbite/reservation/status":
              return pluginReservation(
                await reservations.getReservation(body.code as string, sender),
              ) as T;
            case "/shopbite/reservation/cancel":
              return pluginReservation(
                await reservations.cancel(body.code as string, sender),
              ) as T;
          }
        } catch (error) {
          throw refused(error);
        }
        throw new Error(`unexpected POST ${path}`);
      },
    };
    let isOlder = false;
    const ACCOUNT = "/shopbite/account/reservations";
    async function account(
      path: string,
      body: Record<string, unknown>,
      token: string | undefined,
    ) {
      const { reservations } = plugin;
      const session = testSession(token);
      if (isOlder) throw pluginRefusal(404, "0");
      try {
        if (!path) {
          const page = await reservations.listReservations(
            session,
            body.page as number,
            body.limit as number,
          );
          return {
            ...page,
            reservations: page.reservations.map(pluginReservation),
          };
        }
        const [, id, step, what] = path.split("/");
        if (step === "push") {
          return await push({ id: id!, session }, what, body);
        }
        return pluginReservation(
          step
            ? await reservations.cancelAccountReservation(session, id!)
            : await reservations.getAccountReservation(session, id!),
        );
      } catch (error) {
        throw refused(error);
      }
    }
    const visitorApi: VisitorStoreApi = {
      send: async <T>({
        method,
        path,
        body = {},
        contextToken,
        forwardedFor,
      }: Parameters<VisitorStoreApi["send"]>[0]) => {
        const answer = (data: unknown, token = contextToken ?? "new") => ({
          data: data as T,
          contextToken: token,
        });
        if (path.startsWith(ACCOUNT)) {
          return answer(
            await account(path.slice(ACCOUNT.length), body, contextToken),
          );
        }
        if (method === "DELETE" && path === "/account/customer") {
          await plugin.customer.deleteAccount(testSession(contextToken));
          return answer({}, "after-deletion");
        }
        if (path === "/shopbite/reservation" && contextToken) {
          const { code, ...reservation } = await plugin.reservations
            .request(
              { roomId: null, note: null, ...body } as TableRequest,
              { forwardedFor },
              testSession(contextToken),
            )
            .catch((error) => {
              throw refused(error);
            });
          return answer({ code, ...pluginReservation(reservation) });
        }
        return answer(
          await storeApi.post<T>(path, body, {
            headers: forwardedFor ? { "x-forwarded-for": forwardedFor } : {},
          }),
        );
      },
    };
    const backend = createShopwareBackend({
      storeApi,
      visitorApi,
      storeUrl: "https://shop.example.com",
      timeZone: "Europe/Berlin",
      log: () => {},
    });
    return {
      ...restOf,
      forgetAccounts: () => {
        isOlder = true;
      },
      backend,
    };
  },
};
