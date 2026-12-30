/**
 * The pages of table requests (#714) do not exist in a shop that has the
 * feature in preview off (`server/plugins/previews.ts`). In the browser
 * nothing links to them then.
 */
export function assertReservationsOn(): void {
  if (import.meta.client) return;
  const { context } = useRequestEvent() ?? {};
  if (!context?.shopbiteHasReservations) throw createNotFoundError();
}
