import { describe, expect, it } from "vitest";
import { faqAnswers } from "../../server/utils/faqAnswers";

describe("faqAnswers (#714)", () => {
  const items = [
    { question: "Table?", answer: "By phone.", answerWithReservations: "Yes." },
    { question: "Card?", answer: "Yes, also." },
  ];

  it("answers a question about tables by what the shop takes", () => {
    expect(faqAnswers(items, true)).toEqual([
      { question: "Table?", answer: "Yes." },
      { question: "Card?", answer: "Yes, also." },
    ]);
    expect(faqAnswers(items, false)[0]).toEqual({
      question: "Table?",
      answer: "By phone.",
    });
  });
});
