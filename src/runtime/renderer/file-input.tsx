import { h, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { filesFromDataTransfer } from "../file-intake.ts";
import { fileActions, type FileNode } from "./file-actions.ts";
import { openCommandMenu } from "./file-menu.tsx";

function formatBytes(n: number): string {
  if (n < 1024) {
    return `${n} B`;
  }
  if (n < 1024 * 1024) {
    return `${(n / 1024).toFixed(1)} KB`;
  }
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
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

// Toggle the drag-hover ring on the file box (module-scoped: captures nothing).
function setDragActive(e: Event, active: boolean): void {
  const box = e.currentTarget as HTMLElement;
  box.classList.toggle("ring-2", active);
  box.classList.toggle("ring-focused", active);
}

export function fileToPreact(node: FileNode): VNode {
  return h(FileBox, { node }) as VNode;
}

// The box. It owns whether the command menu is open, so a tap on the box and
// the ⋯ button open the same menu. It is a component (not a plain function)
// because that state must survive the runtime's per-frame re-render.
function FileBox({ node }: { node: FileNode }): VNode {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  // `node` is a fresh object each frame. Keep it in a ref and depend the effect
  // only on `open`, or the menu would be rebuilt every frame and break clicks.
  const nodeRef = useRef(node);
  nodeRef.current = node;

  useEffect(() => {
    const box = boxRef.current;
    if (!open || !box) {
      return undefined;
    }
    const env = { doc: box.ownerDocument };
    return openCommandMenu({
      anchor: box,
      actions: fileActions(nodeRef.current, env),
      onChoose: (action) => {
        // Run the action of the latest node: the one in the menu may be stale.
        const latest = fileActions(nodeRef.current, env).find((a) => a.id === action.id);
        void (latest ?? action).run();
        setOpen(false);
        box.focus();
      },
      onClose: (refocus) => {
        setOpen(false);
        if (refocus) {
          box.focus();
        }
      },
      onPaste: (data) => {
        if (nodeRef.current.readOnly === true) {
          return false;
        }
        const files = filesFromDataTransfer(data);
        if (files.length === 0) {
          return false;
        }
        nodeRef.current.resolve(files);
        return true;
      },
    });
  }, [open]);

  return fileBoxVNode(node, { open, setOpen, boxRef });
}

// The box and its ⋯ button, as vnodes, for the given menu state. Split from
// FileBox so tests can read the box's handlers without mounting it.
export function fileBoxVNode(
  node: FileNode,
  menu: {
    open: boolean;
    setOpen: (update: boolean | ((open: boolean) => boolean)) => void;
    boxRef: { current: HTMLDivElement | null };
  },
): VNode {
  const { open, setOpen, boxRef } = menu;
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
        title: "Tap for actions, or drag this file out",
        onDragStart: (e: DragEvent) => {
          startFileDragOut(e, f);
        },
        onDragEnd: endFileDragOut,
      }
    : {};

  // A box with a file opens the menu on a tap or click, and on Enter or Space
  // when the box itself has focus. A native drag does not fire `click`, so
  // dragging the box out never opens it. It is focusable even when read-only.
  const openOnTap = f
    ? {
        tabindex: 0,
        onClick: () => {
          setOpen((o) => !o);
        },
        onKeyDown: (e: KeyboardEvent) => {
          if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
            e.preventDefault();
            setOpen(true);
          }
        },
      }
    : {};

  // A read-only box with no file has no actions, so it shows no ⋯ button.
  const hasMenu = !(readOnly && !f);

  return h("div", {
    ref: boxRef,
    "data-toolbox-file": "",
    class: `border ${readOnly ? "border-solid" : "border-dashed"} border-toolbox-border rounded px-3 py-4 bg-toolbox-deepest select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focused${f ? " cursor-grab active:cursor-grabbing" : ""}`,
    ...intake,
    ...openOnTap,
    ...dragOut,
    children: [
      h("div", { class: "flex items-start gap-2" }, [
        h("div", { class: "flex-1 min-w-0" }, body),
        hasMenu
          ? h(
              "button",
              {
                type: "button",
                "aria-label": "File options",
                "aria-haspopup": "dialog",
                "aria-expanded": open,
                class:
                  "shrink-0 px-1 text-toolbox-muted hover:text-toolbox-text select-none opacity-60 hover:opacity-100 pointer-coarse:size-10 pointer-coarse:text-xl",
                onClick: (e: Event) => {
                  e.stopPropagation();
                  setOpen((o) => !o);
                },
              },
              "⋯",
            )
          : null,
      ]),
    ],
  }) as VNode;
}
