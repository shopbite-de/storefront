/** A press as the browser reports it: only a pointer's click has a count. */
export const press = (button: Element, by: "keyboard" | "pointer") =>
  button.dispatchEvent(
    new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail: by === "keyboard" ? 0 : 1,
    }),
  );

/** Enter goes down on a button; whether the browser would press it. */
export const enterDown = (button: Element, repeat = false) =>
  button.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      repeat,
      bubbles: true,
      cancelable: true,
    }),
  );
