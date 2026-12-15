# Windows release lane

Status: unsigned packaging config only. Nothing here has run on Windows yet.

## What this repository has

- `electron-builder.yml` `win` + `nsis`: per-user one-click NSIS installer,
  x64, `Radius-Setup-<version>-x64.exe`, differential `.blockmap`, `latest.yml`
  for the existing generic feed. The icon is generated from `radius-prod.png`.
- `pnpm build:win:unsigned`: run on a Windows x64 host with Git Bash.
- `stage:amika-runtime` skips platforms Amika does not publish for.
- The onnxruntime Windows binding and `@img/sharp-win32-x64` are packaged for
  Windows only; macOS output is unchanged.

On Windows the app runs the React compatibility shell (`native-browser-shell-mode.ts`
returns `unsupported-platform`), and every `native/macos-*` addon loads as `null`.

## Blockers before the first unsigned build

1. **No Windows Electron fork.** The mirror has only darwin zips for
   `45.7.0-sandbox.*`; `ensure-electron.cjs` fails on win32. Release Kit's
   Electron publish list requires only the darwin zips. The app needs the fork
   (`session.contentViewPages`, `<contentview>`, `browserTabSession*`) on its
   startup path; stock Electron stops before creating a window.
2. **Release Kit has no Windows target.** No Windows runner label, steps run
   under bash, `updateContract` accepts only `macos`, required artifacts and
   promotion checks are darwin-only, and the website upload plan hard-codes
   `darwin`. `.release-kit/config.yml` is therefore unchanged: adding `win32`
   to the matrix today would fail every candidate build.
3. **macOS-only post-build scripts** in the release job: `verify-packaged-runtime`,
   `verify-packaged-icons`, `upload-sentry-debug-files` and
   `download-electron-debug-files` expect `.app` bundles and dSYMs. Windows needs
   PE/PDB equivalents.
4. **CLI launcher.** `resources/radius-cli/bin/radius-app` is a POSIX shell
   script that runs `Contents/MacOS/Radius`; Windows needs a `.cmd` launcher.
5. **node-pty** is not rebuilt against Electron on Windows (the native rebuild
   exits early off macOS), so the terminal depends on its prebuilt binary.

## Signing integration (after the Cloud HSM key and the certificate exist)

Key and certificate:

- Cloud KMS key with protection level `HSM`, purpose `ASYMMETRIC_SIGN`, RSA
  3072 or 4096 with PKCS#1 v1.5 SHA-256, in a dedicated signing project.
- Attestation bundle and CSR for Sectigo from that key version, then the issued
  certificate plus its intermediate chain stored as a non-secret file.

Signer host and identity:

- Windows runner with Windows SDK `signtool.exe` and the Google Cloud KMS CNG
  provider.
- One signer service account reached through workload identity federation
  (no key files), with `roles/cloudkms.signerVerifier` on that key only.
- Only protected release lanes get the lease; `preview` stays unsigned like the
  macOS preview lane.

What gets signed (Authenticode, SHA-256, RFC 3161 timestamp from Sectigo):

- `Radius.exe` and every unsigned PE we ship: the fork's DLLs and helpers,
  `.node` addons (onnxruntime, sharp, node-pty, clipboard), bundled agent
  binaries that the vendor did not sign, and the CLI launcher.
- The NSIS uninstaller and the installer. The uninstaller is generated inside
  the NSIS build, so signing must run inside electron-builder:
  - an untrusted step builds `--dir`;
  - the trusted phase signs `win-unpacked`;
  - it then runs `electron-builder --prepackaged dist/win-unpacked --win nsis`
    with a `win.signtoolOptions.sign` hook that calls the CNG signer, so the
    uninstaller and installer are signed;
  - `latest.yml` and the blockmap are written after signing, so their hashes
    match.
- Verify afterwards with `signtool verify /pa /all` on every PE, and fail the job
  on any unsigned file.

Update channel:

- Add `win.publisherName` with the certificate's exact subject CN in the first
  signed release, not before. electron-updater rejects updates whose signer does
  not match it.

Release Kit changes:

- Add `updateContract.windows`, a Windows trust gate (Authenticode verify), a
  credential lease that is not tied to darwin, and required artifacts `*.exe`,
  `*.exe.blockmap` and `latest.yml` in the publish and promotion checks.
- Fix the manifest fallback that names a non-darwin manifest `latest-mac.yml`.
