import { h, render, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { autoUpdate, computePosition, flip, offset, shift } from "@floating-ui/dom";
import { type Node } from "../collector.ts";
import { filesFromClipboardItems, filesFromDataTransfer } from "../file-intake.ts";

function formatBytes(n: number): string {
  if (n < 1024) {
    return `${n} B`;
  }
  if (n < 1024 * 1024) {
    return `${(n / 1024).toFixed(1)} KB`;
  }
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function reasonOf(error: unknown): string {
  return error instanceof Error && error.message !== "" ? error.message : String(error);
}

// The window of the menu's own document. A popped-out menu lives in the popup,
// and the clipboard of another window may refuse it.
function windowOf(doc: Document): Window & typeof globalThis {
  return doc.defaultView ?? (globalThis as unknown as Window & typeof globalThis);
}

type Notify = Extract<Node, { kind: "file" }>["notify"];

// Read the clipboard via the async Clipboard API (the `…` menu path, for touch
// and no-keyboard use). Says why when it cannot.
async function pasteFromClipboard(
  node: Extract<Node, { kind: "file" }>,
  doc: Document,
): Promise<void> {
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
function openFileDialog(node: Extract<Node, { kind: "file" }>): void {
  const input = document.createElement("input");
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
function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

// Open the file (blob URL) in a new tab — doubles as a preview.
function openInNewTab(file: File): void {
  const url = URL.createObjectURL(file);
  window.open(url, "_blank", "noopener");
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

// Drag the file out of the browser onto the OS desktop using the Chromium
// "DownloadURL" DataTransfer trick (https://dt.in.th/DownloadURL). Module-
// scoped because the runtime re-renders often: dragstart and dragend must
// share the same object-URL across re-renders during a single drag.
//
// `DownloadURL` is an OS-only channel — the browser never turns it back into a
// File for an in-app drop. So the same drag also publishes the original File on
// this module-level channel, so dropping the box into another ui.file widget
// delivers the identical bytes (no round-trip through the blob URL). The File is
// set on dragstart and cleared on dragend, so any drop happening while it is set
// is one of ours — that's the signal the receiving handler trusts (drop precedes
// dragend). We deliberately don't tag the DataTransfer with a custom marker MIME:
// WebKit (every browser on iPad) strips non-standard types from `dataTransfer`,
// so a marker would vanish on drop and the in-app drag would look like nothing.
//
// A text/* file additionally publishes its contents as `text/plain`, so the box
// can be dragged straight into any text field (a textarea, another app, an
// editor) — the same affordance CopyableText offers. `dragstart` can't await
// `file.text()`, so the contents are pre-read into `textContentCache` while the
// box renders and read back synchronously here.
let dragOutUrl: string | null = null;
let activeDragFile: File | null = null;
const textContentCache = new WeakMap<File, string>();
// Pre-read a text/* file's contents so a drag-out can set `text/plain`
// synchronously. Keyed by File so the per-frame re-render reads each file once.
function warmTextContent(file: File): void {
  if (!file.type.startsWith("text/") || textContentCache.has(file)) {
    return;
  }
  void (async () => {
    try {
      const t = await file.text();
      textContentCache.set(file, t);
    } catch {
      // read failed — leave uncached
    }
  })();
}
function startFileDragOut(e: DragEvent, file: File): void {
  if (!e.dataTransfer) {
    return;
  }
  dragOutUrl = URL.createObjectURL(file);
  activeDragFile = file;
  const mime = file.type || "application/octet-stream";
  e.dataTransfer.setData("DownloadURL", `${mime}:${file.name}:${dragOutUrl}`);
  const text = textContentCache.get(file);
  if (text !== undefined) {
    e.dataTransfer.setData("text/plain", text);
  }
  e.dataTransfer.effectAllowed = "copy";
}
function endFileDragOut(): void {
  const url = dragOutUrl;
  dragOutUrl = null;
  activeDragFile = null;
  // Revoke late: the OS may still be reading the URL to write the file.
  if (url !== null && url !== "") {
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 60_000);
  }
}

// The `…` menu. Anchored to the ⋯ button but rendered into a detached host on
// document.body and positioned with floating-ui, so it floats over (and past)
// the clipped window — windows keep their overflow-hidden; popovers escape,
// like other host chrome. Rendering the popover and wiring its position happen
// in one effect so the element always exists before it is positioned.
function FileMenu({ node }: { node: Extract<Node, { kind: "file" }> }): VNode {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  // The runtime re-renders every frame, so `node` is a fresh object each frame.
  // Keep it in a ref and depend the effect only on `open`, otherwise the menu
  // host would be torn down + rebuilt every frame, breaking real (multi-frame)
  // clicks. Handlers read nodeRef.current so they act on the latest node.
  const nodeRef = useRef(node);
  nodeRef.current = node;

  useEffect(() => {
    const anchor = anchorRef.current;
    if (!open || !anchor) {
      return undefined;
    }

    // The anchor's own document: a popped-out window's menu opens in its popup.
    const doc = anchor.ownerDocument;
    const host = doc.createElement("div");
    host.dataset.toolboxChrome = "";
    doc.body.append(host);

    const run = (fn: () => void) => () => {
      setOpen(false);
      fn();
    };
    const withFile = (fn: (file: File) => void) => () => {
      const file = nodeRef.current.file;
      if (file) {
        fn(file);
      }
    };
    const itemClass =
      "text-left px-3 py-1.5 text-sm text-toolbox-text hover:bg-toolbox-content whitespace-nowrap";
    const item = (label: string, onClick: () => void): VNode =>
      h("button", { type: "button", class: itemClass, onClick }, label) as VNode;
    const separator = (): VNode =>
      h("div", { class: "my-1 border-t border-toolbox-border" }) as VNode;

    // Items fall into groups — bringing a file IN, taking the current file OUT,
    // and clearing it — kept visually distinct with separators (like the Age
    // identity menu). Empty groups drop out so no stray separators appear.
    const intake: VNode[] = [];
    if (nodeRef.current.readOnly !== true) {
      intake.push(
        item(
          "Choose file…",
          run(() => {
            openFileDialog(nodeRef.current);
          }),
        ),
        item(
          "Paste from clipboard",
          run(() => void pasteFromClipboard(nodeRef.current, doc)),
        ),
      );
    }
    const exportItems: VNode[] = [];
    if (nodeRef.current.file) {
      exportItems.push(item("Open in new tab", run(withFile(openInNewTab))));
      if (canCopyToClipboard(nodeRef.current.file)) {
        exportItems.push(
          item(
            "Copy to clipboard",
            run(withFile((f) => void copyFileToClipboard(f, doc, nodeRef.current.notify))),
          ),
        );
      }
      exportItems.push(item("Download", run(withFile(downloadFile))));
    }
    const clearItems: VNode[] = [];
    if (nodeRef.current.readOnly !== true && nodeRef.current.file && nodeRef.current.clear) {
      clearItems.push(
        item(
          "Clear",
          run(() => nodeRef.current.clear?.()),
        ),
      );
    }

    const groups = [intake, exportItems, clearItems].filter((g) => g.length > 0);
    const menuItems: VNode[] = [];
    groups.forEach((group, i) => {
      if (i > 0) {
        menuItems.push(separator());
      }
      menuItems.push(...group);
    });
    render(
      h(
        "div",
        {
          class:
            "fixed left-0 top-0 z-50 min-w-44 bg-toolbox-surface border border-toolbox-border rounded shadow-xl flex flex-col py-1",
          onClick: (e: Event) => {
            e.stopPropagation();
          },
        },
        menuItems,
      ),
      host,
    );

    const pop = host.firstElementChild as HTMLElement;
    const stop = autoUpdate(
      anchor,
      pop,
      () => {
        void (async () => {
          const { x, y } = await computePosition(anchor, pop, {
            placement: "bottom-end",
            middleware: [offset(4), flip(), shift({ padding: 8 })],
          });
          pop.style.left = `${x}px`;
          pop.style.top = `${y}px`;
        })();
      },
      { animationFrame: true },
    );

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as globalThis.Node;
      if (!host.contains(target) && !anchor.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    doc.addEventListener("pointerdown", onPointerDown, true);
    doc.addEventListener("keydown", onKey);

    return () => {
      stop();
      doc.removeEventListener("pointerdown", onPointerDown, true);
      doc.removeEventListener("keydown", onKey);
      render(null, host);
      host.remove();
    };
  }, [open]);

  // A read-only box with no file has no actions — render no menu.
  if (node.readOnly === true && !node.file) {
    return null as unknown as VNode;
  }

  return h(
    "button",
    {
      ref: anchorRef,
      type: "button",
      "aria-label": "File options",
      class:
        "shrink-0 px-1 text-toolbox-muted hover:text-toolbox-text select-none opacity-60 hover:opacity-100",
      onClick: (e: Event) => {
        e.stopPropagation();
        setOpen((o) => !o);
      },
    },
    "⋯",
  ) as VNode;
}

// Toggle the drag-hover ring on the file box (module-scoped: captures nothing).
function setDragActive(e: Event, active: boolean): void {
  const box = e.currentTarget as HTMLElement;
  box.classList.toggle("ring-2", active);
  box.classList.toggle("ring-focused", active);
}

export function fileToPreact(node: Extract<Node, { kind: "file" }>): VNode {
  const f = node.file;
  const readOnly = node.readOnly === true;
  // Pre-read text contents so a drag-out can publish them as `text/plain`.
  if (f) {
    warmTextContent(f);
  }

  const body: VNode = f
    ? (h("div", { class: "flex flex-col gap-1" }, [
        h("div", { class: "flex items-center gap-2" }, [
          // The whole box is the drag-out handle (see below) — the icon is just a
          // cue, so there is no tiny target to miss / text-select on touch.
          h("span", { class: "text-toolbox-accent" }, "📄"),
          h("span", { class: "flex-1 truncate text-toolbox-text" }, f.name),
        ]),
        h(
          "div",
          { class: "text-xs text-toolbox-muted" },
          `${f.type || "application/octet-stream"} · ${formatBytes(f.size)}`,
        ),
      ]) as VNode)
    : (h(
        "span",
        { class: "text-toolbox-muted text-sm" },
        node.label ??
          (readOnly ? "No file yet" : "Click and paste, drop a file, or use the ⋯ menu"),
      ) as VNode);

  // Read-only / output box: display + export only, no drop / paste / focus intake.
  const intake = readOnly
    ? {}
    : {
        tabindex: 0,
        onPaste: (e: ClipboardEvent) => {
          if (!e.clipboardData) {
            return;
          }
          const files = filesFromDataTransfer(e.clipboardData);
          if (files.length > 0) {
            e.preventDefault();
            node.resolve(files);
          }
        },
        onDragOver: (e: DragEvent) => {
          e.preventDefault();
          setDragActive(e, true);
        },
        onDragLeave: (e: DragEvent) => {
          setDragActive(e, false);
        },
        onDrop: (e: DragEvent) => {
          e.preventDefault();
          setDragActive(e, false);
          const dt = e.dataTransfer;
          if (!dt) {
            return;
          }
          // An in-app box drag is in flight exactly when `activeDragFile` is set
          // (set on dragstart, cleared on dragend; the drop precedes dragend), so
          // it's the authoritative source — deliver its identical bytes and name.
          // A text/* box drag also carries `text/plain`, which would otherwise be
          // turned into a synthesized text file and lose the original name/type.
          // Only a foreign drag (OS file, text from another app) falls through to
          // the DataTransfer payload.
          if (activeDragFile) {
            node.resolve([activeDragFile]);
            return;
          }
          node.resolve(filesFromDataTransfer(dt));
        },
      };

  // Drag the whole box out (to the OS via Chromium DownloadURL, or to another
  // ui.file in-app) when a file is present — a big, touch-friendly handle, and
  // select-none stops iPad from text-selecting the icon/name instead of dragging.
  const dragOut = f
    ? {
        draggable: true,
        title: "Drag this file out",
        onDragStart: (e: DragEvent) => {
          startFileDragOut(e, f);
        },
        onDragEnd: endFileDragOut,
      }
    : {};

  return h("div", {
    "data-toolbox-file": "",
    class: `border ${readOnly ? "border-solid" : "border-dashed"} border-toolbox-border rounded px-3 py-4 bg-toolbox-deepest select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focused${f ? " cursor-grab active:cursor-grabbing" : ""}`,
    ...intake,
    ...dragOut,
    children: [
      h("div", { class: "flex items-start gap-2" }, [
        h("div", { class: "flex-1 min-w-0" }, body),
        h(FileMenu, { node }),
      ]),
    ],
  }) as VNode;
}
