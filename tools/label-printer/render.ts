// Draws a label with the browser's canvas and turns it into dots.
//
// A label is drawn in normal dots: 180 per inch, both ways. In high resolution
// the tape moves half a dot at a time, so the canvas gets twice the columns and
// everything is drawn twice as wide.
import { bitmapFromImageData } from "ptouch-web";
import { fitText, shade, textLines, type Dots, type Ink } from "./label.ts";

// Latin first, then a Thai font with loops: the looped letters are easier to
// read, and Thonburi comes with every Mac.
const FONT_FAMILY =
  'Arimo, Helvetica, Arial, "Noto Sans Thai Looped", Thonburi, "Leelawadee UI", Loma, "Noto Sans Thai", sans-serif';

type Context = OffscreenCanvasRenderingContext2D;

function makeCanvas(width: number, height: number, columns: number): Context {
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * columns)), height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new Error("This browser could not make a canvas");
  }
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, height);
  context.fillStyle = "black";
  context.scale(columns, 1);
  return context;
}

const pixels = ({ canvas, ...rest }: { canvas: OffscreenCanvas; context: Context }) =>
  rest.context.getImageData(0, 0, canvas.width, canvas.height);

/** Draws text as large as the tape allows. Null when there is no text. */
export function renderText(
  text: string,
  options: { height: number; bold: boolean; highResolution: boolean },
): Dots | null {
  const lines = textLines(text);
  if (lines.length === 0) {
    return null;
  }
  const font = (size: number) => `${options.bold ? 700 : 400} ${size}px ${FONT_FAMILY}`;
  const ruler = makeCanvas(1, 1, 1);
  const measure = (line: string, size: number): Ink => {
    ruler.font = font(size);
    const metrics = ruler.measureText(line);
    return {
      ascent: metrics.actualBoundingBoxAscent,
      descent: metrics.actualBoundingBoxDescent,
      left: metrics.actualBoundingBoxLeft,
      right: metrics.actualBoundingBoxRight,
    };
  };
  const layout = fitText(lines, options.height, measure);
  const context = makeCanvas(layout.width, options.height, options.highResolution ? 2 : 1);
  context.font = font(layout.size);
  for (const line of layout.lines) {
    context.fillText(line.text, line.x, line.baseline);
  }
  return bitmapFromImageData(pixels({ canvas: context.canvas, context }));
}

/** Scales a picture to the height of the print area. */
export function renderPicture(
  picture: ImageBitmap,
  options: { height: number; shaded: boolean; highResolution: boolean },
): Dots {
  const width = Math.max(1, (picture.width * options.height) / picture.height);
  const context = makeCanvas(width, options.height, options.highResolution ? 2 : 1);
  context.imageSmoothingQuality = "high";
  context.drawImage(picture, 0, 0, width, options.height);
  const image = pixels({ canvas: context.canvas, context });
  return options.shaded ? shade(image) : bitmapFromImageData(image);
}
