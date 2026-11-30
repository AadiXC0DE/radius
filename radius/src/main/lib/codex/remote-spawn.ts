import { hostCommand, identityGuard, isCloudVmTarget, remoteScriptLine, type RemoteHost } from '@main/lib/remote-macs/host.ts'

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

/**
 * Guest-side loopback proxy script written into `$CODEX_HOME` on Cloud Macs.
 * Re-reads rotated short-lived proxy tokens from `RADIUS_VM_TOKENS_FILE` on
 * every request so long-running Codex turns (> 15 min) never hit HTTP 401.
 */
export const GUEST_CODEX_EGRESS_PROXY_CJS = `'use strict';
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');

const [readyFile] = process.argv.slice(2);
const localSecret = randomBytes(24).toString('hex');
const localSecretHash = createHash('sha256').update(localSecret, 'utf8').digest();

function authOk(header) {
  if (typeof header !== 'string') return false;
  const m = header.match(/^Bearer\\s+(\\S+)$/i);
  if (!m || !m[1]) return false;
  const provided = createHash('sha256').update(m[1], 'utf8').digest();
  return timingSafeEqual(provided, localSecretHash);
}

function readLatestTokens() {
  const candidates = [
    process.env.RADIUS_VM_TOKENS_FILE && process.env.RADIUS_VM_TOKENS_FILE.trim(),
    '/tmp/radius-vm/session-tokens.json',
    '/run/radius-vm/session-tokens.json',
  ].filter(Boolean);
  for (const file of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (
        typeof parsed.egressBaseUrl === 'string'
        && parsed.egressBaseUrl.startsWith('https://')
        && typeof parsed.proxyToken === 'string'
        && parsed.proxyToken.length > 0
      ) {
        return {
          egressBaseUrl: parsed.egressBaseUrl.replace(/\\/$/, ''),
          proxyToken: parsed.proxyToken,
        };
      }
    } catch {}
  }
  const baseUrl = (process.env.RADIUS_EGRESS_BASE_URL || '').trim().replace(/\\/$/, '');
  const proxyToken = (process.env.RADIUS_EGRESS_PROXY_TOKEN || '').trim();
  if (baseUrl.startsWith('https://') && proxyToken) {
    return { egressBaseUrl: baseUrl, proxyToken };
  }
  return null;
}

const server = http.createServer((req, res) => {
  if (!authOk(req.headers.authorization)) {
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'unauthorized' }));
    return;
  }
  const tokens = readLatestTokens();
  if (!tokens) {
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'egress_tokens_unavailable' }));
    return;
  }
  const upstreamUrl = new URL(tokens.egressBaseUrl + '/codex/backend-api/codex' + (req.url || '/'));
  const headers = { ...req.headers };
  delete headers.host;
  delete headers.connection;
  headers.authorization = 'Bearer ' + tokens.proxyToken;
  const transport = upstreamUrl.protocol === 'https:' ? https : http;
  const upstream = transport.request(upstreamUrl, { method: req.method, headers }, (upRes) => {
    upRes.on('error', () => {
      if (!res.destroyed) res.destroy();
    });
    res.writeHead(upRes.statusCode || 502, upRes.headers);
    upRes.pipe(res);
  });
  const abortUpstream = () => {
    if (!upstream.destroyed) upstream.destroy();
  };
  req.on('aborted', abortUpstream);
  req.on('error', abortUpstream);
  res.on('error', abortUpstream);
  res.on('close', () => {
    if (!res.writableEnded) abortUpstream();
  });
  upstream.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json' });
    }
    if (!res.writableEnded && !res.destroyed) {
      res.end(JSON.stringify({ error: 'egress_upstream_error', detail: err.message }));
    }
  });
  req.pipe(upstream);
});

server.listen(0, '127.0.0.1', () => {
  const addr = server.address();
  if (!addr || typeof addr === 'string') process.exit(1);
  const tmp = readyFile + '.tmp';
  fs.writeFileSync(tmp, addr.port + ' ' + localSecret + '\\n', { mode: 0o600 });
  fs.renameSync(tmp, readyFile);
});

const shutdown = () => {
  try { server.close(); } catch {}
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
`

const GUEST_PROXY_B64 = Buffer.from(GUEST_CODEX_EGRESS_PROXY_CJS, 'utf8').toString('base64')

