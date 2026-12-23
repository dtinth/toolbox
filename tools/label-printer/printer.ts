// The connection to the printer.
//
// Decision: one connection for the page, shared by every Label Printer window.
// A port can be open only once, so a second window, or this tool after a
// Restart, must use the one that is there. It closes with the last window.
import { type Media, type PrinterConnection, PTouchPrinter } from "ptouch-web";
import { requestSerialConnection } from "ptouch-web/web-serial";
import { requestUsbConnection } from "ptouch-web/web-usb";

export type Via = "bluetooth" | "usb";

const REQUESTS: Record<Via, () => Promise<PrinterConnection>> = {
  bluetooth: () => requestSerialConnection(),
  usb: () => requestUsbConnection(),
};

let printer: PTouchPrinter | null = null;
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) {
    listener();
  }
};

export const currentPrinter = (): PTouchPrinter | null => printer;

/** The loaded tape, or null when there is no printer or no tape in it. */
export const currentMedia = (): Media | null => printer?.status.media ?? null;

/** Ask the user for a printer and open it. Call this straight from a click. */
export async function connect(via: Via): Promise<PTouchPrinter> {
  const connection = await REQUESTS[via]();
  const opened = await PTouchPrinter.open(connection, {
    onStatus: notify,
    onDisconnect: () => {
      printer = null;
      notify();
    },
  });
  printer = opened;
  notify();
  return opened;
}

export async function disconnect(): Promise<void> {
  const open = printer;
  printer = null;
  notify();
  await open?.close();
}

/** Join the shared connection. The result leaves it, and closes it if nobody else is there. */
export function join(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      void disconnect();
    }
  };
}

/** Whether the user closed the browser's list of printers without a choice. */
export const isCancelled = (error: unknown): boolean =>
  error instanceof DOMException && error.name === "NotFoundError";
