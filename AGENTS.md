<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->

## Decisions

Some behaviour here looks like a bug but is a choice. The reason is written next to the code as a comment that starts with `Decision:`, and often also in `CONTEXT.md` or `docs/adr/`.

- **Before you change behaviour, look for a `Decision:` comment** on the code and on the tests that cover it. A test whose name states a rule is a guard, not a leftover.
- **If the task needs you to reverse a decision, say so first.** Tell the person which decision it is and why it was made, in your report and in the pull request text. Do not describe the guard test as "the old behaviour".
- **To reverse one in a pull request,** add this line to the pull request text: `Reverses-decision: <which decision, and why it no longer holds>`. CI fails without it when a `Decision:` comment is removed or rewritten (`scripts/decision-guard.mjs`). After you edit the text, run the check again.
- **When you make a choice that someone could later take for a bug,** write a `Decision:` comment at the code that it guards, and one on the test. Put the reason there, not only in a doc. An agent reads the code that it changes; it may not read the docs.

Why: issue #77. Agents told the person about a risk only when they passed the reason on the way to the change, and every agent that changed a guarded behaviour also rewrote the test that guarded it.

## Agent skills

### Issue tracker

Issues live in this repo's GitHub Issues, driven via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage labels, unchanged. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context — `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
