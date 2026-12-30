import { dishConfiguration, type OrderLine } from "../../../shared/domain";
import { answerPrivately } from "../../utils/visitorSession";

/** Dishes one request may ask about. */
const MAX_DISHES = 50;
const DISH =
  /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}(~[A-Za-z0-9][A-Za-z0-9_-]{0,63})?$/;

/**
 * Which of these dishes cannot be ordered now (`?dish=<dishId>`,
 * `?dish=<dishId>~<variantId>`, several times), asked fresh: for a dish that
 * left the cart while nobody watched (`useCartChanges`). Answers the same
 * keys. Knows and tells nothing of the visitor.
 */
export default defineEventHandler((event) => {
  answerPrivately(event);
  return answerDomain(async () => {
    const asked = [getQuery(event).dish ?? []].flat().map(String);
    if (asked.length > MAX_DISHES || !asked.every((key) => DISH.test(key))) {
      invalidField("dish");
    }
    const offers = await useBackend(event).cart.checkReorder(
      asked.map((key) => {
        const [dishId, variantId = null] = key.split("~") as [string, string?];
        return {
          configuration: dishConfiguration({
            dishId,
            variantId,
            extraIds: [],
            removedIngredientIds: [],
          }),
          extras: [],
          removedIngredients: [],
        } as unknown as OrderLine;
      }),
    );
    return asked.filter((_key, index) => offers[index]!.problem !== null);
  });
});
