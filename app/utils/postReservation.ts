/**
 * A request to `/api/reservations*` (#714) that ends after `ms`. All are
 * POST, reads too: a reservation's code must stand in no address.
 */
export const postReservation = <T>(
  path: "" | "/options" | "/status" | "/cancel" | "/kept" | "/forget",
  body: Readonly<Record<string, unknown>>,
  ms: number,
): Promise<T> =>
  answeredWithin(
    ms,
    (signal) =>
      $fetch(`/api/reservations${path}`, {
        method: "POST",
        body: { ...body },
        signal,
      }) as Promise<T>,
  );
