// @vitest-environment happy-dom
import { render } from "preact";
import { describe, expect, it } from "vite-plus/test";

describe("simulated DOM", () => {
  it("mounts a Preact component into the document", () => {
    render(<button type="button">Hello</button>, document.body);
    expect(document.body.textContent).toBe("Hello");
    render(null, document.body);
  });
});
