/**
 * The shipping and payment method of the visitor's next order
 * (`CheckoutSelection`); a visitor without a session gets the shop's
 * defaults and no session. `?settled=1` answers after the visitor's writes
 * that still run here: the browser asks so when it gave up a write, which
 * may wait for its turn and land later. Other reads never wait.
 */
export default defineEventHandler((event) =>
  answerVisitor(
    event,
    "read",
    (backend, session) => backend.checkout.getSelection(session),
    { exclusiveRead: getQuery(event).settled === "1" },
  ),
);
