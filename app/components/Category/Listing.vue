<script setup lang="ts">
import Breadcrumb from "~/components/Category/Breadcrumb.vue";
import MenuBonCard from "~/components/Menu/BonCard.vue";

// A menu section lists up to 100 dishes; hydrating every card up front
// costs ~1 s of main-thread time on phones (#314).
const MenuBonCardWhenVisible = hydrateWhenVisible(MenuBonCard);

// Menu of #441: word-list index, section title, bon cards with quick add.
const { menuView } = useThemePreset();

const props = defineProps<{
  id: string;
}>();

const { id: sectionId } = toRefs(props);

const { section } = await useMenuSection(sectionId);
// The menu root (/speisekarte/) lists every dish in one list.
const menuRootId = await useMenuRootId()();

const selectedPropertyFilters = useState<string[]>(
  "listing-property-filters",
  () => [],
);

const {
  showSkeleton,
  loading,
  dishes,
  sortings,
  currentSorting: currentSortingOrder,
  filters: propertyFilters,
  changeSorting,
  setFilters,
  resetFilters: resetListingFilters,
} = useCategoryListing(props.id, selectedPropertyFilters.value);

async function resetFilters() {
  selectedPropertyFilters.value = [];
  await resetListingFilters();
}

useCategorySeo(section);
useMenuSectionSchema(section, dishes);

const quickView = useProductQuickView(dishes);

// A section with sub-sections lists its dishes under their sub-section (#487):
// direct dishes first, then one heading per sub-section in backoffice order.
// Navigation to them is the chip row (phones) and the word-list index (desktop).
const grouped = computed(() =>
  groupBySubsections(dishes.value, section.value?.children, {
    sectionId: props.id,
    menuRootId,
  }),
);

// Derived from the listing data instead of snapshotted at setup time, which
// would be a hydration mismatch (#239); see useSortingSelection.
const { currentSorting } = useSortingSelection(currentSortingOrder);
const presetSortingOptions = computed(() => toSortingOptions(sortings.value));

const selectedPropertyFiltersString = computed(() =>
  selectedPropertyFilters.value.join("|"),
);

// When the listing loads for a new section, drop any persisted filters whose
// option IDs don't exist in this section's available options.
watch(
  propertyFilters,
  (filters) => {
    if (selectedPropertyFilters.value.length === 0) return;

    const availableOptionIds = new Set(
      filters.flatMap((f) => f.options.map((o) => o.id)),
    );
    const valid = selectedPropertyFilters.value.filter((id) =>
      availableOptionIds.has(id),
    );

    if (valid.length !== selectedPropertyFilters.value.length) {
      selectedPropertyFilters.value = valid;
    }
  },
  { once: true },
);

let filterChain = Promise.resolve();

watch(selectedPropertyFiltersString, (newFilters, oldFilters) => {
  if (newFilters === oldFilters) return;
  // setFilters doesn't send an order, so the response falls back to the
  // default sorting; drop the override so the select follows it (#249).
  currentSorting.value = SORTING_PLACEHOLDER;
  const ids = [...selectedPropertyFilters.value];
  filterChain = filterChain
    .catch(() => {})
    .then(() => setFilters(ids))
    .catch(() => {});
});

watch(currentSorting, async (val) => {
  if (val === SORTING_PLACEHOLDER || val === currentSortingOrder.value) return;
  await changeSorting(val);
});

const moreThanOneFilterAndOption = computed<boolean>(
  () => propertyFilters.value.length > 0,
);

// The filter sheet is created on first use; mounting it with the page
// forced a layout of the whole listing (#314).
const filterDrawerMounted = ref(false);
const filterDrawerOpen = ref(false);

async function openFilterDrawer() {
  if (!filterDrawerMounted.value) {
    filterDrawerMounted.value = true;
    await nextTick();
  }
  filterDrawerOpen.value = true;
}
</script>

