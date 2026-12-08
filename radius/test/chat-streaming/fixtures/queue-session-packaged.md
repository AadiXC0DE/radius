# Packaged queue/session acceptance

This fixture exercises the genuine packaged renderer transport, streaming
session service, host-owned queue, internal chat page and composer. It substitutes
only the external runtime IPC boundary for its unique synthetic conversation.
It does **not** execute a provider/model or reproduce the original user's data.
No DOM, UI component, streaming-service implementation or queue implementation
is replaced.

Run the launcher under the repository virtual-display skill after its ColorSync
hygiene check. Use a disposable copy of the exact app, never a production profile.
The launcher creates an isolated HOME, RADIUS_HOME and userData directory, uses
the supported packaged plaintext local test-account opt-in, disables updates and
telemetry, and never copies credentials or private session data. It creates the
window hidden, verifies the current leased display bounds, and shows it inactive.
The probe verifies containment at each screenshot checkpoint. The owned app exits
before the display lease ends.

```sh
.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run \
  --name 'Radius queue acceptance' --refresh 100 --min-refresh 100 \
  --metadata /tmp/queue-display.json -- \
  node radius/test/chat-streaming/fixtures/launch-queue-session-packaged.mjs \
  /absolute/path/Radius.app /absolute/new/output-directory before
```

The default scenario injects one rejection of a sequence-gap journal replay.
`RADIUS_QUEUE_SCENARIO=fast` instead completes the first turn before the continue
acknowledgement, with no injected error. Use `after` for the fixed candidate.
The `before` assertion pins `0.1.101-nightly.70` and ASAR SHA-256
`acc2ba67de5993e0cda3851086ee3960ed4f184292641f98d4ba4a1541128705`.
The small minified export bindings in the probe also target this exact package.

Both scenarios start a session and enqueue a follow-up through the production
services. Before the fix, the completed first turn leaves streaming true, Stop
visible, and one queued message. After the fix, exactly one follow-up starts,
its completion is rendered, the queue empties, and Send returns. The error case
also asserts no unhandled rejections after the fix. A transient periodic poll
failure is intentionally not fatal; focused unit tests cover that distinction.

Outputs include `result.json`, three page screenshots with geometry receipts,
and a 25-second full-isolated-display `lifecycle.mov`. Review sampled frames and
validate actual duration/dimensions before publishing; no capture-success claim
should be inferred from the recorder exiting alone. Recordings are silent and
contain only synthetic data. The model label is the clean fixture's default,
not evidence of a live model request.

The fast-completion baseline also visibly shows “Taking longer than usual”.
The original report's “Unknown active chat turn” is a steer rejection consistent
with this stale session state; these tests do not establish which race or error
triggered the original user's incident.
