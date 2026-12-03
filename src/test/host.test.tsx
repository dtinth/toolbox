// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vite-plus/test";
import { mount, type Mounted } from "./mount.tsx";

describe("Host in a DOM", () => {
  let mounted: Mounted | null = null;
  afterEach(() => {
    mounted?.unmount();
    mounted = null;
  });

  it("launches a tool, and clicking its button updates its text", async () => {
    mounted = mount({
      tools: {
        clicker: (api) => {
          let n = 0;
          api.onRender = () => {
            api.ui.label(`clicks: ${n}`);
            api.ui.button("Add", {
              onClick: () => {
                n++;
                api.requestUpdate();
              },
            });
          };
        },
      },
    });
    await mounted.launch("clicker");
    expect(mounted.getByText("clicks: 0")).toBeTruthy();
    await mounted.click(mounted.getByRole("button", "Add"));
    expect(mounted.getByText("clicks: 1")).toBeTruthy();
  });
});