<template>
  <div
    class="mx-auto grid w-full max-w-(--sb-container) gap-x-12 px-4 pt-4 pb-16 font-body text-sb-ink sm:px-6 lg:grid-cols-[200px_minmax(0,1fr)_340px] lg:px-8 lg:pt-8"
  >
    <aside
      class="hidden lg:sticky lg:top-24 lg:block lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto"
    >
      <MenuCategoryIndex />
    </aside>

    <div class="min-w-0">
      <Breadcrumb :category-id="section?.id" />
      <MenuSectionHeader
        v-if="section"
        :section="section"
        :count="dishes.length"
      />
      <MenuOrderMode class="mb-4 lg:hidden" />
      <CategorySearchInput class="mb-4" />
      <!-- One row where the column has room for the longest sorting beside
           "Filter" in the widest preset (374 px), else two: the room decides,
           not the text's width. The system's font is narrower, so the button
           took the second row, and the dishes jumped, once the web font had
           loaded (#670). With filters chosen the button is wider and may
           wrap: the sorting stays readable. -->
      <div class="@container mb-4">
        <div
          class="flex flex-col items-start gap-3 @min-[23.5rem]:flex-row @min-[23.5rem]:items-center @min-[23.5rem]:justify-between"
          :class="{ 'flex-wrap': selectedPropertyFilters.length }"
        >
          <SbSelect
            v-model="currentSorting"
            :label="$t('menu.shared.sorting')"
            :placeholder="$t('menu.shared.sortingPlaceholder')"
            :options="presetSortingOptions"
            class="w-full max-w-72 min-w-0"
          />
          <template v-if="moreThanOneFilterAndOption">
            <!-- The right column holds the cart, so the filters live in a
               sheet on every screen size. -->
            <SbButton
              :variant="
                selectedPropertyFilters.length ? 'primary' : 'secondary'
              "
              aria-haspopup="dialog"
              class="shrink-0"
              @click="openFilterDrawer"
            >
              {{ $t("menu.listing.filter") }}
              <span v-if="selectedPropertyFilters.length" class="tabular-nums"
                >({{ selectedPropertyFilters.length }}
                <span class="sr-only">{{
                  $t("menu.listing.filterActive")
                }}</span>)</span
              >
            </SbButton>
            <SbSheet
              v-if="filterDrawerMounted"
              v-model:open="filterDrawerOpen"
              :title="$t('menu.listing.filter')"
            >
              <div class="flex flex-col gap-4">
                <CategoryFilterGroup
                  v-for="filter in propertyFilters"
                  :key="filter.id"
                  v-model="selectedPropertyFilters"
                  :filter="filter"
                />
              </div>
              <template #footer>
                <div class="flex gap-3">
                  <SbButton variant="secondary" block @click="resetFilters">{{
                    $t("menu.listing.resetFilters")
                  }}</SbButton>
                  <SbButton block @click="filterDrawerOpen = false">{{
                    $t(
                      "menu.listing.showDishes",
                      { count: dishes.length },
                      dishes.length,
                    )
                  }}</SbButton>
                </div>
              </template>
            </SbSheet>
          </template>
        </div>
      </div>

      <div
        v-if="showSkeleton"
        class="grid grid-cols-1 gap-3"
        aria-busy="true"
        :aria-label="$t('menu.listing.loading')"
      >
        <LazyProductCardSkeleton v-for="i in 6" :key="i" />
      </div>
      <div
        v-else-if="grouped"
        class="flex flex-col gap-6 transition-opacity duration-200"
        :class="{ 'pointer-events-none opacity-40': loading }"
      >
        <div v-if="grouped.direct.length" class="grid grid-cols-1 gap-3">
          <MenuBonCardWhenVisible
            v-for="dish in grouped.direct"
            :key="dish.id"
            :dish="dish"
            :photo="menuView === 'bonPhoto'"
            :href="dishLink(dish, section?.path ?? undefined)"
            @select="quickView.show"
          />
        </div>
        <section
          v-for="group in grouped.groups"
          :id="`u-${group.id}`"
          :key="group.id"
          :aria-labelledby="`u-${group.id}-titel`"
          class="scroll-mt-28"
        >
          <h2
            :id="`u-${group.id}-titel`"
            class="mb-3 font-display text-xl text-sb-ink"
          >
            {{ group.name }}
          </h2>
          <div class="grid grid-cols-1 gap-3">
            <MenuBonCardWhenVisible
              v-for="dish in group.dishes"
              :key="dish.id"
              :dish="dish"
              :photo="menuView === 'bonPhoto'"
              :href="dishLink(dish, section?.path ?? undefined)"
              @select="quickView.show"
            />
          </div>
        </section>
      </div>
      <div
        v-else
        class="grid grid-cols-1 gap-3 transition-opacity duration-200"
        :class="{ 'pointer-events-none opacity-40': loading }"
      >
        <MenuBonCardWhenVisible
          v-for="dish in dishes"
          :key="dish.id"
          :dish="dish"
          :photo="menuView === 'bonPhoto'"
          :href="dishLink(dish, section?.path ?? undefined)"
          @select="quickView.show"
        />
      </div>
      <LazyProductQuickView
        v-if="quickView.mounted.value"
        v-model:open="quickView.open.value"
        :dish="quickView.dish.value"
      />
    </div>

    <aside
      class="hidden lg:sticky lg:top-24 lg:block lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto"
    >
      <MenuCartPanel />
    </aside>
  </div>
</template>
