import { expect } from "vitest";
import {
  expectDeclared,
  expectFamilyHistoryIsTheOnlyScroller,
  step,
} from "./codex_sticky_support";

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat message list keeps its overscroll inside itself
step("the Family Chat message list keeps its overscroll inside itself", () => {
  expectFamilyHistoryIsTheOnlyScroller();
  expect(
    expectDeclared(".family-chat-history")["overscroll-behavior"],
    "the Family Chat message list keeps its overscroll inside itself",
  ).toBe("contain");
});
