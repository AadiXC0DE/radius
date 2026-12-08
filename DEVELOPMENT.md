# Development Guide

## Prerequisites

- **macOS** (Apple Silicon recommended)
- **Xcode Command Line Tools** (`xcode-select --install`)
- **Node.js** 22+
- **pnpm** 10.24+ (`corepack enable` or `brew install pnpm`)
- **clang-format** (optional, for `pnpm lint:native`)

## Quickstart

```bash
git clone https://github.com/sandbox-technologies/radius.git
cd radius
pnpm install
pnpm dev
```

`pnpm dev` prepares the workspace CLI, agent manifests, native macOS addons, internal pages, and extensions, then launches Radius. Connect any coding agent you already have installed (`claude`, `codex`, `cursor`) or configure API keys in Settings.

## Commands

| Task | Command |
| --- | --- |
| Install dependencies | `pnpm install` |
| Run in dev mode | `pnpm dev` |
| Build app bundle | `cd radius && pnpm build:app` |
| Package unsigned macOS `.app` / `.dmg` | `cd radius && pnpm build:mac:unsigned` |
| ESLint | `cd radius && pnpm lint:eslint` |
| Native Obj-C++ / Swift lint & build | `cd radius && pnpm lint:native` |
| Rebuild native addons | `cd radius && pnpm build:native:addons` |
| Run unit test suites | `cd radius && pnpm test` |
| Run chat-surface Vitest suite | `cd radius && pnpm test:chat-surface` |
| Docs dev server | `pnpm docs:dev` |

## Native macOS Addons (`radius/native/`)

Native UI modules (sidebar, omnibox, split viewports, settings window, popovers, dock integration) live under `radius/native/macos-*` and compile via `node-gyp` and SwiftPM:

```bash
cd radius
pnpm build:native:addons
```

See [radius/native/README.md](./radius/native/README.md) for `clangd` compile flags (`pnpm native:clangd`) and native testing.

## Environment Variables

| Variable | Purpose |
| --- | --- |
| `RADIUS_TELEMETRY_DISABLED=1` | Disables outbound telemetry and update checks |
| `RADIUS_ELECTRON_EXEC_PATH` | Override the Electron binary path (for example, a local Electron build) |
| `RADIUS_BROWSER_SENTRY_DSN` | Custom Sentry DSN for self-built distributions |
| `RADIUS_CLOUD_AGENTS_URL` | Custom cloud-agents control plane URL |

## Repository Layout

```text
radius/
├── radius/              Desktop app (Electron main, preload, renderer, native macOS addons)
├── packages/
│   ├── brand/           Design tokens, CSS variables, fonts, logos
│   ├── brand-icons/     Provider & model SVG glyphs
│   ├── chat-core/       Agent event stream & turn state machine
│   ├── chat-ui/         Transcript, composer, and tool rendering components
│   ├── chat-agents/     Agent runtime helpers
│   ├── contracts/       Shared IPC & domain schemas
│   ├── ghostty-terminal/ Ghostty WASM terminal engine
│   ├── logger/          Structured logger
│   ├── observability/   Event & breadcrumb sanitization helpers
│   ├── profile-extractor/ Browser profile & bookmark/history/password readers
│   ├── radius-cli/      CLI binary & automation protocol
│   └── ui/              Shared React primitives
├── docs/                Mintlify CLI & project-settings docs
└── patches/             pnpm dependency patches
```
