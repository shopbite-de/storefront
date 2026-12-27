<script setup lang="ts">
/** Search from the menu page; results open on /suche. */
const router = useRouter();
// where the browser sends the form itself, until the scripts run
const results = router.resolve({ name: "suche" }).href;

const id = useId();
const query = useSearchText(id);

function submit() {
  const term = query.value.trim();
  if (!term) return;
  router.push({ name: "suche", query: { q: term } });
}
</script>

<template>
  <form
    role="search"
    method="get"
    :action="results"
    class="flex gap-2 font-body"
    @submit.prevent="submit"
  >
    <label :for="id" class="sr-only">{{ $t("menu.searchInput.label") }}</label>
    <SbInput
      :id="id"
      v-model="query"
      name="q"
      autocomplete="off"
      type="search"
      enterkeyhint="search"
      :placeholder="$t('menu.searchInput.placeholder')"
      class="flex-1"
    />
    <SbIconButton
      :label="$t('menu.searchInput.submit')"
      type="submit"
      variant="tint"
      class="size-[50px]"
    >
      <SbIcon name="search" />
    </SbIconButton>
  </form>
</template>
