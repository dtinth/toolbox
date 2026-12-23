import { h, type VNode } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Node } from "../collector.ts";
import { openPopover, type Popover } from "./popover.ts";

type TextInputNode = Extract<Node, { kind: "textInput" }>;
type TextareaNode = Extract<Node, { kind: "textarea" }>;

// The look shared by text fields. Heights match a button, so a field and a
// button line up in a row. Coarse pointers get a 44px target.
const FIELD =
  "bg-toolbox-deepest border border-toolbox-border rounded px-2.5 text-sm text-toolbox-text placeholder-toolbox-muted hover:border-toolbox-border-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focused";
export const INPUT_CLASS = `${FIELD} py-1 min-h-8 pointer-coarse:min-h-11`;
export const TEXTAREA_CLASS = `${FIELD} py-1.5 font-mono w-full`;

// Decision: not Preact's `useId`. It counts from zero in every Preact root, and
// again for fields that appear in a later redraw. Each tool has its own root
// (ADR-0008), so two fields on the page could get one id, and a click on a label
// went to the wrong field.
let lastFieldId = 0;
function useFieldId(): string {
  return useMemo(() => `field-${++lastFieldId}`, []);
}

const LABEL_CLASS = "text-xs text-toolbox-muted";

function Label({ id, text }: { id: string; text: string }): VNode {
  return h("label", { for: id, class: LABEL_CLASS }, text) as VNode;
}

// The suggestions that match what was typed. An empty field, or one that holds
// exactly one suggestion, shows them all so the user can browse.
export function matchSuggestions(suggestions: string[], text: string): string[] {
  const t = text.trim().toLowerCase();
  if (t === "" || suggestions.some((s) => s.toLowerCase() === t)) {
    return suggestions;
  }
  const hits = suggestions.filter((s) => s.toLowerCase().includes(t));
  return [
    ...hits.filter((s) => s.toLowerCase().startsWith(t)),
    ...hits.filter((s) => !s.toLowerCase().startsWith(t)),
  ];
}

export function TextareaField({ node }: { node: TextareaNode }): VNode {
  const id = useFieldId();
  const area = h("textarea", {
    id,
    value: node.value,
    placeholder: node.placeholder,
    rows: node.rows ?? 6,
    onInput: (e: Event) => {
      node.onChange?.((e.currentTarget as HTMLTextAreaElement).value);
    },
    class: TEXTAREA_CLASS,
  });
  return h(
    "div",
    { class: "flex flex-col gap-1 mt-2" },
    node.label === undefined ? null : h(Label, { id, text: node.label }),
    area,
  ) as VNode;
}

