# Toolbox

A personal web-based operating system: a runtime that hosts small, single-purpose
tools (color picker, QR reader, tap BPM, etc.) in a desktop-like UI with windows,
menus, toasts, and drag-and-drop between tools.

## Language

**Tool**:
A single-purpose web utility that runs inside the toolbox. Declares its UI
declaratively via an IMGUI-style API: calls like `api.ui.button("OK", { onClick })`
are collected by the runtime during the tool's declarator and turned into a
vDOM tree that Preact renders and diffs across redraws.
_Avoid_: app, extension, plugin

**Window**:
A visual container holding one tool's UI. A tool can have any number of
windows; in fact a window exists iff the tool's current declarator includes
a call to `api.ui.window(title, cb)`. The runtime owns position, size, focus,
and pop-out state across frames; the tool only declares what should exist.
Windows are in-app by default; the runtime provides a pop-out control that
moves a window into a real browser popup. Future: PiP.
_Avoid_: pane, panel, view, frame

**Slot**:
The durable, id-keyed seat a **Window** occupies, owned by the **Window
manager** and keyed by the scoped id `${instanceId}::${originalId}`. A Slot
outlives the Window it holds: the Window exists only for the frames its
declarator draws it, while the Slot keeps the geometry the user arranged. Each
Slot carries a `present` flag, re-derived from the declarator every frame and
never persisted, plus the `width`/`height` the user dragged it to — null until
they do, meaning the Window sizes to its content. A user's size outranks the
width a tool asks for with `ui.window.setWidth`.
_Avoid_: window state, placement, cell

