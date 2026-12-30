import { shopLocale } from "#shopbite-locale";

/**
 * How the pages of table requests (#714) name a day, a table and the
 * telephone. A visit after midnight belongs to the evening before, but its
 * date is the next one: it is named as a night.
 */
export function useReservationWords() {
  const { t } = useI18n();
  const contact = useShopContact();

  /** "in der Nacht auf Samstag, 2. Januar" */
  const inTheNightTo = (date: string) =>
    t("reservation.shared.night", {
      from: longDay(shiftDate(date, -1), shopLocale.language),
      day: longDay(date, shopLocale.language),
    });
  /** The same as the start of a line. */
  function nightTo(date: string): string {
    const words = inTheNightTo(date);
    return (
      words.charAt(0).toLocaleUpperCase(shopLocale.language) + words.slice(1)
    );
  }
  /** The day of a visit; `day`: the one whose opening it is in. */
  function visitDay(startsAt: string, day: string, timeZone: string): string {
    const { date } = restaurantNow(new Date(startsAt), timeZone);
    return date > day ? nightTo(date) : longDay(day, shopLocale.language);
  }
  const visitTime = (startsAt: string, day: string, timeZone: string) =>
    t("reservation.shared.at", {
      day: visitDay(startsAt, day, timeZone),
      time: clockOf(startsAt, timeZone),
    });
  const tableName = (table: string, room: string) =>
    t("reservation.shared.table", { table, room });

  /** Whether the shop has a number to call. */
  const hasPhone = computed(() => !!contact.value.telephone);
  /** The text, and to call; without a number the text alone. */
  const orCall = (
    text: string,
    call:
      "pleaseCall" | "mayCall" | "callFirst" | "withQuestions" = "pleaseCall",
  ) => (hasPhone.value ? `${text} ${t(`reservation.shared.${call}`)}` : text);

  return {
    inTheNightTo,
    nightTo,
    visitDay,
    visitTime,
    tableName,
    hasPhone,
    orCall,
  };
}
