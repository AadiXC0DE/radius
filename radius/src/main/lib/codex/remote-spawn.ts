import { hostCommand, identityGuard, remoteScriptLine, type RemoteHost } from '@main/lib/remote-macs/host.ts'

/**
 * Run the Codex app-server on another Mac while this Radius keeps the chat.
 * Radius talks to it over stdin and stdout only, so streaming, approvals and
 * the tools Radius answers itself keep working here; file and shell work
 * happens where the process runs.
 *
 * The other Mac runs the Codex this Radius pins, from Radius's runtime folder
 * there, with a Codex home of Radius's own: the person's `~/.codex` on that
 * Mac is not read or written, and no sign-in is kept there (see remote-auth).
 */
export interface CodexRemoteSpawn {
  host: RemoteHost
  /** Working directory on the other Mac. */
  cwd: string
  /** The pinned runtime, and where its executable is inside an install for each kind of Mac. */
  pinned: { version: string; executable: { arm64: string; x64: string } }
}

/**
 * What the launcher prints on stderr once it is running on the Mac that was
 * added and is about to start Codex. Nothing is written to its stdin before
 * this, so a different Mac at the same address is sent no message and no
 * sign-in.
 */
export const CODEX_REMOTE_READY_MARKER = 'radius-remote-ready'

/** Codex's home on another Mac, under that Mac's home folder. */
export const CODEX_REMOTE_HOME = '.radius/remote-codex/home'

const LAUNCHER = [
  'cwd=$1; version=$2; relative_arm=$3; relative_intel=$4; shift 4;',
  'case "$(uname -m)" in',
  '  arm64) arch=arm64; relative=$relative_arm ;;',
  '  x86_64) arch=x64; relative=$relative_intel ;;',
  '  *) echo "radius-remote-codex: this is not a Mac Radius supports: $(uname -m)" >&2; exit 64 ;;',
  'esac;',
  `CODEX_HOME="$HOME/${CODEX_REMOTE_HOME}"; export CODEX_HOME;`,
  'mkdir -p "$CODEX_HOME" && chmod 700 "$CODEX_HOME" || { echo "radius-remote-codex: could not make $CODEX_HOME" >&2; exit 73; };',
  'cd -- "$cwd" || { echo "radius-remote-codex: no such folder on this Mac: $cwd" >&2; exit 78; };',
  'pinned="${RADIUS_AGENT_RUNTIME_ROOT:-$HOME/.radius/agent-runtimes}/codex/$version/darwin-$arch/$relative";',
  // Said last: whatever keeps Codex from starting here is reported before anything is sent.
  `if [ -x "$pinned" ]; then echo ${CODEX_REMOTE_READY_MARKER} >&2; exec "$pinned" "$@"; fi;`,
  'echo "radius-remote-codex: Radius\'s Codex $version is not installed on this Mac (looked for $pinned)." >&2;',
  'exit 127',
].join(' ')

/** Versions and relative paths become part of a path on the other Mac; keep them to plain path characters. */
function assertPinned(pinned: CodexRemoteSpawn['pinned']): void {
  if (!/^[0-9A-Za-z][0-9A-Za-z.+-]*$/u.test(pinned.version)) {
    throw new Error(`"${pinned.version}" is not a runtime version`)
  }
  for (const executable of [pinned.executable.arm64, pinned.executable.x64]) {
    if (executable.split('/').some((segment) => !/^[0-9A-Za-z_][0-9A-Za-z._-]*$/u.test(segment))) {
      throw new Error(`"${executable}" is not a path inside a runtime`)
    }
  }
}

/** The program and arguments that start `codex <args>` on the other Mac. */
export function buildRemoteCodexCommand(
  remote: CodexRemoteSpawn,
  args: readonly string[],
): { program: string; args: string[] } {
  if (!remote.cwd.startsWith('/')) throw new Error(`"${remote.cwd}" is not an absolute path`)
  assertPinned(remote.pinned)
  const script = remote.host.machineId ? `${identityGuard(remote.host.machineId)} ${LAUNCHER}` : LAUNCHER
  return hostCommand(remote.host, remoteScriptLine(script, 'radius-remote-codex', [
    remote.cwd, remote.pinned.version, remote.pinned.executable.arm64, remote.pinned.executable.x64, ...args,
  ]))
}
