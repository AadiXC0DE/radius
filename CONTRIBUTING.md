# Contributing to Radius Browser

Thanks for your interest in contributing to Radius Browser!

## How We Review PRs

Radius is built by a small core team. Review bandwidth — not code volume — is our primary bottleneck.

- **Bug fixes are always welcome.** Crashes, regressions, macOS layout glitches, broken shortcuts, browser-importer fixes, and performance bugs with a clear repro are the fastest PRs to get merged.
- **Propose features before coding.** Please open a thread in **GitHub Discussions (Ideas)** before building a new feature, UI redesign, new agent harness, or architecture change. Unsolicited large feature PRs may be closed if they don't fit the roadmap.
- **One focused change per PR.** Keep diffs small, scoped, and easy to verify.

## AI-Assisted Contributions

Radius is built for coding agents, and using agents to write code is completely fine — with two firm rules:

1. **Understand and verify every line you submit.** Do not open drive-by PRs generated blindly from an issue description.
2. **Run the build and tests locally** on macOS and include what you verified in the PR description.

## Local Setup

See [DEVELOPMENT.md](./DEVELOPMENT.md) for prerequisites (Apple Silicon macOS, Xcode Command Line Tools, Node.js 22+, pnpm 10.24+).

```bash
git clone https://github.com/sandbox-technologies/radius.git
cd radius
pnpm install
pnpm dev
```

No `.env` file, backend server, or account sign-in is required to develop locally. Hosted features (sync, cloud agents, crash reporting, analytics) default to **off** in local builds.

## Before Opening a Pull Request

1. Run relevant tests from `radius/`:
   ```bash
   cd radius
   pnpm lint:eslint
   pnpm test:observability
   ```
   Run the specific suite for the subsystem you changed (see `radius/package.json` for `test:*` scripts).
2. Confirm a zero-env production bundle builds cleanly:
   ```bash
   cd radius
   pnpm generate:agent-harness-manifests
   pnpm build:radius-cli
   pnpm exec electron-vite build
   ```
3. Keep macOS native Objective-C++/Swift changes formatted with `pnpm lint:native` (requires `clang-format`).
4. Follow our **80 ms** default duration for short UI interaction animations (see [AGENTS.md](./AGENTS.md)).

## Reporting Bugs & Requesting Features

- **Bugs:** Open a [Bug Report](https://github.com/sandbox-technologies/radius/issues/new?template=bug_report.yml) with macOS version, Radius version, and exact reproduction steps.
- **Feature ideas:** Start a thread in **GitHub Discussions**.
- **Security issues:** Never open a public issue — see [SECURITY.md](./SECURITY.md).
