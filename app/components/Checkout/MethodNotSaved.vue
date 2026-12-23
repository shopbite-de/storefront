<script setup lang="ts">
/** Says at a choice of methods that the guest's pick was not saved. */
defineProps<{ failed: boolean }>();
</script>

<template>
  <p
    v-if="failed"
    role="alert"
    class="flex gap-3 rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
  >
    <span class="font-bold text-sb-danger" aria-hidden="true">!</span>
    <span>{{ $t("order.shared.methodNotSaved") }}</span>
  </p>
</template>
