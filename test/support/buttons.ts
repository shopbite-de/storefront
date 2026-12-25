type Attributes = { attributes: (key: string) => string | undefined };

/** Whether a press does something: a loading button is only `aria-disabled`. */
export const canBePressed = (button: Attributes) =>
  button.attributes("disabled") === undefined &&
  button.attributes("aria-disabled") === undefined;
