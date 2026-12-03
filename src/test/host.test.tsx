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
const copy = async (m: Mounted) => {
  await m.click(m.getByRole("button", "File options"));
  const item = [...document.querySelectorAll<HTMLElement>("button")].find(
    (b) => b.textContent === "Copy to clipboard",
  )!;
  await m.click(item);
};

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
});
