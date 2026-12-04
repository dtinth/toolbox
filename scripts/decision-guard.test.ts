import { describe, expect, it } from "vite-plus/test";
import { isAcknowledged, removedDecisions } from "./decision-guard.ts";

const diff = (lines: string[]): string =>
  ["--- a/src/a.ts", "+++ b/src/a.ts", "@@ -1 +1 @@", ...lines].join("\n");

describe("removedDecisions", () => {
  it("lists a Decision: comment that is deleted", () => {
    expect(removedDecisions(diff(["-  // Decision: sub-windows float (#30)."]))).toStrictEqual([
      { file: "src/a.ts", text: "// Decision: sub-windows float (#30)." },
    ]);
  });

  it("lists a Decision: comment whose words change", () => {
    const found = removedDecisions(
      diff(["-// Decision: sub-windows float.", "+// Decision: sub-windows dock."]),
    );
    expect(found.map((entry) => entry.text)).toStrictEqual(["// Decision: sub-windows float."]);
  });

  it("ignores a Decision: comment that only moves or changes indent", () => {
    expect(
      removedDecisions(diff(["-  // Decision: keep it.", "+    // Decision: keep it."])),
    ).toStrictEqual([]);
  });

  it("ignores new Decision: comments and other lines", () => {
    expect(removedDecisions(diff(["+// Decision: a new one.", "-const a = 1;"]))).toStrictEqual([]);
  });
});

describe("isAcknowledged", () => {
  it("needs a Reverses-decision: line with a reason", () => {
    expect(isAcknowledged("Fixes #1\n\nReverses-decision: #30, dtinth asked for it")).toBeTruthy();
    expect(isAcknowledged("Reverses-decision:")).toBeFalsy();
    expect(isAcknowledged("This does not reverse a decision.")).toBeFalsy();
    expect(isAcknowledged(undefined)).toBeFalsy();
  });
});
