# Codex Runtime Staging

Local dev Codex CLI binaries can be staged here so `pnpm dev` runs the exact
version pinned in `resources/agent-binaries.yaml`.

Expected layout:

```text
resources/codex/
  darwin-arm64/vendor/aarch64-apple-darwin/bin/codex
  darwin-x64/vendor/x86_64-apple-darwin/bin/codex
```

In local development, `radius/src/main/lib/codex/binary.ts` resolves this staged
`resources/codex` tree first (populated via `pnpm stage:codex-runtime` from
`radius/`). In packaged builds, Radius does **not** bundle the Codex binary
inside the `.app`; instead, `ensureCodexAppServerCommand` downloads the pinned
runtime on demand on first use from `resources/agent-binaries.yaml`, verifying
its SHA-512 checksums and Apple Developer Team signature. It intentionally does
not fall back to a user's `codex` on `PATH`.

The staged `darwin-*` directories are intentionally gitignored.
