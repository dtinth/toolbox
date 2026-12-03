import { describe, expect, it, vi } from "vite-plus/test";
import { createTestRuntime, type Api } from "./runtime.ts";
import { type Ui } from "./collector.ts";
import { launchToolFromModule } from "./launch.ts";
import { type ToolModule } from "./tool-loader.ts";

const noop = () => {};

const declareLabel = (api: Api): void => {
  api.onRender = () => {
    api.ui.label("hi");
  };
};

// A tool whose sub-window comes and goes, mirroring tools/multi-window: flip a
// flag, then ask for a redraw. The declarator decides each frame whether the
// window exists, and toggling it must not lose where the user put it.
function toggleTool(): {
  runtime: ReturnType<typeof createTestRuntime>;
  open: () => void;
  shut: () => void;
} {
  let showSub = true;
  let toolApi: Api;
  const runtime = createTestRuntime();
  runtime.loadTool((api) => {
    toolApi = api;
    api.onRender = () => {
      api.ui.label("main");
      if (showSub) {
        api.ui.window("sub", "Sub", () => {
          api.ui.label("sub");
        });
      }
    };
  });
  const set = (value: boolean) => () => {
    showSub = value;
    toolApi.requestUpdate();
    runtime.render();
  };
  return { runtime, open: set(true), shut: set(false) };
}

// Every string in a vnode tree, so renderInstance output can be read without a DOM.
function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") {
    out.push(v);
  } else if (Array.isArray(v)) {
    for (const c of v) {
      strings(c, out);
    }
  } else if (typeof v === "object" && v !== null) {
    for (const c of Object.values(v)) {
      strings(c, out);
    }
  }
  return out;
}

function tickSetup() {
  const runtime = createTestRuntime();
  let shouldThrow = false;
  let calls = 0;
  let otherTicks = 0;
  const bad = runtime.launchTool({
    manifestId: "bad",
    name: "Bad ticker",
    loader: (api) => {
      api.tick(() => {
        calls++;
        if (shouldThrow) {
          throw new Error("tick broke");
        }
      });
      api.onRender = () => {
        api.ui.label("bad fine");
      };
    },
  });
  const other = runtime.launchTool({
    manifestId: "other",
    name: "Other",
    loader: (api) => {
      api.tick(() => {
        otherTicks++;
      });
      api.onRender = () => {
        api.ui.label("other fine");
      };
    },
  });
  return {
    runtime,
    bad,
    other,
    setThrow: (v: boolean) => {
      shouldThrow = v;
    },
    calls: () => calls,
    otherTicks: () => otherTicks,
  };
}

const mainOf = (runtime: ReturnType<typeof createTestRuntime>, id: string) =>
  runtime.windowTree.find((w) => w.id === `${id}::__main__`);

function crashSetup() {
  const runtime = createTestRuntime();
  let broken = false;
  let message = "boom";
  let crashApi: Api | null = null;
  let counterApi: Api | null = null;
  let counterRenders = 0;
  const crash = runtime.launchTool({
    manifestId: "crash",
    name: "Crash test",
    loader: (api) => {
      crashApi = api;
      api.onRender = () => {
        if (broken) {
          throw new Error(message);
        }
        api.ui.label("fine");
      };
    },
  });
  const counter = runtime.launchTool({
    manifestId: "counter",
    name: "Counter",
    loader: (api) => {
      counterApi = api;
      api.onRender = () => {
        counterRenders++;
        api.ui.label("counter ok");
      };
    },
  });
  return {
    runtime,
    crash,
    counter,
    breakIt: (m = "boom") => {
      broken = true;
      message = m;
      crashApi!.requestUpdate();
    },
    fix: () => {
      broken = false;
      crashApi!.requestUpdate();
    },
    pokeCounter: () => {
      counterApi!.requestUpdate();
    },
    renders: () => counterRenders,
  };
}

