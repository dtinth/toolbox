// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import counter from "../../tools/counter/index.ts";
import { createRuntime, type Runtime } from "../runtime/index.ts";
import { createWorkspaceStore, snapshot, type WorkspaceStorage } from "../runtime/workspace.ts";
import { mount, type Mounted, type ToolInit } from "./mount.tsx";

const clicker: ToolInit = (api) => {
  let n = 0;
  api.onRender = () => {
    api.ui.window.setTitle("Clicker");
    api.ui.label(`clicks: ${n}`);
    api.ui.button("Add", {
      onClick: () => {
        n++;
        api.requestUpdate();
      },
    });
  };
};

// A tool that uses the form widgets: a labelled combobox and a primary button.
const form: ToolInit = (api) => {
  let type = "";
  api.onRender = () => {
    api.ui.textInput(type, {
      label: "New type",
      suggestions: ["text/plain", "image/png"],
      onChange: (v) => {
        type = v;
        api.requestUpdate();
      },
    });
    api.ui.button("Go", { variant: "primary" });
    api.ui.label(`type: ${type}`, { tone: "muted" });
  };
};

// A tool that gets another labelled field later.
const growing: ToolInit = (api) => {
  let hasMore = false;
  api.onRender = () => {
    api.ui.textInput("", { label: "First" });
    if (hasMore) {
      api.ui.textarea("", { label: "Second" });
    }
    api.ui.button("More", {
      onClick: () => {
        hasMore = true;
        api.requestUpdate();
      },
    });
  };
};

const brokenDeclarator: ToolInit = (api) => {
  api.onRender = () => {
    throw new Error("declarator broke");
  };
};

const named =
  (title: string): ToolInit =>
  (api) => {
    api.onRender = () => {
      api.ui.label(title);
    };
  };

/** A Storage stand-in, so a test never touches the real one. */
function fakeStorage(): WorkspaceStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

// A text file in a read-only box, and a stand-in for the browser clipboard.
const note: ToolInit = (api) => {
  const file = new File(["hello"], "note.txt", { type: "text/plain" });
  api.onRender = () => {
    api.ui.file(file, { readOnly: true });
  };
};
const stubClipboard = (write: () => Promise<void>) => {
  Object.defineProperty(globalThis.navigator, "clipboard", {
    configurable: true,
    value: { write, writeText: write },
  });
  Object.defineProperty(globalThis, "ClipboardItem", {
    configurable: true,
    value: vi.fn<() => void>(),
  });
};
const option = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (o) => o.textContent === name,
  );
const copy = async (m: Mounted) => {
  await m.click(m.getByRole("button", "File options"));
  await m.click(option("Copy to clipboard")!);
};

// An editable box that keeps the file it is given (or none).
const editable =
  (initial: File | null, got: File[]): ToolInit =>
  (api) => {
    let file = initial;
    api.onRender = () => {
      api.ui.file(file, {
        onFile: (f) => {
          got.push(f);
          file = f;
          api.requestUpdate();
        },
        onClear: () => {
          file = null;
          api.requestUpdate();
        },
      });
    };
  };
const key = (el: Element, k: string) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
const search = () => document.querySelector<HTMLInputElement>('[role="combobox"]')!;
const selected = () => document.querySelector('[role="option"][aria-selected="true"]')?.textContent;
const box = () => document.querySelector<HTMLElement>("[data-toolbox-file]")!;
const setNavigator = (props: Record<string, unknown>) => {
  for (const [name, value] of Object.entries(props)) {
    Object.defineProperty(globalThis.navigator, name, { configurable: true, value });
  }
};

// Helpers for the send tests.
const noPlace: ToolInit = (api) => {
  api.onRender = () => {
    api.ui.label("No box here");
  };
};
const initThrows: ToolInit = () => {
  throw new Error("init broke");
};
const sourceBox = () =>
  [...document.querySelectorAll<HTMLElement>("[data-toolbox-file]")].find((b) =>
    b.textContent.includes("note.txt"),
  )!;
const openMenu = async (m: Mounted) => {
  await m.click(sourceBox());
};
const options = () =>
  [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? "");