**Crash notice**:
What the **Runtime** draws in place of a **Tool**'s **Windows** when the Tool
fails outside the browser's own error reporting: one main **Window** on the Tool's
own main **Slot**, titled with the Tool's name, saying it hit an error and showing
the error's message. Its close button closes the Tool. Three failures draw one.
A **Declarator** that throws, or a tick subscriber that throws, crashes that
frame only: the next time the Tool is collected the Declarator runs again, and if
it succeeds the real Windows return (a throwing subscriber stays subscribed, so a
later tick can succeed; it never stops another subscriber, another Tool's ticks
or the animation loop). An `init` that throws, by either launch path, is
permanent until restarted: the Tool never got set up, so the notice stays until it
is restarted or closed. The Tool's own state is untouched. The notice's message is
copyable, and beside it is a **Restart** button (issue #43) that runs the Tool's
`init` again, from the same loader, on the same instance id, so its **Slots**, its
place in the **Layout** and its **Workspace** entry stay. What the Tool held is
dropped: its tick subscribers, toasts, pending dialogs, `onRender` and the crash.
The Tool gets a fresh **API**, and the old one goes inert: `requestUpdate`, `tick`
(returns a no-op unsubscribe), `toast.show` (a handle that does nothing), `dialog.*`
(resolve `undefined`), `withProgress` (runs the task, shows nothing) and `dispose`
(and its `onRender` setter) do nothing, so a timer left over from the old run cannot
redraw, crash or close the new one. If the new `init` throws, the notice shows again
with the new error, and Restart can be pressed any number of times. Each error also goes to `console.error`, once per
distinct message until a frame succeeds. A **Custom widget** that throws is
contained smaller: the widget alone shows a short error with the message and the
rest of its Window stays, until the Tool's next frame supplies a closure that
renders. A module that fails to load has no Tool to draw in, so it is an error
toast naming the Tool. Not covered: event handlers (the browser reports them and
nothing else breaks).

**Dormant slot**:
A **Slot** whose `present` is false — the tool is running but is not declaring
that **Window** this frame. It renders nothing and can never be focused or
active, but it keeps its position and z-order, so re-declaring the Window
returns it to exactly where it was. Only closing the tool deletes a Slot.
_Avoid_: hidden window, closed window, stale slot

**Layout**:
The tree that gives docked **Windows** their rectangles (`src/runtime/layout-tree.ts`):
splits that run as a `row` or a `column`, with a **Pane** at each leaf. Owned by
the user, not by any tool. Sizes are relative weights that add up to 1, never
pixels, so one tree fits any viewport; `measure` turns them into pixels at draw
time, lifts a pane that falls under its minimum, and shrinks every pane by the
same ratio when the minimums cannot all fit. Floating Windows are drawn above
the Layout and are not part of it. Prototype page: `/?lab=layout`.
_Avoid_: grid, dock tree, split view, workspace

**Pane**:
A leaf of the **Layout**: a stack of tabs sharing one rectangle, where each tab
is a **Slot** id. A stack and not a single Window, so a **Dormant slot** is only
a tab that is not drawn — the Pane keeps its rectangle and the tree never
reflows. Which tab is in front is durable state and belongs with the geometry.
A Slot id appears in the Layout at most once; `normalize` keeps the first copy
and drops the rest.
_Avoid_: cell, region, area, editor group, panel

**Docked**:
A **Window** is docked exactly when its **Slot** id is in the **Layout**. There
is no flag on the Slot: two records of one fact can disagree. A docked Window is
still drawn by its own tool's root, as a fixed element, and only takes its
rectangle from its **Pane** (`src/runtime/dock-controller.ts`). Its Slot keeps
the floating `x`, `y`, `width` and `height`, which are not the truth while it is
docked, so floating it again puts it back where it last floated. The cascade
skips docked Slots. Docking is off in the embed host, which draws no Layout.
A new sub-window floats at the cascade spot even when its main window is
docked (issue #30): it is often a preview meant to sit beside the main one, and
one drag docks it.
_Avoid_: snapped, attached, tiled, pinned

**Compass**:
The buttons a drag can dock onto (`src/runtime/docking.ts`, issue #20): five in
the **Pane** under the pointer (a tab in the middle, a split on each side), and
one per edge of the **Layout** when the pointer comes near that edge. Only a
button is a target; let go anywhere else and the Window floats there. An outline
shows the rectangle the Window would get. Escape cancels.
_Avoid_: drop zone, snap zone, dock guide, overlay

**Divider**:
The boundary between two children of a split, and the control that moves it.
The line the user sees is one pixel; the area that takes the drag is twenty,
invisible, and floats above the boundary so it costs no space. Marked up as the
ARIA window-splitter pattern — a focusable separator carrying `aria-valuenow` —
and moved by the two arrow keys of its own axis, Home and End. A drag goes past
a neighbour that is already at its minimum and takes from the next pane along.
_Avoid_: sash, gutter, resizer, handle

**Workspace**:
A stored set of running **Tools** plus how their **Windows** are arranged: each
Tool by its instance id and **Manifest** id, every **Slot** without `present`,
and the **Layout** (`src/runtime/workspace.ts`, issue #26). Kept as JSON in
`localStorage`, one key per Workspace; last write wins. Restoring puts the Slots
in first, dormant, then launches each Tool under its saved instance id, so its
Windows find their Slots. A Tool gone from the Manifest is dropped on restore,
with its Slots and tabs. The `version` field has a migration hook; a stored
Workspace with no migration to the current version loads as empty, which is
the reset. Pop-out state is never stored. Each **Window** has a persistence
policy, set with `ui.window.setPersistence` (issue #28): `always` keeps its Slot
even while dormant (the main window's default), `onlyOpen` only while drawn (a
sub-window's default), and `never` not at all. The policy only decides what is
saved; a running tool still keeps every dormant Slot. Opened at `?workspace=<id>`; the
scratch bench at `/` saves nothing until "Save as workspace" gives it an id.
_Avoid_: session, project, profile, layout

**Tool source**:
TypeScript/JSX source under `tools/<id>/` in the repo. Compiled to plain ES
modules under `public/tools/<id>/index.js` by a build step (Vite library mode,
separate from the main Vite build). Tool source is _not_ part of the main
Vite build.
_Avoid_: tool code, tool bundle

**Manifest**:
`public/tools.json` — a curated list of tool entries (`id`, `name`, optional
`icon`, optional `description`, optional `accepts`). `tools/index.json` holds
the same list; keep the two in step (a test checks it). Only listed tools appear
in the launcher; unlisted tools can still be developed and tested in isolation.
_Avoid_: registry, catalog, index

**Runtime**:
The toolbox application itself: the desktop chrome, the cmd-k palette
launcher, the collector, the api surface that tools call into. Built by
Vite from `src/`. The runtime hosts zero or more **Tools** at once; the
launcher is part of the runtime itself, not a separate app.
_Avoid_: shell, host, framework, kernel

**API**:
The object passed by the runtime into a tool's `init(api)` function. Fresh
per tool instance. There is no separate "sub-api" for sub-windows — the same
`api` is used everywhere, and the current window is determined by which
`api.ui.window(title, cb)` call is currently executing its callback.
_Avoid_: sdk, runtime API

**Window manager**:
An internal module of the **Runtime** (`createWindowManager`) that owns each
**Window**'s position, size, z-order, focus, and initial placement (centring,
then a 30px step per **Slot** already seated, restarting at centre before a step
would push a title bar off screen) across frames, plus the scoped-id encoding (`${instanceId}::${originalId}`). The Runtime delegates all window geometry to
it; tools never see it.
_Avoid_: WM, layout engine, compositor, window service

**Toast center**:
An internal module of the **Runtime** (`createToastCenter`) that owns the toast
queue, per-instance association, and auto-dismiss timers — including the rule
that a `loading` toast suppresses auto-dismiss until loading clears. The
Runtime's `toast` API and tool-close cleanup delegate to it.
_Avoid_: notification service, snackbar manager

**Declarator**:
A function the runtime calls to render a tool instance's UI for one frame.
The tool assigns it via `api.onRender = () => { ... }`. The runtime invokes
it on demand, after state changes, callback fires, or `requestUpdate()` is
called. Not a per-frame loop. It must be **synchronous**: returning a Promise
throws (`"onRender must be synchronous"`), and `ui.*` collection calls are valid
only while it is executing — calling `ui.*` outside it (after an `await`, in a
`setTimeout`, or inside a **Custom widget**'s Preact render) throws
(`"ui.* called outside onRender"`). `api.preact.*` and `requestUpdate()` are not
gated.
_Avoid_: render function, draw function

**IMGUI**:
The API style tools write against. Calls like `api.ui.button("OK", { onClick })`
look like direct invocations but are collected by the runtime into a vDOM tree.
Borrowed from the Unity / Dear ImGui _vibe_ of "declare UI by calling
functions"; the underlying implementation is declarative and re-runs on demand,
not a 60fps redraw loop.
_Avoid_: retained mode, immediate mode GUI (those have different technical
connotations; here we borrow the _vibe_, not the engine-loop semantics)

**Embed mode**:
Runtime running only the tools the URL names, with no launcher chrome, activated
by the `?tool=<id>` query param. Commas name more than one: `?tool=a,b`. Locked:
no palette, no Cmd-K, no docking, and nothing persists. Wins over `?workspace=`.
_Avoid_: single-tool mode, kiosk

**Projector**:
A pop-out (or future PiP) window displays a **Window** that physically lives in
another browser document while staying logically in the main instance's render
tree. It is a live **Portal**: the runtime re-targets the window subtree's DOM
into the popup document (a hand-rolled `render`-into-host, _not_ Preact/compat's
`createPortal`), so the tool's JS, closures, and **Signals** never leave the main
document and event handlers fire there for free. (Earlier this was a _serialized_
vDOM projection; revised once **Custom widgets** made live Preact unserializable —
see ADR-0002, amended.) Built in `src/runtime/popout.ts` (issue #29): the
title bar's ⧉ button, or a docked tab's, opens the popup. The **Slot** carries a
`poppedOut` flag and keeps its place, floating or docked, with a note and a
"Bring it back" button. Closing the popup brings the Window back; it never
closes it. A **Workspace** never stores pop-out, since reopening a popup on load
would need a click nobody made.
_Avoid_: mirror, replica, child window, serialized projection

**Blob**:
An immutable chunk of bytes with a MIME `type` — the web platform's `Blob`.
The unit of binary data a **Tool** inspects or processes. A **File** is a
named Blob.
_Avoid_: binary, buffer, payload, attachment

**File**:
A named **Blob** (`name`, `type`, `size`, `lastModified`) — the web platform's
`File`. The canonical thing a tool receives from the user, regardless of
source: a chosen OS file, a dropped file, a pasted screenshot, or pasted text
are all normalised to a File. Nameless/typed-only sources (paste of an image,
drop of text) get a synthesised name (`pasted-<timestamp>.<ext>`) and
`lastModified = now`; text is wrapped as a `text/plain` File. _Everything the
user hands a tool is bytes, and bytes-with-a-name is a File._
_Avoid_: upload, document, blob (a File is a _named_ Blob — keep them distinct)

**Quick pick**:
A transient, filterable chooser the runtime renders as host chrome, modelled
on VS Code's quick pick. Exposed imperatively as `api.dialog.pick(items, opts)
-> Promise<Item | undefined>` (single-select; resolves `undefined` when
dismissed with Escape). Like **Toast** and the rest of `api.dialog`, it is
_not_ a `ui.*` collector node — it returns a Promise and is drawn by the host,
so it works regardless of pop-out (**Projector**) state. It reuses the same
search-input + fuzzy-filter + arrow-nav UX as the Cmd-K palette.
_Avoid_: dropdown, combobox, menu, modal list

**Progress**:
`api.withProgress(options, task)` runs a Promise-returning `task` while showing
a progress **Toast** titled `options.title`. The task gets a reporter —
`progress.report({ message?, increment? })`, VS Code-style: `increment` (0–100)
advances the bar by that delta, indeterminate (spinner) until the first one.
On resolve the toast is dismissed and the result returned; on throw an
_error_-intent toast is shown and the error rethrown. Like **Toast** and
**Quick pick** it is imperative host chrome, not a `ui.*` node.
_Avoid_: spinner API, loader, busy indicator

**File input**:
The `ui.file(opts)` primitive — a focusable box (its own `tabindex`) that
yields a **File** from three sources: choose-a-file, drop, and paste. Paste is
scoped to the focused _box_ (click it, then Cmd/Ctrl+V), not merely the focused
**Window**, so two file inputs never fight over a paste. On hover (and always
on touch) the box shows a `…` menu with explicit _Choose file…_ and _Paste from
clipboard_ actions, so it works without a keyboard (mobile-friendly); the menu's
paste uses the async Clipboard API (`navigator.clipboard.read()`). Empty, the
box is blank; once a file is set it shows an icon + metadata. The `…` menu is
chrome the runtime draws, _not_ the in-window `ui.menu` collector primitive
(though both share the portal-out-of-the-window dropdown mechanism). It always
yields _exactly one_ File via `onFile`; any ambiguity — several dropped files,
or a clipboard payload with multiple representations — is resolved through a
**Quick pick**, never a silent guess. Distinct from the deferred, generic
`ui.dropArea` / `ui.draggable` (inter-tool drag-and-drop): `ui.file` brings
_external_ data _into_ a tool. Once a file is present it can also leave: the
`…` menu offers _Download_, _Open in new tab_ (preview) and _Copy to clipboard_
(text/PNG), and the file icon is draggable straight out to the OS desktop
(Chromium `DownloadURL` trick). An output-only variant (`readOnly: true`) drops
the intake entirely — no drop / paste / choose — keeping just the metadata, the
drag-out handle, and the export menu; tools use it for results.
_Avoid_: file picker, upload, dropzone, dropArea

**Accepts**:
The optional `accepts` list of a **Manifest** entry: MIME patterns for the
**Blob**s the tool takes in its first editable **File input**. A pattern is
`*/*`, a family such as `image/*`, or an exact type such as `application/pdf`. A
File with an empty type counts as `application/octet-stream`. It is static (in
the manifest, not a runtime call), so the **Send to** menu can offer a tool that
is not loaded yet, and a tool needs no code to opt in. A tool with no file input
must not list it.
_Avoid_: handles, mime types, capabilities, registration

**Send to**:
The `…` menu of a **File input** that holds a File lists the tools that
**accept** its type, in a "send" group after the export items. _Send to <tool>_
goes to a running tool (never the one that owns the box); _Open in new <tool>_
starts a new one (not offered in an **Embed mode** page, which cannot start
tools). Sending hands the File to the target's first editable File input in its
main **Window**, as if the user had dropped it there, so its `onFile` runs; the
target's window comes to the front. A target with no such input shows an error
**Toast**. Its labels use the window title, and are numbered when two running
tools would share one. Moves a File between tools without a drag, which is hard
on touch.
_Avoid_: share (that is the OS share sheet), transfer, forward, export

**Menu**:
An in-window menu bar declared with `ui.menu(label, cb)`; each
`ui.menuItem(label, { onClick })` inside the callback is an action item (with
`ui.menuSeparator()` for grouping). The runtime renders the menus as a strip at
the top of the window body; clicking a menu opens its dropdown, which is
portaled to `document.body` and positioned with floating-ui so it escapes the
window's `overflow-hidden` — the same mechanism as the **File input** `…` menu. A
_collector_ primitive (re-declared each frame), distinct from the host-drawn
`api.dialog` family. See [ADR-0006](docs/adr/0006-menu-as-collector-primitive.md).
_Avoid_: menubar, toolbar, dropdown (the dropdown is just a menu's open state)

**Checkbox**:
The `ui.checkbox(label, { checked, onChange })` primitive — a labelled boolean
toggle collected into the current **Window**.
_Avoid_: toggle, switch, tickbox

**Copyable text**:
The `ui.copyableText(text)` primitive — a read-only text pill for handing a
value (e.g. an uploaded URL) back to the user. A plain click copies the whole
value to the clipboard (with a brief inline "Copied" confirmation — it is a pure
`ui.*` node with no `api` dependency); dragging it exports `text/plain` to other
apps. Click and drag are distinct gestures (like a
**Window** title bar), so there is no free-text selection. Distinct from a
**File input**'s drag-out, which exports a _File_ to the OS; this exports
_text_.
_Avoid_: output, readout, copy button

**Input dialog**:
`api.dialog.input(opts) -> Promise<string | undefined>` — a modal, host-rendered
prompt with a single text field, resolving with the entered string or
`undefined` when dismissed (Escape / backdrop / Cancel). The text sibling of
**Quick pick** in the `api.dialog` family; like it, imperative host chrome (not a
`ui.*` node), so it works regardless of **Projector** state.
_Avoid_: prompt, modal, textbox

**Custom widget**:
The `ui.custom(render)` primitive — a _leaf_ in the IMGUI tree whose subtree is
live Preact, not collected `ui.*` nodes. `render` is a closure returning a Preact
vnode built with `api.preact.h`; it runs in **Preact's own render lifecycle, not**
during the tool's **Declarator**. Data-flow is _signal-driven, mounted once_: the
tool owns **Signals** (created in `init` scope, never in `onRender`), the closure
reads them, and mutating a signal repaints _only that widget's_ subtree — bypassing
`onRender` / `requestUpdate`. A widget may also hold ephemeral internal state via
`api.preact.useSignal` / `useComputed`, but durable state belongs in tool-owned
signals (see the caveat under **Identity group**). The closure must not call `ui.*`
(it runs outside collection, which throws); imgui-land and Preact-land meet only at
this node. A Custom widget is a sub-element inside a **Window**, never a whole
**Tool**. The escape hatch for canvases, charting libs, editors, etc.
_Avoid_: widget (bare), component, canvas, embed

**Reactive surface** (`api.preact`):
The hand-declared subset of Preact a **Custom widget** is built from: `h`,
`Fragment`; the signal factories `signal` / `computed` / `effect` / `batch`
(callable anywhere, including `init` scope where durable state lives); and the
signal hooks `useSignal` / `useComputed` / `useSignalEffect` (valid only inside a
render closure — Preact enforces this). We declare this subset in `api.d.ts` rather
than re-exporting Preact's types, so the contract stays self-contained (ADR-0004);
the runtime's real Preact bindings are asserted to conform to it. Unlike `ui.*`,
`api.preact.*` is never gated by the collection window. There is deliberately no
`useRef` / `useEffect` — DOM wiring uses a callback `ref` plus a **Signal**.
_Avoid_: preact API, hooks namespace, runtime preact

**Signal**:
A Preact signal (`api.preact.signal(initial)`) — the canonical holder of a tool's
durable, reactive state. Created in `init` scope so it persists across redraws;
read inside a **Custom widget**'s render closure to drive autonomous repaints, and
freely mutated from event handlers. Mutating it repaints subscribed widgets without
re-running the **Declarator**.
_Avoid_: store, observable, state atom

**Identity group**:
How the collector assigns reconciliation identity. A node's identity is
`(currentGroup, positionWithinGroup)`, _not_ absolute call order. Each container
(a **Window** body, a row) starts at group `1`, position `0`; every `ui.*` call
advances the position. `ui.identityGroup()` opens the next ordinal group
(`2`, `3`, …) and resets position; `ui.identityGroup(key)` opens a group named
`key`. This pins a stable region's identity so a variable region before it can't
shift it. A node keeps its live state (a **Custom widget**'s internal `useSignal`,
an input's focus/cursor) only while its `(group, position)` is unchanged — which is
why tools **prefer `disabled` over conditional show/hide**: static structure keeps
positions stable. State that must survive restructuring belongs in a tool-owned
**Signal**, not in component-internal hooks.
_Avoid_: key, id stack, push id

**Instance root**:
Each running **Tool** instance renders into its **own** Preact root — a container
the **Runtime** owns under the desktop element. A `requestUpdate` re-runs only that
instance's **Declarator** and re-renders only its root; one instance's redraw never
re-runs another's. Cross-cutting chrome (the focus ring) re-renders just the
affected instances; z-order and position stay pure CSS. The Runtime owns mounting
(`render(vnode, container)` per dirty instance, `render(null, container)` on close)
— there is no single combined tree. This per-instance partitioning is also what
makes the **Projector** a live Portal into a popup document rather than a serialized
projection. See ADR-0008.
_Avoid_: render pass, frame, global tree

**Tool styling** (`api.tw`):
How a **Tool** styles its UI. `api.tw\`w-40 rounded-full bg-toolbox-accent\``is a
tagged template that returns a class string and registers the CSS at runtime
(backed by UnoCSS`preset-wind4`, Tailwind-v4-aligned). Tailwind itself is an
implementation detail of the **Runtime**'s chrome only — a tool never relies on
ambient Tailwind classes being generated for it. Every utility is emitted in the
`tw-` namespace (`bg-toolbox-accent`→`tw-bg-toolbox-accent`) so tool styles can
never clash with, or be overridden by, the chrome's Tailwind; the two engines
target disjoint selectors. The `toolbox-_`theme colors and fonts are single-
sourced: UnoCSS references the same`var(--color-toolbox-_)`/`var(--font-\*)`the
chrome's`@theme`emits. Dynamic _values_ (an animated transform, a computed
colour) still go through inline`style`, not `api.tw`. See ADR-0009.
_Avoid_: css-in-js, styled, classnames, tailwind (in tool-facing language)

**Segmented control**:
The `ui.segmented(value, { options, onChange })` primitive — a compact,
single-select value chooser collected into the current **Window**, rendered as a
horizontal bar of segments with the one matching `value` highlighted. `options`
is `{ value, label }[]`; selecting a segment fires `onChange(value)`. It selects
a _value_, not a view — switching content is the tool's job in its **Declarator**
(e.g. an Encrypt/Decrypt mode flag that changes which `ui.*` calls run). Unlike a
**Checkbox** (one boolean) it is one-of-N; unlike a **Menu** it shows all choices
inline with the current one visible. A pure `ui.*` node (the runtime tracks no
state — the tool owns `value` and re-declares each frame).
_Avoid_: radio, tabs, toggle group, button group, switch

**Combobox**:
A `ui.textInput` given `suggestions`. The user types any text, or opens a list
(on focus, on typing, or with the chevron) and picks one; picking calls
`onChange` like typing does. The list is host chrome, drawn in the anchor's own
document. It filters by what is typed and shows all when the text is empty or
equals one suggestion. `label` (on `textInput` and `textarea`) adds a real
`<label>`. Also new on `ui`: `button` `variant` (`primary`, `subtle`), `label`
`tone` (`muted`) and `row` `wrap`. All options are optional.
_Avoid_: datalist, autocomplete, dropdown, select

## Relationships

- A **Runtime** hosts zero or more **Tools** simultaneously
- A **Tool** instance has at least one **Window** (the implicit main window).
  A window exists iff the tool's current **Declarator** includes a matching
  `ui.window(id, cb)` call, or it is the implicit main window.
- A **Tool source** under `tools/<id>/` compiles to `public/tools/<id>/` for the
  runtime to import at runtime
- A **Manifest** entry references a **Tool** by `id` (the import specifier)
- The **Cmd-K palette** is the runtime's unified launcher: it lists the
  manifest (alphabetical when empty, fuzzy-filtered as the user types) and
  launches the selected tool in-place. A plain left-click on a palette
  item calls `runtime.launchTool`; right-click / cmd-click / middle-click
  follow the natural `<a href="?tool=<id>">` link and open the tool in a
  new tab. The palette auto-opens when no tools are running; Cmd-K toggles
  it otherwise; a "+" launcher button at the bottom-right of the screen
  opens it (the touch-friendly affordance). Clicking the empty desktop does
  nothing.

## Example dialogue

> **Dev:** "When a tool calls `api.ui.button('OK', { onClick })`, what does the
> runtime do with the closure?"
> **Domain expert:** "It serializes a handler id, not the closure. On click,
> the runtime maps the id back to a fresh closure invocation in the tool's
> instance. Closures stay in the main window even when the window is popped
> out."
>
> **Dev:** "How does a tool open a sub-window?"
> **Domain expert:** "It just calls `api.ui.window('sub', 'Sub', () => { ... })`
> in its declarator. As long as that call is made, the sub-window exists. Stop
> calling it, and the window disappears. The runtime handles position and
> size across frames. The main window is always there — no need to call
> `ui.window` for it."
>
> **Dev:** "What happens if I open `/?tool=qr-code-reader`?"
> **Domain expert:** "The runtime loads, sees the query param, and
> launches the QR reader via `runtime.launchTool` — the QR reader
> becomes a running tool instance. `?tool=qr-code-reader,counter`
> launches both. Nothing writes the URL back: `/` stays `/` as tools
> are launched and closed, and nothing there is saved. To keep a
> bench, save it as a **Workspace**; the URL becomes
> `?workspace=<id>`, and from then on it saves as you go. The cmd-k palette
> auto-opens on the home page (no `?tool=`); the embed-mode URL also
> works in a new tab, since each palette item is an `<a href="?tool=…">`."
>
> **Dev:** "If a tool is in the source tree but not in `tools.json`, does it
> still build?"
> **Domain expert:** "Yes — the tools build is independent of the manifest.
> It's just invisible in the launcher until you add it."

## Flagged ambiguities

- "extension" was used as an alternative to **tool** — resolved: this is not
  VS Code; tools are first-class hosted modules, not pluggable add-ons loaded
  from elsewhere. Use **tool**.
- "frame loop" was considered for the **Declarator** invocation — resolved:
  the runtime calls the declarator on demand (events, callbacks, explicit
  `requestUpdate()`), not on a tick. Tools needing animation subscribe to a
  tick via `api.tick(rate, cb)`.
- "scoped to the tool instance" was considered for **shortcuts** — resolved:
  shortcuts are scoped to the focused **Window**, not the **Tool** instance.
  A tool with two open windows doesn't get cross-window shortcut collisions
  — sub-window A's shortcuts only fire when A has focus. This matches what
  macOS, Windows, and Linux all do.
- "custom cross-window drag layer" was considered for v1 — resolved: the
  runtime uses native HTML5 DnD. Universal MIME types (`text/plain`,
  `text/uri-list`, files) work across windows, across apps, across the OS
  boundary for free. Custom MIME types are scoped to the toolbox. The
  tool picks the type; the runtime only plumbs events.
- "any UI element as a drop target" was considered — resolved: in v1 only
  `ui.dropArea` accepts drops. Other primitives are not drop targets.
- "one instance per tool id" was considered — resolved: the same **Tool** can
  be opened multiple times; each open creates a fresh **Tool** instance with
  its own state, windows, and api. The id is just an import specifier, not
  a singleton key.
- "preserve state on tool edits" was considered for the dev loop — resolved:
  the dev experience is full page refresh on tool file changes. State
  preservation across edits is not a goal in v1.
- "openWindow returns a handle" was considered for sub-window creation —
  resolved: there is no `openWindow` and no handle. The tool declares a
  sub-window by calling `api.ui.window(id, cb)` in its declarator. The
  sub-window exists iff that call is made this frame. Lifetime is implicit
  (driven by tool state, not by a separate open/close API). The runtime
  tracks position/size/focus across frames, but the tool controls
  sub-window existence. The main window is implicit and always exists.
- "per-window API or sub-API" was considered — resolved: a single `api`
  is passed to `init` and used everywhere. The current window is
  determined by which `ui.window(title, cb)` callback is currently
  executing. Sub-apis were rejected because they add complexity (the
  tool author has to thread sub-api references through) with no
  benefit over a single global `api` whose "current window" is
  maintained by the collector.

## How the IMGUI collector works

The runtime maintains a "current collector" — a stack of partial vDOM
trees being built. Before invoking the tool's declarator, the runtime
pushes an empty root. The declarator calls `api.ui.window(title, cb)`:

```
ui.window("settings", "Settings", () => {
  ui.button("OK", { onClick: doThing });     // <-- collected into "settings"'s tree
  ui.window.setTitle("Preferences");       // <-- override title at runtime
  ui.menu("File", () => {
    ui.menuItem("New", { onClick: ... });    // <-- collected into the menu
  });
});
```

Mechanically:

1. The declarator runs inside an implicit **main window** scope. Any
   `ui.*` calls at the top level (outside a `ui.window(...)` callback)
   are collected into the main window.
2. `ui.window(id, cb)` or `ui.window(id, title, cb)` pushes a new
   sub-window node onto the collector and synchronously invokes `cb`.
   The cb's `ui.*` calls append to that sub-window. When `cb` returns,
   the sub-window node is popped and attached to the root.
3. `ui.window.setTitle(newTitle)` overrides the display title of the
   current window (whether main window or a sub-window) for this frame.
4. `ui.button("OK", { onClick })` appends a button-node to the
   current window's tree, with `onClick` stored as a closure.
5. `ui.menu("File", cb)` appends a menu-node to the current window
   and synchronously invokes `cb`. Inside, `ui.menuItem(...)` calls
   append to the menu.
6. The runtime, after the declarator returns, takes the root tree and
   diffs it against the previous frame's tree, mutating the DOM in
   place. On click, the runtime looks up the handler id, retrieves
   the stored closure, and invokes it.

There is **no** "current window" global. The window context is purely
lexical: whichever `ui.window(...)` callback is on the call stack
determines where `ui.button(...)` etc. land. This is the same model
Dear ImGui uses with `ImGui::Begin/End`.

The declarator runs **synchronously** inside a single collection window. The
runtime exposes a stable `api.ui` whose methods dispatch on a "currently
collecting" context: outside that window they throw, so an `await`-ing
`onRender`, a `setTimeout`, or a **Custom widget**'s Preact render cannot
silently emit nodes. Node identity is positional within an **Identity group**
(`(group, position)`), refined by `ui.identityGroup`. A `ui.custom(render)` node
is a leaf — its Preact subtree renders in Preact's own lifecycle, _outside_ this
collection window (see ADR-0007), and reactive state flows through **Signals**
(`api.preact`) rather than redraws.

## API surface (v1)

The exact, machine-checked shape of the `api` object a tool's `init(api)`
receives is **not** kept here as prose — it lives in the hand-authored
contract **`api.d.ts`**, which the runtime's real types are asserted to conform
to. See [ADR-0004](docs/adr/0004-api-contract-as-dts.md). The sections below
describe the _behaviour_ behind that surface; the contract file is the source
of truth for its _shape_.

> Note: earlier revisions of this section listed many primitives
> (`column`, `spacer`, `heading`, `code`, `checkbox`, `select`, `slider`,
> `image`, `menu*`, `draggable`, `dropArea`, `shortcuts`, `dialog`) that were
> never implemented. Treat `api.d.ts` as authoritative; PLAN.md tracks what is
> intended but unbuilt.

### Window lifecycle

- A tool has an **implicit main window** that exists for the lifetime of the
  tool instance. The declarator (`onRender`) runs inside this main window's
  scope. The tool does not need to call `ui.window(...)` to create it.
- Sub-windows exist iff the tool's current declarator includes a call to
  `ui.window(id, cb)` (second form: `ui.window(id, title, cb)`). The tool
  controls sub-window existence via its own state (e.g. a `let subOpen = false`
  flag flipped by a button click).
- The runtime remembers each window's position, size, focus, and pop-out state
  across frames, keyed by id.
- A window's **id** is its stable identifier within a tool instance. A
  window's **title** is the display string shown in the title bar, which can
  be overridden at runtime via `ui.window.setTitle(newTitle)` called inside
  the window's callback scope.
- Two `ui.window` calls with the same id in the same declarator is a bug.

### Redraws

A redraw is triggered by:

- Any state change the tool signals via `api.requestUpdate()`.
- A callback firing (button click, drop, etc.).
- A `api.tick` callback firing.

The runtime re-invokes `api.onRender`, which re-declares the UI. The
runtime diffs the new tree against the previous frame's tree and patches
the DOM.

### Animation

`api.tick(cb)` registers a per-frame callback (rAF); `api.tick(rateHz, cb)`
registers a fixed-rate callback. After each tick fires, the runtime
triggers a redraw. The runtime runs the animation loop **only while at least
one tool has an active tick subscriber** — an idle toolbox does no per-frame
work (no ticks → no redraws).
