type Question = {
  question: string;
  answer: string;
  answerWithReservations?: string;
};

/**
 * The questions of the home page as this shop answers them now: one about
 * tables may have another answer while guests can ask online (#714).
 */
export const faqAnswers = (
  items: readonly Question[],
  takesReservations: boolean,
) =>
  items.map(({ answerWithReservations, answer, ...question }) => ({
    ...question,
    answer: (takesReservations && answerWithReservations) || answer,
  }));
