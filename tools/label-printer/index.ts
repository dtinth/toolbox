import type { Api } from "../../api.d.ts";
import { dotsToMm, DPI, HIGH_RESOLUTION_DPI, type Tape, TAPES, tapeOfWidth } from "ptouch-web";
import {
  cssColor,
  type Dots,
  invert,
  MAX_COPIES,
  parseCopies,
  parseSettings,
  type Settings,
} from "./label.ts";
import {
  connect,
  currentMedia,
  currentPrinter,
  disconnect,
  isCancelled,
  join,
  type Via,
} from "./printer.ts";
import { renderPicture, renderText } from "./render.ts";

const SETTINGS_KEY = "label-printer.settings";
/** Blank tape before and after a label. ptouch-web's default, and Brother's minimum. */
const MARGIN_MM = 2;
/** The longest label that the printer takes, with its margins. */
const MAX_LENGTH_MM = 1000;

/** Paints the label on a piece of tape, edges that can't print included. */
function paintTape(canvas: HTMLCanvasElement, dots: Dots, tape: Tape, settings: Settings) {
  const columns = settings.highResolution ? 2 : 1;
  const margin = Math.round((MARGIN_MM * DPI * columns) / 25.4);
  const top = (tape.widthDots - tape.printableDots) / 2;
  canvas.width = dots.width + 2 * margin;
  canvas.height = tape.widthDots;
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }
  context.fillStyle = cssColor(settings.tapeColor, "#fafafa");
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = cssColor(settings.inkColor, "#1b1b1b");
  // One rectangle for each run of ink: a long label has too many dots to fill
  // them one by one on every keystroke.
  for (let y = 0; y < dots.height; y++) {
    const row = dots.data.subarray(y * dots.width, (y + 1) * dots.width);
    let start = row.indexOf(1);
    while (start !== -1) {
      const blank = row.indexOf(0, start);
      const end = blank === -1 ? dots.width : blank;
      context.fillRect(margin + start, top + y, end - start, 1);
      start = row.indexOf(1, end);
    }
  }
}

