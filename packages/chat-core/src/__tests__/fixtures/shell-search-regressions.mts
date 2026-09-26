// Reduced, non-private versions of the September 4 worker-hang inputs.
// The old regex can partition the whitespace exponentially after matching
// `ack` inside `callback`/`fallback`, or even after a real search executable.
// These are input strings only: tests must never execute these commands.
export const shellSearchRegressions = [
  {
    name: 'callback inside an embedded Python string',
    command: `python3 -c "callback = 'needle'"`,
    query: '',
    kind: 'command',
  },
  {
    name: 'callback inside an apply_patch heredoc',
    command: `apply_patch <<'PATCH'\n*** Begin Patch\n*** Update File: example.ts\n@@\n+// callback ${' '.repeat(64)}\n*** End Patch\nPATCH`,
    query: '',
    kind: 'command',
  },
  {
    name: 'fallback inside an embedded script',
    command: `python3 - <<'PY'\n# fallback ${' '.repeat(64)}\npass\nPY`,
    query: '',
    kind: 'command',
  },
  {
    name: 'ag suffix inside a tag identifier',
    command: `python3 - <<'PY'\n# tag ${' '.repeat(64)}\npass\nPY`,
    query: '',
    kind: 'command',
  },
  {
    name: 'real search with whitespace and no quoted query',
    command: `rg needle${' '.repeat(64)}src`,
    query: 'needle',
    kind: 'search',
  },
  {
    name: 'grep pipeline followed by quoted multiline Python',
    command: `grep -E "needle" /tmp/example.log | python3 -c "\nimport sys\nfor line in sys.stdin:\n${' '.repeat(64)}print(line)\n"`,
    query: 'needle',
    kind: 'search',
  },
] as const