// The send items only: "Open in new tab" is another action.
const sendItems = () =>
  options().filter(
    (o) => o.startsWith("Send to ") || (o.startsWith("Open in new ") && o !== "Open in new tab"),
  );

describe("Host in a DOM", () => {
  let mounted: Mounted | null = null;
  let errors: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    // Crashes are logged on purpose; keep the test output readable.
    errors = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    mounted?.unmount();
    mounted = null;
    vi.restoreAllMocks();
  });

  it("launches a tool, and clicking its button updates its text", async () => {
    mounted = mount({ tools: { clicker } });
    await mounted.launch("clicker");
    expect(mounted.getByText("clicks: 0")).toBeTruthy();
    await mounted.click(mounted.getByRole("button", "Add"));
    expect(mounted.getByText("clicks: 1")).toBeTruthy();
  });

  // Decision: labels go by an id that is unique on the page, not by Preact's
  // `useId`, which repeats across tools and across redraws.
  it("gives every labelled field its own id, across tools and redraws", async () => {
    mounted = mount({ tools: { growing, form } });
    await mounted.launch("growing");
    await mounted.click(mounted.getByRole("button", "More"));
    await mounted.launch("form");
    const targets = [...mounted.container.querySelectorAll("label")].map((l) => l.htmlFor);
    expect(targets).toHaveLength(3);
    expect(new Set(targets).size).toBe(3);
  });

  it("picks a suggestion from a combobox in a window, and the tool redraws", async () => {
    mounted = mount({ tools: { form } });
    await mounted.launch("form");
    const field = mounted.container.querySelector("input[role=combobox]") as HTMLInputElement;
    expect(field.labels?.[0]?.textContent).toBe("New type");
    field.dispatchEvent(new FocusEvent("focus"));
    await mounted.settle();
    await mounted.click(document.querySelectorAll<HTMLElement>("[role=option]")[1]);
    expect(mounted.getByText("type: image/png")).toBeTruthy();
    expect(mounted.getByRole("button", "Go").className).toContain("bg-toolbox-accent");
  });

  it("shows the Crash notice for a tool whose onRender throws, and the other tool still works", async () => {
    mounted = mount({ tools: { broken: brokenDeclarator, clicker } });
    await mounted.launch("broken");
    await mounted.launch("clicker");

    expect(mounted.getByText("This tool hit an error.")).toBeTruthy();
    expect(mounted.getByText("declarator broke")).toBeTruthy();
    await mounted.click(mounted.getByRole("button", "Add"));
    expect(mounted.getByText("clicks: 1")).toBeTruthy();
    expect(mounted.getByText("This tool hit an error.")).toBeTruthy();
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("crashed"), expect.any(Error));
  });

  it("restarts a tool whose init threw, and shows its real window once init succeeds", async () => {
    let attempts = 0;
    const flaky: ToolInit = (api) => {
      attempts++;
      if (attempts === 1) {
        throw new Error("init broke");
      }
      clicker(api);
    };
    mounted = mount({ tools: { flaky } });
    await mounted.launch("flaky");
    expect(mounted.getByText("init broke")).toBeTruthy();
    expect(mounted.queryByText("clicks: 0")).toBeNull();

    await mounted.click(mounted.getByRole("button", "Restart"));

    expect(attempts).toBe(2);
    expect(mounted.getByText("clicks: 0")).toBeTruthy();
    expect(mounted.queryByText("This tool hit an error.")).toBeNull();
  });

  it("contains a Custom widget that throws on a signal-driven repaint, with no new frame", async () => {
    let state: { value: string } | null = null;
    const widget: ToolInit = (api) => {
      const { h, signal } = api.preact;
      const value = signal("fine");
      state = value;
      api.onRender = () => {
        api.ui.label("beside the widget");
        api.ui.custom(() => {
          if (value.value === "bad") {
            throw new Error("widget broke");
          }
          return h("div", null, `widget says ${value.value}`);
        });
      };
    };
    mounted = mount({ tools: { widget, clicker } });
    await mounted.launch("widget");
    await mounted.launch("clicker");
    expect(mounted.getByText("widget says fine")).toBeTruthy();

    // A write to the signal repaints the widget alone: onRender does not run again.
    state!.value = "bad";
    await mounted.settle();

    expect(mounted.getByRole("alert").textContent).toContain("widget broke");
    expect(mounted.getByText("beside the widget")).toBeTruthy();
    expect(mounted.queryByText("This tool hit an error.")).toBeNull();
    await mounted.click(mounted.getByRole("button", "Add"));
    expect(mounted.getByText("clicks: 1")).toBeTruthy();
  });

  it("draws the first and third tool when the middle one's frame fails to mount", async () => {
    const runtime: Runtime = createRuntime();
    const draw = runtime.renderInstance;
    runtime.renderInstance = (instanceId) => {
      const info = runtime.toolInstances().find((i) => i.instanceId === instanceId);
      if (info?.name === "middle") {
        throw new Error("middle frame could not mount");
      }
      return draw(instanceId);
    };
    mounted = mount({
      runtime,
      tools: {
        first: named("first tool"),
        middle: named("middle tool"),
        third: named("third tool"),
      },
    });
    await mounted.launch("first");
    await mounted.launch("middle");
    await mounted.launch("third");

    expect(mounted.getByText("first tool")).toBeTruthy();
    expect(mounted.getByText("third tool")).toBeTruthy();
    expect(mounted.queryByText("middle tool")).toBeNull();
    expect(errors).toHaveBeenCalledWith(
      expect.stringContaining("failed to draw"),
      expect.any(Error),
    );
  });

  it("drives a real tool from tools/: Counter", async () => {
    mounted = mount({ tools: { counter } });
    await mounted.launch("counter");
    expect(mounted.getByText("count: 0")).toBeTruthy();
    await mounted.click(mounted.getByRole("button", "+"));
    await mounted.click(mounted.getByRole("button", "+"));
    await mounted.click(mounted.getByRole("button", "-"));
    expect(mounted.getByText("count: 1")).toBeTruthy();
    await mounted.click(mounted.getByRole("button", "reset"));
    expect(mounted.getByText("count: 0")).toBeTruthy();
  });

  describe("Workspace", () => {
    it("brings the tools back in a fresh runtime", async () => {
      const store = createWorkspaceStore(fakeStorage());
      const tools = { counter, clicker };
      const first = mount({ tools });
      await first.launch("counter");
      await first.launch("clicker");
      const [counterInstance] = first.runtime.toolInstances();
      first.runtime.moveWindow(`${counterInstance.instanceId}::__main__`, 123, 45);
      store.save("work", snapshot(first.runtime));
      first.unmount();

      mounted = mount({ tools });
      expect(mounted.queryByText("count: 0")).toBeNull();
      const saved = store.load("work");
      expect(saved).not.toBeNull();
      await mounted.restore(saved!);

      expect(mounted.getByText("count: 0")).toBeTruthy();
      expect(mounted.getByText("clicks: 0")).toBeTruthy();
      expect(mounted.runtime.slots.get(`${counterInstance.instanceId}::__main__`)).toMatchObject({
        x: 123,
        y: 45,
      });
      await mounted.click(mounted.getByRole("button", "Add"));
      expect(mounted.getByText("clicks: 1")).toBeTruthy();
    });

    it("restarts a crashed tool from its notice after the restore", async () => {
      const store = createWorkspaceStore(fakeStorage());
      let broken = true;
      const flaky: ToolInit = (api) => {
        if (broken) {
          throw new Error("still broken");
        }
        clicker(api);
      };
      const tools = { flaky, counter };
      const first = mount({ tools });
      await first.launch("flaky");
      await first.launch("counter");
      expect(first.getByText("still broken")).toBeTruthy();
      store.save("work", snapshot(first.runtime));
      first.unmount();

      mounted = mount({ tools });
      await mounted.restore(store.load("work")!);
      expect(mounted.getByText("still broken")).toBeTruthy();
      expect(mounted.getByText("count: 0")).toBeTruthy();

      broken = false;
      await mounted.click(mounted.getByRole("button", "Restart"));

      expect(mounted.getByText("clicks: 0")).toBeTruthy();
      expect(mounted.queryByText("This tool hit an error.")).toBeNull();
    });
  });

  describe("file menu clipboard", () => {
    it("shows a success toast when the copy works", async () => {
      stubClipboard(() => Promise.resolve());
      mounted = mount({ tools: { note } });
      await mounted.launch("note");
      await copy(mounted);
      expect(mounted.getByText("Copied to clipboard")).toBeTruthy();
    });

    it("shows the reason in a failure toast when the clipboard refuses", async () => {
      stubClipboard(() => Promise.reject(new Error("Document is not focused.")));
      mounted = mount({ tools: { note } });
      await mounted.launch("note");
      await copy(mounted);
      expect(mounted.getByText("Could not copy: Document is not focused.")).toBeTruthy();
      expect(mounted.queryByText("Copied to clipboard")).toBeNull();
    });
  });

  describe("file command menu", () => {
    it("opens when the box holds a file is clicked, and lists the actions", async () => {
      mounted = mount({ tools: { note } });
      await mounted.launch("note");
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      await mounted.click(box());
      expect(document.querySelector('[role="dialog"]')).toBeTruthy();
      expect(document.activeElement).toBe(search());
      expect(option("Download")).toBeTruthy();
      expect(option("Choose file…")).toBeUndefined();
    });

    it("opens with Enter on a focused read-only box, and stays closed for an empty one", async () => {
      mounted = mount({ tools: { note } });
      await mounted.launch("note");
      expect(box().getAttribute("tabindex")).toBe("0");
      key(box(), "Enter");
      await mounted.settle();
      expect(document.querySelector('[role="dialog"]')).toBeTruthy();
      mounted.unmount();

      mounted = mount({ tools: { empty: editable(null, []) } });
      await mounted.launch("empty");
      await mounted.click(box());
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      await mounted.click(mounted.getByRole("button", "File options"));
      expect(option("Choose file…")).toBeTruthy();
    });

    it("filters by typing and runs the top action with Enter", async () => {
      stubClipboard(() => Promise.resolve());
      mounted = mount({ tools: { note } });
      await mounted.launch("note");
      await mounted.click(box());
      await mounted.type(search(), "copy");
      expect(
        [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent),
      ).toStrictEqual(["Copy to clipboard"]);
      key(search(), "Enter");
      await mounted.settle();
      expect(mounted.getByText("Copied to clipboard")).toBeTruthy();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("moves the highlight with the arrow keys", async () => {
      mounted = mount({ tools: { note } });
      await mounted.launch("note");
      await mounted.click(box());
      expect(selected()).toBe("Open in new tab");
      key(search(), "ArrowDown");
      await mounted.settle();
      expect(selected()).toBe("Copy to clipboard");
      key(search(), "ArrowUp");
      await mounted.settle();
      expect(selected()).toBe("Open in new tab");
    });

    it("keeps the search input unfocused on a touch screen, and keys still work", async () => {
      const real = globalThis.matchMedia;
      globalThis.matchMedia = ((q: string) => ({ matches: q.includes("coarse") })) as never;
      try {
        mounted = mount({ tools: { note } });
        await mounted.launch("note");
        await mounted.click(box());
        const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
        expect(document.activeElement).toBe(dialog);
        key(dialog, "ArrowDown");
        await mounted.settle();
        expect(selected()).toBe("Copy to clipboard");
        key(dialog, "Escape");
        await mounted.settle();
        expect(document.querySelector('[role="dialog"]')).toBeNull();
      } finally {
        globalThis.matchMedia = real;
      }
    });

    it("closes on Escape and gives focus back to the box", async () => {
      mounted = mount({ tools: { note } });
      await mounted.launch("note");
      await mounted.click(box());
      key(search(), "Escape");
      await mounted.settle();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(document.activeElement).toBe(box());
    });

    it("closes when the user presses outside", async () => {
      mounted = mount({ tools: { note } });
      await mounted.launch("note");
      await mounted.click(box());
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      await mounted.settle();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("shows Share only when canShare says yes, and shares the file", async () => {
      mounted = mount({ tools: { note } });
      await mounted.launch("note");
      setNavigator({ canShare: undefined, share: undefined });
      await mounted.click(box());
      expect(option("Share…")).toBeUndefined();
      key(search(), "Escape");
      await mounted.settle();

      const share = vi.fn<(data: ShareData) => Promise<void>>(() => Promise.resolve());
      setNavigator({ canShare: () => true, share });
      await mounted.click(box());
      await mounted.click(option("Share…")!);
      expect(share).toHaveBeenCalledTimes(1);
      const data = share.mock.calls[0][0];
      expect(data.title).toBe("note.txt");
      expect(data.files?.[0].name).toBe("note.txt");
    });

    it("shows a toast when sharing fails, but not when the user cancels", async () => {
      const share = vi.fn<(data: ShareData) => Promise<void>>();
      setNavigator({ canShare: () => true, share });
      mounted = mount({ tools: { note } });
      await mounted.launch("note");

      share.mockRejectedValueOnce(new DOMException("cancelled", "AbortError"));
      await mounted.click(box());
      await mounted.click(option("Share…")!);
      expect(mounted.queryByText("Could not share")).toBeNull();

      share.mockRejectedValueOnce(new Error("not allowed"));
      await mounted.click(box());
      await mounted.click(option("Share…")!);
      expect(mounted.getByText("Could not share: not allowed")).toBeTruthy();
    });

    it("gives a paste in the open menu to an editable box, then closes", async () => {
      const got: File[] = [];
      mounted = mount({ tools: { box: editable(new File(["old"], "old.txt"), got) } });
      await mounted.launch("box");
      await mounted.click(box());
      const data = new DataTransfer();
      data.items.add(new File(["fresh"], "new.txt", { type: "text/plain" }));
      const paste = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", { value: data });
      search().dispatchEvent(paste);
      await mounted.settle();
      expect(got.map((f) => f.name)).toStrictEqual(["new.txt"]);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("runs Clear from the menu", async () => {
      mounted = mount({ tools: { box: editable(new File(["old"], "old.txt"), []) } });
      await mounted.launch("box");
      await mounted.click(box());
      await mounted.click(option("Clear")!);
      expect(mounted.queryByText("old.txt")).toBeNull();
    });
  });
  describe("send to another tool", () => {
    const shared = new File(["hello"], "note.txt", { type: "text/plain" });
    const source: ToolInit = (api) => {
      api.onRender = () => {
        api.ui.file(shared, { readOnly: true });
      };
    };

    it("sends the file to a running tool, which gets the same File and comes forward", async () => {
      const got: File[] = [];
      mounted = mount({
        tools: { source, inbox: editable(null, got) },
        accepts: { source: ["*/*"], inbox: ["*/*"] },
      });
      await mounted.launch("inbox");
      await mounted.launch("source");
      const inbox = mounted.runtime.toolInstances()[0].instanceId;
      expect(mounted.runtime.activeWindowId).not.toBe(`${inbox}::__main__`);
      await openMenu(mounted);
      expect(options()).toContain("Send to inbox");
      // The tool that owns the box is not offered, and "Open in new" is.
      expect(options()).not.toContain("Send to source");
      expect(options()).toContain("Open in new source");
      await mounted.click(option("Send to inbox")!);
      expect(got).toStrictEqual([shared]);
      expect(mounted.runtime.activeWindowId).toBe(`${inbox}::__main__`);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("opens a new instance and delivers the file to it", async () => {
      const got: File[] = [];
      mounted = mount({
        tools: { source, inbox: editable(null, got) },
        accepts: { inbox: ["text/*"] },
      });
      await mounted.launch("source");
      await openMenu(mounted);
      expect(options()).toContain("Open in new inbox");
      await mounted.click(option("Open in new inbox")!);
      await mounted.settle();
      expect(mounted.runtime.toolInstances().map((i) => i.manifestId)).toStrictEqual([
        "source",
        "inbox",
      ]);
      expect(got).toStrictEqual([shared]);
    });

    it("offers only the tools that take this type, and none for an empty box", async () => {
      mounted = mount({
        tools: { source, inbox: editable(null, []), empty: editable(null, []) },
        accepts: { inbox: ["image/*"], empty: ["*/*"] },
      });
      await mounted.launch("source");
      await mounted.launch("inbox");
      await mounted.launch("empty");
      await openMenu(mounted);
      expect(sendItems()).toStrictEqual(["Send to empty", "Open in new empty"]);
      // The empty box (last) has a file-less menu: no send items.
      const boxes = document.querySelectorAll<HTMLElement>("[data-toolbox-file]");
      await mounted.click(sourceBox());
      await mounted.click(boxes[2].querySelector<HTMLElement>('[aria-label="File options"]')!);
      expect(sendItems()).toStrictEqual([]);
    });

    it("numbers the labels of two running tools with the same title", async () => {
      mounted = mount({
        tools: { source, inbox: editable(null, []) },
        accepts: { inbox: ["*/*"] },
      });
      await mounted.launch("source");
      await mounted.launch("inbox");
      await mounted.launch("inbox");
      await openMenu(mounted);
      expect(options()).toContain("Send to inbox (1)");
      expect(options()).toContain("Send to inbox (2)");
    });

    it("says so when the target has no place for a file", async () => {
      mounted = mount({
        tools: { source, plain: noPlace },
        accepts: { plain: ["*/*"] },
      });
      await mounted.launch("source");
      await mounted.launch("plain");
      await openMenu(mounted);
      await mounted.click(option("Send to plain")!);
      expect(mounted.getByText("plain has no place for a file.")).toBeTruthy();
    });

    it("says so when a new instance has no place for a file", async () => {
      mounted = mount({
        tools: { source, plain: noPlace },
        accepts: { plain: ["*/*"] },
      });
      await mounted.launch("source");
      await openMenu(mounted);
      await mounted.click(option("Open in new plain")!);
      await mounted.settle();
      expect(mounted.getByText("plain has no place for a file.")).toBeTruthy();
    });

    it("says so when a new instance crashes on load", async () => {
      mounted = mount({
        tools: { source, broken: initThrows },
        accepts: { broken: ["*/*"] },
      });
      await mounted.launch("source");
      await openMenu(mounted);
      await mounted.click(option("Open in new broken")!);
      await mounted.settle();
      expect(mounted.getByText("broken had an error, so it did not get the file.")).toBeTruthy();
    });

    it("sends to a running tool in a locked embed, with no Open in new", async () => {
      const got: File[] = [];
      mounted = mount({
        kind: "embed",
        tools: { source, inbox: editable(null, got) },
        accepts: { source: ["*/*"], inbox: ["*/*"] },
      });
      await mounted.launch("source");
      await mounted.launch("inbox");
      await openMenu(mounted);
      expect(options()).toContain("Send to inbox");
      expect(sendItems()).toStrictEqual(["Send to inbox"]);
      await mounted.click(option("Send to inbox")!);
      expect(got).toStrictEqual([shared]);
    });
  });
});

const stubSize = (width: number, height: number) =>
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    width,
    height,
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    toJSON: () => ({}),
  });

describe("Window placement in a DOM", () => {
  let mounted: Mounted | null = null;
  afterEach(() => {
    mounted?.unmount();
    mounted = null;
    vi.restoreAllMocks();
  });

  it("centres a new window on its measured size, and does not move it again", async () => {
    stubSize(400, 300);
    mounted = mount({ tools: { clicker } });
    await mounted.launch("clicker");
    const slot = [...mounted.runtime.slots.values()][0];
    expect(slot.x).toBe(innerWidth / 2 - 200);
    expect(slot.y).toBe(innerHeight / 2 - 150);
    expect(slot.anchor).toBeNull();
    stubSize(600, 500);
    await mounted.click(mounted.getByRole("button", "Add"));
    expect([slot.x, slot.y]).toStrictEqual([innerWidth / 2 - 200, innerHeight / 2 - 150]);
  });

  it("keeps a window the person moved", async () => {
    stubSize(400, 300);
    mounted = mount({ tools: { clicker } });
    await mounted.launch("clicker");
    const id = [...mounted.runtime.slots.keys()][0];
    mounted.runtime.moveWindow(id, 7, 8);
    await mounted.click(mounted.getByRole("button", "Add"));
    expect(mounted.runtime.slots.get(id)).toMatchObject({ x: 7, y: 8 });
  });
});
