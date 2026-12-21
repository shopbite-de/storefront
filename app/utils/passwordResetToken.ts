/**
 * The token of a password reset link (its `hash` parameter). It is a
 * one-time secret: the reset page takes it off the address bar once read
 * and keeps it for this tab only (sessionStorage), so a reload or a tab the
 * browser restores still shows the form. Never in a cookie, never sent
 * anywhere but with the new password, never logged.
 */
const RESET_TOKEN_KEY = "shopbite-password-reset";

/** The token a link's query value carries: a non-empty string, else null. */
export function resetTokenOf(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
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
