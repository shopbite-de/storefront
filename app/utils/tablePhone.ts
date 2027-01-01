/** A telephone number as the backend takes it with a request for a table. */
export function isTablePhone(text: string): boolean {
  const number = text.trim();
  return (
    /^\+?[0-9 ()/.-]+$/.test(number) &&
    number.length <= 40 &&
    number.replace(/\D/g, "").length >= 7
  );
}