const CLOUD_EGRESS_SETUP = [
  'if [ -z "${RADIUS_VM_TOKENS_FILE:-}" ] && { [ -z "${RADIUS_EGRESS_BASE_URL:-}" ] || [ -z "${RADIUS_EGRESS_PROXY_TOKEN:-}" ]; }; then',
  '  echo "radius-remote-codex: Cloud Mac egress gateway tokens are not available in this VM yet." >&2; exit 78;',
  'fi;',
  'if [ ! -x "$pinned" ]; then',
  '  echo "radius-remote-codex: Radius\'s Codex $version is not installed on this Mac (looked for $pinned)." >&2; exit 127;',
  'fi;',
  'node_bin=$(command -v node || true);',
  '[ -z "$node_bin" ] && [ -x /opt/homebrew/bin/node ] && node_bin=/opt/homebrew/bin/node;',
  '[ -z "$node_bin" ] && [ -x /usr/local/bin/node ] && node_bin=/usr/local/bin/node;',
  'proxy_run_as_node=0;',
  'if [ -z "$node_bin" ] && [ -x /Applications/Radius.app/Contents/MacOS/Radius ]; then node_bin=/Applications/Radius.app/Contents/MacOS/Radius; proxy_run_as_node=1; fi;',
  'if [ -z "$node_bin" ]; then echo "radius-remote-codex: Node runtime unavailable for Cloud Mac egress proxy." >&2; exit 78; fi;',
  'proxy_script="$CODEX_HOME/radius-codex-egress-proxy.cjs";',
  'proxy_tmp="$CODEX_HOME/radius-codex-egress-proxy.$$.tmp";',
  'proxy_ready="$CODEX_HOME/radius-codex-egress-proxy.$$.ready";',
  `umask 077; { printf '%s' '${GUEST_PROXY_B64}' | base64 -d > "$proxy_tmp" 2>/dev/null || printf '%s' '${GUEST_PROXY_B64}' | base64 -D > "$proxy_tmp"; } && mv -f "$proxy_tmp" "$proxy_script";`,
  'rm -f "$proxy_ready";',
  'if [ "$proxy_run_as_node" = "1" ]; then ELECTRON_RUN_AS_NODE=1 "$node_bin" "$proxy_script" "$proxy_ready" </dev/null >/dev/null 2>&1 & else "$node_bin" "$proxy_script" "$proxy_ready" </dev/null >/dev/null 2>&1 & fi;',
  'proxy_pid=$!;',
  'cleanup() { kill "$proxy_pid" 2>/dev/null || true; rm -f "$proxy_ready" "$proxy_tmp"; };',
  'trap cleanup EXIT INT TERM;',
  'waited=0; while [ ! -s "$proxy_ready" ] && [ "$waited" -lt 100 ]; do kill -0 "$proxy_pid" 2>/dev/null || break; sleep 0.05; waited=$((waited + 1)); done;',
  'if [ ! -s "$proxy_ready" ]; then echo "radius-remote-codex: guest egress proxy failed to start." >&2; exit 78; fi;',
  'read -r proxy_port proxy_secret < "$proxy_ready"; rm -f "$proxy_ready";',
  'RADIUS_CODEX_EGRESS_TOKEN="$proxy_secret"; export RADIUS_CODEX_EGRESS_TOKEN;',
  `echo ${CODEX_REMOTE_READY_MARKER} >&2;`,
  '"$pinned" "$@" -c \'model_provider="radius-cloud"\' -c "model_providers.radius-cloud={name=\\"Radius Cloud\\",base_url=\\"http://127.0.0.1:${proxy_port}\\",env_key=\\"RADIUS_CODEX_EGRESS_TOKEN\\",wire_api=\\"responses\\"}"',
].join(' ')

const CLOUD_LAUNCHER = [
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
  CLOUD_EGRESS_SETUP,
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
  const isCloudMac = Boolean(remote.host.cloudVmId || isCloudVmTarget(remote.host.target))
  const launcher = isCloudMac ? CLOUD_LAUNCHER : LAUNCHER
  const script = remote.host.machineId ? `${identityGuard(remote.host.machineId)} ${launcher}` : launcher
  return hostCommand(remote.host, remoteScriptLine(script, 'radius-remote-codex', [
    remote.cwd, remote.pinned.version, remote.pinned.executable.arm64, remote.pinned.executable.x64, ...args,
  ]))
}
