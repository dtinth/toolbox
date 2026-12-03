# 0011: "Send to" is driven by a static `accepts` list in the manifest, and delivers to the first editable file box

A **File input** that holds a file offers "Send to <tool>" and "Open in new
<tool>" in its `…` menu. Which tools are offered comes from an optional
`accepts: string[]` on the tool's **Manifest** entry: MIME patterns (`*/*`,
`image/*`, or an exact type). A file with an empty type counts as
`application/octet-stream`. Sending hands the File to the target's **first
editable `ui.file` box in its main window**, through the box's own intake
(`resolve`), exactly as a drop would. So the tool's `onFile` runs and the tool
cannot tell the difference.

## Why

- **No tool code.** A tool opts in with one line in the manifest. There is no
  new tool-side API, and no tool needs to be changed to be a target.
- **Static, so unloaded tools can be listed.** Tool modules load on demand. A
  runtime registration call would only exist after a tool had loaded, so "Open
  in new <tool>" could not list it. The manifest is read at start-up.
- **One intake path.** Delivering through `resolve` reuses everything a drop
  does (including the quick pick for several files and the tool's own state
  handling). Nothing new can drift from it.
- **The renderer stays ignorant.** The file node gets a host-provided
  `sendTargets(file)`, like `notify`. The runtime builds the running-instance
  targets; the page supplies the manifest and a way to start a tool through
  `runtime.setSendHost`. A locked embed gives no way to start one, so it has no
  "Open in new".

## Trade-offs accepted

- **One target box per tool.** Only the first editable file box gets the file.
  A tool with two inputs cannot say which one a send should fill. Add a
  tool-side hook (and an ADR) if that is needed.
- **`accepts` can drift from the code.** A tool that drops its file box, or
  reorders its boxes, keeps a stale `accepts` until someone edits the manifest.
  A target with no editable box shows an error toast, so it never fails silently.
- **Two copies of the manifest.** `public/tools.json` and `tools/index.json`
  must match; a test checks it.
- **A popped-out target cannot be forced to the front.** The page asks the popup
  to take focus, which browsers may ignore, and says where the file went.
