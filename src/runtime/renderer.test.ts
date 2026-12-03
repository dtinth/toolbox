import { describe, expect, it, vi } from "vite-plus/test";
import {
  CustomWidget,
  WidgetBoundary,
  toPreact,
  renderNode,
  windowToPreact,
  type RenderContext,
} from "./renderer.tsx";
import { type WindowNode, type ChildNode } from "./collector.ts";
import { type Slot } from "./runtime.ts";
import { Fragment, h, type VNode } from "preact";
import { fileBoxVNode } from "./renderer/file-input.tsx";
import { type FileNode } from "./renderer/file-actions.ts";

const noop = () => {};

// The file box with its menu closed, for reading the box's own handlers.
const renderFileBox = (node: FileNode) =>
  fileBoxVNode(node, { open: false, setOpen: noop, boxRef: { current: null } });
const buttonOnClick = () => {};

// Build a RenderContext + an inert drag (containerRef/handler) for testing the
// pure window markup directly, without mounting the Window component.
function makeCtx(states: Map<string, Slot>, active: string | null = null): RenderContext {
  return {
    slots: states,
    activeWindowId: active,
    onFocusWindow: noop,
    onMoveWindow: noop,
    onResizeWindow: noop,
  };
}
const slotAt = (over: Partial<Slot> = {}): Slot => ({
  x: 10,
  y: 20,
  zIndex: 1,
  present: true,
  poppedOut: false,
  width: null,
  height: null,
  anchor: null,
  ...over,
});

/** The vnodes a window's body renders, through its portal. */
const bodyContent = (el: any): any[] => el.props.children[1].props.children[0].props.content;

const inertDrag = {
  containerRef: { current: null },
  onTitlePointerDown: noop,
  onResizePointerDown: noop,
};

describe("toPreact", () => {
  it("renders one keyed Window component per window, in a bare fragment", () => {
    const tree: WindowNode[] = [
      { kind: "window", id: "a", title: "A", children: [], menus: [] },
      { kind: "window", id: "b", title: "B", children: [], menus: [] },
    ];
    const states = new Map<string, Slot>();
    const el = toPreact(tree, states, null, noop, noop, noop) as any;
    expect(el.type).toBe(Fragment);
    const children = el.props.children;
    expect(children).toHaveLength(2);
    // Each window is a component vnode keyed by its id (so per-window state
    // survives reconciliation as windows open/close/reorder).
    expect(children[0].type).toBeTypeOf("function");
    expect(children[0].key).toBe("a");
    expect(children[1].key).toBe("b");
  });
});

