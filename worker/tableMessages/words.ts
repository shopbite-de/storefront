/**
 * The words of a message (#748), written on the device: what the push service
 * carries is encrypted, and what stands on a locked screen names the day, the
 * time and how the table stands, never a guest. In the shop's language: one
 * language per shop (ADR 0002), like the page the guest said yes on.
 */
export type Words = Readonly<
  Record<
    | "confirmed"
    | "declined"
    | "moved"
    | "reminder"
    | "news"
    | "look"
    | "at"
    | "night"
    | "unanswered"
    | "cancelled"
    | "questions",
    string
  >
>;

/**
 * The kinds of messages: an answer replaces the one before it and takes a
 * reminder away. A new kind is a line here and its words in `worker.json`;
 * without them it reads as `news`.
 */
const KINDS = {
  confirmed: { words: "confirmed", isReminder: false },
  declined: { words: "declined", isReminder: false },
  moved: { words: "moved", isReminder: false },
  // by the restaurant: for one the guest cancels none is sent
  cancelled: { words: "cancelled", isReminder: false },
  reminder24: { words: "reminder", isReminder: true },
  reminder2: { words: "reminder", isReminder: true },
} as const satisfies Record<
  string,
  { words: keyof Words; isReminder: boolean }
>;

/** What the backend has sent, as far as it can be read. */
export type TableMessage = Readonly<{
  reference: string;
  /** Null: of a kind, or in a form, this worker does not know. */
  kind: keyof typeof KINDS | null;
  isReminder: boolean;
  date: string;
  time: string;
  /** Moved by the restaurant before it has answered. */
  isUnanswered: boolean;
  /** When it was sent (ms); 0: unknown. */
  sentAt: number;
}>;

const text = (value: unknown, shape: RegExp): string | null =>
  typeof value === "string" && shape.test(value) ? value : null;

/** Null: not even which table it is about can be told. */
export function readMessage(data: unknown): TableMessage | null {
  const from = Object(data) as Record<string, unknown>;
  const reference = text(from.reference, /^[\w-]{1,100}$/);
  if (!reference) return null;
  const date = text(from.date, /^\d{4}-\d\d-\d\d$/);
  const time = text(from.time, /^([01]\d|2[0-3]):[0-5]\d$/);
  const kind =
    from.version === 1 &&
    date &&
    time &&
    !Number.isNaN(Date.parse(date)) &&
    Object.hasOwn(KINDS, String(from.kind))
      ? (from.kind as keyof typeof KINDS)
      : null;
  return {
    reference,
    kind,
    isReminder: !!kind && KINDS[kind].isReminder,
    date: date ?? "",
    time: time ?? "",
    isUnanswered: from.state === "requested",
    sentAt: Number.isSafeInteger(from.sentAt) ? (from.sentAt as number) : 0,
  };
}

const fill = (words: string, values: Record<string, string>) =>
  words.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? "");

/** A visit before 5 belongs to the evening before, as on the page. */
const NIGHT_ENDS = "05:00";

export function wordsOf(
  message: TableMessage | null,
  words: Words,
  language: string,
): { title: string; body: string } {
  if (!message?.kind) return { title: words.news, body: words.look };
  const day = (back = 0) =>
    new Intl.DateTimeFormat(language, {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }).format(Date.parse(message.date) - back * 86_400_000);
  const isNight = message.time < NIGHT_ENDS;
  const at = fill(words.at, {
    day: isNight ? fill(words.night, { from: day(1), day: day() }) : day(),
    time: message.time,
  });
  const more =
    message.kind === "cancelled"
      ? words.questions
      : message.isUnanswered && words.unanswered;
  return {
    title: words[KINDS[message.kind].words],
    body: more ? `${at}. ${more}` : at,
  };
}
