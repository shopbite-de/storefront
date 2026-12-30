import {
  createMemoryBackend,
  demoSeed,
  type MemoryReservationDesk,
} from "../../server/adapters/memory";
import {
  createShopwareBackend,
  type StoreApi,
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
    answer: desk.answer,
    wait: (minutes: number) => {
      now += minutes * 60_000;
    },
    switchOff: () => {
      delete (shop.config as { reservations?: unknown }).reservations;
    },
    received: () => desk.requests().map(({ request }) => request),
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

const pluginReservation = ({ tables, answerBy, ...rest }: Reservation) => ({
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
 * by guests"), decided by the memory desk.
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
      if (code === "not_found") {
        return pluginRefusal(404, "SHOPBITE__RESERVATION_NOT_FOUND");
      }
      return pluginRefusal(409, "SHOPBITE__RESERVATION_STEP_NOT_POSSIBLE", {
        reservation: pluginReservation(details.reservation as Reservation),
      });
    };
    const storeApi: StoreApi = {
      get: async <T>(path: string) => {
        if (path === "/context") return {} as T;
        if (path !== "/shopbite/config") throw new Error(`GET ${path}`);
        const { reservations } = shop.config as {
          reservations?: unknown;
        };
        return {
          isCheckoutEnabled: true,
          ...(reservations ? { reservations } : {}),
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
    const backend = createShopwareBackend({
      storeApi,
      storeUrl: "https://shop.example.com",
      timeZone: "Europe/Berlin",
      log: () => {},
    });
    return { ...restOf, backend };
  },
};
