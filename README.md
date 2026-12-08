<p align="center">
  <a href="https://radiusbrowser.com">
    <img src="./packages/brand/src/assets/logos/logomark.png" width="76" height="76" alt="Radius Browser logo" />
  </a>
</p>

<h1 align="center">Radius Browser</h1>

<p align="center">The open-source macOS browser built for coding agents.</p>

<p align="center">
  <a href="https://radiusbrowser.com/download"><strong>Download for macOS</strong></a> &nbsp;&middot;&nbsp;
  <a href="./docs/introduction.mdx">Docs</a> &nbsp;&middot;&nbsp;
  <a href="https://radiusbrowser.com/discord">Discord</a> &nbsp;&middot;&nbsp;
  <a href="https://x.com/radiusbrowser">X</a>
</p>

<p align="center">
  <a href="https://github.com/sandbox-technologies/radius/stargazers"><img src="https://img.shields.io/github/stars/sandbox-technologies/radius?style=flat&logo=github" alt="GitHub stars" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat" alt="MIT License" /></a>
  <a href="./DEVELOPMENT.md"><img src="https://img.shields.io/badge/platform-macOS-black?style=flat&logo=apple" alt="macOS" /></a>
</p>

<!-- Launch TODO: drop hero screenshot or looping GIF at docs/images/readme-hero.webp -->
<p align="center">
  <a href="https://radiusbrowser.com">
    <img src="./docs/images/readme-hero.webp" width="100%" alt="Radius Browser showing a native macOS glass sidebar, split-pane web preview beside a coding agent chat, and an embedded Ghostty terminal" />
  </a>
</p>

Radius pairs Chromium with a native Swift/AppKit macOS shell, an embedded Ghostty terminal, isolated Git worktree workspaces, and first-class support for the coding agents you already pay for — so your browser, terminals, diffs, and agents live in one fast window.

## Why Radius

- **Bring your own subscriptions.** Radius does not proxy or mark up tokens. Connect the **Claude Code**, **Codex**, **Cursor**, or **Pi** accounts and API keys you already use.
- **Native macOS speed.** Tabs, spaces, sidebar drag-and-drop, split panes, omnibox, and settings are built with native Swift & AppKit modules over Chromium — not sluggish web-rendered chrome.
- **Agents that can actually see and drive your app.** Split a live `localhost` preview beside your coding agent so it can inspect the DOM, click through flows, check console/network errors, and verify its own changes.
- **Built-in Git worktrees & diff viewer.** Keep parallel agent sessions isolated in dedicated Git worktrees and review changes inline without switching apps.
- **Embedded Ghostty terminal.** Fast, GPU-friendly terminal panes right next to your browser tabs and agent threads.
- **Programmable from the shell.** Control live windows, spaces, tabs, splits, and chats from scripts or external agents with [`radius` CLI](./packages/radius-cli).
- **Local-first & open source.** Runs completely locally with zero account required; hosted cloud features, crash reporting, and analytics are off by default in open-source builds.

## Features

<table>
<tr>
<td width="46%" valign="middle">

### Native macOS tabs, spaces &amp; splits

Vertical tabs, workspaces, and instant side-by-side splits backed by a native Swift/AppKit shell. Put your docs, PRs, preview app, chat, and terminal in one layout.

</td>
<td width="54%">
<!-- Launch TODO: add docs/images/readme-splits.webp -->
<img src="./docs/images/readme-splits.webp" alt="Radius Browser native macOS sidebar, spaces, and side-by-side splits" width="100%" />
</td>
</tr>
<tr>
<td width="46%" valign="middle">

### Multi-agent workspaces &amp; Git worktrees

Run Claude Code, Codex, Cursor, or Pi directly inside project tab groups with isolated Git worktrees and a fast virtualized diff viewer.

</td>
<td width="54%">
<!-- Launch TODO: add docs/images/readme-worktrees.webp -->
<img src="./docs/images/readme-worktrees.webp" alt="Radius Browser project group with coding agent thread and inline diff viewer" width="100%" />
</td>
</tr>
<tr>
<td width="46%" valign="middle">

### In-browser agent automation

Give your coding agent live access to the page right next to it — click, type, inspect layout and console output, and verify UI fixes end to end.

</td>
<td width="54%">
<!-- Launch TODO: add docs/images/readme-browser-agent.webp -->
<img src="./docs/images/readme-browser-agent.webp" alt="Coding agent inspecting and interacting with a live web page in a split pane" width="100%" />
</td>
</tr>
<tr>
<td width="46%" valign="middle">

