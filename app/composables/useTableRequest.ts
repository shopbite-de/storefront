import type {
  NoTableReason,
  RequestedReservation,
  Reservation,
  TableOption,
  TableOptions,
  TableWish,
} from "../../shared/domain";

export type TableRequestStep = "wish" | "options" | "details";

/** What went wrong, for the message of the step it is shown at. */
export type TableRequestProblem =
  | Readonly<{ kind: "failed" | "gone" | "refused" | "unanswered" }>
  /** Not to be told whether it arrived: starting over, or after a while. */
  | Readonly<{ kind: "unsettled" | "lapsed" }>
  | Readonly<{ kind: "limited"; minutes: number | null }>;

export type TableDetailsField = "name" | "phone" | "note";

/** The options come from one request of the server at 10 s. */
const OPTIONS_LIMIT_MS = 15_000;
/** The request too; its answer may be waited for a little longer. */
const REQUEST_LIMIT_MS = 20_000;
const CANCEL_LIMIT_MS = 20_000;
/** After a reload within this time the request is sent again by itself. */
const RESEND_WITHIN_MS = 120_000;
/** A longer wait is not worth telling in minutes. */
const LONG_WAIT_SECONDS = 3_600;

/**
 * A guest asks for a table (#714): wish, options, details, sent. The states
 * and events are the table in `test/nuxt/useTableRequest.test.ts`; change it
 * there first. The rules:
 *
 * - the backend decides; an answer to an older question is dropped
 * - what the guest typed stays, whatever is answered
 * - a request without a definite answer may have arrived: until there is one
 *   nothing of it can be changed and only the same attempt is sent, also
 *   after a reload
 * - starting over asks for its answer first and cancels it, so no request
 *   is left that the guest cannot see
 * - its name and number stay in the tab for half an hour at the most
 */
