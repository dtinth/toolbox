// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vite-plus/test";
import { mount, type Mounted, type ToolInit } from "./mount.tsx";

const clicker: ToolInit = (api) => {
  api.onRender = () => {
    api.ui.label("clicks: 0");
  };
};

const pressCmdK = async (m: Mounted) => {
  globalThis.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }));
  await m.settle();
};
const pressEnter = async (m: Mounted, input: HTMLElement) => {
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await m.settle();
};

describe("Launcher in a DOM", () => {
  let mounted: Mounted | null = null;
  afterEach(() => {
    mounted?.unmount();
    mounted = null;
  });

  it("is open when no tool is running", async () => {
    mounted = mount({ tools: { clicker } });
    await mounted.settle();
    expect(mounted.queryByRole("textbox")).toBeTruthy();
  });

  it("toggles on Cmd+K after the last tool is closed (#58)", async () => {
    mounted = mount({ tools: { clicker } });
    await mounted.launch("clicker");
    expect(mounted.queryByRole("textbox")).toBeNull();
    mounted.runtime.closeTool(mounted.runtime.toolInstances()[0].instanceId);
    await mounted.settle();
    // With no tool, the launcher shows by default. Cmd+K hides it, then shows it.
    expect(mounted.queryByRole("textbox")).toBeTruthy();
    await pressCmdK(mounted);
    expect(mounted.queryByRole("textbox")).toBeNull();
    await pressCmdK(mounted);
    expect(mounted.queryByRole("textbox")).toBeTruthy();
  });

  it("closes after Enter launches a tool opened from the (+) button (#59)", async () => {
    mounted = mount({ tools: { clicker } });
    await mounted.settle();
    await pressCmdK(mounted);
    await mounted.click(mounted.getByRole("button", "Open launcher"));
    await pressEnter(mounted, mounted.getByRole("textbox"));
    expect(mounted.getByText("clicks: 0")).toBeTruthy();
    expect(mounted.queryByRole("textbox")).toBeNull();
  });
});
