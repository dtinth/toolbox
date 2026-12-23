// @vitest-environment happy-dom
// Drives the whole tool against ptouch-web's virtual printer. Only the canvas is
// replaced, because the simulated DOM has none.
import { tapeOfWidth } from "ptouch-web";
import { VirtualPrinter } from "ptouch-web/virtual-printer";
import { requestSerialConnection } from "ptouch-web/web-serial";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { mount, type Mounted } from "../../src/test/mount.tsx";
import init from "./index.ts";

vi.mock(import("ptouch-web/web-serial"), async (original) => ({
  ...(await original()),
  requestSerialConnection: vi.fn<typeof requestSerialConnection>(),
}));

vi.mock(import("./render.ts"), async (original) => ({
  ...(await original()),
  renderText: (text, { height }) =>
    text === "" ? null : { width: 200, height, data: new Uint8Array(200 * height).fill(1) },
}));

let device: VirtualPrinter;
let page: Mounted;

const waitForText = async (text: string) => {
  await vi.waitFor(() => {
    expect(page.text()).toContain(text);
  });
};
const labels = () =>
  device.pieces.flatMap((piece) => piece.segments).filter((segment) => segment.label !== null);

const useDevice = (options?: ConstructorParameters<typeof VirtualPrinter>[0]) => {
  device = new VirtualPrinter(options);
  vi.mocked(requestSerialConnection).mockResolvedValue(device.connect());
};
const connect = async () => {
  await page.click(page.getByRole("button", "Connect with Bluetooth"));
  await waitForText("PT-P710BT is connected.");
};
const field = (label: string) => {
  const found = [...page.container.querySelectorAll("label")].find((l) => l.textContent === label);
  return page.container.querySelector<HTMLElement>(`[id="${found?.htmlFor}"]`)!;
};

describe("Label Printer", () => {
  beforeEach(async () => {
    localStorage.clear();
    useDevice();
    page = mount({ kind: "embed", tools: { "label-printer": init } });
    await page.launch("label-printer");
  });

  afterEach(async () => {
    // Closing the window lets go of the shared connection for the next test.
    const close = page.queryByRole("button", /close/iu);
    if (close) {
      await page.click(close);
    }
    page.unmount();
  });

  it("prints the copies that were asked for", async () => {
    await page.type(field("Text"), "Hi");
    await connect();
    await page.type(field("Copies"), "3");
    await page.click(page.getByRole("button", "Print"));
    await waitForText("Printed 3 labels.");
    expect(labels()).toHaveLength(3);
    expect(device.violations).toStrictEqual([]);
  });

  it("prints in high resolution", async () => {
    await page.type(field("Text"), "Hi");
    await connect();
    const box = [...page.container.querySelectorAll("label")].find(
      (l) => l.textContent === "High resolution",
    )!;
    await page.click(box.querySelector("input")!);
    await page.click(page.getByRole("button", "Print"));
    await waitForText("Printed.");
    expect(labels()[0].highResolution).toBeTruthy();
  });

  it("shows the tape that is in the printer", async () => {
    useDevice({ tape: tapeOfWidth(12) });
    await connect();
    await waitForText("12 mm tape, black on white");
    expect(page.queryByText("24 mm tape")).toBeNull();
  });

  // Decision: a label that was laid out for another tape width never prints
  // before the user has seen it on this one.
  it("does not print when the tape was changed since the preview", async () => {
    await page.type(field("Text"), "Hi");
    await connect();
    device.loadTape(tapeOfWidth(12));
    await page.click(page.getByRole("button", "Print"));
    await waitForText("The printer has 12 mm tape. Check the preview, then print.");
    expect(labels()).toHaveLength(0);
    await page.click(page.getByRole("button", "Print"));
    await waitForText("Printed.");
    expect(labels()[0].label?.height).toBe(70);
  });

  it("says how many labels are done when the printer has a problem", async () => {
    useDevice({ failPage: (index) => (index === 1 ? { fault: "cover-open" } : undefined) });
    await page.type(field("Text"), "Hi");
    await connect();
    await page.type(field("Copies"), "3");
    await page.click(page.getByRole("button", "Print"));
    await waitForText("The cover is open. 1 of 3 labels were done.");
    expect(device.pagesPrinted).toBe(1);
  });

  it("stops after the label that is printing, and pushes it out", async () => {
    useDevice({ msPerLine: 1 });
    await page.type(field("Text"), "Hi");
    await connect();
    await page.type(field("Copies"), "5");
    await page.click(page.getByRole("button", "Print"));
    await page.click(page.getByRole("button", "Stop after this label"));
    await waitForText("Stopped after 1 of 5.");
    expect(labels()).toHaveLength(1);
    expect(device.held.filter((segment) => segment.label !== null)).toHaveLength(0);
  });

  it("goes back to the connect buttons when the printer goes away", async () => {
    await connect();
    device.disconnect();
    await vi.waitFor(() => {
      expect(page.queryByRole("button", "Connect with Bluetooth")).not.toBeNull();
    });
  });

  // Decision: a port opens only once, so all windows share one connection.
  it("shares the connection with a second window", async () => {
    await connect();
    await page.launch("label-printer");
    expect(page.queryAllByRole("button", "Disconnect")).toHaveLength(2);
  });
});
