/**
 * How the base buttons (`SbButton`, `SbIconButton`) wait: a browser takes
 * the focus from a button that gets the `disabled` attribute, and keyboard
 * and screen reader users start again at the top of the page. A loading
 * button is therefore only `aria-disabled` and swallows its clicks, which
 * covers Enter in a field of its form too: the browser clicks the submit
 * button for that. One that is disabled when the loading ends keeps the
 * focus the same way until the guest moves on.
 */
export function useLoadingButton(
  props: Readonly<{ disabled?: boolean; loading?: boolean }>,
) {
  const button = useTemplateRef<HTMLButtonElement>("button");
  const holdsFocus = ref(false);
  watch(
    () => props.loading,
    (loading) => {
      holdsFocus.value =
        !loading && !!button.value && document.activeElement === button.value;
    },
  );

  const isInert = computed(() => !!(props.disabled || props.loading));
  const isDisabled = computed(
    () => !!props.disabled && !props.loading && !holdsFocus.value,
  );

  return {
    /** For the `disabled` attribute. */
    isDisabled,
    /** For `v-bind`: what a button needs that is inert but not disabled. */
    attributes: computed(() => ({
      "aria-disabled": (isInert.value && !isDisabled.value) || undefined,
      "aria-busy": props.loading || undefined,
    })),
    onBlur() {
      holdsFocus.value = false;
    },
    /** In the capture phase: before the listeners of the page. */
    onClickCapture(event: Event) {
      if (!isInert.value) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
  };
}
