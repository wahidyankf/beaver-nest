// Plain Vitest unit coverage for `reasonOf` in `js/diagrams/diagram_draw.js`: the reason a reader is told for a
// draw error.

import { describe, expect, it } from "vitest";
import {
  DrawFailureError,
  reasonOf,
} from "../../../js/diagrams/diagram_draw.js";

describe("reasonOf", () => {
  it("keeps the reason a draw step raised", () => {
    expect(reasonOf(new DrawFailureError("timeout"))).toBe("timeout");
  });
  it("uses the engine's own kind when it is syntax or limits", () => {
    expect(reasonOf({ kind: "syntax", name: "DiagramError" })).toBe("syntax");
    expect(reasonOf({ kind: "limits", name: "DiagramError" })).toBe("limits");
  });
  it("calls any other error a render failure", () => {
    expect(reasonOf({ kind: "other", name: "DiagramError" })).toBe("render");
    expect(reasonOf("boom")).toBe("render");
    expect(reasonOf(null)).toBe("render");
  });
});
