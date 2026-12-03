// A harness for DOM tests: mounts the real Host (or EmbedHost) over a real
// Runtime into a simulated DOM (happy-dom), so a test can click what a person
// would click and read what a person would read.
//
// When to write a DOM test, and when a runtime test is enough:
//   - A DOM test is for what only the DOM shows: the host's per-instance Preact
//     roots, the Crash notice drawn as real windows, a Custom widget boundary
//     inside real Preact, a click reaching a tool, a Workspace coming back.
//   - If the answer is in the vnodes or the collector nodes, use
//     `createTestRuntime` (runtime.test.ts) or `renderer.test.ts`; they are faster
//     and point closer to the cause.
//   - A simulated DOM has no layout: `getBoundingClientRect` is all zeros. Do not
//     test positions, docking by drag, popups, focus rings or the OS clipboard here.
//     Those need a real browser.
//
// Put `// @vitest-environment happy-dom` at the top of a test file that uses this.

import { render } from "preact";
import { useState } from "preact/hooks";
import { EmbedHost, Host } from "../app.tsx";
import {
  createRuntime,
  type Api,
  type ManifestEntry,
  type Runtime,
  type ToolInstanceInfo,
  type ToolModule,
} from "../runtime/index.ts";
import { restoreWorkspace, type Workspace } from "../runtime/workspace.ts";

export type ToolInit = (api: Api) => void;

export interface MountOptions {
  /** `host` is the desktop (default); `embed` is the chromeless host. */
  kind?: "host" | "embed";
  /** Tools that can be launched by manifest id. */
  tools?: Record<string, ToolInit | ToolModule>;
  /** The MIME patterns a tool takes (`accepts` in its manifest entry), by manifest id. */
  accepts?: Record<string, string[]>;
  /** Use this runtime instead of a fresh one. */
  runtime?: Runtime;
}

export interface Mounted {
  runtime: Runtime;
  container: HTMLElement;
  /** Launch a tool by manifest id, the way `launchById` in main.tsx does. */
  launch: (id: string, instanceId?: string) => Promise<void>;
  /** Bring back a saved Workspace the way main.tsx does. */
  restore: (workspace: Workspace) => Promise<void>;
  /** Let microtasks, timers and the animation frame run, so the DOM is current. */
  settle: () => Promise<void>;
  /** The element with this role (buttons, alerts, ...) and exact accessible name. */
  getByRole: (role: string, name?: string | RegExp) => HTMLElement;
  queryByRole: (role: string, name?: string | RegExp) => HTMLElement | null;
  queryAllByRole: (role: string, name?: string | RegExp) => HTMLElement[];
  /** The innermost element whose own text contains this. */
  getByText: (text: string | RegExp) => HTMLElement;
  queryByText: (text: string | RegExp) => HTMLElement | null;
  /** Click an element, then settle. */
  click: (element: HTMLElement) => Promise<void>;
  /** Type into an input, then settle. */
  type: (element: HTMLElement, value: string) => Promise<void>;
  /** Everything a person would read. */
  text: () => string;
  /** Stop the host and clean up the document. */
  unmount: () => void;
}

const IMPLICIT_ROLES: Record<string, string> = {
  button: "button",
  a: "link",
  input: "textbox",
  select: "combobox",
  textarea: "textbox",
};

function roleOf(el: Element): string | null {
  return el.getAttribute("role") ?? IMPLICIT_ROLES[el.tagName.toLowerCase()] ?? null;
}

function nameOf(el: Element): string {
  return (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
}

function matches(actual: string, wanted: string | RegExp): boolean {
  return typeof wanted === "string" ? actual === wanted : wanted.test(actual);
}

function ownText(el: Element): string {
  return [...el.childNodes]
    .filter((n) => n.nodeType === 3)
    .map((n) => n.textContent ?? "")
    .join("")
    .trim();
}

const nextTimer = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
const nextFrame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });

const MAX_SETTLE_ROUNDS = 12;

