<script setup lang="ts">
/**
 * The link is all the guest has (#714): no mail is sent. Its code stands nowhere on the page unless the browser
 * refuses the clipboard: then it can be copied by hand.
 */
const props = defineProps<{ code: string }>();
const { hasPhone } = useReservationWords();
/** Kept on this device and not answered yet: its code is not known here. */
const isReady = computed(() => !props.code.startsWith("~"));
const link = ref("");
const isCopied = ref(false);
const field = useTemplateRef<HTMLInputElement>("field");

async function copy() {
  const { origin, pathname } = window.location;
  const address = `${origin}${pathname}#${props.code}`;
  try {
    await navigator.clipboard.writeText(address);
    isCopied.value = true;
  } catch {
    link.value = address;
    await nextTick();
    field.value?.focus();
    field.value?.select();
  }
}
</script>

<template>
  <div class="flex flex-col gap-3 rounded-sb-card bg-sb-muted p-5">
    <!-- as high as the words that take its place in the end, and the largest
         text of the page: it is there before the answer, so it is the LCP -->
    <p class="min-h-[2lh] text-[17px] font-semibold">
      {{ $t("reservation.status.keepLink") }}
    </p>
    <input
      v-if="link"
      ref="field"
      :value="link"
      readonly
      :aria-label="$t('reservation.status.linkLabel')"
      class="min-h-[50px] w-full rounded-sb-control border-[1.5px] border-sb-control bg-sb-surface px-3.5 text-base text-sb-ink focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-sb-focus"
    />
    <SbButton
      v-else
      variant="secondary"
      block
      :disabled="!isReady"
      @click="copy"
    >
      <template v-if="isCopied" #leading><SbIcon name="check" /></template>
      <span aria-live="polite">{{
        $t(
          isCopied
            ? "reservation.status.copied"
            : "reservation.status.copyLink",
        )
      }}</span>
    </SbButton>
    <p class="text-sm text-sb-ink-muted">
      {{
        $t(
          hasPhone
            ? "reservation.status.otherDeviceCall"
            : "reservation.status.otherDevice",
        )
      }}
    </p>
  </div>
</template>
