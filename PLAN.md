# Plan

Where the project is, and what is not built yet. This page says nothing about
the past. `git log` and the closed issues hold that.

## Where things live

- Work in flight: [GitHub issues](https://github.com/dtinth/toolbox/issues).
- Words: `CONTEXT.md`.
- Decisions: `docs/adr/`.
- Process: `docs/api-principles.md`.
- Direction: this page.

## Where we are

The page opens in one of three ways:

- `/` is a scratch bench. Launch tools and arrange them freely. Nothing is saved.
- `?workspace=<id>` is a named Workspace. It restores the saved tools and layout
  on load, and saves as you work.
- `?tool=a,b` is an embed. Only those tools run, with no launcher.

A Cmd-K palette launches tools on the first two. Each tool declares its UI with
the IMGUI-style API in `api.d.ts`, and the runtime draws it.

Windows float, dock into a split tree, resize, and pop out into a browser
window. Pop-out state is not saved in a Workspace. A tool that throws gets a
Crash notice with a Restart button, and other tools keep running.

The tool API has windows, the `ui.*` primitives, `ui.custom` with `api.preact`,
toasts, `withProgress`, `dialog.pick` and `dialog.input`, and `api.tw` for
styling.

`/?lab=layout` is a prototype page for the Layout tree.

## Not built yet

**API**

- `api.shortcuts.register`. It is not in `api.d.ts` and not in the runtime.
  `docs/api-principles.md` expects it to be scoped to the focused window. The
  combo format is undecided.
- `api.dialog.confirm` and `api.dialog.message`. Only `pick` and `input` exist.
- A storage API. Tools that save anything use `localStorage` themselves, and the
  runtime offers nothing. Whether it should is undecided.
- `ui.image`, and type-aware previews in the blob inspector.

**Drag and drop between tools**

- `ui.dropArea`, `ui.draggable`, and the DnD plumbing behind them. Neither is
  typed or rendered. `ui.file` and `ui.copyableText` do their own drag-out.
  See [ADR-0005](docs/adr/0005-file-intake-via-ui-file.md).

**Windows and layout**

- Picture-in-picture windows. Not started.
- A keyboard way to dock a window: [#33](https://github.com/dtinth/toolbox/issues/33).
- Multi-tab behaviour in `?workspace=`, touch and small screens, and a palette
  that lists open windows: listed as unspecified in
  [#17](https://github.com/dtinth/toolbox/issues/17).

**Tooling**

- `vp dev` and `pnpm dev:tools` are two commands to run side by side.
- `src/test/host.test.tsx` mounts the real `Host` over a real runtime into a
  simulated DOM (happy-dom) and clicks through it: launch and click, the Crash
  notice and Restart, a Custom widget that throws on a signal repaint, one
  frame failing to mount, a Workspace saved and restored, and the Counter tool.
  Still needs a real browser: layout and positions, docking by drag, popups and
  pop-out, focus rings, and the OS clipboard. A simulated DOM has no layout.

## How to work here

Gates, also run by CI: `vp check`, `vp test run`, `vp run build`. The build
fails on any lint warning.

Tools drive the API. Pick a tool, find the runtime capability it needs, and
build that with a failing test first. See `docs/api-principles.md`.

Skills that help:

- `tdd` for a new primitive.
- `grill-with-docs` for a decision bigger than one primitive.
- `agent-browser` to open the page and try the change before calling it done.
