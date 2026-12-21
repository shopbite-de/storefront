/**
 * The token of a password reset link (its `hash` parameter). It is a
 * one-time secret: the reset page takes it off the address bar once read
 * and keeps it for this tab only (sessionStorage), so a reload or a tab the
 * browser restores still shows the form. Never in a cookie, never sent
 * anywhere but with the new password, never logged.
 */
const RESET_TOKEN_KEY = "shopbite-password-reset";

/**
 * The shape the BFF takes for a link's token (`LINK_VALUE` in
 * server/utils/accountRoutes.ts; test/unit/passwordResetToken.spec.ts keeps
 * the two alike). Anything else is a mangled link that can never succeed.
 */
const RESET_TOKEN = /^[A-Za-z0-9_.~+/=-]{1,512}$/;

/** The token a link's query value carries, or null when it has none. */
export function resetTokenOf(value: unknown): string | null {
  return typeof value === "string" && RESET_TOKEN.test(value) ? value : null;
}

/**
 * Whether the backend refused the token itself (unknown, used, expired or
 * malformed), so a new attempt needs a new link; a refused password is not.
 */
export function refusesResetToken(
  code: string | undefined,
  details: Record<string, unknown>,
): boolean {
  if (code === "not_found") return true;
  if (code !== "invalid_value" && code !== "validation_failed") return false;
  const fields = Array.isArray(details.fields) ? details.fields : [];
  return details.field === "token" || fields.includes("token");
}

/** Keeps the token for this tab (browser only). */
export function keepResetToken(token: string): void {
  try {
    sessionStorage.setItem(RESET_TOKEN_KEY, token);
  } catch {
    // no storage (private mode, blocked): a reload asks for a new link
  }
}

/** The token this tab kept, or null (browser only). */
export function keptResetToken(): string | null {
  try {
    return resetTokenOf(sessionStorage.getItem(RESET_TOKEN_KEY));
  } catch {
    return null;
  }
}

/** Forgets the token: the password is set, or the backend refused it. */
export function dropResetToken(): void {
  try {
    sessionStorage.removeItem(RESET_TOKEN_KEY);
  } catch {
    // no storage: nothing was kept
  }
}
