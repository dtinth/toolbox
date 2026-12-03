import { Component, h, type VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { type ChildNode, type Node } from "../collector.ts";
import { fileToPreact } from "./file-input.tsx";
import { renderTextarea, renderTextInput } from "./fields.tsx";

const BUTTON_BASE =
  "rounded px-3 py-1 min-h-8 pointer-coarse:min-h-11 text-sm border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focused";
const BUTTON_VARIANTS = {
  default:
    "bg-toolbox-content border-toolbox-border-light text-toolbox-text hover:bg-[#454443] active:bg-toolbox-deepest",
  primary:
    "bg-toolbox-accent border-transparent text-toolbox-deepest font-medium hover:brightness-110 active:brightness-90",
  subtle:
    "bg-transparent border-transparent text-toolbox-text hover:bg-toolbox-content active:bg-toolbox-deepest",
};

/**
 * Pure node renderer: converts a single leaf/row Node to a VNode.
 * Has no dependency on window-chrome concerns.
 * The `renderChild` callback handles nested children (e.g. inside `row`),
 * so the caller controls how child ChildNodes are resolved.
 */
export function renderNode(node: Node, renderChild: (child: ChildNode) => VNode): VNode {
  switch (node.kind) {
    case "label": {
      return h(
        "div",
        { class: node.tone === "muted" ? "text-xs text-toolbox-muted mt-1.5 mb-1" : undefined },
        node.text,
      ) as VNode;
    }
    case "button": {
      return h(
        "button",
        {
          type: "button",
          class: `${BUTTON_BASE} ${BUTTON_VARIANTS[node.variant ?? "default"]}`,
          onClick: node.onClick,
        },
        node.label,
      ) as VNode;
    }
    case "row": {
      // Fields in a row share the free width. A labelled field lines its box up
      // with the buttons beside it, so the row aligns to the bottom then.
      const hasLabel = node.children.some(
        (c) => (c.kind === "textInput" || c.kind === "textarea") && c.label !== undefined,
      );
      const renderItem = (child: ChildNode): VNode =>
        child.kind === "textInput" || child.kind === "textarea"
          ? (h("div", { class: "min-w-0 flex-1" }, renderChild(child)) as VNode)
          : renderChild(child);
      return h(
        "div",
        {
          class: `flex flex-row ${node.wrap === true ? "flex-wrap" : ""} ${hasLabel ? "items-end" : "items-center"} gap-2`,
        },
        ...mapChildren(node.children, renderItem),
      ) as VNode;
    }
    case "textInput": {
      return renderTextInput(node);
    }
    case "textarea": {
      return renderTextarea(node);
    }
    case "checkbox": {
      return h(
        "label",
        {
          class: `flex flex-row items-center gap-2 select-none text-toolbox-text text-sm ${
            node.disabled === true ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
          }`,
        },
        h("input", {
          type: "checkbox",
          checked: node.checked,
          disabled: node.disabled,
          class: "accent-toolbox-accent",
          onChange: (e: Event) => {
            const checked = (e.currentTarget as HTMLInputElement).checked;
            node.onChange?.(checked);
          },
        }),
        h("span", null, node.label),
      ) as VNode;
    }
    case "segmented": {
      return h(
        "div",
        {
          role: "radiogroup",
          class:
            "inline-flex flex-row gap-1 p-1 rounded-md bg-toolbox-deepest border border-toolbox-border",
        },
        ...node.options.map((opt) => {
          const selected = opt.value === node.value;
          return h(
            "button",
            {
              type: "button",
              role: "radio",
              "aria-checked": selected ? "true" : "false",
              class: `px-3 py-1 text-sm rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focused ${
                selected
                  ? "bg-toolbox-accent text-toolbox-deepest font-medium"
                  : "text-toolbox-text hover:bg-toolbox-content"
              }`,
              onClick: () => {
                if (!selected) {
                  node.onChange?.(opt.value);
                }
              },
            },
            opt.label,
          );
        }),
      ) as VNode;
    }
    case "spinner": {
      return h("div", {
        class: "flex items-center justify-center py-6",
        "data-toolbox-spinner": "",
        children: h("span", {
          class:
            "inline-block w-5 h-5 border-2 border-toolbox-accent border-t-transparent rounded-full animate-spin",
        }),
      }) as VNode;
    }
    case "file": {
      return fileToPreact(node);
    }
    case "copyableText": {
      return h(CopyableText, { node }) as VNode;
    }
    case "custom": {
      return h(WidgetBoundary, { render: node.render }) as VNode;
    }
    case "identityGroup": {
      // A collector marker, stripped by mapChildren before it ever reaches here;
      // present only for switch exhaustiveness.
      throw new Error("identityGroup is a collector marker, not a renderable node");
    }
  }
  // Unreachable: node.kind is exhaustively handled above.
  throw new Error(`Unhandled node kind: ${(node as { kind: string }).kind}`);
}

// A Custom widget (ADR-0007): a stable component wrapper so the tool's live
// Preact subtree — its signal subscriptions and any internal hook state —
// survives redraws as long as its (group, position) key is stable. Reading a
// signal inside render() auto-subscribes this component (@preact/signals), so a
// signal write repaints just this widget, without re-running onRender.
export function CustomWidget({ render: renderWidget }: { render: () => unknown }): VNode {
  return renderWidget() as VNode;
}

interface WidgetBoundaryState {
  render: (() => unknown) | null;
  error: { message: string } | null;
}

// Contains a throw from one Custom widget's render (on mount or on a later
// signal-driven repaint) to that widget: the rest of its Window, its tool and
// every other tool carry on. The tool's next frame supplies a fresh closure, and
// a new closure is the cue to try the widget again. The error is logged once per
// failure, not on every repaint of the fallback.
export class WidgetBoundary extends Component<{ render: () => unknown }, WidgetBoundaryState> {
  private lastLogged: string | null = null;

  constructor(props: { render: () => unknown }) {
    super(props);
    this.state = { render: null, error: null };
  }

  static getDerivedStateFromProps(
    props: { render: () => unknown },
    state: WidgetBoundaryState,
  ): Partial<WidgetBoundaryState> | null {
    return props.render === state.render ? null : { render: props.render, error: null };
  }

  static getDerivedStateFromError(error: unknown): Partial<WidgetBoundaryState> {
    return { error: { message: error instanceof Error ? error.message : String(error) } };
  }

  componentDidCatch(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    if (this.lastLogged !== message) {
      console.error("A custom widget crashed while rendering:", error);
    }
    this.lastLogged = message;
  }

  componentDidUpdate(): void {
    if (this.state.error === null) {
      this.lastLogged = null;
    }
  }

  render(): VNode {
    const { error } = this.state;
    if (error === null) {
      return h(CustomWidget, { render: this.props.render }) as VNode;
    }
    return h(
      "div",
      { role: "alert", class: "text-xs text-red-600" },
      `This widget hit an error: ${error.message}`,
    ) as VNode;
  }
}

/**
 * Map a container's children to keyed VNodes. A node's identity is
 * `(group, position)`: an `identityGroup` marker resets the position cursor (and
 * takes the next ordinal group when anonymous), so a stable region keeps its keys
 * — and any custom widget's mount — across redraws even as a variable region
 * above it changes shape.
 */
export function mapChildren(
  children: ChildNode[],
  renderOne: (child: ChildNode) => VNode,
): VNode[] {
  let group = "1";
  let pos = 0;
  let anon = 1;
  const out: VNode[] = [];
  for (const child of children) {
    if (child.kind === "identityGroup") {
      group = child.group ?? String(++anon);
      pos = 0;
      continue;
    }
    const vnode = renderOne(child);
    vnode.key = `${group}:${pos}`;
    pos++;
    out.push(vnode);
  }
  return out;
}

function CopyableText({ node }: { node: Extract<Node, { kind: "copyableText" }> }): VNode {
  const [copied, setCopied] = useState(false);
  const textRef = useRef(node.text);
  textRef.current = node.text;

  return h(
    "div",
    {
      draggable: true,
      title: "Click to copy · drag to export",
      class:
        "border border-toolbox-border rounded px-3 py-2 bg-toolbox-deepest flex items-center gap-2 cursor-pointer select-none",
      onClick: () => {
        void (async () => {
          try {
            await navigator.clipboard.writeText(textRef.current);
            setCopied(true);
            setTimeout(() => {
              setCopied(false);
            }, 1200);
          } catch {
            // clipboard write denied / unsupported — no-op
          }
        })();
      },
      onDragStart: (e: DragEvent) => {
        if (e.dataTransfer) {
          e.dataTransfer.setData("text/plain", textRef.current);
          e.dataTransfer.effectAllowed = "copy";
        }
      },
    },
    h("span", { class: "flex-1 min-w-0 truncate font-mono text-sm text-toolbox-text" }, node.text),
    h("span", { class: "text-xs text-toolbox-muted shrink-0" }, copied ? "Copied" : "⧉"),
  ) as VNode;
}
