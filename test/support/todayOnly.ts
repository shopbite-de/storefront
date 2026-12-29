import { ref } from "vue";

/** What a mocked `useDeliveryTime` says without orders for later days (#694). */
export const todayOnly = () => ({
  isPreorder: ref(false),
  preorderDays: ref(0),
  isKnown: ref(true),
  daysAhead: () => 0,
  earliestDay: ref(null),
  longestDescription: ref(""),
});
