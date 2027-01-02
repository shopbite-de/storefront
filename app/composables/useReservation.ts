import type {
  CalendarEntry,
  FollowedReservation,
  Reservation,
  ReservationState,
} from "../../shared/domain";
import type { TableRef } from "../../worker/tableMessages/protocol";

/** A state's words, `reservation.status.<state>.*`. */
const KNOWN: Readonly<Record<ReservationState, true>> = {
  requested: true,
  confirmed: true,
  declined: true,
  expired: true,
  cancelled: true,
  over: true,
};

export type ReservationProblem = "incomplete" | "unknown" | "off" | "failed";

/** So long after opening the page asks every 15 s, then once a minute. */
const EAGER_MS = 10 * 60_000;
const CALM_PAUSE_MS = 60_000;
/**
 * After the press for the calendar entry, until an answer says that the file
 * has gone out: how long it takes is not known here, or whether it comes.
 */
const ENTRY_PAUSES_MS = [1_000, 3_000, 10_000];
/** One request of the server at 10 s. */
const READ_LIMIT = 15_000;
const CANCEL_LIMIT = 20_000;

/** How a reservation is asked for: the one thing its pages differ in. */
export type ReservationAccess = Readonly<{
  /** What an address can name; for anything else nothing is asked. */
  shape: RegExp;
  read: (what: "status" | "cancel", of: string) => Promise<FollowedReservation>;
  /** How the service worker asks for it (#748). */
  tableRef: (of: string, kept: string | null) => TableRef | null;
}>;

/** By the code of its link, or `~<id>` of one this device keeps. */
const BY_LINK: ReservationAccess = {
  shape: /^(~[\w-]{16}|[\w-]{20,100})$/,
  read: (what, of) =>
    postReservation<FollowedReservation>(
      `/${what}`,
      of.startsWith("~") ? { kept: of.slice(1) } : { code: of },
      what === "cancel" ? CANCEL_LIMIT : READ_LIMIT,
    ),
  tableRef: (of, kept) => {
    if (kept) return { kept };
    return of.startsWith("~") ? null : { code: of };
  },
};

/**
 * A reservation by the code of its link (#714), read again while the
 * restaurant may still answer. The states and events are the table in
 * `test/nuxt/useReservation.test.ts`; change it there first.
 *
 * - `requested`: every 15 s, after ten minutes every minute; `expired` every
 *   minute, because the restaurant may answer late; after failures in a row
 *   30, then 60 s. The other states ask nothing by themselves
 * - a hidden page asks nothing; coming back it asks at once, but never
 *   within 15 s of the last request, in every state that can still change
 * - the press for the calendar entry asks again, in every state: the browser
 *   fetches the file by itself, and the table may have changed meanwhile
 * - an answer older than the newest one is dropped, also than a cancel's
 *
 * The code goes into the bodies of the requests only. Instead of a code
 * there may be `~<id>` of one this device keeps: `keptCode` then is the
 * code from its first answer. An answer that was asked for before the guest
 * took it off the device, or logged out, does not bring it back.
 *
 * In the customer's account (#746) `code` is its id there, and `access` asks
 * with the login instead (`useAccountReservation`). All the rest is the same.
 */
