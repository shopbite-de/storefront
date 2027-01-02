<script setup lang="ts">
import type { RouteLocationRaw } from "vue-router";

/**
 * Base button (#440). Renders a NuxtLink when `to` is set, otherwise a
 * <button>. Styled only through the preset tokens; minimum height 44 px.
 * While `loading` it cannot be pressed and keeps the focus.
 */
const props = withDefaults(
  defineProps<{
    variant?: "primary" | "secondary" | "tint" | "ghost" | "quiet";
    size?: "md" | "lg";
    to?: RouteLocationRaw;
    type?: "button" | "submit" | "reset";
    block?: boolean;
    /** Long text runs over several lines instead of out of the button. */
    wrap?: boolean;
    disabled?: boolean;
    loading?: boolean;
  }>(),
  {
    variant: "primary",
    size: "md",
    to: undefined,
    type: "button",
    block: false,
    wrap: false,
    disabled: false,
    loading: false,
  },
);

// in an SbForm that is not hydrated yet the browser would submit it (#586)
const formReady = inject(formReadyKey, null);
const awaitsForm = computed(
  () => props.type === "submit" && formReady?.value === false,
);

const { isDisabled, attributes, onBlur, onClickCapture } =
  useLoadingButton(props);

const VARIANTS = {
  primary:
    "bg-sb-primary text-sb-on-primary hover:bg-sb-primary-hover border-transparent",
  secondary: "bg-sb-surface text-sb-ink border-sb-control hover:bg-sb-muted",
  tint: "bg-sb-primary-tint text-sb-primary-ink border-transparent hover:brightness-95",
  ghost:
    "bg-transparent text-sb-primary-ink border-transparent hover:bg-sb-muted",
  // a way out beside what the page is for
  quiet:
    "bg-transparent text-sb-ink border-transparent underline underline-offset-4 hover:bg-sb-muted",
} as const;

const classes = computed(() => [
  "inline-flex items-center justify-center gap-2 rounded-sb-control border-[1.5px] font-body font-bold transition-colors",
  "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-sb-focus",
  "disabled:cursor-not-allowed disabled:opacity-60 aria-disabled:cursor-not-allowed aria-disabled:opacity-60",
  props.size === "lg" ? "min-h-13 px-6 text-base" : "min-h-11 px-4 text-[15px]",
  props.block ? "w-full" : "",
  props.wrap ? "py-1.5 text-center text-balance" : "whitespace-nowrap",
  VARIANTS[props.variant],
]);
</script>

<template>
  <NuxtLink
    v-if="to && !disabled"
    :to="to"
    :class="classes"
    :aria-busy="loading || undefined"
  >
    <slot name="leading" />
    <slot />
    <slot name="trailing" />
  </NuxtLink>
  <button
    v-else
    ref="button"
    :type="type"
    :class="classes"
    :disabled="isDisabled || awaitsForm"
    v-bind="attributes"
    @blur="onBlur"
    @click.capture="onClickCapture"
  >
    <slot name="leading" />
    <slot />
    <slot name="trailing" />
  </button>
</template>
