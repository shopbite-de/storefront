/**
 * The text of a search field that the server renders with `initial`. A
 * guest can type into it before the scripts run; `v-model` would then
 * replace that text with `initial` on hydration, so it is read from the
 * field first (#665). `id` is the field's id. The field needs
 * `autocomplete="off"`: else the browser puts the text of an earlier visit
 * back into it (back, reload), which is not what the guest typed now.
 */
export function useSearchText(id: string, initial = "") {
  const text = ref(initial);
  if (import.meta.client && useNuxtApp().isHydrating) {
    const field = document.getElementById(id);
    // `defaultValue` is what the server sent
    if (
      field instanceof HTMLInputElement &&
      field.value !== field.defaultValue
    ) {
      text.value = field.value;
    }
  }
  return text;
}