export function useReservation(
  code: Readonly<Ref<string>>,
  access: ReservationAccess = BY_LINK,
) {
  const { note } = useKeptReservations();
  const reservation = shallowRef<Reservation | null>(null);
  /** The code of the one asked for by its id. */
  const keptCode = ref<string | null>(null);
  /** Its id, while this device keeps it. */
  const keptId = ref<string | null>(null);
  const calendar = shallowRef<CalendarEntry | null>(null);
  const messages = shallowRef<FollowedReservation["messages"] | null>(null);
  const hasRoomForMessages = useState<true | undefined>(ROOM_FOR_MESSAGES);
  const hasRoomForCalendar = useState<true | undefined>(ROOM_FOR_CALENDAR);
  /** Another link is another table, whatever was asked about the last one. */
  const opening = ref(0);
  /** This page has offered an entry; whether it was taken is not certain. */
  const wasOffered = ref(false);
  const problem = ref<ReservationProblem | null>(null);
  const isLoading = ref(true);
  const isCancelling = ref(false);
  const cancelProblem = ref<"failed" | "tooLate" | null>(null);

  let order = answerOrder();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: symbol | undefined;
  let openedAt = 0;
  let askedAt = -Infinity;
  let askedAtDevice = 0;
  let failures = 0;
  /** What is left of `ENTRY_PAUSES_MS`. */
  let entryPauses: number[] = [];

  const isEnded = () =>
    problem.value === "unknown" ||
    problem.value === "off" ||
    problem.value === "incomplete" ||
    ["declined", "cancelled", "over"].includes(reservation.value?.state ?? "");

  /** Null: nothing more to ask for as long as the guest stays. */
  function pause(): number | null {
    if (isEnded()) return null;
    if (failures) return statusPause(failures);
    if (calendar.value?.taken === "same") entryPauses = [];
    const next = entryPauses.shift();
    if (next !== undefined) return next;
    const { state, startsAt } = reservation.value ?? {};
    if (state === "expired") {
      return Date.parse(startsAt!) > shopNow().getTime() ? CALM_PAUSE_MS : null;
    }
    if (state !== "requested") return null;
    return performance.now() - openedAt < EAGER_MS
      ? STATUS_PAUSE_MS
      : CALM_PAUSE_MS;
  }

  function plan(wait: number | null) {
    clearTimeout(timer);
    if (import.meta.server || wait === null) return;
    if (document.visibilityState !== "visible") return;
    timer = setTimeout(() => void load(), Math.max(0, wait));
  }

  const read = (what: "status" | "cancel") =>
    access.read(what, code.value).then((answer) => {
      // a hotspot's login page answers 200 too
      if (!KNOWN[answer?.state]) throw new Error("no answer");
      return answer;
    });

  function take(
    {
      code: itsCode,
      kept,
      calendar: entry,
      messages: offer,
      ...answer
    }: FollowedReservation,
    since = keptMoment(),
  ) {
    const id = kept ?? keptId.value;
    // without the cookie this device does not keep it, whatever it was told
    const isKept = !!id && note(id, kept ? answer : null, since) && !!kept;
    keptId.value = isKept ? kept : null;
    if (itsCode) keptCode.value = itsCode;
    reservation.value = answer;
    calendar.value = entry ?? null;
    if (entry) hasRoomForCalendar.value = true;
    if (entry?.file) wasOffered.value = true;
    messages.value = offer ?? null;
    if (offer) hasRoomForMessages.value = true;
    problem.value = null;
    failures = 0;
  }

  function fail(error: unknown) {
    const reason = domainErrorCode(error);
    if (reason === "not_found") {
      if (keptId.value) note(keptId.value, null);
      keptId.value = null;
      problem.value = "unknown";
    } else if (reason === "reservations_off") problem.value = "off";
    else {
      failures++;
      // the last known state stays; without one the page says so
      if (!reservation.value) problem.value = "failed";
    }
  }

  async function load() {
    if (running || isCancelling.value || isEnded()) return;
    clearTimeout(timer);
    const mine = (running = Symbol("read"));
    askedAt = performance.now();
    askedAtDevice = Date.now();
    const isNewest = order.ask();
    const since = keptMoment();
    isLoading.value = true;
    try {
      const answer = await read("status");
      if (running !== mine) return;
      if (isNewest()) take(answer, since);
    } catch (error) {
      if (running !== mine) return;
      if (isNewest(false)) fail(error);
    }
    running = undefined;
    isLoading.value = false;
    plan(pause());
  }

  /** The guest has pressed the link to the calendar file. */
  function entryAsked() {
    if (isEnded()) return;
    entryPauses = [...ENTRY_PAUSES_MS];
    plan(entryPauses.shift()!);
  }

  async function cancel(): Promise<boolean> {
    if (isCancelling.value) return false;
    isCancelling.value = true;
    cancelProblem.value = null;
    clearTimeout(timer);
    // what is read meanwhile may be older than the cancel
    running = undefined;
    order.outdate();
    const of = code.value;
    const since = keptMoment();
    let isDone = true;
    try {
      const answer = await read("cancel");
      if (of === code.value) take(answer, since);
    } catch (error) {
      const reason = domainErrorCode(error);
      console.error("[reservation] cancel", reason ?? "no answer");
      if (of !== code.value) return true;
      if (reason === "reservation_not_cancellable") {
        const { reservation: now } = domainErrorDetails(error);
        if (now) {
          const kept = keptId.value ?? undefined;
          take({ ...(now as Reservation), ...(kept && { kept }) }, since);
        }
        cancelProblem.value = "tooLate";
      } else if (reason === "not_found" || reason === "reservations_off") {
        fail(error);
      } else {
        cancelProblem.value = "failed";
        isDone = false;
      }
    } finally {
      isCancelling.value = false;
      isLoading.value = false;
    }
    plan(pause());
    return isDone;
  }

  function comeBack() {
    if (document.visibilityState !== "visible") return clearTimeout(timer);
    if (isEnded() || isCancelling.value) return;
    const since = Math.max(
      performance.now() - askedAt,
      Date.now() - askedAtDevice,
    );
    // its connection may have died while the phone was locked
    if (running && since >= STATUS_PAUSE_MS) running = undefined;
    if (!running) plan(entryPauses.length ? 0 : STATUS_PAUSE_MS - since);
  }
  const restore = (event: PageTransitionEvent) => {
    if (event.persisted) comeBack();
  };

  /** Another link, or the first one; `known`: its request's own answer. */
  function open(known?: FollowedReservation | null) {
    opening.value++;
    order = answerOrder();
    running = undefined;
    clearTimeout(timer);
    failures = 0;
    entryPauses = [];
    cancelProblem.value = null;
    keptCode.value = null;
    keptId.value = code.value.startsWith("~") ? code.value.slice(1) : null;
    reservation.value = null;
    calendar.value = null;
    messages.value = null;
    wasOffered.value = false;
    // the request's own answer cannot tell whether the browser took a cookie
    if (known) {
      const keeps = import.meta.client && navigator.cookieEnabled;
      take(keeps ? known : { ...known, kept: undefined });
    }
    openedAt = performance.now();
    problem.value = access.shape.test(code.value) ? null : "incomplete";
    isLoading.value = false;
    if (problem.value) return;
    if (known) {
      askedAt = performance.now();
      askedAtDevice = Date.now();
      plan(pause());
    } else void load();
  }

  onMounted(() => {
    document.addEventListener("visibilitychange", comeBack);
    window.addEventListener("pageshow", restore);
  });
  onScopeDispose(() => {
    running = undefined;
    if (import.meta.server) return;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", comeBack);
    window.removeEventListener("pageshow", restore);
  });

  return {
    reservation: computed(() => reservation.value),
    /** What the page says about the guest's calendar (#747). */
    calendar: computed(() => {
      const { file = null, taken = null } = calendar.value ?? {};
      /** There may be an entry in the calendar, and the table is gone. */
      const isLeft =
        reservation.value?.state === "cancelled" &&
        (wasOffered.value || !!taken);
      return {
        /** Something may have to be said while the guest looks at the page. */
        hasRoom: !!calendar.value || isLeft,
        file,
        /** The entry this device has taken is not the table as it is now. */
        isChanged: !!file && taken === "other",
        isLeft,
      };
    }),
    /** That the restaurant can send messages about this one (#748). */
    messages: computed(() => messages.value),
    /** They may come with an answer, while the guest looks at the page. */
    hasRoomForMessages: computed(() => !!hasRoomForMessages.value),
    /** There may be an entry for the calendar, now or after an answer. */
    hasRoomForCalendar: computed(() => !!hasRoomForCalendar.value),
    opening: readonly(opening),
    /** The table for the worker; null while the page has none to show. */
    tableRef: computed(() =>
      reservation.value ? access.tableRef(code.value, keptId.value) : null,
    ),
    keptCode: readonly(keptCode),
    keptId: readonly(keptId),
    problem: readonly(problem),
    isLoading: readonly(isLoading),
    isCancelling: readonly(isCancelling),
    cancelProblem,
    open,
    reload: load,
    entryAsked,
    cancel,
  };
}
