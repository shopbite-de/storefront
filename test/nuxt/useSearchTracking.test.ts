import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { nextTick, ref } from "vue";
import { dish } from "../support/dishes";
import { useSearchTracking } from "../../app/composables/useSearchTracking";

const { mockTrackSearch } = vi.hoisted(() => ({ mockTrackSearch: vi.fn() }));

// plugins/matomo.ts calls trackPageView when Matomo is configured in the
// test environment; without it the plugin rejects outside the test (#323).
mockNuxtImport("useTrackEvent", () => () => ({
  trackSearch: mockTrackSearch,
  trackPageView: vi.fn(),
}));

const products = (...numbers: string[]) =>
  numbers.map((number) => dish({ id: number, number }));

describe("useSearchTracking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("tracks results that are already present on setup (direct page load)", () => {
    useSearchTracking(ref("pizza"), ref(products("21", "22")), ref(true));

    expect(mockTrackSearch).toHaveBeenCalledTimes(1);
    expect(mockTrackSearch).toHaveBeenCalledWith("pizza", ["21", "22"]);
  });

  it("waits for the answer (client-side navigation)", async () => {
    const elements = ref(products());
    const isAnswered = ref(false);
    useSearchTracking(ref("pizza"), elements, isAnswered);

    expect(mockTrackSearch).not.toHaveBeenCalled();

    elements.value = products("21");
    isAnswered.value = true;
    await nextTick();

    expect(mockTrackSearch).toHaveBeenCalledTimes(1);
    expect(mockTrackSearch).toHaveBeenCalledWith("pizza", ["21"]);
  });

  it("tracks a new term once and ignores re-fetches of the same term", async () => {
    const query = ref("pizza");
    const elements = ref(products("21"));
    const isAnswered = ref(true);
    useSearchTracking(query, elements, isAnswered);
    expect(mockTrackSearch).toHaveBeenCalledTimes(1);

    // sorting change: same term, answered again
    isAnswered.value = false;
    await nextTick();
    elements.value = products("22", "21");
    isAnswered.value = true;
    await nextTick();
    expect(mockTrackSearch).toHaveBeenCalledTimes(1);

    // new search: the dishes of the term before stay until its answer
    query.value = "salat";
    isAnswered.value = false;
    await nextTick();
    expect(mockTrackSearch).toHaveBeenCalledTimes(1);

    elements.value = products("12");
    isAnswered.value = true;
    await nextTick();
    expect(mockTrackSearch).toHaveBeenCalledTimes(2);
    expect(mockTrackSearch).toHaveBeenLastCalledWith("salat", ["12"]);
  });

  it("does not track without a search term", async () => {
    const elements = ref(products());
    useSearchTracking(ref(""), elements, ref(true));

    elements.value = products("21");
    await nextTick();

    expect(mockTrackSearch).not.toHaveBeenCalled();
  });
});
