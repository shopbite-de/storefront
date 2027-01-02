<script setup lang="ts">
/**
 * "Link" (#714): copies the address of this page, which is all the guest has:
 * no mail is sent. Its code stands nowhere on the page unless the browser
 * refuses the clipboard: then a window has it, to be copied by hand.
 */
const props = defineProps<{ code: string }>();
/** Kept on this device and not answered yet: its code is not known here. */
const isReady = computed(() => !!props.code && !props.code.startsWith("~"));
const link = ref("");
const isCopied = ref(false);
const isOpen = ref(false);
useBackCloses(isOpen);
const field = useTemplateRef<HTMLInputElement>("field");

async function copy() {
  if (!isReady.value) return;
  const { origin, pathname } = window.location;
  const address = `${origin}${pathname}#${props.code}`;
  try {
    await navigator.clipboard.writeText(address);
    isCopied.value = true;
  } catch {
    link.value = address;
    await nextTick();
    isOpen.value = true;
    await nextTick();
    field.value?.select();
  }
}
// another table: nothing of it is copied yet
watch(
  () => props.code,
  (now, before) => {
    if (!before.startsWith("~")) isCopied.value = false;
  },
);
</script>

<template>
  <div>
    <ReservationTile
      :icon="isCopied ? 'check' : 'link'"
      :label="$t(`reservation.ticket.${isCopied ? 'copied' : 'link'}`)"
      :name="$t(`reservation.status.${isCopied ? 'copied' : 'copyLink'}`)"
      :disabled="!isReady"
      @click="copy"
    />
    <span aria-live="polite" class="sr-only">{{
      isCopied ? $t("reservation.status.copied") : ""
    }}</span>
    <SbSheet
      v-if="link"
      v-model:open="isOpen"
      :title="$t('reservation.status.copyLink')"
      :description="$t('reservation.status.copyByHand')"
    >
      <input
        ref="field"
        :value="link"
        readonly
        :aria-label="$t('reservation.status.linkLabel')"
        class="mt-2 min-h-[50px] w-full rounded-sb-control border-[1.5px] border-sb-control bg-sb-surface px-3.5 text-base text-sb-ink focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-sb-focus"
      />
    </SbSheet>
  </div>
</template>