export async function settle(): Promise<void> {
  // Preact batches state updates on a microtask or a timer, runs effects after
  // the next frame, and the animation loop uses a frame. An effect can cause
  // another update (a Host that hides the launcher once a tool runs), so one
  // fixed count of rounds is a race on a busy machine (#58). Wait until a round
  // changes nothing on the page. Always at least two rounds.
  let before = document.body.innerHTML;
  for (let round = 0; round < MAX_SETTLE_ROUNDS; round++) {
    // Rounds are in order on purpose: each one waits for the page to react.
    // eslint-disable-next-line no-await-in-loop
    await nextTimer();
    // eslint-disable-next-line no-await-in-loop
    await nextFrame();
    const after = document.body.innerHTML;
    if (round >= 1 && after === before) {
      return;
    }
    before = after;
  }
}

function DesktopHarness({
  runtime,
  tools,
  onLaunch,
}: {
  runtime: Runtime;
  tools: ManifestEntry[];
  onLaunch: (id: string) => void;
}) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  return (
    <Host
      runtime={runtime}
      manifest={tools}
      paletteOpen={paletteOpen}
      onPaletteOpenChange={setPaletteOpen}
      onLaunch={onLaunch}
    />
  );
}

export function mount(options: MountOptions = {}): Mounted {
  const { kind = "host", tools = {} } = options;
  const runtime = options.runtime ?? createRuntime();
  const container = document.createElement("div");
  document.body.append(container);
  const manifest: ManifestEntry[] = Object.keys(tools).map((id) => {
    const entry: ManifestEntry = { id, name: id };
    if (options.accepts?.[id] !== undefined) {
      entry.accepts = options.accepts[id];
    }
    return entry;
  });
  // Like main.tsx: a locked embed cannot start tools.
  runtime.setSendHost(
    kind === "embed" ? { tools: manifest } : { tools: manifest, launch: (id) => start(id) },
  );

  // The Palette launches through the same path as `launch` below.
  const launchFromPalette = (id: string) => {
    void launch(id);
  };

  render(
    kind === "embed" ? (
      <EmbedHost runtime={runtime} />
    ) : (
      <DesktopHarness runtime={runtime} tools={manifest} onLaunch={launchFromPalette} />
    ),
    container,
  );

  const queryAllByRole = (role: string, name?: string | RegExp) =>
    [...container.querySelectorAll<HTMLElement>("*")].filter(
      (el) => roleOf(el) === role && (name === undefined || matches(nameOf(el), name)),
    );
  const queryAllByText = (text: string | RegExp) =>
    [...container.querySelectorAll<HTMLElement>("*")].filter((el) => {
      const own = ownText(el);
      return own !== "" && (typeof text === "string" ? own.includes(text) : text.test(own));
    });
  const only = <T,>(found: T[], what: string): T => {
    if (found.length !== 1) {
      throw new Error(
        `Expected one ${what}, found ${found.length}. The page reads:\n${container.textContent}`,
      );
    }
    return found[0];
  };

  // Start the instance now; its module "loads" a moment later, as a real one does.
  function start(id: string, instanceId?: string): ToolInstanceInfo {
    const tool = tools[id];
    if (tool === undefined) {
      throw new Error(`mount: no tool "${id}" was given`);
    }
    const instance = runtime.launchTool({ instanceId, manifestId: id, name: id });
    void (async () => {
      try {
        const init = typeof tool === "function" ? tool : tool.default;
        await Promise.resolve();
        runtime.initializeTool(instance.instanceId, init);
      } catch (error) {
        runtime.moduleFailed(instance.instanceId, error);
      }
    })();
    return instance;
  }

  async function launch(id: string, instanceId?: string): Promise<void> {
    start(id, instanceId);
    await settle();
  }

  return {
    runtime,
    container,
    launch,
    restore: async (workspace) => {
      restoreWorkspace(runtime, workspace, new Set(Object.keys(tools)), (tool) => {
        void launch(tool.manifestId, tool.instanceId);
      });
      await settle();
    },
    settle,
    getByRole: (role, name) => only(queryAllByRole(role, name), `${role} named ${String(name)}`),
    queryByRole: (role, name) => queryAllByRole(role, name)[0] ?? null,
    queryAllByRole,
    getByText: (text) => only(queryAllByText(text), `text ${String(text)}`),
    queryByText: (text) => queryAllByText(text)[0] ?? null,
    click: async (element) => {
      element.click();
      await settle();
    },
    type: async (element, value) => {
      (element as HTMLInputElement).value = value;
      element.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
    },
    text: () => container.textContent ?? "",
    unmount: () => {
      render(null, container);
      runtime.dispose();
      container.remove();
    },
  };
}
