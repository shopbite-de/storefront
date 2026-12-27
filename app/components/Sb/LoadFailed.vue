<script setup lang="ts">
/**
 * The box of a load that failed, with a button to try it again. While
 * `loading` keep it mounted. The focused button goes away with the box:
 * `leave` asks the parent to take the focus, or it would be lost.
 */
const props = defineProps<{
  title: string;
  text: string;
  loading: boolean;
}>();
const emit = defineEmits<{ retry: []; leave: [] }>();

const attempts = ref(0);
watch(
  () => props.loading,
  (loading) => {
    if (!loading) attempts.value++;
  },
);

const box = useTemplateRef<HTMLElement>("box");
onBeforeUnmount(() => {
  if (box.value?.contains(document.activeElement)) emit("leave");
});
</script>

<template>
  <div
    ref="box"
    class="flex flex-col items-start gap-3 rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
  >
    <!-- a new element after each attempt, so a screen reader reads it again -->
    <p :key="attempts" role="alert">
      <strong class="block">{{ title }}</strong>
      {{ text }}
    </p>
    <SbButton variant="secondary" :loading="loading" @click="emit('retry')">{{
      $t("order.deliveryTime.retry")
    }}</SbButton>
  </div>
</template>
