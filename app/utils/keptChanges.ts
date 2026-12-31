/*
 * Browser only: when the guest changed which reservations this device keeps
 * (#714). An answer that was asked for before that is older and must not
 * bring one back.
 */
let clock = 0;
let allForgottenAt = 0;
const changedAt = new Map<string, number>();

/** Taken before a request, for `hasKeptChanged` with its answer. */
export const keptMoment = (): number => clock;

export function noteKeptChange(id: string): void {
  changedAt.set(id, ++clock);
}

/** Logout, account deleted. */
export function noteAllForgotten(): void {
  allForgottenAt = ++clock;
}

export const areAllForgotten = (since: number): boolean =>
  allForgottenAt > since;

export const hasKeptChanged = (id: string, since: number): boolean =>
  areAllForgotten(since) || (changedAt.get(id) ?? 0) > since;
