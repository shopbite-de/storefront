/* Name and number as the backend takes them with a request for a table. */

export const TABLE_NAME_MAX = 100;

export function isTablePhone(text: string): boolean {
  const number = text.trim();
  return (
    /^\+?[0-9 ()/.-]+$/.test(number) &&
    number.length <= 40 &&
    number.replace(/\D/g, "").length >= 7
  );
}
