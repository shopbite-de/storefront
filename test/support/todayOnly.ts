import { ref } from "vue";

/** What a mocked `useDeliveryTime` says without orders for later days (#694). */
export const todayOnly = () => ({
  isPreorder: ref(false),
  needsDay: ref(false),
  earliestDay: ref(null),
  longestDescription: ref(""),
});