describe("windowToPreact (pure window markup)", () => {
  it("sizes to content, with a floor, until someone picks a size", () => {
    const w: WindowNode = { kind: "window", id: "w", title: "W", children: [], menus: [] };
    const el = windowToPreact(w, makeCtx(new Map([["w", slotAt()]])), inertDrag) as any;
    expect(el.props.class).toContain("min-w-72");
    expect(el.props.style.width).toBeUndefined();
    expect(el.props.style.height).toBeUndefined();
  });

  it("caps a floating window at the viewport, keeping the stored size", () => {
    const w: WindowNode = {
      kind: "window",
      id: "w",
      title: "W",
      children: [],
      menus: [],
      width: 420,
    };
    for (const slot of [slotAt(), slotAt({ width: 900, height: 900 })]) {
      const el = windowToPreact(w, makeCtx(new Map([["w", slot]])), inertDrag) as any;
      expect(el.props.class).toContain("max-w-[calc(100dvw-16px)]");
      expect(el.props.class).toContain("max-h-[calc(100dvh-16px)]");
      // The cap is CSS only: the width the tool or the person chose is untouched.
      expect(el.props.style.width).toBe(slot.width ?? 420);
      // The body scrolls, the title bar (first child) does not.
      expect(el.props.children[1].props.class).toContain("overflow-y-auto");
    }
  });

  it("does not cap a docked window", () => {
    const w: WindowNode = { kind: "window", id: "w", title: "W", children: [], menus: [] };
    const ctx = {
      ...makeCtx(new Map([["w", slotAt()]])),
      dock: {
        placeOf: () => ({ rect: { x: 0, y: 0, w: 900, h: 700 }, shown: true }),
        dragMove: noop,
        dragEnd: () => null,
      },
    } as RenderContext;
    const el = windowToPreact(w, ctx, inertDrag) as any;
    expect(el.props.class).not.toContain("max-w-");
    expect(el.props.class).not.toContain("max-h-");
    expect(el.props.style.width).toBe(900);
  });

  it("applies the size the user dragged to, dropping the min-width floor", () => {
    const w: WindowNode = { kind: "window", id: "w", title: "W", children: [], menus: [] };
    const slots = new Map([["w", slotAt({ width: 640, height: 480 })]]);
    const el = windowToPreact(w, makeCtx(slots), inertDrag) as any;
    expect(el.props.style.width).toBe(640);
    expect(el.props.style.height).toBe(480);
    expect(el.props.class).not.toContain("min-w-72");
  });

  it("lets the user's width beat the width the tool declared", () => {
    // A tool calling ui.window.setWidth every frame must not undo a resize.
    const w: WindowNode = {
      kind: "window",
      id: "w",
      title: "W",
      children: [],
      menus: [],
      width: 300,
    };
    const slots = new Map([["w", slotAt({ width: 640 })]]);
    const el = windowToPreact(w, makeCtx(slots), inertDrag) as any;
    expect(el.props.style.width).toBe(640);
  });

  it("falls back to the tool's declared width when the user has not resized", () => {
    const w: WindowNode = {
      kind: "window",
      id: "w",
      title: "W",
      children: [],
      menus: [],
      width: 300,
    };
    const el = windowToPreact(w, makeCtx(new Map([["w", slotAt()]])), inertDrag) as any;
    expect(el.props.style.width).toBe(300);
  });

  it("gives the window a resize handle wired to the resize gesture", () => {
    const w: WindowNode = { kind: "window", id: "w", title: "W", children: [], menus: [] };
    let started = false;
    const chrome = {
      ...inertDrag,
      onResizePointerDown: () => {
        started = true;
      },
    };
    const el = windowToPreact(w, makeCtx(new Map([["w", slotAt()]])), chrome) as any;
    const handle = el.props.children.at(-1);
    expect(handle.props["data-toolbox-resize"]).toBe("w");
    expect(handle.props.class).toContain("cursor-se-resize");
    // Touch must not be claimed for scrolling, same as the title bar drag.
    expect(handle.props.class).toContain("touch-none");
    handle.props.onPointerDown();
    expect(started).toBeTruthy();
  });

  it("marks the window container with data-toolbox-window and wires the container ref", () => {
    const w: WindowNode = { kind: "window", id: "win1", title: "Win", children: [], menus: [] };
    const drag = { ...inertDrag };
    const el = windowToPreact(w, makeCtx(new Map()), drag) as any;
    expect(el.props["data-toolbox-window"]).toBe("win1");
    // preact lifts `ref` onto the vnode, not into props
    expect(el.ref).toBe(drag.containerRef);
  });

  it("wires the title bar's pointer-down to the drag handler", () => {
    const w: WindowNode = { kind: "window", id: "w", title: "W", children: [], menus: [] };
    let down = false;
    const drag = { ...inertDrag, onTitlePointerDown: () => (down = true) };
    const el = windowToPreact(w, makeCtx(new Map()), drag) as any;
    const titleBar = el.props.children[0];
    titleBar.props.onPointerDown(new Event("pointerdown"));
    expect(down).toBeTruthy();
  });

  it("renders a close button when the window has an onClose handler", () => {
    const w: WindowNode = {
      kind: "window",
      id: "w",
      title: "W",
      children: [],
      menus: [],
      onClose: () => {},
    };
    const el = windowToPreact(w, makeCtx(new Map()), inertDrag) as any;
    const titleBar = el.props.children[0];
    const button = titleBar.props.children[1];
    expect(button.props.type).toBe("button");
    expect(button.props["aria-label"]).toBe("Close W");
    // Touch screens get a wider hit area.
    expect(button.props.class).toContain("pointer-coarse:w-10");
  });

  it("does not render a close button when onClose is undefined", () => {
    const w: WindowNode = { kind: "window", id: "w", title: "W", children: [], menus: [] };
    const el = windowToPreact(w, makeCtx(new Map()), inertDrag) as any;
    const titleBar = el.props.children[0];
    expect(titleBar.props.children).toHaveLength(1);
  });

  it("applies the focus ring class to the active window", () => {
    const w: WindowNode = { kind: "window", id: "w", title: "W", children: [], menus: [] };
    const el = windowToPreact(w, makeCtx(new Map(), "w"), inertDrag) as any;
    expect(el.props.class).toContain("ring-focused");
  });

  it("renders a spinner child with data-toolbox-spinner", () => {
    const w: WindowNode = {
      kind: "window",
      id: "w",
      title: "Loading",
      children: [{ kind: "spinner" }],
      menus: [],
    };
    const el = windowToPreact(w, makeCtx(new Map(), "w"), inertDrag) as any;
    const spinnerContainer = bodyContent(el)[0];
    expect(spinnerContainer.props["data-toolbox-spinner"]).toBe("");
  });
});

