# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

K-Menu is a command palette for Freelens (Cmd+K by default): it searches the
resources of the current cluster, navigates to them, opens pod logs and deletes
resources, and switches clusters from the catalog.

It targets **Freelens v2** (`engines.freelens: ^2.0.0`). The v2 extension API
is not compatible with v1; the build, TypeScript layout and tests follow
[freelens-example-extension](https://github.com/freelensapp/freelens-example-extension),
the reference template, and its `AGENTS.md`. The normative API documents are
[`api.md`](https://github.com/freelensapp/freelens/blob/main/docs/extensions/api.md)
and the
[migration guide](https://github.com/freelensapp/freelens/blob/main/docs/extensions/migrating-from-v1.md).

## Commands

```bash
pnpm install
pnpm type:check   # one tsc program per runtime: src/main (Node), src/renderer (DOM), tests, tooling
pnpm build        # vite build (renderer) && vite build --mode main  → dist/
pnpm test:unit    # vitest
pnpm lint:check   # biome
pnpm knip:check   # unused files and dependencies
pnpm dev          # watch both entries; install this directory in Freelens to load it
pnpm pack         # tarball for distribution
```

## Architecture

- `src/main/index.ts` — loads the preferences store; nothing else runs in main.
- `src/renderer/index.tsx` — runs in every frame. In the root window it creates
  the `KMenuPalette`; in a cluster frame
  (`<clusterId>.renderer.freelens.app`) it forwards the shortcut to the root
  window and answers its `postMessage` requests (list, delete, navigate, logs),
  because the cluster's stores only exist in that frame.
- `src/renderer/components/k-menu-palette.ts` — the palette, plain DOM (no
  React), mounted on `document.body` of the root window.
- `src/renderer/services/` — the cluster-frame side: resource listing through
  the `Renderer.K8sApi` store singletons, `Navigation.showDetails`, and
  `logTabStore.createPodTab`. Much of it goes through `as any`, so the type
  check does not cover it; check renames against the v2 declaration by hand.
- `src/renderer/shortcut.ts` — the shortcut matcher both frames use.
- `src/common/store/` — the preferences `ExtensionStore`.

## Rules that fail silently

- React, ReactDOM, mobx and mobx-react come from the host
  (`build/vite-plugin-host-modules.mjs`); never bundle a copy.
- mobx 7 needs standard decorators: `@observable accessor x`, and no
  `makeObservable(this)` in a class that uses decorators.
- Freelens v2 unloads and reloads extensions without a restart. Every window
  or document listener is tied to an `AbortController` that `onDeactivate` /
  `KMenuPalette.destroy()` aborts, and singletons are reset there.
- The renderer must stay one file (`dist/renderer.js`): no dynamic `import()`.
- A cluster frame only acts on messages whose `event.source` is its parent.
