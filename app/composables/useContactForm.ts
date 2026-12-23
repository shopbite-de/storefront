import { z } from "zod";

/**
 * Contact form logic (#445, ADR 0001 step 7): the checks and the message
 * to the restaurant through the BFF (`POST /api/contact`), which checks the
 * fields again and hands the message to the backend. The form asks for no
 * salutation (the backend gets "not given"); first name, last name and
 * phone are required when the restaurant requires them (`/api/contact/form`).
 */
export const contactFormSchema = z.object({
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  // the messages are keys (ADR 0002), translated by the form
  email: z.string().email("contact.form.errors.email"),
  phone: z.string().optional(),
  // the shortest subject and message count without the spaces around them
  subject: z
    .string()
    .refine((value) => value.trim().length >= 3, "contact.form.errors.subject"),
  comment: z
    .string()
    .refine(
      (value) => value.trim().length >= 10,
      "contact.form.errors.comment",
    ),
  hp: z.string().optional(),
});

export type ContactFormData = z.output<typeof contactFormSchema>;

export function useContactForm() {
  /**
   * Sends the message and returns the restaurant's confirmation text, or
   * `fallbackMessage`. A filled honeypot pretends success without sending
   * anything (the server ignores it too).
   */
  async function send(data: ContactFormData, fallbackMessage: string) {
    if (data.hp) {
      console.warn("Honeypot filled, submission ignored.");
      return fallbackMessage;
    }
    const answer = await limitedFetch<{ confirmation: string | null }>(
      "/api/contact",
      {
        method: "POST",
        body: {
          firstName: data.firstName || null,
          lastName: data.lastName || null,
          email: data.email,
          phone: data.phone || null,
          subject: data.subject,
          message: data.comment,
        },
      },
    );
    return answer?.confirmation?.trim() || fallbackMessage;
  }

  return { send };
}