// A trivial renderChild stub for leaf node tests that need no child resolution.
const noChild = (): VNode => h("span", null) as VNode;

const buttonClass = (variant?: "default" | "primary" | "subtle") =>
  (renderNode({ kind: "button", label: "B", variant }, noChild) as any).props.class as string;

// Recursively collect all text from a vnode tree.
const collectText = (n: any): string => {
  if (n === null || n === undefined || typeof n === "boolean") {
    return "";
  }
  if (typeof n === "string" || typeof n === "number") {
    return String(n);
  }
  if (Array.isArray(n)) {
    return n.map((c) => collectText(c)).join("");
  }
  return collectText(n.props?.children);
};

describe("renderNode (pure node renderer)", () => {
  it("renders a label as a div with the text content", () => {
    const el = renderNode({ kind: "label", text: "Hello world" }, noChild) as any;
    expect(el.type).toBe("div");
    expect(el.props.children).toBe("Hello world");
  });

  it("renders a button with the label text and wires onClick", () => {
    const el = renderNode(
      { kind: "button", label: "Click me", onClick: buttonOnClick },
      noChild,
    ) as any;
    expect(el.type).toBe("button");
    expect(el.props.children).toBe("Click me");
    expect(el.props.onClick).toBe(buttonOnClick);
  });

  it("renders a button without onClick when handler is omitted", () => {
    const el = renderNode({ kind: "button", label: "No-op" }, noChild) as any;
    expect(el.type).toBe("button");
    expect(el.props.onClick).toBeUndefined();
  });

  it("renders a textInput as an <input type=text> and wires onInput→onChange", () => {
    const values: string[] = [];
    const onChange = (v: string) => {
      values.push(v);
    };
    const el = renderNode(
      { kind: "textInput", value: "init", placeholder: "ph", onChange },
      noChild,
    ) as any;
    expect(el.type).toBe("input");
    expect(el.props.type).toBe("text");
    expect(el.props.value).toBe("init");
    expect(el.props.placeholder).toBe("ph");
    // Simulate the onInput handler firing
    const fakeInput = { value: "typed" } as HTMLInputElement;
    el.props.onInput({ currentTarget: fakeInput });
    expect(values).toStrictEqual(["typed"]);
  });

  it("renders a textarea with default rows=6 and wires onInput→onChange", () => {
    const values: string[] = [];
    const onChange = (v: string) => {
      values.push(v);
    };
    const el = renderNode(
      { kind: "textarea", value: "draft", placeholder: "ph", onChange },
      noChild,
    ) as any;
    expect(el.type).toBe("textarea");
    expect(el.props.value).toBe("draft");
    expect(el.props.rows).toBe(6);
    const fakeArea = { value: "updated" } as HTMLTextAreaElement;
    el.props.onInput({ currentTarget: fakeArea });
    expect(values).toStrictEqual(["updated"]);
  });

  it("respects an explicit rows value on textarea", () => {
    const el = renderNode({ kind: "textarea", value: "", rows: 10 }, noChild) as any;
    expect(el.props.rows).toBe(10);
  });

  it("renders a muted label small, and a default label unchanged", () => {
    const muted = renderNode({ kind: "label", text: "hint", tone: "muted" }, noChild) as any;
    expect(muted.props.class).toContain("text-toolbox-muted");
    expect(muted.props.class).toContain("text-xs");
    const plain = renderNode({ kind: "label", text: "x", tone: "default" }, noChild) as any;
    expect(plain.props.class).toBeUndefined();
  });

  it("renders button variants with their own look and a touch height", () => {
    expect(buttonClass("primary")).toContain("bg-toolbox-accent");
    expect(buttonClass("primary")).toContain("text-toolbox-deepest");
    expect(buttonClass("subtle")).toContain("bg-transparent");
    expect(buttonClass("subtle")).not.toContain("bg-toolbox-accent");
    expect(buttonClass()).toBe(buttonClass("default"));
    expect(buttonClass()).toContain("bg-toolbox-content");
    for (const v of ["default", "primary", "subtle"] as const) {
      expect(buttonClass(v)).toContain("pointer-coarse:min-h-11");
      expect(buttonClass(v)).toContain("focus-visible:outline-focused");
    }
  });

  it("lets a row wrap only when asked, and aligns labelled fields to the bottom", () => {
    const plain = renderNode({ kind: "row", children: [] }, noChild) as any;
    expect(plain.props.class).not.toContain("flex-wrap");
    expect(plain.props.class).toContain("items-center");
    const wrap = renderNode({ kind: "row", children: [], wrap: true }, noChild) as any;
    expect(wrap.props.class).toContain("flex-wrap");
    expect(wrap.props.class).toContain("gap-2");
    const labelled = renderNode(
      { kind: "row", children: [{ kind: "textInput", value: "", label: "L" }] },
      noChild,
    ) as any;
    expect(labelled.props.class).toContain("items-end");
  });

  it("renders a spinner with data-toolbox-spinner attribute", () => {
    const el = renderNode({ kind: "spinner" }, noChild) as any;
    expect(el.props["data-toolbox-spinner"]).toBe("");
    // The spinner inner element is a span with animate-spin
    expect(el.props.children.type).toBe("span");
    expect(el.props.children.props.class).toContain("animate-spin");
  });

  it("renders a row as a flex div and delegates children to renderChild", () => {
    const rendered: ChildNode[] = [];
    const stubChild = (child: ChildNode): VNode => {
      rendered.push(child);
      return h("span", { key: (child as any).kind }) as VNode;
    };
    const labelA: ChildNode = { kind: "label", text: "A" };
    const labelB: ChildNode = { kind: "label", text: "B" };
    const el = renderNode({ kind: "row", children: [labelA, labelB] }, stubChild) as any;
    expect(el.type).toBe("div");
    expect(el.props.class).toContain("flex");
    // Both children were delegated to the stub
    expect(rendered).toStrictEqual([labelA, labelB]);
  });

  it("renders a focusable empty file box with the placeholder label", () => {
    const el = renderFileBox({
      kind: "file",
      file: null,
      label: "Drop a blob",
      resolve: () => {},
    }) as any;
    expect(el.type).toBe("div");
    expect(el.props.tabindex).toBe(0);
    expect(el.props["data-toolbox-file"]).toBe("");
    expect(collectText(el)).toContain("Drop a blob");
  });

  it("renders file metadata (name, type, size) when a file is present", () => {
    const file = new File(["abcde"], "note.txt", { type: "text/plain" });
    const el = renderFileBox({ kind: "file", file, resolve: () => {} }) as any;
    const text = collectText(el);
    expect(text).toContain("note.txt");
    expect(text).toContain("text/plain · 5 B");
  });

  it("makes the whole box the drag-out handle when a file is present", () => {
    const file = new File(["abcde"], "note.txt", { type: "text/plain" });
    const el = renderFileBox({ kind: "file", file, resolve: () => {} }) as any;
    // The box itself is draggable and carries the drag-out handlers (not just a
    // tiny icon) — easier to grab, and select-none stops touch text-selection.
    expect(el.props.draggable).toBeTruthy();
    expect(el.props.onDragStart).toBeTypeOf("function");
    expect(el.props.onDragEnd).toBeTypeOf("function");
    expect(el.props.class).toContain("select-none");
  });

  it("does not make an empty file box draggable", () => {
    const el = renderFileBox({ kind: "file", file: null, resolve: () => {} }) as any;
    expect(el.props.draggable).toBeFalsy();
  });

  it("publishes a text/* file's contents as text/plain when dragged out", async () => {
    const file = new File(["secret ciphertext"], "out.txt", { type: "text/plain" });
    // Rendering kicks off the async pre-read of the contents; let it settle so
    // dragstart (which can't await) can read them back synchronously.
    const el = renderFileBox({ kind: "file", file, resolve: () => {} }) as any;
    await file.text();
    await Promise.resolve();
    const data: Record<string, string> = {};
    el.props.onDragStart({
      dataTransfer: {
        setData: (type: string, value: string) => {
          data[type] = value;
        },
      },
    });
    expect(data["text/plain"]).toBe("secret ciphertext");
    expect(data.DownloadURL).toContain("out.txt");
    el.props.onDragEnd();
  });

  it("delivers the original file (not synthesized text) on an in-app box drop", () => {
    const file = new File(["abcde"], "note.txt", { type: "text/plain" });
    const source = renderFileBox({ kind: "file", file, resolve: () => {} }) as any;
    // Start an in-app drag of the source box, then drop onto a target box. The
    // drag carries text/plain, but the target must still receive the exact File.
    source.props.onDragStart({ dataTransfer: { setData: () => {} } });
    const delivered: File[][] = [];
    const target = renderFileBox({
      kind: "file",
      file: null,
      resolve: (files) => {
        delivered.push(files);
      },
    }) as any;
    target.props.onDrop({
      preventDefault: () => {},
      currentTarget: { classList: { toggle: () => {} } },
      dataTransfer: { files: [], getData: () => "abcde" },
    });
    expect(delivered[0]).toStrictEqual([file]);
    source.props.onDragEnd();
  });

  it("delivers dropped files through resolve and prevents default", () => {
    const delivered: File[][] = [];
    const el = renderFileBox({
      kind: "file",
      file: null,
      resolve: (files) => {
        delivered.push(files);
      },
    }) as any;
    const file = new File(["y"], "y.png", { type: "image/png" });
    let prevented = false;
    el.props.onDrop({
      preventDefault: () => {
        prevented = true;
      },
      currentTarget: { classList: { toggle: () => {} } },
      dataTransfer: { files: [file], getData: () => "" },
    });
    expect(prevented).toBeTruthy();
    expect(delivered[0]).toStrictEqual([file]);
  });

  it("allows drop by preventing default on dragover", () => {
    const el = renderFileBox({ kind: "file", file: null, resolve: () => {} }) as any;
    let prevented = false;
    el.props.onDragOver({
      preventDefault: () => {
        prevented = true;
      },
      currentTarget: { classList: { toggle: () => {} } },
    });
    expect(prevented).toBeTruthy();
  });

  it("delivers pasted clipboard data through resolve (focus-scoped paste)", () => {
    const delivered: File[][] = [];
    const el = renderFileBox({
      kind: "file",
      file: null,
      resolve: (files) => {
        delivered.push(files);
      },
    }) as any;
    const file = new File(["z"], "z.png", { type: "image/png" });
    let prevented = false;
    el.props.onPaste({
      preventDefault: () => {
        prevented = true;
      },
      clipboardData: { files: [file], getData: () => "" },
    });
    expect(prevented).toBeTruthy();
    expect(delivered[0]).toStrictEqual([file]);
  });

  it("renders the file box as a component, which owns the command menu state", () => {
    const el = renderNode({ kind: "file", file: null, resolve: () => {} }, noChild) as any;
    // The menu opens and closes in the browser; DOM tests cover it (host.test.tsx).
    expect(el.type).toBeTypeOf("function");
  });
});

