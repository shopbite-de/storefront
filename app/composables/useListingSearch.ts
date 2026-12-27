import type { NitroFetchRequest } from "nitropack";
import type { Ref } from "vue";
import type { MenuListing } from "../../shared/domain";

/**
 * The dishes found for `query` from the BFF (`/api/search`, MenuListing).
 * Another term loads by itself; the dishes of the term before stay until
 * its answer is there, so what `dishes` holds belongs to `query` only while
 * `isAnswered`. A term without an answer has either `isLoading` or
 * `hasFailed`.
 */
export function useListingSearch(query: Ref<string>) {
  // the guest's sorting, for the term it was chosen for, and that term's
  // answer, if there was one: `listing` may still hold the term before
  let sorting:
    { term: string; order: string; answer?: MenuListing | null } | undefined;

  const load = useLazyAsyncData(
    () => `search-${query.value}`,
    async (_nuxtApp, { signal }): Promise<MenuListing | null> => {
      const term = query.value;
      if (sorting?.term !== term) sorting = undefined;
      const order = sorting?.order;
      if (!term) return null;
      try {
        return await $fetch<MenuListing>("/api/search" as NitroFetchRequest, {
          query: { query: term, ...(order && { order }) },
          signal,
        });
      } catch (error) {
        // a failed sorting keeps the dishes the guest sees
        if (sorting?.term === term && sorting.answer) return sorting.answer;
        throw error;
      }
    },
  );
  const { data: listing, status, refresh } = load;

  const dishes = computed(() => listing.value?.dishes ?? []);
  const sortings = computed(() => listing.value?.sortings ?? []);
  const currentSorting = computed(() => listing.value?.sorting ?? undefined);

  const isAnswered = computed(() => status.value === "success");
  const hasFailed = computed(() => status.value === "error");
  // `idle` too: on a client-side navigation the load starts after the setup
  const isLoading = computed(() => !isAnswered.value && !hasFailed.value);

  async function changeSorting(order: string) {
    const term = query.value;
    const before = sorting?.term === term ? sorting.answer : undefined;
    sorting = {
      term,
      order,
      answer: isAnswered.value ? listing.value : before,
    };
    await refresh();
  }

  return {
    dishes,
    sortings,
    currentSorting,
    isLoading,
    isAnswered,
    hasFailed,
    changeSorting,
    refresh,
    /** For the server's rendering: settles once the first load has ended. */
    loaded: load.then(() => undefined),
  };
}
