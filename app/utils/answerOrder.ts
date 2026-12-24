/**
 * Answers in the order they were asked for: one that arrives after a newer
 * answer (a later load, or a write that answered meanwhile) is outdated and
 * must not be shown. Browser only: the state lives as long as the page.
 */
export function answerOrder() {
  let clock = 0;
  let newest = 0;

  /**
   * Before a request; the result tells whether its answer still counts. A
   * request that failed asks with `false`: older answers still count then.
   */
  function ask(): (isAnswered?: boolean) => boolean {
    const at = ++clock;
    return (isAnswered = true) => {
      if (at < newest) return false;
      if (isAnswered) newest = at;
      return true;
    };
  }

  return {
    ask,
    /** Something newer than every request still running is known now. */
    outdate: () => {
      newest = ++clock;
    },
  };
}
