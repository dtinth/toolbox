import { describe, expect, it } from "vite-plus/test";
import { canClosePalette, paletteOpenAfterCountChange } from "./palette-visibility.ts";

describe("canClosePalette", () => {
  it("cannot be closed by Escape when no tool runs", () => {
    expect(canClosePalette(0)).toBeFalsy();
  });

  it("can be closed when a tool runs", () => {
    expect(canClosePalette(1)).toBeTruthy();
  });
});

describe("paletteOpenAfterCountChange", () => {
  it("opens on first load with no tools", () => {
    expect(paletteOpenAfterCountChange(false, null, 0)).toBeTruthy();
  });

  it("opens again after the last tool closes", () => {
    expect(paletteOpenAfterCountChange(false, 1, 0)).toBeTruthy();
  });

  it("closes when the first tool starts, even if the person opened it by hand", () => {
    expect(paletteOpenAfterCountChange(true, 0, 1)).toBeFalsy();
  });

  it("leaves the flag alone while tools keep running", () => {
    expect(paletteOpenAfterCountChange(true, 1, 2)).toBeTruthy();
    expect(paletteOpenAfterCountChange(false, 2, 1)).toBeFalsy();
  });
});
