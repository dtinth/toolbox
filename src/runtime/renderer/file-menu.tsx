import { h, render, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { autoUpdate, computePosition, flip, offset, shift } from "@floating-ui/dom";
import { fuzzyFilter } from "../fuzzy.ts";
import { type FileAction } from "./file-actions.ts";

const GROUP_ORDER = ["in", "out", "send", "clear"] as const;

// With no query the actions keep their groups, in group order. With a query the
// best fuzzy match comes first and the groups no longer matter.
function visibleActions(actions: FileAction[], query: string): FileAction[] {
  if (query.trim() !== "") {
    return fuzzyFilter(query, actions, (a) => a.label);
  }
  return GROUP_ORDER.flatMap((group) => actions.filter((a) => a.group === group));
}

interface CommandListProps {
  actions: FileAction[];
  onChoose: (action: FileAction) => void;
}

// A small command palette: a search box on top, the matching actions below.
// The input keeps focus; Up and Down move a highlight, Enter runs it.
function CommandList({ actions, onChoose }: CommandListProps): VNode {
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const items = visibleActions(actions, query);
  const active = Math.min(highlight, Math.max(items.length - 1, 0));

  useEffect(() => {
    // On a touch screen, focusing the input would raise the on-screen keyboard
    // over the list. Focus the dialog instead; a tap on the input still works.
    const dialog = dialogRef.current;
    const coarse = dialog?.ownerDocument.defaultView?.matchMedia?.("(pointer: coarse)").matches;
    (coarse === true ? dialog : inputRef.current)?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const row = inputRef.current?.ownerDocument.querySelector(`#file-action-${active}`);
    row?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight(Math.min(active + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight(Math.max(active - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (items.length > 0) {
        onChoose(items[active]);
      }
    } else if (
      e.target === dialogRef.current &&
      e.key.length === 1 &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey
    ) {
      // A hardware keyboard on a touch device: typing starts the search.
      inputRef.current?.focus({ preventScroll: true });
    }
  };

  const rows: VNode[] = [];
  items.forEach((item, i) => {
    // Separators only show with an empty query, where the groups are visible.
    if (query.trim() === "" && i > 0 && items[i - 1].group !== item.group) {
      rows.push(
        h("li", {
          role: "separator",
          class: "my-1 border-t border-toolbox-border",
        }) as VNode,
      );
    }
    rows.push(
      h(
        "li",
        {
          key: item.id,
          id: `file-action-${i}`,
          role: "option",
          "aria-selected": i === active,
          class: `flex items-center px-3 min-h-9 pointer-coarse:min-h-11 text-sm text-toolbox-text cursor-pointer whitespace-nowrap ${i === active ? "bg-toolbox-content" : ""}`,
          onMouseEnter: () => {
            setHighlight(i);
          },
          onClick: () => {
            onChoose(item);
          },
        },
        item.label,
      ) as VNode,
    );
  });

  return h(
    "div",
    {
      ref: dialogRef,
      role: "dialog",
      "aria-label": "File actions",
      tabindex: -1,
      class:
        "fixed left-0 top-0 z-50 w-72 max-w-[calc(100vw-1rem)] bg-toolbox-surface border border-toolbox-border rounded shadow-xl outline-none",
      onKeyDown,
      onClick: (e: Event) => {
        e.stopPropagation();
      },
    },
    h("div", { class: "flex flex-col" }, [
      h("input", {
        ref: inputRef,
        type: "text",
        role: "combobox",
        "aria-label": "Search file actions",
        "aria-expanded": true,
        "aria-controls": "file-action-list",
        "aria-activedescendant": items.length > 0 ? `file-action-${active}` : undefined,
        autocomplete: "off",
        placeholder: "Type to filter…",
        value: query,
        onInput: (e: Event) => {
          setQuery((e.currentTarget as HTMLInputElement).value);
          setHighlight(0);
        },
        class:
          "w-full px-3 py-2 pointer-coarse:py-3 text-base border-b border-toolbox-border bg-toolbox-deepest text-toolbox-text placeholder-toolbox-muted outline-none rounded-t",
      }),
      h(
        "ul",
        {
          id: "file-action-list",
          role: "listbox",
          "aria-label": "File actions",
          class: "max-h-64 overflow-y-auto py-1",
        },
        rows.length > 0
          ? rows
          : [h("li", { class: "px-3 py-2 text-sm text-toolbox-muted" }, "No matches.")],
      ),
    ]),
  ) as VNode;
}

export interface CommandMenuOptions {
  // The box the menu hangs from. The menu opens in this element's document.
  anchor: HTMLElement;
  actions: FileAction[];
  // Run the chosen action (called from the click or key press).
  onChoose: (action: FileAction) => void;
  // Close the menu. `refocus` is true when the user closed it with the keyboard
  // or after an action, so focus goes back to the box.
  onClose: (refocus: boolean) => void;
  // A paste in the menu is meant for the box. Return true when the box took it.
  onPaste?: (data: DataTransfer) => boolean;
}

// Open the command menu. It is host chrome: rendered into a detached host in
// the anchor's own document (so it works in a popped-out window), above the
// clipped windows, and positioned with floating-ui. Returns a close function.
export function openCommandMenu(options: CommandMenuOptions): () => void {
  const { anchor, actions, onChoose, onClose, onPaste } = options;
  const doc = anchor.ownerDocument;
  const host = doc.createElement("div");
  host.dataset.toolboxChrome = "";
  doc.body.append(host);

  render(h(CommandList, { actions, onChoose }), host);

  const pop = host.firstElementChild as HTMLElement;
  const stop = autoUpdate(
    anchor,
    pop,
    () => {
      void (async () => {
        const { x, y } = await computePosition(anchor, pop, {
          placement: "bottom-start",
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
      onClose(false);
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose(true);
    } else if (e.key === "Tab" && host.contains(e.target as globalThis.Node)) {
      onClose(false);
    }
  };
  // Focus sits in the search box, so a paste lands here, not on the box. Hand it
  // to the box, as "click, then paste" would, and close.
  const onPasteEvent = (e: ClipboardEvent) => {
    if (e.clipboardData && onPaste?.(e.clipboardData) === true) {
      e.preventDefault();
      onClose(true);
    }
  };
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("keydown", onKey);
  host.addEventListener("paste", onPasteEvent);

  return () => {
    stop();
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("keydown", onKey);
    host.removeEventListener("paste", onPasteEvent);
    render(null, host);
    host.remove();
  };
}
