/**
 * Messages to this device about a table (#748): `{ code }` or `{ kept }`, the
 * `endpoint` of the browser's subscription, and `wants`: true (with `p256dh`,
 * `auth` and `key`, the restaurant's the browser has subscribed with), false,
 * or nothing to ask how it stands. Answers `{ isOn, reference, reservation }`;
 * 409 `messages_off`, `messages_key_changed` with `details.key`, or
 * `reservation_not_cancellable` with `details.reservation`.
 */
export default defineEventHandler((event) => answerLinkMessages(event));