describe("runtime", () => {
  it("passes an api object with onRender, ui, and requestUpdate", () => {
    const runtime = createTestRuntime();
    let capturedApi: unknown = null;
    runtime.loadTool((api) => {
      capturedApi = api;
      api.onRender = () => {};
    });
    const api = capturedApi as {
      onRender?: () => void;
      ui: Ui;
      requestUpdate: () => void;
      dispose: () => void;
    };
    expect(api.ui).toBeTypeOf("object");
    expect(api.requestUpdate).toBeTypeOf("function");
    expect(api.ui.window.setTitle).toBeTypeOf("function");
    expect(api.dispose).toBeTypeOf("function");
  });

  it("isolates redraws: requestUpdate on one instance does not re-run another's onRender", () => {
    const runtime = createTestRuntime();
    let aRenders = 0;
    let bRenders = 0;
    let apiA: Api | null = null;
    runtime.launchTool({
      manifestId: "a",
      name: "A",
      loader: (api) => {
        apiA = api;
        api.onRender = () => {
          aRenders++;
        };
      },
    });
    runtime.launchTool({
      manifestId: "b",
      name: "B",
      loader: (api) => {
        api.onRender = () => {
          bRenders++;
        };
      },
    });

    runtime.render();
    expect(aRenders).toBe(1);
    expect(bRenders).toBe(1);

    apiA!.requestUpdate();
    runtime.render();
    expect(aRenders).toBe(2);
    // B was clean, so its declarator was not re-run.
    expect(bRenders).toBe(1);
  });

  it("renderInstance returns a vnode for a live instance and null once gone", () => {
    const runtime = createTestRuntime();
    const info = runtime.launchTool({
      manifestId: "a",
      name: "A",
      loader: (api) => {
        api.onRender = () => {
          api.ui.label("hi");
        };
      },
    });
    expect(runtime.renderInstance(info.instanceId)).toBeTruthy();
    runtime.closeTool(info.instanceId);
    expect(runtime.renderInstance(info.instanceId)).toBeNull();
  });

  it("exposes a reactive surface (api.preact) with working signals", () => {
    const runtime = createTestRuntime();
    let captured: Api | null = null;
    runtime.loadTool((api) => {
      captured = api;
    });
    const preact = captured!.preact;
    const count = preact.signal(1);
    expect(count.value).toBe(1);
    count.value = 5;
    expect(count.value).toBe(5);
    const doubled = preact.computed(() => count.value * 2);
    expect(doubled.value).toBe(10);
    expect(preact.h).toBeTypeOf("function");
  });

  it("captures a button click handler and runs requestUpdate on click", () => {
    const runtime = createTestRuntime();
    runtime.loadTool((api) => {
      let count = 0;
      api.onRender = () => {
        api.ui.window.setTitle("Counter");
        api.ui.label(`count=${count}`);
        api.ui.button("+", {
          onClick: () => {
            count++;
            api.requestUpdate();
          },
        });
      };
    });
    runtime.render();
    expect(runtime.updateCount).toBe(0);
    const button = runtime.lastButton();
    button.onClick!();
    expect(runtime.updateCount).toBe(1);
  });

  it("renders a declarator that declares a window with a label", () => {
    const runtime = createTestRuntime();
    runtime.loadTool((api) => {
      api.onRender = () => {
        api.ui.window.setTitle("Hello");
        api.ui.label("Hi there");
      };
    });
    const vnode = runtime.render();
    expect(vnode).toBeTruthy();
  });

  it("does not throw when requestUpdate is called before any tool is loaded", () => {
    const runtime = createTestRuntime();
    expect(() => {
      runtime.requestUpdate();
    }).not.toThrow();
  });

  it("api.tick(cb) registers a callback that fires when manually ticked", () => {
    const runtime = createTestRuntime();
    let ticks = 0;
    runtime.loadTool((api) => {
      api.onRender = () => {};
      api.tick(() => {
        ticks++;
      });
    });
    runtime.tick();
    runtime.tick();
    expect(ticks).toBe(2);
  });

  it("api.tick after init notifies runtime subscribers (issue #39)", async () => {
    const runtime = createTestRuntime();
    let api!: Api;
    runtime.loadTool((a) => {
      api = a;
      a.onRender = () => {};
    });
    await Promise.resolve();
    let notified = 0;
    runtime.subscribe(() => {
      notified++;
    });
    api.tick(() => {});
    await Promise.resolve();
    expect(notified).toBeGreaterThan(0);
  });

  it("api.tick in init before onRender is set still draws the tool's first frame", async () => {
    const runtime = createTestRuntime();
    runtime.subscribe(() => {
      for (const i of runtime.toolInstances()) {
        runtime.renderInstance(i.instanceId);
      }
    });
    runtime.launchTool({
      manifestId: "a",
      name: "A",
      loader: (api) => {
        api.tick(() => {});
        api.onRender = () => {
          api.ui.label("real frame");
        };
      },
    });
    await Promise.resolve();
    runtime.render();
    expect(JSON.stringify(runtime.windowTree.map((w) => w.children))).toContain("real frame");
  });

  it("api.tick during onRender does not run subscribers in the middle of the declarator", async () => {
    const runtime = createTestRuntime();
    let inDeclarator = false;
    let notifiedDuring = false;
    let subscribed = false;
    runtime.subscribe(() => {
      if (inDeclarator) {
        notifiedDuring = true;
      }
    });
    runtime.loadTool((api) => {
      api.onRender = () => {
        inDeclarator = true;
        if (!subscribed) {
          subscribed = true;
          api.tick(() => {});
        }
        inDeclarator = false;
      };
    });
    await Promise.resolve();
    runtime.render();
    await Promise.resolve();
    expect(subscribed).toBeTruthy();
    expect(notifiedDuring).toBeFalsy();
  });

  it("api.tick returns an unsubscribe function", () => {
    const runtime = createTestRuntime();
    let ticks = 0;
    runtime.loadTool((api) => {
      api.onRender = () => {};
      const unsub = api.tick(() => {
        ticks++;
      });
      unsub();
    });
    runtime.tick();
    expect(ticks).toBe(0);
  });

  it("api.tick triggers a redraw after the callback runs", async () => {
    const runtime = createTestRuntime();
    let redraws = 0;
    runtime.loadTool((api) => {
      api.onRender = () => {
        redraws++;
      };
      api.tick(() => {});
    });
    // A host: draw on every notification.
    runtime.subscribe(() => {
      runtime.render();
    });
    runtime.render();
    expect(redraws).toBe(1);
    runtime.tick();
    await new Promise<void>((resolve) => {
      queueMicrotask(resolve);
    });
    expect(redraws).toBe(2);
  });

  it("tick() does not redraw when no tool has a tick subscriber", () => {
    const runtime = createTestRuntime();
    runtime.loadTool((api) => {
      api.onRender = () => {};
    });
    runtime.render();
    expect(runtime.hasTickSubscribers()).toBeFalsy();
    const before = runtime.updateCount;
    runtime.tick();
    expect(runtime.updateCount).toBe(before);
  });

  it("hasTickSubscribers tracks subscriptions; tick() redraws only while subscribed", () => {
    const runtime = createTestRuntime();
    let unsub = noop;
    runtime.loadTool((api) => {
      api.onRender = () => {};
      unsub = api.tick(() => {});
    });
    expect(runtime.hasTickSubscribers()).toBeTruthy();

    const before = runtime.updateCount;
    runtime.tick();
    expect(runtime.updateCount).toBeGreaterThan(before);

    unsub();
    expect(runtime.hasTickSubscribers()).toBeFalsy();
    const after = runtime.updateCount;
    runtime.tick();
    expect(runtime.updateCount).toBe(after);
  });

  it("api.toast.show returns a handle with update and dismiss", () => {
    const runtime = createTestRuntime();
    let handle: unknown = null;
    runtime.loadTool((api) => {
      handle = api.toast.show("Hello", { loading: true });
    });
    const h = handle as { update: (o: object) => void; dismiss: () => void };
    expect(h.update).toBeTypeOf("function");
    expect(h.dismiss).toBeTypeOf("function");
    h.dismiss();
  });

  it("toasts are tracked in the runtime and can be enumerated", () => {
    const runtime = createTestRuntime();
    runtime.loadTool((api) => {
      api.toast.show("one", { loading: true });
      api.toast.show("two");
    });
    const toasts = runtime.toasts();
    expect(toasts).toHaveLength(2);
    expect(toasts[0].message).toBe("one");
    expect(toasts[0].loading).toBeTruthy();
    expect(toasts[1].message).toBe("two");
    expect(toasts[1].loading).toBeFalsy();
  });

  describe("dormancy", () => {
    it("keeps the slot when a tool stops declaring a window", () => {
      const { runtime, open, shut } = toggleTool();
      open();
      const id = [...runtime.slots.keys()].find((k) => k.endsWith("::sub"))!;
      shut();
      expect(runtime.slots.has(id)).toBeTruthy();
      expect(runtime.slots.get(id)!.present).toBeFalsy();
    });

    it("returns a re-declared window to exactly where the user left it", () => {
      const { runtime, open, shut } = toggleTool();
      open();
      const id = [...runtime.slots.keys()].find((k) => k.endsWith("::sub"))!;
      runtime.moveWindow(id, 412, 314);
      shut();
      open();
      expect(runtime.slots.get(id)).toMatchObject({ x: 412, y: 314, present: true });
    });

    it("never reports a dormant window as active", () => {
      const { runtime, open, shut } = toggleTool();
      open();
      const subId = [...runtime.slots.keys()].find((k) => k.endsWith("::sub"))!;
      runtime.focusWindow(subId);
      expect(runtime.activeWindowId).toBe(subId);
      shut();
      expect(runtime.activeWindowId).not.toBe(subId);
      expect(runtime.activeWindowId).toMatch(/::__main__$/u);
    });

    // The two causes mean different things: the tool says "not now", the user
    // says "not here". Only the second one gives up the seat. Decided on #16.
    it("keeps the slot when the tool withholds a window, drops it when the user closes the tool", () => {
      const { runtime, open, shut } = toggleTool();
      open();
      const subId = [...runtime.slots.keys()].find((k) => k.endsWith("::sub"))!;
      const instanceId = subId.slice(0, subId.indexOf("::"));

      shut();
      expect(runtime.slots.has(subId)).toBeTruthy();

      runtime.closeTool(instanceId);
      expect(runtime.slots.has(subId)).toBeFalsy();
    });

    it("renderInstance does not make another instance's windows dormant", () => {
      const runtime = createTestRuntime();
      const a = runtime.launchTool({ manifestId: "t", name: "A", loader: declareLabel });
      const b = runtime.launchTool({ manifestId: "t", name: "B", loader: declareLabel });
      runtime.render();
      // Per-instance rendering (ADR-0008) redraws one instance on its own.
      runtime.renderInstance(a.instanceId);
      expect(runtime.slots.get(`${b.instanceId}::__main__`)!.present).toBeTruthy();
    });
  });

  describe("resize", () => {
    it("records the new size and asks for a redraw", () => {
      // The redraw is not cosmetic: an unsized window carries a min-width class
      // that outranks a smaller inline width, and only a re-render drops it.
      const runtime = createTestRuntime();
      runtime.loadTool(declareLabel);
      runtime.render();
      const id = [...runtime.slots.keys()][0];
      const before = runtime.updateCount;
      runtime.resizeWindow(id, 640, 480);
      expect(runtime.slots.get(id)).toMatchObject({ width: 640, height: 480 });
      expect(runtime.updateCount).toBeGreaterThan(before);
    });

    it("keeps the size when the window goes dormant and comes back", () => {
      const { runtime, open, shut } = toggleTool();
      open();
      const id = [...runtime.slots.keys()].find((k) => k.endsWith("::sub"))!;
      runtime.resizeWindow(id, 500, 400);
      shut();
      open();
      expect(runtime.slots.get(id)).toMatchObject({ width: 500, height: 400, present: true });
    });
  });

  describe("slots", () => {
    it("focusWindow(id) increases the window's zIndex above all others", () => {
      const runtime = createTestRuntime();
      runtime.loadTool((api) => {
        api.onRender = () => {
          api.ui.window("sub1", "Sub 1", () => {
            api.ui.label("sub1");
          });
          api.ui.window("sub2", "Sub 2", () => {
            api.ui.label("sub2");
          });
        };
      });
      runtime.render();
      const wm = runtime.slots;
      const ids = [...wm.keys()].filter((k) => k.endsWith("::sub1") || k.endsWith("::sub2"));
      const id1 = ids.find((k) => k.endsWith("::sub1"))!;
      const id2 = ids.find((k) => k.endsWith("::sub2"))!;
      const s1 = wm.get(id1)!;
      const s2 = wm.get(id2)!;
      const z1 = s1.zIndex;
      const z2 = s2.zIndex;
      expect(z1).toBeLessThan(z2);
      runtime.focusWindow(id1);
      expect(wm.get(id1)!.zIndex).toBeGreaterThan(wm.get(id2)!.zIndex);
    });

    it("focusWindow(id) on an already-focused window doesn't change zIndex unnecessarily", () => {
      const runtime = createTestRuntime();
      runtime.loadTool((api) => {
        api.onRender = () => {
          api.ui.window("sub1", "Sub 1", () => {
            api.ui.label("sub1");
          });
        };
      });
      runtime.render();
      const id = [...runtime.slots.keys()].find((k) => k.endsWith("::sub1"))!;
      const state = runtime.slots.get(id)!;
      const zBefore = state.zIndex;
      runtime.focusWindow(id);
      expect(state.zIndex).toBe(zBefore);
    });

    it("slots returns positions for all known windows after render", () => {
      const runtime = createTestRuntime();
      runtime.loadTool((api) => {
        api.onRender = () => {
          api.ui.window.setTitle("Main");
          api.ui.label("hello");
          api.ui.window("sub1", "Sub", () => {
            api.ui.label("sub");
          });
        };
      });
      runtime.render();
      const ids = [...runtime.slots.keys()];
      expect(ids.some((k) => k.endsWith("::__main__"))).toBeTruthy();
      expect(ids.some((k) => k.endsWith("::sub1"))).toBeTruthy();
      expect(runtime.slots.size).toBe(2);
      const mainId = ids.find((k) => k.endsWith("::__main__"))!;
      const main = runtime.slots.get(mainId)!;
      expect(main.x).toBeTypeOf("number");
      expect(main.y).toBeTypeOf("number");
      expect(main.zIndex).toBeTypeOf("number");
    });

    it("centers the first window and steps every later one clear of it", () => {
      const runtime = createTestRuntime();
      runtime.loadTool((api) => {
        api.onRender = () => {
          api.ui.window("sub1", "Sub 1", () => {
            api.ui.label("a");
          });
          api.ui.window("sub2", "Sub 2", () => {
            api.ui.label("b");
          });
        };
      });
      runtime.render();
      const ids = [...runtime.slots.keys()];
      const mainId = ids.find((k) => k.endsWith("::__main__"))!;
      const sub1Id = ids.find((k) => k.endsWith("::sub1"))!;
      const sub2Id = ids.find((k) => k.endsWith("::sub2"))!;
      const main = runtime.slots.get(mainId)!;
      const sub1 = runtime.slots.get(sub1Id)!;
      const sub2 = runtime.slots.get(sub2Id)!;
      const cx = 800 / 2 - 150;
      const cy = 600 / 2 - 100;
      expect([main.x, main.y]).toStrictEqual([cx, cy]);
      expect([sub1.x, sub1.y]).toStrictEqual([cx + 30, cy + 30]);
      expect([sub2.x, sub2.y]).toStrictEqual([cx + 60, cy + 60]);
    });

    it("Loading a new tool resets slots", () => {
      const runtime = createTestRuntime();
      runtime.loadTool((api) => {
        api.onRender = () => {
          api.ui.label("first");
        };
      });
      runtime.render();
      expect(runtime.slots.size).toBeGreaterThan(0);
      runtime.loadTool((api) => {
        api.onRender = () => {};
      });
      expect(runtime.slots.size).toBe(0);
    });
  });

  describe("multiple instances", () => {
    it("launchTool returns a ToolInstanceInfo and adds to toolInstances()", () => {
      const runtime = createTestRuntime();
      const info = runtime.launchTool({
        manifestId: "counter",
        name: "Counter",
        loader: (api) => {
          api.onRender = () => {};
        },
      });
      expect(info.manifestId).toBe("counter");
      expect(info.name).toBe("Counter");
      expect(info.instanceId).toBeTypeOf("string");
      expect(runtime.toolInstances()).toHaveLength(1);
      expect(runtime.toolInstances()[0]).toStrictEqual(info);
    });

    it("isEmpty is true initially and false after launch", () => {
      const runtime = createTestRuntime();
      expect(runtime.isEmpty).toBeTruthy();
      runtime.launchTool({
        manifestId: "counter",
        name: "Counter",
        loader: (api) => {
          api.onRender = () => {};
        },
      });
      expect(runtime.isEmpty).toBeFalsy();
    });

    it("two concurrent instances coexist in render() and slots", () => {
      const runtime = createTestRuntime();
      const a = runtime.launchTool({
        manifestId: "a",
        name: "A",
        loader: (api) => {
          api.onRender = () => {
            api.ui.label("A");
          };
        },
      });
      const b = runtime.launchTool({
        manifestId: "b",
        name: "B",
        loader: (api) => {
          api.onRender = () => {
            api.ui.label("B");
          };
        },
      });
      runtime.render();
      expect(runtime.toolInstances()).toHaveLength(2);
      expect(runtime.slots.size).toBe(2);
      const ids = [...runtime.slots.keys()];
      expect(ids.some((k) => k.startsWith(`${a.instanceId}::`))).toBeTruthy();
      expect(ids.some((k) => k.startsWith(`${b.instanceId}::`))).toBeTruthy();
    });

    it("mints an opaque, unique instanceId per launch", () => {
      const runtime = createTestRuntime();
      const a = runtime.launchTool({ manifestId: "a", name: "A", loader: () => {} });
      const b = runtime.launchTool({ manifestId: "a", name: "A", loader: () => {} });
      expect(a.instanceId).not.toBe(b.instanceId);
      // Sequential ids would collide with a saved workspace's ids on restore.
      expect(a.instanceId).not.toMatch(/^inst-\d+$/u);
    });

    it("adopts an explicit instanceId so a saved layout's scoped keys still resolve", () => {
      const runtime = createTestRuntime();
      const saved = "11111111-2222-4333-8444-555555555555";
      const info = runtime.launchTool({
        instanceId: saved,
        manifestId: "a",
        name: "A",
        loader: (api) => {
          api.onRender = () => {
            api.ui.label("A");
          };
        },
      });
      expect(info.instanceId).toBe(saved);
      runtime.render();
      expect([...runtime.slots.keys()]).toContain(`${saved}::__main__`);
    });

    it("rejects an instanceId that is already in use", () => {
      const runtime = createTestRuntime();
      const a = runtime.launchTool({ manifestId: "a", name: "A", loader: () => {} });
      expect(() =>
        runtime.launchTool({
          instanceId: a.instanceId,
          manifestId: "b",
          name: "B",
          loader: () => {},
        }),
      ).toThrow("instanceId already in use");
    });

    it("closeTool removes the instance and its windows; isEmpty flips back to true", () => {
      const runtime = createTestRuntime();
      const a = runtime.launchTool({
        manifestId: "a",
        name: "A",
        loader: (api) => {
          api.onRender = () => {
            api.ui.label("A");
          };
        },
      });
      const b = runtime.launchTool({
        manifestId: "b",
        name: "B",
        loader: (api) => {
          api.onRender = () => {
            api.ui.label("B");
          };
        },
      });
      runtime.render();
      expect(runtime.isEmpty).toBeFalsy();
      runtime.closeTool(a.instanceId);
      expect(runtime.toolInstances()).toHaveLength(1);
      expect(runtime.toolInstances()[0].instanceId).toBe(b.instanceId);
      expect([...runtime.slots.keys()].some((k) => k.startsWith(`${a.instanceId}::`))).toBeFalsy();
      runtime.closeTool(b.instanceId);
      expect(runtime.toolInstances()).toHaveLength(0);
      expect(runtime.slots.size).toBe(0);
      expect(runtime.isEmpty).toBeTruthy();
    });

    it("slots keys are scoped per instance (instanceId::originalId)", () => {
      const runtime = createTestRuntime();
      const a = runtime.launchTool({
        manifestId: "a",
        name: "A",
        loader: (api) => {
          api.onRender = () => {
            api.ui.label("A");
          };
        },
      });
      const b = runtime.launchTool({
        manifestId: "b",
        name: "B",
        loader: (api) => {
          api.onRender = () => {
            api.ui.label("B");
          };
        },
      });
      runtime.render();
      const keys = [...runtime.slots.keys()];
      expect(keys).toContain(`${a.instanceId}::__main__`);
      expect(keys).toContain(`${b.instanceId}::__main__`);
    });

    it("activeWindowId returns the scoped id of the topmost window", () => {
      const runtime = createTestRuntime();
      const a = runtime.launchTool({
        manifestId: "a",
        name: "A",
        loader: (api) => {
          api.onRender = () => {
            api.ui.label("A");
          };
        },
      });
      const b = runtime.launchTool({
        manifestId: "b",
        name: "B",
        loader: (api) => {
          api.onRender = () => {
            api.ui.label("B");
          };
        },
      });
      runtime.render();
      const active = runtime.activeWindowId;
      expect(active).toBeTruthy();
      expect([`${a.instanceId}::__main__`, `${b.instanceId}::__main__`]).toContain(active);
    });

    it("toasts from two instances aggregate and can be dismissed", () => {
      const runtime = createTestRuntime();
      let handleA: { dismiss: () => void } | null = null;
      let handleB: { dismiss: () => void } | null = null;
      runtime.launchTool({
        manifestId: "a",
        name: "A",
        loader: (api) => {
          api.onRender = () => {};
          handleA = api.toast.show("from A", { loading: true });
        },
      });
      runtime.launchTool({
        manifestId: "b",
        name: "B",
        loader: (api) => {
          api.onRender = () => {};
          handleB = api.toast.show("from B", { loading: true });
        },
      });
      const toasts = runtime.toasts();
      expect(toasts).toHaveLength(2);
      const messages = toasts.map((t) => t.message).toSorted();
      expect(messages).toStrictEqual(["from A", "from B"]);
      const ids = toasts.map((t) => t.id);
      expect(new Set(ids).size).toBe(2);
      runtime.dismissToast(ids[0]);
      expect(runtime.toasts()).toHaveLength(1);
      runtime.dismissToast(ids[1]);
      expect(runtime.toasts()).toHaveLength(0);
      void handleA;
      void handleB;
    });

    it("loadTool still works and resets prior state", () => {
      const runtime = createTestRuntime();
      runtime.launchTool({
        manifestId: "a",
        name: "A",
        loader: (api) => {
          api.onRender = () => {
            api.ui.label("A");
          };
        },
      });
      runtime.launchTool({
        manifestId: "b",
        name: "B",
        loader: (api) => {
          api.onRender = () => {
            api.ui.label("B");
          };
        },
      });
      runtime.render();
      expect(runtime.toolInstances()).toHaveLength(2);
      expect(runtime.slots.size).toBe(2);
      runtime.loadTool((api) => {
        api.onRender = () => {
          api.ui.label("loaded");
        };
      });
      runtime.render();
      expect(runtime.toolInstances()).toHaveLength(1);
      expect(runtime.slots.size).toBe(1);
    });

    it("per-instance api.dispose() removes that instance; last disposal flips disposed true", () => {
      const runtime = createTestRuntime();
      let firstApi: { dispose: () => void } | null = null;
      let secondApi: { dispose: () => void } | null = null;
      runtime.launchTool({
        manifestId: "a",
        name: "A",
        loader: (api) => {
          api.onRender = () => {};
          firstApi = api;
        },
      });
      runtime.launchTool({
        manifestId: "b",
        name: "B",
        loader: (api) => {
          api.onRender = () => {};
          secondApi = api;
        },
      });
      runtime.render();
      expect(runtime.toolInstances()).toHaveLength(2);
      firstApi!.dispose();
      expect(runtime.toolInstances()).toHaveLength(1);
      expect(runtime.disposed).toBeFalsy();
      secondApi!.dispose();
      expect(runtime.toolInstances()).toHaveLength(0);
      expect(runtime.isEmpty).toBeTruthy();
      expect(runtime.disposed).toBeTruthy();
    });
  });

  describe("launchToolFromModule", () => {
    it("adds the tool to toolInstances() and preserves manifest id and name", () => {
      const runtime = createTestRuntime();
      const mod: ToolModule = { default: () => {} };
      const entry = { id: "counter", name: "Counter" };
      const info = launchToolFromModule(runtime, entry, mod);
      expect(info.manifestId).toBe("counter");
      expect(info.name).toBe("Counter");
      expect(info.instanceId).toBeTypeOf("string");
      expect(runtime.toolInstances()).toHaveLength(1);
      expect(runtime.toolInstances()[0]).toStrictEqual(info);
    });

    it("calls the module's default(api) with a real runtime Api", () => {
      const runtime = createTestRuntime();
      let receivedApi: Api | null = null;
      const mod: ToolModule = {
        default: (api) => {
          receivedApi = api;
        },
      };
      launchToolFromModule(runtime, { id: "x", name: "X" }, mod);
      expect(receivedApi).not.toBeNull();
      expect(receivedApi!.ui).toBeTypeOf("object");
      expect(receivedApi!.ui.button).toBeTypeOf("function");
      expect(receivedApi!.ui.label).toBeTypeOf("function");
      expect(receivedApi!.requestUpdate).toBeTypeOf("function");
      expect(receivedApi!.dispose).toBeTypeOf("function");
    });

    it("closing the returned instanceId disposes it from toolInstances()", () => {
      const runtime = createTestRuntime();
      const mod: ToolModule = { default: () => {} };
      const info = launchToolFromModule(runtime, { id: "x", name: "X" }, mod);
      expect(runtime.toolInstances()).toHaveLength(1);
      runtime.closeTool(info.instanceId);
      expect(runtime.toolInstances()).toHaveLength(0);
      expect(runtime.isEmpty).toBeTruthy();
    });

    it("launching the same manifestId twice creates two separate instances", () => {
      const runtime = createTestRuntime();
      const mod: ToolModule = { default: () => {} };
      const entry = { id: "counter", name: "Counter" };
      const a = launchToolFromModule(runtime, entry, mod);
      const b = launchToolFromModule(runtime, entry, mod);
      expect(a.instanceId).not.toBe(b.instanceId);
      expect(runtime.toolInstances()).toHaveLength(2);
      const ids = runtime.toolInstances().map((i) => i.instanceId);
      expect(new Set(ids).size).toBe(2);
    });
  });

  describe("main window close", () => {
    it("attaches a default onClose to the main window that disposes the instance", () => {
      const runtime = createTestRuntime();
      runtime.loadTool((api) => {
        api.onRender = () => {
          api.ui.window.setTitle("Counter");
          api.ui.label("count: 0");
        };
      });
      runtime.render();
      const tree = runtime.windowTree;
      const main = tree.find((w) => w.id.endsWith("::__main__"));
      expect(main).toBeTruthy();
      expect(main!.onClose).toBeTypeOf("function");
      expect(runtime.toolInstances()).toHaveLength(1);
      main!.onClose!();
      expect(runtime.toolInstances()).toHaveLength(0);
      expect(runtime.disposed).toBeTruthy();
    });

    it("does not override an explicit onClose set via ui.window.onClose", () => {
      const runtime = createTestRuntime();
      let calls = 0;
      runtime.loadTool((api) => {
        api.onRender = () => {
          api.ui.window.setTitle("Counter");
          api.ui.window.onClose(() => {
            calls++;
          });
          api.ui.label("hi");
        };
      });
      runtime.render();
      const main = runtime.windowTree.find((w) => w.id.endsWith("::__main__"));
      expect(main).toBeTruthy();
      main!.onClose!();
      expect(calls).toBe(1);
      expect(runtime.toolInstances()).toHaveLength(1);
    });

    it("only attaches the default to the main window, not sub-windows", () => {
      const runtime = createTestRuntime();
      runtime.loadTool((api) => {
        api.onRender = () => {
          api.ui.window.setTitle("Counter");
          api.ui.label("main");
          api.ui.window("sub1", "Sub", () => {
            api.ui.label("sub");
          });
        };
      });
      runtime.render();
      const tree = runtime.windowTree;
      const main = tree.find((w) => w.id.endsWith("::__main__"));
      const sub = tree.find((w) => w.id.endsWith("::sub1"));
      expect(main!.onClose).toBeTypeOf("function");
      expect(sub!.onClose).toBeUndefined();
    });
  });

  describe("dispose", () => {
    it("api.dispose() marks the runtime as disposed", () => {
      const runtime = createTestRuntime();
      expect(runtime.disposed).toBeFalsy();
      runtime.loadTool((api) => {
        api.onRender = () => {};
        api.dispose();
      });
      expect(runtime.disposed).toBeTruthy();
    });

    it("dispose() triggers a redraw (updateCount increments)", () => {
      const runtime = createTestRuntime();
      runtime.loadTool((api) => {
        api.onRender = () => {};
      });
      const before = runtime.updateCount;
      runtime.dispose();
      expect(runtime.updateCount).toBeGreaterThan(before);
    });
  });

  describe("crash isolation (issue #35)", () => {
    it("render() does not throw and still renders the other tool", () => {
      const t = crashSetup();
      t.runtime.render();
      t.breakIt();
      expect(() => t.runtime.render()).not.toThrow();
      expect(
        t.runtime.windowTree.some((w) => w.id === `${t.counter.instanceId}::__main__`),
      ).toBeTruthy();
    });

    it("draws a Crash notice on the instance's main Slot with the tool name and message", () => {
      const t = crashSetup();
      t.runtime.render();
      t.breakIt("kaput");
      t.runtime.render();
      const notice = t.runtime.windowTree.filter((w) => w.id.startsWith(t.crash.instanceId));
      expect(notice).toHaveLength(1);
      expect(notice[0].id).toBe(`${t.crash.instanceId}::__main__`);
      expect(notice[0].title).toBe("Crash test");
      expect(strings(notice[0].children).join(" ")).toContain("kaput");
      expect(notice[0].onClose).toBeTypeOf("function");
    });

    it("renderInstance() does not throw and shows the Crash notice", () => {
      const t = crashSetup();
      t.runtime.renderInstance(t.crash.instanceId);
      t.breakIt("kaput");
      let vnode: unknown;
      expect(() => {
        vnode = t.runtime.renderInstance(t.crash.instanceId);
      }).not.toThrow();
      expect(strings(vnode).join(" ")).toContain("kaput");
      expect(t.runtime.renderInstance(t.counter.instanceId)).toBeTruthy();
    });

    it("treats an async declarator as a crash", () => {
      const runtime = createTestRuntime();
      const info = runtime.launchTool({
        manifestId: "a",
        name: "Async",
        loader: (api) => {
          api.onRender = (async () => {}) as () => void;
        },
      });
      expect(() => runtime.render()).not.toThrow();
      const w = runtime.windowTree.find((x) => x.id === `${info.instanceId}::__main__`);
      expect(strings(w!.children).join(" ")).toContain("synchronous");
    });

    it("still notifies subscribers when a declarator throws", async () => {
      const t = crashSetup();
      let notified = 0;
      t.runtime.subscribe(() => {
        notified++;
      });
      await Promise.resolve();
      const before = notified;
      t.breakIt();
      await Promise.resolve();
      expect(notified).toBeGreaterThan(before);
    });

    it("recovers: the real windows come back once the declarator succeeds again", () => {
      const t = crashSetup();
      t.runtime.render();
      t.breakIt();
      t.runtime.render();
      t.fix();
      t.runtime.render();
      const w = t.runtime.windowTree.find((x) => x.id === `${t.crash.instanceId}::__main__`);
      expect(strings(w!.children).join(" ")).toContain("fine");
      expect(strings(w!.children).join(" ")).not.toContain("boom");
    });

    it("does not re-run other instances' declarators because of a crash", () => {
      const t = crashSetup();
      t.runtime.render();
      const before = t.renders();
      t.breakIt();
      t.runtime.render();
      expect(t.renders()).toBe(before);
    });

    it("logs the original error once, again only for a new message or after a success", () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const t = crashSetup();
        t.runtime.render();
        t.breakIt("one");
        t.runtime.render();
        t.breakIt("one");
        t.runtime.render();
        expect(spy).toHaveBeenCalledTimes(1);
        expect(
          spy.mock.calls[0].some((a) => a instanceof Error && a.message === "one"),
        ).toBeTruthy();
        t.breakIt("two");
        t.runtime.render();
        expect(spy).toHaveBeenCalledTimes(2);
        t.fix();
        t.runtime.render();
        t.breakIt("two");
        t.runtime.render();
        expect(spy).toHaveBeenCalledTimes(3);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe("loading state", () => {
    it("launchTool without a loader creates a loading instance shown immediately", () => {
      const runtime = createTestRuntime();
      const info = runtime.launchTool({ manifestId: "counter", name: "Counter" });
      expect(runtime.toolInstances()).toHaveLength(1);
      expect(runtime.toolInstances()[0]).toStrictEqual(info);
      runtime.render();
      const main = runtime.windowTree.find((w) => w.id.endsWith("::__main__"));
      expect(main).toBeTruthy();
      expect(main!.title).toBe("Counter");
      expect(main!.children.some((c) => c.kind === "spinner")).toBeTruthy();
    });

    it("initializeTool transitions a loading instance to ready and calls the loader", () => {
      const runtime = createTestRuntime();
      const info = runtime.launchTool({ manifestId: "counter", name: "Counter" });
      let called = false;
      runtime.initializeTool(info.instanceId, (api) => {
        called = true;
        api.onRender = () => {
          api.ui.window.setTitle("Counter");
          api.ui.label("ready");
        };
      });
      expect(called).toBeTruthy();
      runtime.render();
      const main = runtime.windowTree.find((w) => w.id.endsWith("::__main__"));
      expect(main).toBeTruthy();
      expect(main!.children.some((c) => c.kind === "spinner")).toBeFalsy();
      expect(main!.children.some((c) => c.kind === "label" && c.text === "ready")).toBeTruthy();
    });

    it("a loading instance can be closed via the default main-window close button", () => {
      const runtime = createTestRuntime();
      const info = runtime.launchTool({ manifestId: "counter", name: "Counter" });
      runtime.render();
      const main = runtime.windowTree.find((w) => w.id.endsWith("::__main__"));
      expect(main!.onClose).toBeTypeOf("function");
      main!.onClose!();
      expect(runtime.toolInstances()).toHaveLength(0);
      expect(info.instanceId).toBeTruthy();
    });

    it("isLoading reports the instance's state", () => {
      const runtime = createTestRuntime();
      const info = runtime.launchTool({ manifestId: "counter", name: "Counter" });
      expect(runtime.isLoading(info.instanceId)).toBeTruthy();
      runtime.initializeTool(info.instanceId, (api) => {
        api.onRender = () => {};
      });
      expect(runtime.isLoading(info.instanceId)).toBeFalsy();
    });

    it("initializeTool on a missing instance is a no-op", () => {
      const runtime = createTestRuntime();
      let called = false;
      runtime.initializeTool("does-not-exist", () => {
        called = true;
      });
      expect(called).toBeFalsy();
    });
  });

  describe("withProgress", () => {
    it("shows a progress toast, applies increments, resolves and dismisses", async () => {
      const runtime = createTestRuntime();
      let api!: Api;
      runtime.loadTool((a) => {
        api = a;
        a.onRender = () => {};
      });

      const result = await api.withProgress({ title: "Loading" }, (progress) => {
        expect(runtime.toasts()).toHaveLength(1);
        expect(runtime.toasts()[0].message).toBe("Loading");
        progress.report({ increment: 50, message: "half" });
        expect(runtime.toasts()[0].progress).toBe(50);
        progress.report({ increment: 80 }); // clamps at 100
        expect(runtime.toasts()[0].progress).toBe(100);
        return Promise.resolve("done");
      });

      expect(result).toBe("done");
      expect(runtime.toasts()).toHaveLength(0);
    });

    it("shows an error toast and rethrows when the task throws", async () => {
      const runtime = createTestRuntime();
      let api!: Api;
      runtime.loadTool((a) => {
        api = a;
        a.onRender = () => {};
      });

      await expect(
        api.withProgress({ title: "Fetch" }, () => Promise.reject(new Error("nope"))),
      ).rejects.toThrow("nope");

      const toasts = runtime.toasts();
      expect(toasts).toHaveLength(1);
      expect(toasts[0].intent).toBe("error");
      expect(toasts[0].message).toContain("nope");
    });
  });

  describe("dialog.pick", () => {
    it("surfaces a pending pick and resolves it on selection", async () => {
      const runtime = createTestRuntime();
      let pick!: Promise<{ label: string } | undefined>;
      runtime.loadTool((api) => {
        api.onRender = () => {};
        pick = api.dialog.pick([{ label: "X" }, { label: "Y" }], { title: "Pick one" });
      });

      const pending = runtime.pendingPicks();
      expect(pending).toHaveLength(1);
      expect(pending[0].options.title).toBe("Pick one");

      runtime.resolvePick(pending[0].id, 1);
      await expect(pick).resolves.toStrictEqual({ label: "Y" });
      expect(runtime.pendingPicks()).toHaveLength(0);
    });

    it("resolves undefined when the pick is dismissed", async () => {
      const runtime = createTestRuntime();
      let pick!: Promise<{ label: string } | undefined>;
      runtime.loadTool((api) => {
        api.onRender = () => {};
        pick = api.dialog.pick([{ label: "X" }]);
      });
      runtime.resolvePick(runtime.pendingPicks()[0].id, null);
      await expect(pick).resolves.toBeUndefined();
    });

    it("routes multiple candidates from ui.file through api.dialog.pick", async () => {
      const runtime = createTestRuntime();
      const delivered: File[] = [];
      runtime.loadTool((api) => {
        api.onRender = () => {
          api.ui.file(null, {
            onFile: (f) => {
              delivered.push(f);
            },
          });
        };
      });
      runtime.render();

      const fileNode = runtime.windowTree[0].children.find((c) => c.kind === "file");
      if (!fileNode || fileNode.kind !== "file") {
        throw new Error("expected a file node");
      }

      const a = new File(["a"], "a.txt");
      const b = new File(["b"], "b.txt");
      fileNode.resolve([a, b]);

      const picks = runtime.pendingPicks();
      expect(picks).toHaveLength(1);
      expect(picks[0].items).toHaveLength(2);

      runtime.resolvePick(picks[0].id, 1);
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      expect(delivered).toStrictEqual([b]);
    });

    it("delivers a single candidate from ui.file directly, without a pick", () => {
      const runtime = createTestRuntime();
      const delivered: File[] = [];
      runtime.loadTool((api) => {
        api.onRender = () => {
          api.ui.file(null, {
            onFile: (f) => {
              delivered.push(f);
            },
          });
        };
      });
      runtime.render();
      const fileNode = runtime.windowTree[0].children.find((c) => c.kind === "file");
      if (!fileNode || fileNode.kind !== "file") {
        throw new Error("expected a file node");
      }
      const only = new File(["x"], "x.txt");
      fileNode.resolve([only]);
      expect(runtime.pendingPicks()).toHaveLength(0);
      expect(delivered).toStrictEqual([only]);
    });

    it("cancels a tool's pending picks (undefined) when it closes", async () => {
      const runtime = createTestRuntime();
      let pick!: Promise<{ label: string } | undefined>;
      const info = runtime.launchTool({
        manifestId: "m",
        name: "N",
        loader: (api) => {
          api.onRender = () => {};
          pick = api.dialog.pick([{ label: "X" }]);
        },
      });
      expect(runtime.pendingPicks()).toHaveLength(1);
      runtime.closeTool(info.instanceId);
      await expect(pick).resolves.toBeUndefined();
      expect(runtime.pendingPicks()).toHaveLength(0);
    });
  });
  describe("tick, init and launch isolation (issue #37)", () => {
    it("runtime.tick() does not throw when a subscriber throws", () => {
      const t = tickSetup();
      t.setThrow(true);
      expect(() => {
        t.runtime.tick();
      }).not.toThrow();
    });

    it("a throwing subscriber does not stop other subscribers or other tools' ticks", () => {
      const runtime = createTestRuntime();
      let sibling = 0;
      let other = 0;
      runtime.launchTool({
        manifestId: "a",
        name: "A",
        loader: (api) => {
          api.tick(() => {
            throw new Error("first");
          });
          api.tick(() => {
            sibling++;
          });
        },
      });
      runtime.launchTool({
        manifestId: "b",
        name: "B",
        loader: (api) => {
          api.tick(() => {
            other++;
          });
        },
      });
      runtime.tick();
      expect(sibling).toBe(1);
      expect(other).toBe(1);
    });

    it("draws a Crash notice with the message for the owner of the throwing subscriber", () => {
      const t = tickSetup();
      t.runtime.render();
      t.setThrow(true);
      t.runtime.tick();
      t.runtime.render();
      const w = mainOf(t.runtime, t.bad.instanceId);
      expect(strings(w!.children).join(" ")).toContain("tick broke");
      expect(w!.title).toBe("Bad ticker");
      expect(strings(mainOf(t.runtime, t.other.instanceId)!.children).join(" ")).toContain(
        "other fine",
      );
    });

    it("keeps the subscriber subscribed so the tool recovers on a later tick", () => {
      const t = tickSetup();
      t.runtime.render();
      t.setThrow(true);
      t.runtime.tick();
      t.runtime.render();
      t.setThrow(false);
      t.runtime.tick();
      t.runtime.render();
      expect(strings(mainOf(t.runtime, t.bad.instanceId)!.children).join(" ")).toContain(
        "bad fine",
      );
      expect(t.runtime.hasTickSubscribers()).toBeTruthy();
    });

    it("logs a tick failure once per message, not on every tick", () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const t = tickSetup();
        t.runtime.render();
        t.setThrow(true);
        for (let i = 0; i < 5; i++) {
          t.runtime.tick();
          t.runtime.render();
        }
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        spy.mockRestore();
      }
    });

    it("a tool whose init throws (launchTool loader) stays as a Crash notice and does not throw", () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const runtime = createTestRuntime();
        let info: { instanceId: string } | undefined;
        expect(() => {
          info = runtime.launchTool({
            manifestId: "x",
            name: "Init bomb",
            loader: () => {
              throw new Error("init exploded");
            },
          });
        }).not.toThrow();
        expect(runtime.toolInstances().map((i) => i.instanceId)).toContain(info!.instanceId);
        runtime.render();
        const w = mainOf(runtime, info!.instanceId);
        expect(w!.title).toBe("Init bomb");
        expect(strings(w!.children).join(" ")).toContain("init exploded");
        expect(w!.onClose).toBeTypeOf("function");
        w!.onClose!();
        expect(runtime.toolInstances()).toHaveLength(0);
      } finally {
        spy.mockRestore();
      }
    });

    it("a tool whose init throws (initializeTool) stays as a Crash notice and does not throw", () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const runtime = createTestRuntime();
        const info = runtime.launchTool({ manifestId: "x", name: "Late bomb" });
        expect(() => {
          runtime.initializeTool(info.instanceId, () => {
            throw new Error("late init exploded");
          });
        }).not.toThrow();
        runtime.render();
        const w = mainOf(runtime, info.instanceId);
        expect(strings(w!.children).join(" ")).toContain("late init exploded");
        expect(runtime.isLoading(info.instanceId)).toBeFalsy();
      } finally {
        spy.mockRestore();
      }
    });
  });
  describe("a tool whose module fails to load (issue #37)", () => {
    it("closes the tool and raises an error toast naming it, with the message", () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const runtime = createTestRuntime();
        const info = runtime.launchTool({ manifestId: "x", name: "Far away" });
        runtime.moduleFailed(info.instanceId, new Error("Failed to fetch"));
        expect(runtime.toolInstances()).toHaveLength(0);
        const toasts = runtime.toasts();
        expect(toasts).toHaveLength(1);
        expect(toasts[0].intent).toBe("error");
        expect(toasts[0].message).toContain("Far away");
        expect(toasts[0].message).toContain("Failed to fetch");
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        spy.mockRestore();
      }
    });

    it("does nothing for a tool that is already gone", () => {
      const runtime = createTestRuntime();
      runtime.moduleFailed("nope", new Error("x"));
      expect(runtime.toasts()).toHaveLength(0);
    });
  });

  describe("the scheduled update (issue #41)", () => {
    it("tells subscribers without running any declarator", async () => {
      const runtime = createTestRuntime();
      let draws = 0;
      let toolApi: Api | undefined;
      runtime.loadTool((api) => {
        toolApi = api;
        api.onRender = () => {
          draws++;
        };
      });
      let notified = 0;
      runtime.subscribe(() => {
        notified++;
      });
      toolApi?.requestUpdate();
      await Promise.resolve();
      expect(notified).toBeGreaterThan(0);
      // Nothing drew: the host pulls frames through renderInstance.
      expect(draws).toBe(0);
    });

    it("leaves a Window's title, close handler and Slot to the host's pull", async () => {
      const runtime = createTestRuntime();
      const info = runtime.launchTool({
        manifestId: "t",
        name: "T",
        loader: (api) => {
          api.onRender = () => {
            api.ui.window.setTitle("Hello");
          };
        },
      });
      const id = `${info.instanceId}::__main__`;
      await Promise.resolve();
      expect(runtime.slots.has(id)).toBeFalsy();
      expect(runtime.windowTitle(id)).toBe(id);
      expect(runtime.canCloseWindow(id)).toBeFalsy();
      // What a host does on a notification.
      runtime.renderInstance(info.instanceId);
      expect(runtime.slots.get(id)?.present).toBeTruthy();
      expect(runtime.windowTitle(id)).toBe("Hello");
      expect(runtime.canCloseWindow(id)).toBeTruthy();
    });

    it("marks a Window dormant when the host pulls a frame that lacks it", () => {
      const { runtime, open, shut } = toggleTool();
      runtime.render();
      const sub = [...runtime.slots.keys()].find((k) => k.endsWith("::sub"))!;
      expect(runtime.isWindowPresent(sub)).toBeTruthy();
      shut();
      expect(runtime.isWindowPresent(sub)).toBeFalsy();
      open();
      expect(runtime.isWindowPresent(sub)).toBeTruthy();
    });

    it("steps the cascade for each tool's first window, drawn one instance at a time", () => {
      const runtime = createTestRuntime();
      const ids = ["a", "b", "c"].map(
        (m) => runtime.launchTool({ manifestId: m, name: m, loader: declareLabel }).instanceId,
      );
      // The app's order: one renderInstance per tool, never a combined pass.
      for (const id of ids) {
        runtime.renderInstance(id);
      }
      const xs = ids.map((id) => runtime.slots.get(`${id}::__main__`)!.x);
      expect(new Set(xs).size).toBe(3);
    });
  });
});

