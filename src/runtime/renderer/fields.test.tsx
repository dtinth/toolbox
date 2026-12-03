// @vitest-environment happy-dom
import { h, render } from "preact";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { settle } from "../../test/mount.tsx";
import { type Node } from "../collector.ts";
import { matchSuggestions, renderTextarea, renderTextInput } from "./fields.tsx";

type TextInput = Extract<Node, { kind: "textInput" }>;

const SUGGESTIONS = ["text/plain", "text/html", "application/json", "image/png"];

let container: HTMLElement | null = null;

const options = () =>
  [...document.querySelectorAll('[role="listbox"] [role="option"]')].map((o) => o.textContent);

// A controlled combobox, like a tool that keeps the value and redraws.
async function mountCombo(opts: Partial<TextInput> = {}) {
  const state = { value: "", picked: [] as string[] };
  const host = document.createElement("div");
  document.body.append(host);
  container = host;
  const draw = () => {
    render(
      renderTextInput({
        kind: "textInput",
        value: state.value,
        label: "New type",
        suggestions: SUGGESTIONS,
        onChange: (v) => {
          state.value = v;
          state.picked.push(v);
          draw();
        },
        ...opts,
      }),
      host,
    );
  };
  draw();
  await settle();
  const input = host.querySelector("input") as HTMLInputElement;
  const key = async (k: string) => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    await settle();
  };
  const type = async (v: string) => {
    input.value = v;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
  };
  const focus = async () => {
    input.dispatchEvent(new FocusEvent("focus"));
    await settle();
  };
  return { host, input, state, key, type, focus };
}

describe("form fields", () => {
  afterEach(() => {
    if (container) {
      render(null, container);
      container.remove();
      container = null;
    }
    document.body.innerHTML = "";
  });

  describe("matchSuggestions", () => {
    it("shows all when empty or when the text equals a suggestion", () => {
      expect(matchSuggestions(SUGGESTIONS, "")).toStrictEqual(SUGGESTIONS);
      expect(matchSuggestions(SUGGESTIONS, "Text/Plain")).toStrictEqual(SUGGESTIONS);
    });

    it("filters by substring and puts prefix matches first", () => {
      expect(matchSuggestions(SUGGESTIONS, "zzz")).toStrictEqual([]);
      expect(matchSuggestions(SUGGESTIONS, "ht")).toStrictEqual(["text/html"]);
      expect(matchSuggestions(["a/png", "png/x"], "png")).toStrictEqual(["png/x", "a/png"]);
    });
  });

  describe("labelled fields", () => {
    it("ties the label to the input", async () => {
      const host = document.createElement("div");
      container = host;
      render(renderTextInput({ kind: "textInput", value: "x", label: "File name" }), host);
      await settle();
      const label = host.querySelector("label") as HTMLLabelElement;
      const input = host.querySelector("input") as HTMLInputElement;
      expect(label.textContent).toBe("File name");
      expect(label.getAttribute("for")).toBe(input.id);
      expect(input.id).not.toBe("");
    });

    it("ties the label to a textarea", async () => {
      const host = document.createElement("div");
      container = host;
      render(renderTextarea({ kind: "textarea", value: "", label: "Notes" }), host);
      await settle();
      const label = host.querySelector("label") as HTMLLabelElement;
      expect(label.getAttribute("for")).toBe(host.querySelector("textarea")?.id);
    });

    it("renders no label and no wrapper without the option", () => {
      const el = renderTextInput({ kind: "textInput", value: "x" }) as any;
      expect(el.type).toBe("input");
    });
  });

  describe("combobox", () => {
    it("has combobox and listbox roles, closed at first", async () => {
      const { input } = await mountCombo();
      expect(input.getAttribute("role")).toBe("combobox");
      expect(input.getAttribute("aria-expanded")).toBe("false");
      expect(options()).toStrictEqual([]);
    });

    it("opens on focus and shows everything for an empty field", async () => {
      const { input, focus } = await mountCombo();
      await focus();
      expect(input.getAttribute("aria-expanded")).toBe("true");
      expect(document.querySelector('[role="listbox"]')?.id).toBe(
        input.getAttribute("aria-controls"),
      );
      expect(options()).toStrictEqual(SUGGESTIONS);
    });

    it("filters as the user types, and keeps free text", async () => {
      const { state, type } = await mountCombo();
      await type("image");
      expect(options()).toStrictEqual(["image/png"]);
      await type("something/else");
      expect(options()).toStrictEqual([]);
      expect(state.value).toBe("something/else");
    });

    it("moves with Down and Up, picks with Enter, and calls onChange", async () => {
      const { input, state, key, focus } = await mountCombo();
      await focus();
      await key("ArrowDown");
      await key("ArrowDown");
      const selected = document.querySelector('[aria-selected="true"]') as HTMLElement;
      expect(selected.textContent).toBe("text/html");
      expect(input.getAttribute("aria-activedescendant")).toBe(selected.id);
      await key("ArrowUp");
      await key("ArrowDown");
      await key("Enter");
      expect(state.picked).toStrictEqual(["text/html"]);
      expect(options()).toStrictEqual([]);
      expect(input.getAttribute("aria-expanded")).toBe("false");
    });

    it("closes on Escape and reopens on Down", async () => {
      const { key, focus } = await mountCombo();
      await focus();
      expect(options()).toHaveLength(4);
      await key("Escape");
      expect(options()).toStrictEqual([]);
      await key("ArrowDown");
      expect(options()).toHaveLength(4);
    });

    it("Enter with nothing highlighted keeps the typed text", async () => {
      const { state, key, type } = await mountCombo();
      await type("im");
      await key("Enter");
      expect(state.value).toBe("im");
      expect(options()).toStrictEqual([]);
    });

    it("picks on click", async () => {
      const { state, focus } = await mountCombo();
      await focus();
      const row = document.querySelectorAll('[role="option"]')[3] as HTMLElement;
      row.click();
      await settle();
      expect(state.value).toBe("image/png");
      expect(options()).toStrictEqual([]);
    });

    it("opens from the chevron button and gives rows a 44px touch height", async () => {
      const { host } = await mountCombo();
      const chevron = host.querySelector('button[aria-label="Show suggestions"]') as HTMLElement;
      chevron.click();
      await settle();
      expect(options()).toHaveLength(4);
      expect(document.querySelector('[role="option"]')?.className).toContain(
        "pointer-coarse:min-h-11",
      );
    });

    it("closes on a press outside, and on blur", async () => {
      const { input, focus } = await mountCombo();
      await focus();
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      await settle();
      expect(options()).toStrictEqual([]);
      await focus();
      expect(options()).toHaveLength(4);
      input.dispatchEvent(new FocusEvent("blur", { relatedTarget: null }));
      await settle();
      expect(options()).toStrictEqual([]);
    });

    it("removes the list when the field goes away", async () => {
      const { host, focus } = await mountCombo();
      await focus();
      render(h("div", null), host);
      await settle();
      expect(options()).toStrictEqual([]);
      expect(document.querySelector("[data-toolbox-chrome]")).toBeNull();
    });
  });
});
