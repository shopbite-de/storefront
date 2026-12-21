import { describe, expect, it } from "vitest";
import { resetTokenOf } from "../../app/utils/passwordResetToken";
import { resetBody } from "../../server/utils/accountRoutes";

// The reset page keeps only a token the BFF would take: a mangled link
// shows "incomplete" at once instead of a form that can never succeed.
const accepted = (token: string) => {
  try {
    resetBody({ token, newPassword: "geheim123" });
    return true;
  } catch {
    return false;
  }
};

describe("resetTokenOf", () => {
  it("takes exactly the tokens the BFF takes", () => {
    for (const token of [
      "0123456789abcdef0123456789abcdef",
      "Ab_9.~+/=-",
      "a".repeat(512),
      "a".repeat(513),
      "",
      " ",
      "abc>def",
      "a b",
      "abc%3Edef",
      "tökén",
      "line\nbreak",
      "<script>",
    ]) {
      expect(resetTokenOf(token) !== null, JSON.stringify(token)).toBe(
        accepted(token),
      );
    }
  });

  it("takes no query value but a string", () => {
    for (const value of [undefined, null, ["abc"], 42]) {
      expect(resetTokenOf(value)).toBeNull();
    }
  });
});
