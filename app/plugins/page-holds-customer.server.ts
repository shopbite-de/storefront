import type { Customer, KeptReservation } from "../../shared/domain";

/**
 * Tells the server whether the rendered page holds a customer's data (the
 * state of `useCustomer`, name and e-mail address in every page's payload):
 * `server/plugins/compress-html.ts` does not compress such a page when
 * another site may have opened it. A customer that could not be read
 * (undefined) counts as held.
 */
export default defineNuxtPlugin((nuxtApp) => {
  const event = useRequestEvent();
  const customer = useState<Customer | null | undefined>("customer");
  // the day and time of a table (#714) are the guest's own as well
  const kept = useState<readonly KeptReservation[] | undefined>(
    "kept-reservations",
  );
  nuxtApp.hook("app:rendered", () => {
    if (event)
      event.context.shopbitePageHoldsCustomer =
        customer.value !== null || !!kept.value?.length;
  });
});
