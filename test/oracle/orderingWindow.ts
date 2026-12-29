/**
 * The ordering window of the ShopBite plugin (`OrderingWindow::decide()` and
 * `closedReason()` of 1.17.0), ported line by line, to compare what the
 * checkout offers with what the plugin accepts. It shares nothing with
 * `app/utils/orderDays.ts` on purpose. `orderingWindow.json` holds answers
 * of the PHP code itself (`ordering-window.php`); `orderDays.spec.ts` checks
 * the port against them.
 */
export type PluginRow = Readonly<{
  day: number;
  opens: string;
  closes: string;
}>;
export type PluginCase = Readonly<{
  timeZone: string;
  rows: readonly PluginRow[];
  /** Whole days, `YYYY-MM-DD`. */
  holidays: readonly string[];
  /** Lead time in minutes, 1 to 1440 (0: tests only). */
  lead: number;
  preorderDays: number;
}>;

const GRACE_MINUTES = 5;
const MINUTE = 60_000;

const formats = new Map<string, Intl.DateTimeFormat>();
/** `Y-m-d H:i` in a time zone. */
function wallOf(at: number, zone: string): string {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("sv-SE", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    formats.set(zone, format);
  }
  return format.format(at);
}
const dateOf = (at: number, zone: string) => wallOf(at, zone).slice(0, 10);

const set = new Map<string, number>();
function setTime(date: string, minutes: number, zone: string): number {
  const key = `${date} ${minutes} ${zone}`;
  let at = set.get(key);
  if (at === undefined) set.set(key, (at = findTime(date, minutes, zone)));
  return at;
}

/** PHP's setTime(): the first pass of a time, a skipped one as much later. */
function findTime(date: string, minutes: number, zone: string): number {
  const wall = Date.parse(`${date}T00:00:00Z`) + minutes * MINUTE;
  const wanted = new Date(wall).toISOString().slice(0, 16).replace("T", " ");
  // every offset a zone can have, the furthest ahead first
  for (let offset = 14 * 60; offset >= -12 * 60; offset -= 15) {
    const at = wall - offset * MINUTE;
    if (wallOf(at, zone) === wanted) return at;
  }
  // skipped: by the offset of the day before
  const dayBefore = wall - 24 * 60 * MINUTE;
  const shown = Date.parse(`${wallOf(dayBefore, zone).replace(" ", "T")}:00Z`);
  return wall - (shown - dayBefore);
}

const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / 86_400_000;
const weekday = (date: string) => new Date(date).getUTCDay() || 7;
const minutesOf = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

type Span = [opens: number, closes: number];

function intervals(shop: PluginCase, date: string): Span[] {
  return shop.rows
    .filter((row) => row.day === weekday(date))
    .map((row) => {
      const start = setTime(date, minutesOf(row.opens), shop.timeZone);
      let end = setTime(date, minutesOf(row.closes), shop.timeZone);
      if (end <= start) {
        // modify('+1 day'): the same time on the clock
        const [day, time] = wallOf(end, shop.timeZone).split(" ");
        end = setTime(addDays(day!, 1), minutesOf(time!), shop.timeZone);
      }
      return [start, end];
    });
}

function secondPass(at: number, zone: string): number {
  const again = [60, 30].find(
    (minutes) => wallOf(at + minutes * MINUTE, zone) === wallOf(at, zone),
  );
  return at + (again ?? 0) * MINUTE;
}

function services(shop: PluginCase, date: string): Span[] {
  const zone = shop.timeZone;
  const nextDate = addDays(date, 1);
  const midnight = setTime(nextDate, 0, zone);
  return intervals(shop, date).map(([opens, ends]) => {
    let closes = ends;
    if (closes === midnight && opens > setTime(date, 0, zone)) {
      for (const [nextOpens, nextCloses] of intervals(shop, nextDate)) {
        if (nextOpens === midnight && dateOf(nextCloses, zone) === nextDate) {
          closes = Math.max(closes, nextCloses);
        }
      }
    }
    return [opens, secondPass(closes, zone)];
  });
}

