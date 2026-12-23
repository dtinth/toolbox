// The parts of the Label Printer that need no canvas and no printer: how text
// fits on the tape, how a picture becomes dots, and what the user's settings are.

/** What prints, one byte per dot: 1 is ink. The same shape as ptouch-web's `Bitmap`. */
export interface Dots {
  width: number;
  height: number;
  data: Uint8Array;
}

/** How far a line's ink reaches from its baseline and its start, in dots. */
export interface Ink {
  ascent: number;
  descent: number;
  left: number;
  right: number;
}

export interface PlacedLine {
  text: string;
  x: number;
  baseline: number;
}

export interface TextLayout {
  /** The font size, in dots. */
  size: number;
  width: number;
  lines: PlacedLine[];
}

const REFERENCE_SIZE = 100;
/** Space between two lines, as a part of the font size. */
const LINE_GAP = 0.14;
/** Antialiasing can reach one dot past the measured ink, so keep one dot free on each side. */
const EDGE = 1;

/** The text as lines, without blank lines at the start and the end. */
export function textLines(text: string): string[] {
  const lines = text.split(/\r?\n/u).map((line) => line.trimEnd());
  while (lines.at(-1) === "") {
    lines.pop();
  }
  while (lines[0] === "") {
    lines.shift();
  }
  return lines;
}

/**
 * Finds the largest font size at which all lines fit the height of the print
 * area, and places them.
 *
 * Decision: this goes by the ink of each line, not by the font's line height.
 * Thai stacks vowels and tone marks above and below a letter (as in "ปี้" or
 * "กู้"), and a fixed line height either cuts them off or wastes tape on lines
 * that have none.
 */
export function fitText(
  lines: string[],
  height: number,
  measure: (text: string, size: number) => Ink,
): TextLayout {
  // A line counts as at least as tall as a capital letter, so that "acorn" and
  // "Acorn" come out in the same size, and a blank line keeps its place.
  const capital = measure("H", REFERENCE_SIZE).ascent;
  const inks = lines.map((line) => {
    const ink = measure(line, REFERENCE_SIZE);
    return {
      ascent: Math.max(ink.ascent, capital),
      descent: Math.max(ink.descent, 0),
      left: line === "" ? 0 : ink.left,
      right: line === "" ? 0 : ink.right,
    };
  });
  const gap = LINE_GAP * REFERENCE_SIZE;
  const inkHeight = inks.reduce((sum, ink) => sum + ink.ascent + ink.descent, 0);
  const scale = (height - 2 * EDGE) / (inkHeight + gap * (lines.length - 1));

  let y = EDGE;
  const placed = inks.map((ink, i) => {
    const baseline = y + ink.ascent * scale;
    y = baseline + (ink.descent + gap) * scale;
    return { text: lines[i], x: EDGE + ink.left * scale, baseline };
  });
  const width = Math.max(...inks.map((ink) => (ink.left + ink.right) * scale));
  return { size: REFERENCE_SIZE * scale, width: Math.ceil(width) + 2 * EDGE, lines: placed };
}

/** The brightness of every pixel from 0 to 255, seen on white paper. */
function brightness(image: { data: ArrayLike<number>; width: number; height: number }) {
  const values = new Float32Array(image.width * image.height);
  for (let i = 0; i < values.length; i++) {
    const p = i * 4;
    const luma = 0.2126 * image.data[p] + 0.7152 * image.data[p + 1] + 0.0722 * image.data[p + 2];
    const alpha = image.data[p + 3] / 255;
    values[i] = luma * alpha + 255 * (1 - alpha);
  }
  return values;
}

/**
 * Turns an image into dots, with patterns of dots for the greys
 * (Floyd-Steinberg). Good for photos. Text and logos look better without it.
 */
export function shade(image: { data: ArrayLike<number>; width: number; height: number }): Dots {
  const { width, height } = image;
  const values = brightness(image);
  const data = new Uint8Array(width * height);
  const spread = (x: number, y: number, amount: number) => {
    if (x >= 0 && x < width && y < height) {
      values[y * width + x] += amount;
    }
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const isInk = values[i] < 128;
      data[i] = isInk ? 1 : 0;
      const error = values[i] - (isInk ? 0 : 255);
      spread(x + 1, y, (error * 7) / 16);
      spread(x - 1, y + 1, (error * 3) / 16);
      spread(x, y + 1, (error * 5) / 16);
      spread(x + 1, y + 1, error / 16);
    }
  }
  return { width, height, data };
}

/** Swaps ink and blank tape. */
export function invert(dots: Dots): Dots {
  return { ...dots, data: dots.data.map((dot) => (dot === 0 ? 1 : 0)) };
}

export const MAX_COPIES = 50;

/** Reads the Copies field: a whole number from 1 to `MAX_COPIES`, or null. */
export function parseCopies(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,3}$/u.test(trimmed)) {
    return null;
  }
  const copies = Number(trimmed);
  return copies >= 1 && copies <= MAX_COPIES ? copies : null;
}

// The printer's names for tape and ink colours, as CSS colours.
const CSS_COLORS: [name: string, css: string][] = [
  ["white", "#fafafa"],
  ["black", "#1b1b1b"],
  ["clear", "#d5dadd"],
  ["silver", "#b9bcc0"],
  ["gold", "#cfae5b"],
  ["orange", "#ff8a3c"],
  ["yellow", "#ffdd33"],
  ["pink", "#ee7fa8"],
  ["gray", "#c4c6c8"],
  ["red", "#c9302c"],
  ["blue", "#2456a6"],
  ["green", "#2f9e4f"],
];

/** A CSS colour for a colour that the printer names, such as "matte white" or "red (D)". */
export function cssColor(name: string, fallback: string): string {
  return CSS_COLORS.find(([word]) => name.includes(word))?.[1] ?? fallback;
}

/** What the tool remembers between visits. */
export interface Settings {
  tapeMm: number;
  tapeColor: string;
  inkColor: string;
  bold: boolean;
  shaded: boolean;
  highResolution: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  tapeMm: 24,
  tapeColor: "black",
  inkColor: "white",
  bold: true,
  shaded: false,
  highResolution: false,
};

/** Reads saved settings. Anything missing or of the wrong type gets its default. */
export function parseSettings(json: string | null, tapeWidths: readonly number[]): Settings {
  let saved: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse(json ?? "{}");
    if (typeof value === "object" && value !== null) {
      saved = value as Record<string, unknown>;
    }
  } catch {
    // Not JSON: use the defaults.
  }
  const pick = <T extends string | number | boolean>(key: string, fallback: T): T =>
    typeof saved[key] === typeof fallback ? (saved[key] as T) : fallback;
  const tapeMm = pick("tapeMm", DEFAULT_SETTINGS.tapeMm);
  return {
    tapeMm: tapeWidths.includes(tapeMm) ? tapeMm : DEFAULT_SETTINGS.tapeMm,
    tapeColor: pick("tapeColor", DEFAULT_SETTINGS.tapeColor),
    inkColor: pick("inkColor", DEFAULT_SETTINGS.inkColor),
    bold: pick("bold", DEFAULT_SETTINGS.bold),
    shaded: pick("shaded", DEFAULT_SETTINGS.shaded),
    highResolution: pick("highResolution", DEFAULT_SETTINGS.highResolution),
  };
}
