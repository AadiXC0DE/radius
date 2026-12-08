# Contributing to Radius Browser

Thanks for contributing to Radius Browser!

## Finding Something to Work On

If you're looking for a place to start, browse open issues by label:

- **[`good first issue`](https://github.com/sandbox-technologies/radius/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)** — scoped, self-contained tasks suited for a first PR.
- **[`help wanted`](https://github.com/sandbox-technologies/radius/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22)** — well-defined bugs and improvements ready to pick up.
- **[`bug`](https://github.com/sandbox-technologies/radius/issues?q=is%3Aissue+is%3Aopen+label%3Abug)** — confirmed bugs with reproduction steps.

Before starting on an issue, leave a short comment on the thread so we can assign it and avoid duplicate work.

## Pull Requests

- **Bug fixes are always welcome.** Crashes, regressions, macOS layout issues, broken shortcuts, browser-importer fixes, and performance improvements with a clear repro are the fastest to merge.
- **Discuss new features first.** Open a thread in **GitHub Discussions** before starting a large feature, UI redesign, or new agent harness.
- **Keep changes focused.** One clear fix or improvement per pull request makes review much faster.

## AI-Assisted Pull Requests

Using coding agents is welcome, as long as you:

1. Review and understand every change you submit.
2. Run the build and relevant tests locally on macOS and note what you verified in the PR description.

## Local Setup

See [DEVELOPMENT.md](./DEVELOPMENT.md) for prerequisites (macOS, Xcode Command Line Tools, Node.js 22+, pnpm 10.24+).

```bash
git clone https://github.com/sandbox-technologies/radius.git
cd radius
pnpm install
pnpm dev
```

## Before Opening a PR

1. Run lint and the tests covering the area you changed:
   ```bash
   cd radius
   pnpm lint:eslint
   pnpm test
   ```
2. Verify the app bundles cleanly:
   ```bash
   cd radius
   pnpm build:app
   ```
3. If you touched Objective-C++ or Swift files under `radius/native/`, run `pnpm lint:native` (requires `clang-format`).

## Issues & Security

- **Bug reports:** Open a [Bug Report](https://github.com/sandbox-technologies/radius/issues/new?template=bug_report.yml) with your macOS version, Radius version, and reproduction steps.
- **Feature ideas:** Start a thread in **GitHub Discussions**.
- **Security vulnerabilities:** Report privately per [SECURITY.md](./SECURITY.md).