function Chevron(): VNode {
  return h(
    "svg",
    {
      viewBox: "0 0 16 16",
      width: 14,
      height: 14,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.5,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    h("path", { d: "M4 6l4 4 4-4" }),
  ) as VNode;
}

// A text input. With `label` it gets a real <label>. With `suggestions` it is a
// combobox: the user types anything, or picks from a list in a popover.
export function TextInputField({ node }: { node: TextInputNode }): VNode {
  const id = useFieldId();
  const listId = `${id}-list`;
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<Popover | null>(null);

  const suggestions = node.suggestions ?? [];
  const isCombo = suggestions.length > 0;
  const items = isCombo ? matchSuggestions(suggestions, node.value) : [];
  // With no arrow key pressed, mark the suggestion that equals the text.
  const typed = node.value.trim().toLowerCase();
  const active =
    highlight >= 0 && highlight < items.length
      ? highlight
      : items.findIndex((s) => s.toLowerCase() === typed);
  const shown = open && items.length > 0;
  const optionId = (i: number) => `${id}-opt-${i}`;

  const pick = (value: string) => {
    node.onChange?.(value);
    setOpen(false);
    setHighlight(-1);
  };

  const list = (): VNode =>
    h(
      "ul",
      {
        id: listId,
        role: "listbox",
        "aria-label": node.label ?? "Suggestions",
        class:
          "fixed left-0 top-0 z-50 max-h-60 overflow-y-auto [scrollbar-width:thin] [scrollbar-color:var(--color-toolbox-border-light)_transparent] py-1 bg-toolbox-surface border border-toolbox-border rounded shadow-xl",
        // Keep focus in the input while the pointer works the list.
        onMouseDown: (e: Event) => {
          e.preventDefault();
        },
      },
      items.map((item, i) =>
        h(
          "li",
          {
            key: item,
            id: optionId(i),
            role: "option",
            "aria-selected": i === active,
            class: `flex items-center px-3 min-h-9 pointer-coarse:min-h-11 text-sm text-toolbox-text cursor-pointer truncate ${i === active ? "bg-toolbox-content" : ""}`,
            onMouseMove: () => {
              if (i !== active) {
                setHighlight(i);
              }
            },
            onClick: () => {
              pick(item);
            },
          },
          item,
        ),
      ),
    ) as VNode;

  // Keep the popover in step with the state. It lives in the anchor's own
  // document, so it also works in a popped-out window.
  useEffect(() => {
    const anchor = wrapRef.current;
    if (!shown || !anchor) {
      popRef.current?.close();
      popRef.current = null;
      return;
    }
    if (popRef.current) {
      popRef.current.update(list());
    } else {
      popRef.current = openPopover(anchor, list(), { matchWidth: true });
    }
    popRef.current.host.querySelector('[aria-selected="true"]')?.scrollIntoView?.({
      block: "nearest",
    });
  });
  useEffect(
    () => () => {
      popRef.current?.close();
      popRef.current = null;
    },
    [],
  );
  // Close on a press outside the field and the list.
  useEffect(() => {
    const doc = wrapRef.current?.ownerDocument;
    if (!shown || !doc) {
      return undefined;
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as globalThis.Node;
      const inside =
        wrapRef.current?.contains(target) === true ||
        popRef.current?.host.contains(target) === true;
      if (!inside) {
        setOpen(false);
      }
    };
    doc.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      doc.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [shown]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!isCombo) {
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (shown) {
        setHighlight(Math.min(active + 1, items.length - 1));
      } else {
        setOpen(true);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (shown) {
        setHighlight(Math.max(active - 1, 0));
      } else {
        setOpen(true);
      }
    } else if (e.key === "Enter" && shown) {
      e.preventDefault();
      if (active >= 0) {
        pick(items[active]);
      } else {
        setOpen(false);
      }
    } else if (e.key === "Escape" && shown) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  const input = h("input", {
    ref: inputRef,
    id,
    type: "text",
    value: node.value,
    placeholder: node.placeholder,
    class: isCombo ? `${INPUT_CLASS} w-full pr-8 pointer-coarse:pr-11` : INPUT_CLASS,
    onInput: (e: Event) => {
      node.onChange?.((e.currentTarget as HTMLInputElement).value);
      if (isCombo) {
        setOpen(true);
        setHighlight(-1);
      }
    },
    ...(isCombo
      ? {
          role: "combobox",
          autocomplete: "off",
          "aria-autocomplete": "list",
          "aria-expanded": shown,
          "aria-controls": listId,
          "aria-activedescendant": shown && active >= 0 ? optionId(active) : undefined,
          onFocus: () => {
            setOpen(true);
          },
          onBlur: (e: FocusEvent) => {
            const next = e.relatedTarget as globalThis.Node | null;
            if (next === null || wrapRef.current?.contains(next) !== true) {
              setOpen(false);
            }
          },
          onKeyDown,
        }
      : {}),
  });

  let field: VNode = input as VNode;
  if (isCombo) {
    const toggle = () => {
      if (shown) {
        setOpen(false);
        return;
      }
      setHighlight(-1);
      setOpen(true);
      // On a touch screen, focusing would raise the keyboard over the list.
      const coarse =
        inputRef.current?.ownerDocument.defaultView?.matchMedia?.("(pointer: coarse)").matches;
      if (coarse !== true) {
        inputRef.current?.focus({ preventScroll: true });
      }
    };
    field = h(
      "div",
      { ref: wrapRef, class: "relative" },
      input,
      h(
        "button",
        {
          type: "button",
          tabindex: -1,
          "aria-label": "Show suggestions",
          class:
            "absolute right-0 top-0 bottom-0 w-8 pointer-coarse:w-11 flex items-center justify-center rounded-r text-toolbox-muted hover:text-toolbox-text",
          onMouseDown: (e: Event) => {
            e.preventDefault();
          },
          onClick: toggle,
        },
        h(Chevron, null),
      ),
    ) as VNode;
  }
  if (node.label === undefined) {
    return field;
  }
  return h(
    "div",
    { class: "flex flex-col gap-1 mt-2" },
    h(Label, { id, text: node.label }),
    field,
  ) as VNode;
}

// Plain fields stay a bare element, as they were before the label and
// suggestions options.
export function renderTextInput(node: TextInputNode): VNode {
  if (node.label === undefined && (node.suggestions ?? []).length === 0) {
    return h("input", {
      type: "text",
      value: node.value,
      placeholder: node.placeholder,
      onInput: (e: Event) => {
        node.onChange?.((e.currentTarget as HTMLInputElement).value);
      },
      class: INPUT_CLASS,
    }) as VNode;
  }
  return h(TextInputField, { node }) as VNode;
}

export function renderTextarea(node: TextareaNode): VNode {
  if (node.label === undefined) {
    return h("textarea", {
      value: node.value,
      placeholder: node.placeholder,
      rows: node.rows ?? 6,
      onInput: (e: Event) => {
        node.onChange?.((e.currentTarget as HTMLTextAreaElement).value);
      },
      class: TEXTAREA_CLASS,
    }) as VNode;
  }
  return h(TextareaField, { node }) as VNode;
}