/** `today`, `later`, or the key of the refusal. */
export function decide(
  shop: PluginCase,
  now: number,
  wishedAt: number,
): string {
  const zone = shop.timeZone;
  const minute = Math.floor(now / MINUTE) * MINUTE;
  const today = dateOf(minute, zone);
  const earliest = minute + (shop.lead - GRACE_MINUTES) * MINUTE;
  const isHoliday = (date: string) => shop.holidays.includes(date);
  if (wishedAt < Math.min(minute, earliest)) return "wish-past";

  const day = dateOf(wishedAt, zone);
  let refusal: string | null = null;
  for (const serviceDay of [addDays(day, -1), day]) {
    const ahead = daysBetween(today, serviceDay);
    for (const [opens, closes] of services(shop, serviceDay)) {
      if (wishedAt < opens || wishedAt > closes) continue;
      let reason: string | null = null;
      if (ahead <= 0) {
        if (isHoliday(serviceDay) || isHoliday(today)) reason = "wish-holiday";
        else if (wishedAt < earliest) reason = "wish-too-soon";
      } else if (ahead > shop.preorderDays) reason = "wish-too-far";
      else if (isHoliday(serviceDay)) reason = "wish-holiday";
      else if (wishedAt < opens + shop.lead * MINUTE) reason = "wish-closed";
      if (reason === null) return ahead <= 0 ? "today" : "later";
      refusal ??= reason;
    }
  }
  if (refusal) return refusal;
  if (daysBetween(today, day) > shop.preorderDays) return "wish-too-far";
  return isHoliday(day) ? "wish-holiday" : "wish-closed";
}

const TIME_ZONES = [
  "Europe/Berlin",
  "Europe/Berlin",
  "America/New_York",
  "Pacific/Auckland",
  // its clock changes by half an hour
  "Australia/Lord_Howe",
  "Asia/Kolkata",
];
/** Both clock changes of these zones in 2027 (UTC). */
const CHANGES: Record<string, readonly string[]> = {
  "Europe/Berlin": ["2027-03-28T01:00Z", "2027-10-31T01:00Z"],
  "America/New_York": ["2027-03-14T07:00Z", "2027-11-07T06:00Z"],
  "Pacific/Auckland": ["2027-04-03T14:00Z", "2027-09-25T14:00Z"],
  "Australia/Lord_Howe": ["2027-04-03T15:00Z", "2027-10-02T15:30Z"],
};

/** Numbers that look random and are the same in every run (mulberry32). */
export function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A restaurant and a moment nobody would think of. */
export function randomCase(random: () => number): {
  shop: PluginCase;
  now: number;
} {
  const upTo = (n: number) => Math.floor(random() * n);
  const pick = <T>(list: readonly T[]) => list[upTo(list.length)]!;
  const clock = (minutes: number) =>
    `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const timeZone = pick(TIME_ZONES);
  const changes = CHANGES[timeZone];
  const now =
    changes && random() < 0.6
      ? // from two days before a clock change to a few hours after it
        Date.parse(pick(changes)) + (upTo(54 * 60) - 48 * 60) * MINUTE
      : Date.parse("2027-01-01T00:00Z") + upTo(365 * 1440) * MINUTE;

  const grid = pick([1, 5, 15, 30]);
  const rows: PluginRow[] = [];
  for (let day = 1; day <= 7; day++) {
    if (random() < 0.15) continue;
    const kind = random();
    if (kind < 0.1) rows.push({ day, opens: "00:00", closes: "24:00" });
    else if (kind < 0.45) {
      const opens = upTo(1440 / grid) * grid;
      const closes = random() < 0.2 ? 1440 : upTo(1440 / grid) * grid;
      rows.push({ day, opens: clock(opens), closes: clock(closes) });
    } else {
      rows.push({
        day,
        opens: clock(660 + upTo(6) * 15),
        closes: clock(840 + upTo(6) * 15),
      });
      rows.push({
        day,
        opens: clock(1020 + upTo(20) * 15),
        closes: pick([
          "22:00",
          "23:59",
          "24:00",
          "00:00",
          "01:30",
          "02:30",
          "03:15",
        ]),
      });
      // the same night entered as two rows
      if (random() < 0.3) {
        rows.push({ day, opens: "00:00", closes: pick(["01:00", "02:30"]) });
      }
    }
  }
  const today = dateOf(now, timeZone);
  const holidays = Array.from({ length: upTo(4) }, () =>
    addDays(today, upTo(17) - 1),
  );
  const lead = pick([1, 5, 15, 30, 45, 60, 90, 120, 600, 1440]);
  const preorderDays = pick([0, 1, 2, 7, 14]);
  return { shop: { timeZone, rows, holidays, lead, preorderDays }, now };
}