const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

function crashViaTick(t: { apis: Api[]; runtime: { tick: () => void } }) {
  t.apis[0].tick(() => {
    throw new Error("tick gone bad");
  });
  t.runtime.tick();
}

describe("restarting a crashed tool (issue #43)", () => {
  // A tool whose init can be made to throw, that stores everything the runtime
  // must drop on a restart: a tick subscriber, a toast, a pending dialog.
  function restartSetup() {
    const spy = quiet();
    const runtime = createTestRuntime();
    const apis: Api[] = [];
    let initThrows: string | null = null;
    let ticks = 0;
    let renders = 0;
    const info = runtime.launchTool({
      manifestId: "r",
      name: "Restarty",
      loader: (api) => {
        apis.push(api);
        if (initThrows !== null) {
          throw new Error(initThrows);
        }
        api.tick(() => {
          ticks++;
        });
        api.onRender = () => {
          renders++;
          api.ui.label(`run ${apis.length}`);
        };
      },
    });
    const other = runtime.launchTool({
      manifestId: "o",
      name: "Other",
      loader: (api) => {
        api.onRender = () => {
          api.ui.label("other fine");
        };
      },
    });
    const restart = () => {
      runtime.render();
      const w = mainOf(runtime, info.instanceId)!;
      const button = w.children.find((c) => c.kind === "button" && c.label === "Restart");
      if (!button || button.kind !== "button") {
        throw new Error("no Restart button");
      }
      button.onClick!();
    };
    return {
      runtime,
      info,
      other,
      apis,
      spy,
      restart,
      setInitThrows: (m: string | null) => {
        initThrows = m;
      },
      ticks: () => ticks,
      renders: () => renders,
    };
  }

  it("shows a Restart button and a copyable message in the notice", () => {
    const t = restartSetup();
    try {
      crashViaTick(t);
      t.runtime.render();
      const w = mainOf(t.runtime, t.info.instanceId)!;
      expect(w.children.some((c) => c.kind === "button" && c.label === "Restart")).toBeTruthy();
      expect(w.children).toContainEqual({ kind: "copyableText", text: "tick gone bad" });
    } finally {
      t.spy.mockRestore();
    }
  });

  it("runs init again for the same instance and brings the real windows back", () => {
    const t = restartSetup();
    try {
      t.runtime.render();
      const slotBefore = t.runtime.slots.get(`${t.info.instanceId}::__main__`);
      crashViaTick(t);
      t.restart();
      t.runtime.render();
      expect(t.apis).toHaveLength(2);
      expect(t.runtime.toolInstances().map((i) => i.instanceId)).toContain(t.info.instanceId);
      expect(strings(mainOf(t.runtime, t.info.instanceId)!.children)).toContain("run 2");
      expect(t.runtime.slots.get(`${t.info.instanceId}::__main__`)).toBe(slotBefore);
    } finally {
      t.spy.mockRestore();
    }
  });

  it("keeps the docked place in the Layout", () => {
    const t = restartSetup();
    try {
      t.runtime.setDockingEnabled(true);
      t.runtime.render();
      const id = `${t.info.instanceId}::__main__`;
      t.runtime.dockWindow(id, { kind: "edge", side: "left" });
      expect(t.runtime.layout).not.toBeNull();
      const layout = t.runtime.layout;
      crashViaTick(t);
      t.restart();
      t.runtime.render();
      expect(t.runtime.layout).toStrictEqual(layout);
    } finally {
      t.spy.mockRestore();
    }
  });

  it("drops the old tick subscribers, toasts, pending dialogs and onRender", async () => {
    const t = restartSetup();
    try {
      t.runtime.render();
      t.apis[0].toast.show("old toast", { loading: true });
      const pick = t.apis[0].dialog.pick([{ label: "a" }]);
      t.runtime.tick();
      expect(t.ticks()).toBe(1);
      crashViaTick(t);
      const ticksAtCrash = t.ticks();
      t.setInitThrows("second init throws");
      t.restart();
      expect(t.runtime.toasts()).toHaveLength(0);
      expect(t.runtime.pendingPicks()).toHaveLength(0);
      await expect(pick).resolves.toBeUndefined();
      t.runtime.tick();
      expect(t.ticks()).toBe(ticksAtCrash);
      expect(t.runtime.hasTickSubscribers()).toBeFalsy();
    } finally {
      t.spy.mockRestore();
    }
  });

  it("shows the notice again with the new error when init throws again, and restarts any number of times", () => {
    const t = restartSetup();
    try {
      crashViaTick(t);
      t.setInitThrows("second");
      t.restart();
      t.runtime.render();
      expect(strings(mainOf(t.runtime, t.info.instanceId)!.children)).toContain("second");
      t.setInitThrows("third");
      t.restart();
      t.runtime.render();
      expect(strings(mainOf(t.runtime, t.info.instanceId)!.children)).toContain("third");
      t.setInitThrows(null);
      t.restart();
      t.runtime.render();
      expect(strings(mainOf(t.runtime, t.info.instanceId)!.children)).toContain("run 4");
    } finally {
      t.spy.mockRestore();
    }
  });

  it("logs the new error even if its message equals the previous one", () => {
    const t = restartSetup();
    try {
      crashViaTick(t);
      t.runtime.render();
      t.spy.mockClear();
      t.setInitThrows("tick gone bad");
      t.restart();
      t.runtime.render();
      expect(t.spy).toHaveBeenCalledTimes(1);
    } finally {
      t.spy.mockRestore();
    }
  });

  it("leaves other tools alone", () => {
    const t = restartSetup();
    try {
      t.runtime.render();
      crashViaTick(t);
      t.restart();
      t.runtime.render();
      expect(strings(mainOf(t.runtime, t.other.instanceId)!.children)).toContain("other fine");
    } finally {
      t.spy.mockRestore();
    }
  });

  it("restarts a tool whose initializeTool loader threw, with the same loader", () => {
    const spy = quiet();
    try {
      const runtime = createTestRuntime();
      const info = runtime.launchTool({ manifestId: "x", name: "Late" });
      let attempt = 0;
      runtime.initializeTool(info.instanceId, (api) => {
        attempt++;
        if (attempt === 1) {
          throw new Error("first try");
        }
        api.onRender = () => {
          api.ui.label("recovered");
        };
      });
      runtime.render();
      const button = mainOf(runtime, info.instanceId)!.children.find((c) => c.kind === "button");
      if (!button || button.kind !== "button") {
        throw new Error("no button");
      }
      button.onClick!();
      runtime.render();
      expect(strings(mainOf(runtime, info.instanceId)!.children)).toContain("recovered");
    } finally {
      spy.mockRestore();
    }
  });

  describe("the old Api goes inert", () => {
    it("requestUpdate, tick, toast, dialog, withProgress and dispose do nothing to the new run", async () => {
      const t = restartSetup();
      try {
        t.runtime.render();
        crashViaTick(t);
        t.restart();
        t.runtime.render();
        const old = t.apis[0];
        const before = t.renders();
        const updates = t.runtime.updateCount;
        old.requestUpdate();
        t.runtime.render();
        expect(t.renders()).toBe(before);
        expect(t.runtime.updateCount).toBe(updates);

        const ticksBefore = t.ticks();
        const unsub = old.tick(() => {
          throw new Error("zombie tick");
        });
        t.runtime.tick();
        expect(t.ticks()).toBe(ticksBefore + 1);
        t.runtime.render();
        expect(strings(mainOf(t.runtime, t.info.instanceId)!.children)).toContain("run 2");
        expect(() => {
          unsub();
        }).not.toThrow();

        const handle = old.toast.show("zombie");
        expect(() => {
          handle.update({ message: "x" });
          handle.dismiss();
        }).not.toThrow();
        expect(t.runtime.toasts()).toHaveLength(0);

        await expect(old.dialog.pick([{ label: "a" }])).resolves.toBeUndefined();
        await expect(old.dialog.input()).resolves.toBeUndefined();
        expect(t.runtime.pendingPicks()).toHaveLength(0);
        expect(t.runtime.pendingInputs()).toHaveLength(0);

        await expect(
          old.withProgress({ title: "t" }, (p) => {
            p.report({ message: "m", increment: 5 });
            return Promise.resolve(42);
          }),
        ).resolves.toBe(42);
        expect(t.runtime.toasts()).toHaveLength(0);

        old.onRender = () => {
          old.ui.label("hijack");
        };
        old.dispose();
        t.runtime.render();
        expect(t.runtime.toolInstances().map((i) => i.instanceId)).toContain(t.info.instanceId);
        expect(strings(mainOf(t.runtime, t.info.instanceId)!.children)).toContain("run 2");
      } finally {
        t.spy.mockRestore();
      }
    });

    it("an unsubscribe from the old run cannot remove a subscriber of the new run", () => {
      const spy = quiet();
      try {
        const runtime = createTestRuntime();
        let count = 0;
        const shared = () => {
          count++;
        };
        const unsubs: (() => void)[] = [];
        let fail = false;
        const info = runtime.launchTool({
          manifestId: "s",
          name: "Shared",
          loader: (api) => {
            unsubs.push(api.tick(shared));
            if (fail) {
              return;
            }
            api.tick(() => {
              throw new Error("go");
            });
          },
        });
        runtime.tick();
        runtime.render();
        const button = mainOf(runtime, info.instanceId)!.children.find((c) => c.kind === "button");
        fail = true;
        if (!button || button.kind !== "button") {
          throw new Error("no button");
        }
        button.onClick!();
        unsubs[0]();
        const before = count;
        runtime.tick();
        expect(count).toBe(before + 1);
      } finally {
        spy.mockRestore();
      }
    });
  });
});
