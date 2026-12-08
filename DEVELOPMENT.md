# Development Guide

## Prerequisites

- **macOS** (Apple Silicon recommended; Radius uses native AppKit/Swift addons in `radius/native/`)
- **Xcode Command Line Tools** (`xcode-select --install`)
- **Node.js** 22+
- **pnpm** 10.24+ (`corepack enable` or `brew install pnpm`)
- **clang-format** (optional, required for `pnpm lint:native`)

## First Checkout

```bash
git clone https://github.com/sandbox-technologies/radius.git
cd radius
pnpm install
pnpm dev
```

`pnpm dev` builds the workspace CLI, agent manifests, native macOS addons, internal pages, and extensions automatically, then launches Radius in **local-first mode**:

- No `.env` file, backend server, or account sign-in is required.
- Hosted WorkOS auth, device sync, cloud agents, crash reporting (Sentry), and analytics are all **off by default**.
- Sign in directly to any coding agent you already have installed (`claude`, `codex`, `cursor`, or BYOK API keys in Settings).

## Common Commands

Run from the repository root unless noted:

| Task | Command |
| --- | --- |
| Install dependencies | `pnpm install` |
| Start Radius in dev mode | `pnpm dev` |
| Production bundle (zero env) | `cd radius && pnpm generate:agent-harness-manifests && pnpm build:radius-cli && pnpm exec electron-vite build` |
| Unsigned local macOS `.dmg` | `cd radius && pnpm build:mac:unsigned` |
| ESLint | `cd radius && pnpm lint:eslint` |
| Native Obj-C++/Swift lint + build | `cd radius && pnpm lint:native` |
| Unit tests (observability & OSS defaults) | `cd radius && pnpm test:observability && pnpm exec tsx --tsconfig tsconfig.test.json --test test/oss/default-off.test.ts` |
| Full Radius test runner | `cd radius && pnpm test` |
| Docs dev server | `pnpm docs:dev` |

## Native macOS Addons (`radius/native/`)

Radius's native macOS UI modules (native sidebar, omnibox, split viewports, settings window, popovers, dock integration) live under `radius/native/macos-*` and compile via `node-gyp` / SwiftPM:

```bash
cd radius
pnpm build:native:addons
```

See [radius/native/README.md](./radius/native/README.md) for `clang-format`, `clangd` compile flags (`pnpm native:clangd`), and ABI smoke testing.

## Optional Environment Variables

Local development needs zero environment variables. Optional flags for testing or custom deployments:

| Variable | Default | Purpose |
| --- | --- | --- |
| `RADIUS_TELEMETRY_DISABLED` | `1` in CI/tests | Force-disables all outbound telemetry & update checks |
| `RADIUS_ELECTRON_EXEC_PATH` | installed `@sandbox-technologies/electron` | Override the Electron binary path (e.g. a local fork build) |
| `RADIUS_BROWSER_SENTRY_DSN` | `""` (off) | Opt-in Sentry DSN for custom builds |
| `RADIUS_CLOUD_AGENTS_URL` | unset (off) | Opt-in cloud agents control plane URL |

## Repository Layout

```text
radius/
├── radius/              Main desktop app (Electron main, preload, renderer, native macOS addons)
├── packages/
│   ├── brand/           Design tokens, CSS variables, open fonts (DM Sans, DM Mono), logos
│   ├── brand-icons/     Provider & model SVG glyphs
│   ├── chat-core/       Canonical agent event stream & turn state machine
│   ├── chat-ui/         Shared transcript, composer, and tool rendering components
│   ├── chat-agents/     Agent runtime helpers
│   ├── contracts/       Shared IPC & domain schemas
│   ├── ghostty-terminal/ Ghostty WASM terminal integration
│   ├── logger/          Structured logger
│   ├── observability/   Event/breadcrumb sanitization helpers
│   ├── profile-extractor/ Browser profile & bookmark/history/password readers
│   ├── radius-cli/      CLI binary & automation protocol
│   └── ui/              Shared React primitives
├── docs/                Mintlify CLI & project settings docs
└── patches/             pnpm dependency patches
```
