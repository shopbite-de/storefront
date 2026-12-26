<script setup lang="ts">
import type { NitroFetchRequest } from "nitropack";
import type { Dish, MenuListing } from "../../shared/domain";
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

// The failed search again. Its box stays until the answer is there, and
// takes the focus of its button along when it goes: on to the result.
const isRetrying = ref(false);
const attempts = ref(0);
const failedBox = useTemplateRef<HTMLElement>("failedBox");
const resultStatus = useTemplateRef<HTMLElement>("resultStatus");

async function retry() {
  const term = searchQuery.value;
  isRetrying.value = true;
  await refresh();
  if (term !== searchQuery.value) return;
  const hadFocus = failedBox.value?.contains(document.activeElement);
  attempts.value++;
  isRetrying.value = false;
  await nextTick();
  if (hadFocus) resultStatus.value?.focus();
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

const { data: fallbackDishes, refresh: refreshFallback } = useLazyAsyncData<
  readonly Dish[]
>(
  "search-fallback-listing",
  async () => {
    const result = await $fetch<MenuListing>(
      `/api/listing/${searchFallbackCategoryId}` as NitroFetchRequest,
    );
    return result.dishes;
  },
  { immediate: false },
);

// One dish sheet for the results and the fallback suggestions (#325).
const quickView = useProductQuickView(() => [
  ...dishes.value,
  ...(fallbackDishes.value ?? []),
]);

watch(showFallback, (visible) => {
  if (visible && !fallbackDishes.value) {
    refreshFallback();
  }
});

watch(currentSorting, async (val) => {
  if (val === SORTING_PLACEHOLDER || val === currentSortingOrder.value) return;
  await changeSorting(val);
});

const searchInput = ref(searchQuery.value);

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
  router.push({ name: "suche", query: { q: term } });
}
</script>

<template>
  <div
    class="mx-auto flex w-full max-w-(--sb-container) flex-col gap-6 px-4 pt-8 pb-16 font-body text-sb-ink sm:px-6 sm:pt-12 lg:px-8"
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
        v-slot="{ id, describedBy }"
        :label="$t('menu.search.fieldLabel')"
        class="flex-1"
      >
        <SbInput
          :id="id"
          v-model="searchInput"
          name="search"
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
    <div
      v-if="searchQuery && (hasFailed || isRetrying)"
      ref="failedBox"
      class="flex max-w-2xl flex-col items-start gap-3 rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
    >
      <!-- a new element after each attempt, so a screen reader reads it again -->
      <p :key="attempts" role="alert">
        <strong class="block">{{ $t("common.error.failedTitle") }}</strong>
        {{ $t("common.error.failedText") }}
      </p>
      <SbButton variant="secondary" :loading="isRetrying" @click="retry">{{
        $t("order.deliveryTime.retry")
      }}</SbButton>
    </div>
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
      <template v-if="showFallback && fallbackDishes?.length">
        <h2 class="font-display text-2xl">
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
      </template>
      <SbButton v-else variant="secondary" to="/" class="self-start">{{
        $t("menu.search.toHome")
      }}</SbButton>
    </template>
  </div>
</template>
