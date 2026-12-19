import { expect, test } from "vitest";
import { compareReturnPlace, compareReturnCaption } from "../src/history/compareReturnPlace";

test("AXB-0486 projects the admitted title and one-based paragraph", () => {
  expect(compareReturnPlace("  River Gate  ", 14)).toEqual({ kind: "named", title: "River Gate", paragraph: 14 });
});

test.each([[null, 2], ["", 2], ["  ", 2], ["Ashfall", 0], ["Ashfall", 2.5], ["Ashfall", NaN], ["Ashfall", "2"], ["Ashfall", Number.MAX_SAFE_INTEGER + 1]])(
  "AXB-0486 refuses an incomplete place (%s, %s)", (title, paragraph) => {
    expect(compareReturnPlace(title, paragraph)).toEqual({ kind: "unknown" });
  }
);

test("AXB-0502 projects only the captured named or neutral tuple", () => {
  expect(compareReturnCaption({ kind: "named", title: "River Gate", paragraph: 3 })).toEqual({
    full: "Back to River Gate, paragraph 3", compact: { action: "Back", chapter: "River Gate" },
  });
  expect(compareReturnCaption({ kind: "unknown" })).toEqual({ full: "Back to text", compact: null });
});
