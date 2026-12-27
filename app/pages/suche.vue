<script setup lang="ts">
import type { Dish } from "../../shared/domain";
import MenuBonCard from "~/components/Menu/BonCard.vue";

// Cards hydrate as they scroll into view, see Category/Listing.vue (#314).
const MenuBonCardWhenVisible = hydrateWhenVisible(MenuBonCard);

definePageMeta({
  layout: "listing",
});

const { t } = useI18n();
useSeoMeta({
  title: t("menu.search.title"),
});

const route = useRoute();
const router = useRouter();
const { searchFallbackCategoryId } = useRuntimeConfig().public.shopBite;

const searchQuery = computed(() => String(route.query.q ?? "").trim());

const {
  dishes,
  sortings,
  currentSorting: currentSortingOrder,
  isLoading,
  isAnswered,
  hasFailed,
  changeSorting,
  refresh,
  loaded,
} = useListingSearch(searchQuery);

// Derived from the listing data instead of snapshotted at setup time, which
// rendered the placeholder on the server and the actual sorting on the
// client: a hydration mismatch (#295, same as #239 in Category/Listing.vue).
const { currentSorting } = useSortingSelection(currentSortingOrder);

// Another term (e.g. the guest searches again from this page) comes in the
// default sorting; drop the override so the select follows it.
watch(searchQuery, () => {
  currentSorting.value = SORTING_PLACEHOLDER;
  isRetrying.value = false;
});

useSearchTracking(searchQuery, dishes, isAnswered);

// The failed search again. Its box stays until the answer is there.
const isRetrying = ref(false);
const resultStatus = useTemplateRef<HTMLElement>("resultStatus");

async function retry() {
  const term = searchQuery.value;
  isRetrying.value = true;
  await refresh();
  if (term === searchQuery.value) isRetrying.value = false;
}

async function focusResult() {
  await nextTick();
  resultStatus.value?.focus();
}

// Fallback: fetch a curated category listing when search returns no results.
// The category should have a dynamic product group assigned in Shopware.
const showFallback = computed(
  () =>
    !!searchQuery.value &&
    isAnswered.value &&
    dishes.value.length === 0 &&
    !!searchFallbackCategoryId,
);

const SUGGESTIONS_WAIT_MS = 1_000;

const { data: fallbackDishes, refresh: refreshFallback } = useLazyAsyncData<
  readonly Dish[] | undefined
>(
  "search-fallback-listing",
  () => {
    const suggestions = $fetch<readonly Dish[]>("/api/search/suggestions", {
      retry: 0,
    });
    if (import.meta.client) return suggestions;
    // The page does not wait for them longer than this; settled here, so an
    // answer that is late cannot get into the page's data without its HTML.
    // Not null: that would count as loaded, and the browser would not ask.
    return Promise.race([
      suggestions,
      new Promise<undefined>((resolve) =>
        setTimeout(resolve, SUGGESTIONS_WAIT_MS),
      ),
    ]);
  },
  { immediate: false },
);

// One dish sheet for the results and the fallback suggestions (#325).
const quickView = useProductQuickView(() => [
  ...dishes.value,
  ...(fallbackDishes.value ?? []),
]);

// A page loaded directly brings them along: loaded in the browser they would
// be its largest paint, a second or more after the first (LCP).
onServerPrefetch(async () => {
  await loaded;
  if (showFallback.value) await refreshFallback();
});

// Immediate: on a page loaded directly the answer is there from the start, and
// the suggestions may be missing (late or failed on the server).
watch(
  showFallback,
  (visible) => {
    if (visible && !fallbackDishes.value) refreshFallback();
  },
  { immediate: true },
);

watch(currentSorting, async (val) => {
  if (val === SORTING_PLACEHOLDER || val === currentSortingOrder.value) return;
  await changeSorting(val);
  // it failed: the select says how the list is sorted, and can be used again
  if (!isLoading.value && val !== currentSortingOrder.value) {
    currentSorting.value = SORTING_PLACEHOLDER;
  }
});

const searchFieldId = useId();
const searchInput = useSearchText(searchFieldId, searchQuery.value);
// back and forward: the field says what the page shows
watch(searchQuery, (term) => {
  searchInput.value = term;
});