### Ghostty terminal &amp; <code>radius</code> CLI

Open native Ghostty-powered terminals alongside any tab, or drive Radius windows, tabs, and agent runs directly from your shell with <code>radius</code>.

</td>
<td width="54%">
<!-- Launch TODO: add docs/images/readme-terminal-cli.webp -->
<img src="./docs/images/readme-terminal-cli.webp" alt="Embedded Ghostty terminal and radius CLI driving a live split pane" width="100%" />
</td>
</tr>
</table>

## Install

### Desktop App (macOS)

[Download Radius Browser](https://radiusbrowser.com/download) for Apple Silicon or Intel macOS.

### Command Line (`radius`)

```bash
npm install -g @sandbox-technologies/radius-cli
# or run without installing:
npx @sandbox-technologies/radius-cli --help
```

See the [CLI documentation](./docs/introduction.mdx) for driving windows, groups, tabs, splits, and chat sessions from the terminal.

## Build from Source

Prerequisites: **macOS** (Apple Silicon recommended), **Xcode Command Line Tools** (`xcode-select --install`), **Node.js 22+**, and **pnpm 10.24+**.

```bash
git clone https://github.com/sandbox-technologies/radius.git
cd radius
pnpm install
pnpm dev
```

No `.env` file, backend server, or sign-in is required. Hosted services (account sync, cloud agents, crash reporting, analytics) default to **off** in local builds.

> **Note on the Chromium/Electron fork:** Radius runs on a custom Electron/Chromium fork (`@sandbox-technologies/electron`) that exposes native macOS viewport and shell hooks. Prebuilt binaries install automatically during `pnpm install`; we are preparing the Electron fork repository as a separate open-source release next.

For packaging an unsigned local `.dmg`, running tests, and working on native macOS addons, see [DEVELOPMENT.md](./DEVELOPMENT.md).

## Architecture

```text
radius/
├── radius/                      Electron + React + Vite desktop app
│   ├── src/main/                Main process (tabs, agent runtimes, browser harness, CLI server)
│   ├── src/renderer/            Renderer UI (chat, diff viewer, terminal, internal pages)
│   └── native/                  macOS Objective-C++ & Swift native UI addons (AppKit, Metal)
├── packages/
│   ├── chat-core/               Provider-agnostic canonical chat/turn state machine
│   ├── chat-ui/                 Shared transcript, composer, and tool-row UI
│   ├── chat-agents/             Agent protocol helpers
│   ├── ghostty-terminal/        Ghostty WASM terminal engine
│   ├── radius-cli/              @sandbox-technologies/radius-cli package
│   ├── profile-extractor/       Chrome / Arc / Dia / Firefox browser profile importer
│   ├── contracts/               Shared IPC and runtime schemas
│   └── brand/, ui/, ...         Design tokens, icons, logger, observability helpers
└── docs/                        CLI & project-settings documentation
```

## Contributing

We welcome focused bug fixes and small improvements. Because our core team is small and bottlenecked on review bandwidth, please propose new features in **GitHub Discussions** before opening a PR.

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening an issue or pull request.
- Check [DEVELOPMENT.md](./DEVELOPMENT.md) and [AGENTS.md](./AGENTS.md) for local build, lint, and test commands.
- See [TELEMETRY.md](./TELEMETRY.md) for what official releases collect across Sentry, PostHog, and opt-in chat evaluation (all off by default in source builds).
- Report security issues privately via [SECURITY.md](./SECURITY.md).

## Community

- **[Star this repo](https://github.com/sandbox-technologies/radius)** to follow along — we ship daily.
- **[Discord](https://radiusbrowser.com/discord)** — chat with the team and other Radius users.
- **[X (@radiusbrowser)](https://x.com/radiusbrowser)** — demos, releases, and engineering notes.
- **[GitHub Discussions](https://github.com/sandbox-technologies/radius/discussions)** — feature ideas and Q&A.

## License &amp; Trademarks

The source code in this repository is licensed under the [MIT License](./LICENSE). Third-party open-source licenses and notices are listed in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) and [`radius/resources/licenses/`](./radius/resources/licenses/).

The MIT License applies **only to the source code** and does not grant rights to the **Radius** / **Radius Browser** name, logos, icons, or official signed builds. See [TRADEMARK.md](./TRADEMARK.md) for details on forks and redistributed builds.
