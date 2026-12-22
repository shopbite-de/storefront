import type { InjectionKey, Ref } from "vue";

/**
 * Whether the `SbForm` around a submit button is hydrated (#586): until
 * then the browser would submit it itself, so `SbButton` stays disabled.
 */
export const formReadyKey: InjectionKey<Readonly<Ref<boolean>>> =
  Symbol("sb-form-ready");
