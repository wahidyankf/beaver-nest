// ADR 004, Decision 4: the ELK layout stub is constructible, and constructing it throws, so no ELK layout runs in this build.

import { describe, expect, it } from "vitest";
import ElkDisabled from "../../../js/diagrams/elk_disabled.js";
import { asDouble } from "../../support/boundary";

describe("the ELK layout stub", () => {
  it("throws when Mermaid constructs it, so no ELK layout can run", () => {
    expect(() => asDouble<unknown>(Reflect.construct(ElkDisabled, []))).toThrow(
      "The ELK layout is not part of this build.",
    );
  });
});