describe("custom widgets and identity groups", () => {
  it("renders a custom node via a component that runs its render closure", () => {
    const marker = h("canvas", { id: "scribble" }) as VNode;
    const w: WindowNode = {
      kind: "window",
      id: "w",
      title: "W",
      menus: [],
      children: [{ kind: "custom", render: () => marker }],
    };
    const el = windowToPreact(w, makeCtx(new Map()), inertDrag) as any;
    const custom = bodyContent(el)[0];
    // A stable component wrapper (so the live Preact mount survives redraws).
    expect(custom.type).toBe(WidgetBoundary);
    expect(custom.key).toBe("1:0");
    // Invoking the wrapper runs the tool's render closure.
    expect(custom.props.render()).toBe(marker);
  });

  it("keys children by (group, position) and skips identityGroup markers", () => {
    const w: WindowNode = {
      kind: "window",
      id: "w",
      title: "W",
      menus: [],
      children: [
        { kind: "label", text: "a" },
        { kind: "identityGroup", group: "editors" },
        { kind: "label", text: "b" },
        { kind: "identityGroup" },
        { kind: "label", text: "c" },
      ],
    };
    const el = windowToPreact(w, makeCtx(new Map()), inertDrag) as any;
    const kids = bodyContent(el);
    expect(kids).toHaveLength(3);
    expect(kids.map((k: any) => k.key)).toStrictEqual(["1:0", "editors:0", "2:0"]);
  });
});

