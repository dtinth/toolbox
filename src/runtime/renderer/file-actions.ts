import { type Node } from "../collector.ts";
import { filesFromClipboardItems } from "../file-intake.ts";

export type FileNode = Extract<Node, { kind: "file" }>;
type Notify = FileNode["notify"];

// The groups keep the menu readable: bring a file IN, take it OUT, SEND it to
// another tool, or clear it.
export type FileActionGroup = "in" | "out" | "send" | "clear";

export interface FileAction {
  id: string;
  label: string;
  group: FileActionGroup;
  // Called straight from the click or key press, so user activation is fresh.
  run: () => void | Promise<void>;
}

// What the actions need from the page. The document is the one the menu lives
// in: a popped-out window's menu belongs to the popup, not the main page.
export interface FileActionEnv {
  doc: Document;
}

function reasonOf(error: unknown): string {
  return error instanceof Error && error.message !== "" ? error.message : String(error);
}

// The window of the menu's own document. A popped-out menu lives in the popup,
// and the clipboard of another window may refuse it.
export function windowOf(doc: Document): Window & typeof globalThis {
  return doc.defaultView ?? (globalThis as unknown as Window & typeof globalThis);
}

// Read the clipboard via the async Clipboard API (the menu path, for touch
// and no-keyboard use). Says why when it cannot.
async function pasteFromClipboard(node: FileNode, doc: Document): Promise<void> {
  try {
    const clip = windowOf(doc).navigator.clipboard;
    if (typeof clip?.read !== "function") {
      node.notify?.("Could not paste: this browser cannot read the clipboard.", "error");
      return;
    }
    const files = await filesFromClipboardItems(await clip.read());
    if (files.length > 0) {
      node.resolve(files);
    } else {
      node.notify?.("Could not paste: the clipboard has no file or text.", "error");
    }
  } catch (error) {
    node.notify?.(`Could not paste: ${reasonOf(error)}`, "error");
  }
}

// Open the native file chooser via an ephemeral input (no hidden input lives in
// the box, so nothing depends on DOM traversal from the portaled menu).
function openFileDialog(node: FileNode, doc: Document): void {
  const input = doc.createElement("input");
  input.type = "file";
  if (node.accept !== undefined && node.accept !== "") {
    input.accept = node.accept;
  }
  input.addEventListener("change", () => {
    node.resolve([...(input.files ?? [])]);
  });
  input.click();
}

// Save the current file to disk.
function downloadFile(file: File, doc: Document): void {
  const url = URL.createObjectURL(file);
  const a = doc.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

// Open the file (blob URL) in a new tab — doubles as a preview.
function openInNewTab(file: File, doc: Document): void {
  const url = URL.createObjectURL(file);
  windowOf(doc).open(url, "_blank", "noopener");
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

// Any text/* type can be copied as text; PNG as an image (browser-supported
// types). Other binaries have no clipboard representation.
function canCopyToClipboard(file: File): boolean {
  return file.type.startsWith("text/") || file.type === "image/png";
}
async function textBlob(file: File): Promise<Blob> {
  return new Blob([await file.text()], { type: "text/plain" });
}

// Start the write before any `await`: Safari only accepts it while the click's
// user activation is fresh. The text is handed over as a promise for the same
// reason, so reading the file does not delay the write call.
async function copyFileToClipboard(file: File, doc: Document, notify: Notify): Promise<void> {
  try {
    const view = windowOf(doc);
    const clip = view.navigator.clipboard;
    if (file.type.startsWith("text/")) {
      if (typeof view.ClipboardItem === "function") {
        const text = textBlob(file);
        await clip.write([new view.ClipboardItem({ "text/plain": text })]);
      } else {
        await clip.writeText(await file.text());
      }
    } else if (file.type === "image/png") {
      await clip.write([new view.ClipboardItem({ "image/png": file })]);
    }
    notify?.("Copied to clipboard", "info");
  } catch (error) {
    notify?.(`Could not copy: ${reasonOf(error)}`, "error");
  }
}

// Whether this browser can hand the file to another app. `canShare` is missing
// in many desktop browsers and can throw, so both count as "no".
function canShareFile(file: File, doc: Document): boolean {
  try {
    return windowOf(doc).navigator.canShare?.({ files: [file] });
  } catch {
    return false;
  }
}

// Call `share` before any `await` (it needs user activation). The user closing
// the share sheet is not an error, so it stays silent. The OS sheet is the
// feedback, so there is no success toast.
async function shareFile(file: File, doc: Document, notify: Notify): Promise<void> {
  try {
    await windowOf(doc).navigator.share({ files: [file], title: file.name });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return;
    }
    notify?.(`Could not share: ${reasonOf(error)}`, "error");
  }
}

// The actions of a file box, in menu order. A pure function of the node and the
// page, so it is easy to test, and a place to add more actions: push them into
// the right group.
export function fileActions(node: FileNode, env: FileActionEnv): FileAction[] {
  const { doc } = env;
  const file = node.file;
  const editable = node.readOnly !== true;
  const actions: FileAction[] = [];

  if (editable) {
    actions.push(
      {
        id: "choose",
        label: "Choose file…",
        group: "in",
        run: () => {
          openFileDialog(node, doc);
        },
      },
      {
        id: "paste",
        label: "Paste from clipboard",
        group: "in",
        run: () => pasteFromClipboard(node, doc),
      },
    );
  }

  if (file) {
    actions.push({
      id: "open",
      label: "Open in new tab",
      group: "out",
      run: () => {
        openInNewTab(file, doc);
      },
    });
    if (canCopyToClipboard(file)) {
      actions.push({
        id: "copy",
        label: "Copy to clipboard",
        group: "out",
        run: () => copyFileToClipboard(file, doc, node.notify),
      });
    }
    actions.push({
      id: "download",
      label: "Download",
      group: "out",
      run: () => {
        downloadFile(file, doc);
      },
    });
    if (canShareFile(file, doc)) {
      actions.push({
        id: "share",
        label: "Share…",
        group: "out",
        run: () => shareFile(file, doc, node.notify),
      });
    }
    for (const target of node.sendTargets?.(file) ?? []) {
      actions.push({
        id: `send:${target.id}`,
        label: target.label,
        group: "send",
        run: target.run,
      });
    }
    if (editable && node.clear) {
      const clear = node.clear;
      actions.push({
        id: "clear",
        label: "Clear",
        group: "clear",
        run: () => {
          clear();
        },
      });
    }
  }

  return actions;
}
