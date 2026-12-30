import type {
  NoTableReason,
  RequestedReservation,
  TableOption,
  TableOptions,
  TableWish,
} from "../../shared/domain";

export type TableRequestStep = "wish" | "options" | "details";

/** What went wrong, for the message of the step it is shown at. */
export type TableRequestProblem =
  | Readonly<{ kind: "failed" | "gone" | "refused" | "unanswered" }>
  | Readonly<{ kind: "limited"; minutes: number | null }>;

export type TableDetailsField = "name" | "phone" | "note";

/** The options come from one request of the server at 10 s. */
const OPTIONS_LIMIT_MS = 15_000;
/** The request too; its answer may be waited for a little longer. */
const REQUEST_LIMIT_MS = 20_000;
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
 */
export function useTableRequest(
  /** Once per definite success: the reservation with its code. */
  onAnswer: (reservation: RequestedReservation) => void,
) {
  const step = ref<TableRequestStep>("wish");
  const wish = reactive({ people: 2, day: "", time: "" });
  /** What the options shown were asked with. */
  const asked = ref<TableWish | null>(null);
  const answer = ref<TableOptions | null>(null);
  const option = ref<TableOption | null>(null);
  const details = reactive({ name: "", phone: "", note: "" });
  const refusedFields = ref<readonly TableDetailsField[]>([]);
  const problem = ref<TableRequestProblem | null>(null);
  const isSearching = ref(false);
  const isSending = ref(false);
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
    if (options.wished === "free" && only && options.options.length === 1) {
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

  /** Back to a step the page has shown, never while a request is open. */
  function goTo(target: TableRequestStep) {
    if (attempt.value) return;
    // an answer still on its way would take the guest elsewhere
    search++;
    isSearching.value = false;
    problem.value = null;
    step.value =
      target === "details" && !option.value
        ? "wish"
        : target === "options" && !answer.value?.options.length
          ? "wish"
          : target;
  }

  function send() {
    if (isSending.value || !option.value) return;
    if (!attempt.value) {
      attempt.value = {
        request: {
          attemptId: newTableAttemptId(),
          people: answer.value?.people ?? wish.people,
          startsAt: option.value.startsAt,
          roomId: option.value.room.id,
          name: details.name.trim(),
          phone: details.phone.trim(),
          note: details.note.trim() || null,
        },
        option: option.value,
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
      dropTableAttempt();
      onAnswer(reservation);
      // still sending for the eye until the next page is there
      return;
    } catch (error) {
      if (isGone) return;
      refuse(error);
    }
    isSending.value = false;
  }

  function refuse(error: unknown) {
    const code = domainErrorCode(error);
    const refused = domainErrorDetails(error);
    // the code only: the error of a request carries its body
    console.error("[reservation] request", code ?? "no answer");
    const isDefinite =
      code === "reservation_not_available" ||
      code === "reservations_off" ||
      code === "invalid_value" ||
      code === "validation_failed" ||
      (code === "rate_limited" && !wasUnanswered);
    if (!isDefinite) {
      wasUnanswered = true;
      problem.value =
        code === "rate_limited" ? limited(error) : { kind: "unanswered" };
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

  /** The guest gives a request without an answer up. */
  function startOver() {
    if (isSending.value) return;
    attempt.value = null;
    dropTableAttempt();
    problem.value = null;
    option.value = null;
    step.value = "wish";
  }

  /** After mounting: a request this tab sent has no answer yet. */
  function resume() {
    const kept = keptTableAttempt();
    if (!kept) return;
    attempt.value = kept;
    wasUnanswered = true;
    option.value = kept.option;
    wish.people = kept.request.people;
    details.name = kept.request.name;
    details.phone = kept.request.phone;
    details.note = kept.request.note ?? "";
    step.value = "details";
    const since = Date.now() - kept.sentAt;
    if (since >= 0 && since < RESEND_WITHIN_MS) void deliver();
    else problem.value = { kind: "unanswered" };
  }

  return {
    step: readonly(step),
    wish,
    asked: readonly(asked),
    answer: computed(() => answer.value),
    option: computed(() => option.value),
    details,
    refusedFields: readonly(refusedFields),
    problem: computed(() => problem.value),
    none,
    isSearching: readonly(isSearching),
    isSending: readonly(isSending),
    /** Sent and not answered: nothing of it can be changed. */
    isLocked: computed(() => !!attempt.value),
    findTables,
    choose,
    goTo,
    send,
    startOver,
    resume,
  };
}