export default function init(api: Api) {
  const { h } = api.preact;
  const settings = parseSettings(
    localStorage.getItem(SETTINGS_KEY),
    TAPES.map((tape) => tape.widthMm),
  );
  let text = "";
  let file: File | null = null;
  let picture: ImageBitmap | null = null;
  let inverted = false;
  let copiesText = "1";
  let isConnecting = false;
  let job: AbortController | null = null;
  // The last result or problem, kept under the Print button after its toast is gone.
  let note = "";
  // The label as dots, or null when there is nothing to print.
  let label: Dots | null = null;

  const update = () => {
    api.requestUpdate();
  };

  /** Draw the label again. Call this after a change to anything that it is made of. */
  const redraw = () => {
    const options = {
      height: tapeOfWidth(settings.tapeMm).printableDots,
      bold: settings.bold,
      shaded: settings.shaded,
      highResolution: settings.highResolution,
    };
    const dots = picture ? renderPicture(picture, options) : renderText(text, options);
    label = dots && picture && inverted ? invert(dots) : dots;
    update();
  };

  const change = (changes: Partial<Settings>) => {
    Object.assign(settings, changes);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    redraw();
  };

  /** Match the preview to the tape in the printer, if there is one that we know. */
  const adoptTape = () => {
    const media = currentMedia();
    if (
      media?.tape &&
      (media.tape.widthMm !== settings.tapeMm ||
        media.tapeColor !== settings.tapeColor ||
        media.textColor !== settings.inkColor)
    ) {
      change({
        tapeMm: media.tape.widthMm,
        tapeColor: media.tapeColor,
        inkColor: media.textColor,
      });
    }
  };

  const leave = join(() => {
    // While a job runs, its own steps decide what happens with the tape.
    if (job === null) {
      adoptTape();
    }
    update();
  });

  const setFile = async (f: File) => {
    try {
      const bitmap = await createImageBitmap(f);
      picture?.close();
      picture = bitmap;
      file = f;
      redraw();
    } catch {
      api.toast.show("This file isn't a picture that the browser can read.", { duration: 5000 });
    }
  };

  const clearFile = () => {
    picture?.close();
    picture = null;
    file = null;
    redraw();
  };

  const connectVia = async (via: Via) => {
    if (isConnecting) {
      return;
    }
    isConnecting = true;
    note = "";
    update();
    try {
      await connect(via);
    } catch (error) {
      if (error instanceof DOMException && error.name === "SecurityError") {
        note = "Connect from the main page: bring this window back, then try again.";
      } else if (!isCancelled(error)) {
        note = error instanceof Error ? error.message : String(error);
      }
    } finally {
      isConnecting = false;
      update();
    }
  };

  const print = async () => {
    const printer = currentPrinter();
    const copies = parseCopies(copiesText);
    if (label === null) {
      api.toast.show("Type a label or choose a picture first.", { duration: 3000 });
      return;
    }
    if (printer === null || copies === null || job !== null) {
      return;
    }
    const abort = new AbortController();
    job = abort;
    note = "";
    update();
    let printed = 0;
    try {
      await api.withProgress({ title: "Printing" }, async (progress) => {
        await printer.refreshStatus();
        // Decision: a different tape stops the job. The label was laid out for
        // the old width, and the user has not seen how it looks on this one.
        if (printer.tape.widthMm !== settings.tapeMm) {
          adoptTape();
          note = `The printer has ${settings.tapeMm} mm tape. Check the preview, then print.`;
          return;
        }
        adoptTape();
        const dots = label;
        if (dots === null) {
          return;
        }
        try {
          await printer.print(
            Array.from({ length: copies }, () => dots),
            {
              highResolution: settings.highResolution,
              signal: abort.signal,
              onProgress: ({ index, total, state }) => {
                if (state === "done") {
                  printed = index + 1;
                  progress.report({ increment: 100 / total });
                } else {
                  progress.report({ message: `Label ${index + 1} of ${total}` });
                }
              },
            },
          );
          note = copies === 1 ? "Printed." : `Printed ${copies} labels.`;
        } catch (error) {
          if (!abort.signal.aborted || printer.closed) {
            throw error;
          }
          // The last label is printed, but it is still inside the printer.
          await printer.feedAndCut();
          note = `Stopped after ${printed} of ${copies}.`;
        }
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      note = copies === 1 ? message : `${message} ${printed} of ${copies} labels were done.`;
    } finally {
      job = null;
      adoptTape();
      update();
    }
  };

  const drawContent = () => {
    const { ui } = api;
    if (file === null) {
      ui.textarea(text, {
        label: "Text",
        placeholder: "Type a label",
        rows: 2,
        onChange: (v) => {
          text = v;
          redraw();
        },
      });
    }
    ui.identityGroup("file");
    ui.file(file, {
      accept: "image/*",
      label: "Or drop, paste, or choose a picture",
      onFile: (f) => void setFile(f),
      onClear: clearFile,
    });
    ui.identityGroup("look");
    ui.row(
      () => {
        if (file === null) {
          ui.checkbox("Bold", {
            checked: settings.bold,
            onChange: (bold) => {
              change({ bold });
            },
          });
        } else {
          ui.checkbox("Shades of grey", {
            checked: settings.shaded,
            onChange: (shaded) => {
              change({ shaded });
            },
          });
          ui.checkbox("Invert", {
            checked: inverted,
            onChange: (v) => {
              inverted = v;
              redraw();
            },
          });
        }
        ui.checkbox("High resolution", {
          checked: settings.highResolution,
          onChange: (highResolution) => {
            change({ highResolution });
          },
        });
      },
      { wrap: true },
    );
  };

  const drawPreview = () => {
    const { ui } = api;
    const tape = tapeOfWidth(settings.tapeMm);
    const dots = label;
    const tapeText = `${tape.widthMm} mm tape, ${settings.inkColor} on ${settings.tapeColor}`;
    ui.identityGroup("preview");
    if (dots === null) {
      ui.label(`${tapeText}. The preview appears here.`, { tone: "muted" });
      return;
    }
    const dpi = settings.highResolution ? HIGH_RESOLUTION_DPI : DPI;
    const lengthMm = dotsToMm(dots.width, dpi) + 2 * MARGIN_MM;
    const size = { width: `${lengthMm}mm`, height: `${dotsToMm(tape.widthDots)}mm` };
    ui.custom(() =>
      h(
        "div",
        { class: api.tw`overflow-x-auto p-px`, tabIndex: 0, "aria-label": "Label preview" },
        h("canvas", {
          role: "img",
          "aria-label": `The label on ${tapeText}`,
          class: api.tw`block max-w-none rounded-sm outline-1 -outline-offset-1 outline-toolbox-border-light`,
          style: size,
          ref: (canvas: HTMLCanvasElement | null) => {
            if (canvas) {
              paintTape(canvas, dots, tape, settings);
            }
          },
        }),
      ),
    );
    ui.label(`${lengthMm.toFixed(0)} mm long, on ${tapeText}`, { tone: "muted" });
    if (lengthMm > MAX_LENGTH_MM) {
      ui.label("Too long: the printer takes up to 1 metre.");
    }
  };

  const drawPrinter = () => {
    const { ui } = api;
    const printer = currentPrinter();
    ui.identityGroup(printer ? "connected" : "disconnected");
    if (printer === null) {
      ui.segmented(String(settings.tapeMm), {
        options: TAPES.map(({ widthMm }) => ({
          value: String(widthMm),
          label: String(widthMm),
        })),
        onChange: (v) => {
          change({ tapeMm: Number(v) });
        },
      });
      ui.label(isConnecting ? "Connecting…" : "Tape width in mm. A connected printer sets this.", {
        tone: "muted",
      });
      ui.row(() => {
        ui.button("Connect with Bluetooth", { onClick: () => void connectVia("bluetooth") });
        ui.button("Connect with USB", { onClick: () => void connectVia("usb") });
      });
      return;
    }

    ui.row(() => {
      ui.label(`${printer.status.model ?? "Printer"} is connected.`);
      ui.button("Disconnect", {
        variant: "subtle",
        onClick: () => void disconnect(),
      });
    });
    const copies = parseCopies(copiesText);
    ui.row(() => {
      ui.textInput(copiesText, {
        label: "Copies",
        onChange: (v) => {
          copiesText = v;
          update();
        },
      });
      if (job === null) {
        ui.button("Print", { variant: "primary", onClick: () => void print() });
      } else {
        ui.button(job.signal.aborted ? "Stopping…" : "Stop after this label", {
          onClick: () => {
            job?.abort();
            update();
          },
        });
      }
    });
    if (copies === null) {
      ui.label(`Copies must be a whole number from 1 to ${MAX_COPIES}.`, { tone: "muted" });
    }
  };

  api.onRender = () => {
    api.ui.window.setTitle("Label Printer");
    // Fixed width so a long label scrolls instead of stretching the window.
    api.ui.window.setWidth(420);
    api.ui.window.onClose(() => {
      leave();
      picture?.close();
      api.dispose();
    });
    drawContent();
    drawPreview();
    drawPrinter();
    api.ui.identityGroup("note");
    if (note !== "") {
      api.ui.label(note);
    }
  };

  adoptTape();
}