export function useTableRequest(
  /** Once per definite success: the reservation with its code. */
  onAnswer: (reservation: RequestedReservation) => void,
) {
  const step = ref<TableRequestStep>("wish");
  /** Day and time are empty until the form preselects them. */
  const wish = reactive({ people: 2, day: "", time: "" });
  /** The guest chose the day, or a time of it (#727). */
  let isDayAccepted = false;
  /**
   * What the options shown were asked with. The one source of the people a
   * request is shown and sent with; the time and the room are the option's.
   */
  const asked = ref<TableWish | null>(null);
  const answer = ref<TableOptions | null>(null);
  const option = ref<TableOption | null>(null);
  const details = reactive({ name: "", phone: "", note: "" });
  /** What of it came from the customer's account (#746). */
  let fromAccount: { name?: string; phone?: string } = {};
  const refusedFields = ref<readonly TableDetailsField[]>([]);
  const problem = ref<TableRequestProblem | null>(null);
  const isSearching = ref(false);
  const isSending = ref(false);
  /** Starting over: the open attempt is asked for and cancelled. */
  const isSettling = ref(false);
  /** The backend said that guests cannot ask online. */
  const isOff = ref(false);
  /** The request on its way or without a definite answer. */
  const attempt = ref<TableAttempt | null>(null);

  let search = 0;
  let isGone = false;
  /** The attempt was sent before and got no definite answer. */
  let wasUnanswered = false;
  onScopeDispose(() => {
    isGone = true;
    search++;
  });

  /**
   * Name and number of who is logged in, also when that comes late. Only
   * into what the guest has not touched: text they typed or emptied stays,
   * and what came from an account goes with its login.
   */
  const { customer, hasReservations } = useCustomer();
  watch(
    [customer, hasReservations, () => !!attempt.value],
    () => {
      if (attempt.value) return;
      const known = hasReservations.value ? customer.value : null;
      const next = {
        name: known ? `${known.firstName} ${known.lastName}`.trim() : "",
        // one the form would refuse is no help
        phone: isTablePhone(known?.phone ?? "") ? known!.phone!.trim() : "",
      };
      for (const field of ["name", "phone"] as const) {
        if (details[field] !== (fromAccount[field] ?? "")) continue;
        details[field] = next[field];
        fromAccount[field] = next[field] || undefined;
      }
    },
    { immediate: true },
  );

  /** Why there is nothing to choose: the guest is asked to call. */
  const none = computed<NoTableReason | "off" | null>(() =>
    isOff.value ? "off" : (answer.value?.reason ?? null),
  );

  function limited(error: unknown): TableRequestProblem {
    const seconds = Number(domainErrorDetails(error).retryAfterSeconds);
    return {
      kind: "limited",
      minutes:
        seconds > LONG_WAIT_SECONDS ? null : Math.ceil((seconds || 60) / 60),
    };
  }

  function show(options: TableOptions) {
    answer.value = options;
    option.value = null;
    const [only] = options.options;
    // a time after midnight may be offered for another night than the one
    // asked for: the guest sees which, and decides
    const isAsWished =
      options.wished === "free" && only?.day === asked.value?.day;
    if (isAsWished && only && options.options.length === 1) {
      option.value = only;
      step.value = "details";
    } else step.value = "options";
  }

  async function findTables() {
    if (isSearching.value || attempt.value) return;
    const mine = ++search;
    const question = { ...wish };
    problem.value = null;
    isSearching.value = true;
    try {
      const options = await postReservation<TableOptions>(
        "/options",
        question,
        OPTIONS_LIMIT_MS,
      );
      if (mine !== search) return;
      if (!Array.isArray(options?.options)) throw new Error("no answer");
      asked.value = question;
      show(options);
    } catch (error) {
      if (mine !== search) return;
      const code = domainErrorCode(error);
      if (code === "reservations_off") isOff.value = true;
      else {
        problem.value =
          code === "rate_limited" ? limited(error) : { kind: "failed" };
      }
    } finally {
      if (mine === search) isSearching.value = false;
    }
  }

  function choose(chosen: TableOption) {
    option.value = chosen;
    problem.value = null;
    step.value = "details";
  }

  function acceptDay() {
    isDayAccepted = true;
  }
  /** The time was another one: what nobody chose is preselected anew. */
  function preselectAgain() {
    if (!isDayAccepted) Object.assign(wish, { day: "", time: "" });
  }

  /** The guest wishes for something else than the options were asked with. */
  const isOutdated = () =>
    (["people", "day", "time"] as const).some(
      (part) => asked.value?.[part] !== wish[part],
    );

  /** Back to a step the page has shown, never while a request is open. */
  function goTo(target: TableRequestStep) {
    if (attempt.value) return;
    // an answer still on its way would take the guest elsewhere
    search++;
    isSearching.value = false;
    problem.value = null;
    const isThere =
      target === "wish" ||
      (!isOutdated() &&
        (target === "details" ? option.value : answer.value?.options.length));
    step.value = isThere ? target : "wish";
  }

  function send() {
    if (isSending.value || isSettling.value) return;
    if (!option.value || !asked.value) return;
    if (attempt.value && !attemptLeftMs(attempt.value)) return lapse();
    if (!attempt.value) {
      attempt.value = {
        request: {
          attemptId: newTableAttemptId(),
          people: asked.value.people,
          startsAt: option.value.startsAt,
          roomId: option.value.room.id,
          name: details.name.trim(),
          phone: details.phone.trim(),
          note: details.note.trim() || null,
        },
        option: option.value,
        wish: { ...asked.value },
        startedAt: Date.now(),
        sentAt: Date.now(),
      };
      wasUnanswered = false;
    }
    return deliver();
  }

  async function deliver() {
    const sent = { ...attempt.value!, sentAt: Date.now() };
    attempt.value = sent;
    keepTableAttempt(sent);
    planLapse(sent);
    problem.value = null;
    refusedFields.value = [];
    isSending.value = true;
    try {
      const reservation = await postReservation<RequestedReservation>(
        "",
        sent.request,
        REQUEST_LIMIT_MS,
      );
      // a hotspot's login page answers 200 too
      if (typeof reservation?.code !== "string") throw new Error("no answer");
      // the guest has left the page: the attempt waits there for them
      if (isGone) return;
      leaveTo(reservation);
      // still sending for the eye until the next page is there
      return;
    } catch (error) {
      if (isGone) return;
      refuse(error);
    }
    isSending.value = false;
  }

  /** The backend has no such request, and will have none. */
  const isRefusal = (code: string | undefined) =>
    code === "reservation_not_available" ||
    code === "reservations_off" ||
    code === "invalid_value" ||
    code === "validation_failed";

  function refuse(error: unknown) {
    const code = domainErrorCode(error);
    const refused = domainErrorDetails(error);
    // the code only: the error of a request carries its body
    console.error("[reservation] request", code ?? "no answer");
    const isDefinite =
      isRefusal(code) || (code === "rate_limited" && !wasUnanswered);
    if (!isDefinite) {
      wasUnanswered = true;
      problem.value =
        code === "rate_limited" ? limited(error) : { kind: "unanswered" };
      if (!attemptLeftMs(attempt.value!)) lapse();
      return;
    }
    attempt.value = null;
    dropTableAttempt();
    if (code === "reservations_off") isOff.value = true;
    else if (code === "rate_limited") problem.value = limited(error);
    else if (code === "reservation_not_available") {
      answer.value = refused.options as TableOptions;
      option.value = null;
      step.value = "options";
      problem.value = { kind: "gone" };
    } else {
      const fields = [refused.field, refused.fields].flat();
      refusedFields.value = (["name", "phone", "note"] as const).filter(
        (field) => fields.includes(field),
      );
      problem.value = { kind: "refused" };
    }
  }

  /** The restaurant has it: its page goes on from here. */
  function leaveTo(reservation: RequestedReservation) {
    dropTableAttempt();
    onAnswer(reservation);
  }

  /** To the first step; what the guest typed stays. */
  function giveUp() {
    attempt.value = null;
    dropTableAttempt();
    problem.value = null;
    option.value = null;
    step.value = "wish";
  }

  /**
   * The guest wants something else, but the request may have arrived: the
   * same attempt is asked for once more and cancelled. A table that the
   * restaurant has confirmed meanwhile stays: its page shows it, and the guest
   * can cancel it there. Without an answer the guest is told, and may start
   * over all the same.
   */
  async function startOver() {
    if (isSending.value || isSettling.value || !attempt.value) return;
    if (problem.value?.kind === "unsettled") return giveUp();
    problem.value = null;
    isSettling.value = true;
    let reservation: RequestedReservation | undefined;
    try {
      reservation = await postReservation<RequestedReservation>(
        "",
        attempt.value.request,
        REQUEST_LIMIT_MS,
      );
      if (typeof reservation?.code !== "string") throw new Error("no answer");
      if (reservation.state === "confirmed") {
        if (!isGone) leaveTo(reservation);
        return;
      }
      if (reservation.state === "requested") {
        const { state } = await postReservation<Reservation>(
          "/cancel",
          { code: reservation.code },
          CANCEL_LIMIT_MS,
        );
        if (state !== "cancelled") throw new Error("no answer");
      }
      if (!isGone) giveUp();
    } catch (error) {
      if (isGone) return;
      const code = domainErrorCode(error);
      console.error("[reservation] start over", code ?? "no answer");
      if (typeof reservation?.code === "string") {
        // it is there and not cancelled: its page shows it and can do that
        return leaveTo(reservation);
      }
      if (isRefusal(code)) {
        if (code === "reservations_off") isOff.value = true;
        giveUp();
      } else problem.value = { kind: "unsettled" };
    } finally {
      isSettling.value = false;
    }
    if (attempt.value && !attemptLeftMs(attempt.value)) lapse();
  }

  /** Too old to be kept: name and number go, also from the page. */
  function lapse() {
    const kept = keptTableAttempt();
    if (isGone || isSending.value || isSettling.value) return;
    if (!attempt.value || attemptLeftMs(attempt.value)) return;
    giveUp();
    Object.assign(details, { name: "", phone: "", note: "" });
    fromAccount = {};
    if (kept === "lapsed") problem.value = { kind: "lapsed" };
  }
  /** Goes on when the guest walks through the shop. */
  function planLapse(of: TableAttempt) {
    setTimeout(lapse, attemptLeftMs(of));
  }

  /** After mounting: a request this tab sent has no answer yet. */
  function resume() {
    const kept = keptTableAttempt();
    if (!kept) return;
    if (kept === "lapsed") {
      dropTableAttempt();
      problem.value = { kind: "lapsed" };
      return;
    }
    attempt.value = kept;
    wasUnanswered = true;
    option.value = kept.option;
    asked.value = kept.wish;
    Object.assign(wish, kept.wish);
    acceptDay();
    details.name = kept.request.name;
    details.phone = kept.request.phone;
    details.note = kept.request.note ?? "";
    step.value = "details";
    const since = Date.now() - kept.sentAt;
    if (since >= 0 && since < RESEND_WITHIN_MS) void deliver();
    else {
      problem.value = { kind: "unanswered" };
      planLapse(kept);
    }
  }

  return {
    step: readonly(step),
    wish,
    asked: readonly(asked),
    /** How many the options and the request are for. */
    people: computed(() => asked.value?.people ?? wish.people),
    answer: computed(() => answer.value),
    option: computed(() => option.value),
    details,
    refusedFields: readonly(refusedFields),
    problem: computed(() => problem.value),
    none,
    isSearching: readonly(isSearching),
    isSending: readonly(isSending),
    isSettling: readonly(isSettling),
    /** Sent and not answered: nothing of it can be changed. */
    isLocked: computed(() => !!attempt.value),
    acceptDay,
    preselectAgain,
    findTables,
    choose,
    goTo,
    send,
    startOver,
    resume,
  };
}