// Presets (#445): bon cards, a labelled search form and a native select.
const { menuView } = useThemePreset();
const sortingOptions = computed(() => toSortingOptions(sortings.value));
const resultLabel = computed(() =>
  t(
    "menu.search.result",
    { count: dishes.value.length, query: searchQuery.value },
    dishes.value.length,
  ),
);

function submitSearch() {
  const term = searchInput.value.trim();
  if (!term) return;
  // the address stays the same, so nothing else would load it again
  if (term === searchQuery.value && hasFailed.value) return retry();
  router.push({ name: "suche", query: { q: term } });
}
</script>

<!-- At least a screen high: the footer stays out of sight while the results
     change, so it does not jump. -->
<template>
  <div
    class="mx-auto flex min-h-svh w-full max-w-(--sb-container) flex-col gap-6 px-4 pt-8 pb-16 font-body text-sb-ink sm:px-6 sm:pt-12 lg:px-8"
  >
    <LazyProductQuickView
      v-if="quickView.mounted.value"
      v-model:open="quickView.open.value"
      :dish="quickView.dish.value"
    />
    <h1 class="font-display text-4xl leading-tight sm:text-5xl">
      {{ $t("menu.search.title") }}
    </h1>
    <form
      role="search"
      method="get"
      class="flex max-w-2xl flex-col gap-3 sm:flex-row sm:items-end"
      @submit.prevent="submitSearch"
    >
      <SbField
        :id="searchFieldId"
        v-slot="{ id, describedBy }"
        :label="$t('menu.search.fieldLabel')"
        class="flex-1"
      >
        <SbInput
          :id="id"
          v-model="searchInput"
          name="q"
          autocomplete="off"
          type="search"
          enterkeyhint="search"
          :aria-describedby="describedBy"
        />
      </SbField>
      <SbButton type="submit" size="lg">
        <SbIcon name="search" />
        {{ $t("menu.searchInput.submit") }}
      </SbButton>
    </form>

    <!-- a failed search has found neither nothing nor something -->
    <SbLoadFailed
      v-if="searchQuery && (hasFailed || isRetrying)"
      class="max-w-2xl"
      :title="$t('common.error.failedTitle')"
      :text="$t('common.error.failedText')"
      :loading="isRetrying"
      @retry="retry"
      @leave="focusResult"
    />
    <div
      v-else-if="searchQuery"
      class="flex max-w-2xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <p
        ref="resultStatus"
        role="status"
        tabindex="-1"
        class="text-sb-ink-muted"
      >
        <template v-if="isLoading">{{ $t("menu.search.searching") }}</template>
        <template v-else>{{ resultLabel }}</template>
      </p>
      <SbSelect
        v-if="sortingOptions.length > 1 && dishes.length > 1"
        v-model="currentSorting"
        :label="$t('menu.shared.sorting')"
        :placeholder="$t('menu.shared.sortingPlaceholder')"
        :options="sortingOptions"
        class="sm:w-72"
      />
    </div>

    <div
      v-if="dishes.length > 0"
      class="grid max-w-3xl grid-cols-1 gap-3"
      :class="{ 'pointer-events-none opacity-40': isLoading }"
    >
      <MenuBonCardWhenVisible
        v-for="dish in dishes"
        :key="dish.id"
        :dish="dish"
        :photo="menuView === 'bonPhoto'"
        :href="dishLink(dish)"
        @select="quickView.show"
      />
    </div>
    <template v-else-if="searchQuery && isAnswered">
      <section
        v-if="showFallback && fallbackDishes?.length"
        aria-labelledby="search-suggestions"
        class="flex flex-col gap-6"
      >
        <h2 id="search-suggestions" class="font-display text-2xl">
          {{ $t("menu.search.fallbackTitle") }}
        </h2>
        <div class="grid max-w-3xl grid-cols-1 gap-3">
          <MenuBonCardWhenVisible
            v-for="dish in fallbackDishes"
            :key="dish.id"
            :dish="dish"
            :photo="menuView === 'bonPhoto'"
            :href="dishLink(dish)"
            @select="quickView.show"
          />
        </div>
      </section>
      <SbButton v-else variant="secondary" to="/" class="self-start">{{
        $t("menu.search.toHome")
      }}</SbButton>
    </template>
  </div>
</template>
