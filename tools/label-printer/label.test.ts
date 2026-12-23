import { describe, expect, it } from "vite-plus/test";
import {
  cssColor,
  DEFAULT_SETTINGS,
  fitText,
  type Ink,
  invert,
  parseCopies,
  parseSettings,
  shade,
  textLines,
} from "./label.ts";

const WIDTHS = [12, 24];

// A made-up font: every letter is 0.6 of the size wide, and a capital 0.7 high.
// Stacked Thai reaches higher and lower, and small letters stay lower.
const REACH: Record<string, [ascent: number, descent: number] | undefined> = {
  acorn: [0.5, 0],
  ปู้: [1.2, 0.3],
};
const measure = (text: string, size: number): Ink => {
  const [ascent, descent] = REACH[text] ?? [0.7, 0];
  return {
    ascent: ascent * size,
    descent: descent * size,
    left: 0,
    right: text.length * 0.6 * size,
  };
};

const grey = (level: number, alpha = 255) => ({
  width: 16,
  height: 16,
  data: Array.from({ length: 16 * 16 }, () => [level, level, level, alpha]).flat(),
});
const inkOf = (dots: { data: Uint8Array }) => dots.data.reduce((sum, dot) => sum + dot, 0) / 256;

describe("textLines", () => {
  it("drops blank lines at both ends and keeps the ones between", () => {
    expect(textLines("\n\nA  \n\nB\r\n\n")).toStrictEqual(["A", "", "B"]);
    expect(textLines(" \n ")).toStrictEqual([]);
  });
});

describe("fitText", () => {
  it("fills the height with one line, and keeps a dot free at the edges", () => {
    const layout = fitText(["Hello"], 128, measure);
    expect(layout.size * 0.7).toBeCloseTo(126);
    expect(layout.lines[0].baseline).toBeCloseTo(127);
  });

  it("gives a word without tall letters the same size as one with them", () => {
    expect(fitText(["acorn"], 128, measure).size).toBe(fitText(["Acorn"], 128, measure).size);
  });

  // Decision: the size goes by the ink, so that stacked Thai vowels and tone
  // marks are never cut off.
  it("makes room for Thai marks above and below, and keeps every line on the tape", () => {
    const layout = fitText(["ปู้", "ABC", "ปู้"], 128, measure);
    for (const line of layout.lines) {
      const ink = measure(line.text, layout.size);
      expect(line.baseline - ink.ascent).toBeGreaterThanOrEqual(0.999);
      expect(line.baseline + ink.descent).toBeLessThanOrEqual(127.001);
    }
  });

  it("is as wide as the longest line", () => {
    const layout = fitText(["ABCDEF", "A"], 128, measure);
    expect(layout.width).toBe(Math.ceil(6 * 0.6 * layout.size) + 2);
  });
});

describe("shade", () => {
  it("puts ink on about as many dots as the picture is dark", () => {
    expect(inkOf(shade(grey(0)))).toBe(1);
    expect(inkOf(shade(grey(255)))).toBe(0);
    expect(inkOf(shade(grey(192)))).toBeGreaterThan(0.2);
    expect(inkOf(shade(grey(192)))).toBeLessThan(0.3);
  });

  it("leaves transparent parts blank", () => {
    expect(inkOf(shade(grey(0, 0)))).toBe(0);
  });
});

describe("invert", () => {
  it("swaps ink and blank tape", () => {
    const dots = invert({ width: 2, height: 1, data: new Uint8Array([0, 1]) });
    expect([...dots.data]).toStrictEqual([1, 0]);
  });
});

describe("parseCopies", () => {
  it.each([
    ["1", 1],
    [" 12 ", 12],
    ["50", 50],
  ])("reads %j", (text, copies) => {
    expect(parseCopies(text)).toBe(copies);
  });

  it.each(["", "0", "51", "1.5", "-1", "two"])("rejects %j", (text) => {
    expect(parseCopies(text)).toBeNull();
  });
});

describe("cssColor", () => {
  it("knows the printer's longer names, and falls back", () => {
    expect(cssColor("matte white", "x")).toBe(cssColor("white", "x"));
    expect(cssColor("unknown (0x99)", "x")).toBe("x");
  });
});

describe("parseSettings", () => {
  it("starts with the defaults, also when the saved text is broken", () => {
    expect(parseSettings(null, WIDTHS)).toStrictEqual(DEFAULT_SETTINGS);
    expect(parseSettings("{oops", WIDTHS)).toStrictEqual(DEFAULT_SETTINGS);
    expect(parseSettings("null", WIDTHS)).toStrictEqual(DEFAULT_SETTINGS);
  });

  it("keeps what is valid", () => {
    const saved = JSON.stringify({ tapeMm: 12, bold: false, shaded: "yes" });
    expect(parseSettings(saved, WIDTHS)).toStrictEqual({
      ...DEFAULT_SETTINGS,
      tapeMm: 12,
      bold: false,
    });
    expect(parseSettings('{"tapeMm": 13}', WIDTHS).tapeMm).toBe(24);
  });
});