// Preact's own order: getDerivedStateFromProps, then render; on a throw below,
// getDerivedStateFromError and componentDidCatch, then render again.
function mount(renderWidget: () => unknown) {
  const boundary = new WidgetBoundary({ render: renderWidget });
  const apply = (props: { render: () => unknown }) => {
    boundary.props = props;
    boundary.state = {
      ...boundary.state,
      ...WidgetBoundary.getDerivedStateFromProps(props, boundary.state),
    };
  };
  apply({ render: renderWidget });
  return {
    boundary,
    fail: (error: unknown) => {
      boundary.state = { ...boundary.state, ...WidgetBoundary.getDerivedStateFromError(error) };
      boundary.componentDidCatch(error);
    },
    // A repaint with this closure; \`error\` is what it throws, if anything.
    rerender: (next: () => unknown, error?: unknown) => {
      apply({ render: next });
      if (error !== undefined) {
        boundary.state = { ...boundary.state, ...WidgetBoundary.getDerivedStateFromError(error) };
        boundary.componentDidCatch(error);
      }
      boundary.componentDidUpdate();
    },
    drawn: () => boundary.render() as any,
  };
}

const sameClosure = () => "ok";

describe("WidgetBoundary (a throwing Custom widget)", () => {
  it("draws the widget until it throws, then a short error with the message", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const m = mount(() => "ok");
      expect(m.drawn().type).toBe(CustomWidget);
      m.fail(new Error("widget broke"));
      expect(JSON.stringify(m.drawn())).toContain("widget broke");
      expect(m.drawn().type).not.toBe(CustomWidget);
    } finally {
      spy.mockRestore();
    }
  });

  it("logs once per failure, not on every repaint", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const m = mount(() => "ok");
      m.fail(new Error("widget broke"));
      m.rerender(() => "still broken", new Error("widget broke"));
      m.rerender(() => "still broken", new Error("widget broke"));
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("tries the widget again when the tool supplies a new closure, and recovers", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const m = mount(() => "ok");
      m.fail(new Error("widget broke"));
      m.rerender(() => "fixed");
      expect(m.drawn().type).toBe(CustomWidget);
      // and a later failure is logged again
      m.fail(new Error("again"));
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps the error for a repaint that passes the same closure", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const m = mount(sameClosure);
      m.fail(new Error("widget broke"));
      m.rerender(sameClosure);
      expect(m.drawn().type).not.toBe(CustomWidget);
    } finally {
      spy.mockRestore();
    }
  });
});
