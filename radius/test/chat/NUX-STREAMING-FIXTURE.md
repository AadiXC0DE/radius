# NUX chat streaming fixture

From `radius/`, run `pnpm dev:nux-chat-streaming` on macOS.

This opens only the chat pane, using `RadiusSettingsNuxChatView`, the production
bundled React transcript/markdown/composer, and `RadiusNuxTutorialFrame(6, …)`.
No full onboarding, sign-in, import, live conversation, agent, or network is needed.
The passive chat cannot accept input; the fixture controls live outside it.

- Replay resets the work → answer sequence.
- Pause/Play and the scrubber stop or seek the actual NUX playback clock.
- Speed cycles through normal, half, and double the NUX base speed.
- Theme and width switch light/dark and 360/520-point panes.
- Reduced motion shows the completed answer immediately.

For automated WebKit geometry/visibility checks, from the repository root:

```sh
.agents/skills/macos-virtual-display-lab/scripts/.build/colorsync-display-gc
.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run \
  --name 'Radius NUX Streaming' --refresh 100 --min-refresh 100 -- \
  bash radius/scripts/dev-nux-chat-streaming.sh --test /tmp/nux-chat-streaming
```

Follow the display skill's cleanup guidance if the dry run reports more than
about 20 stale entries. The automated mode refuses to run without a display
lease. It writes window-only streaming/completed screenshots and `results.json`
with text-update counts, maximum character jumps, and layout/visibility metrics.
These are DOM/layout samples, not a measurement of compositor frame rate.

Coverage includes incremental text, token fades, stable answer position, narrow
and wide layouts, both themes, pause, replay, Reduced Motion, and mounted
transcript/composer identity. Crucially, it checks the text's ancestor visibility:
finding a string in `textContent` alone does not establish that users can see it.

Keep the answer's `phase: 'final_answer'` separate from `isFinal`. Real app
`message.delta` events already supply that phase while text is still streaming.
An untagged live answer is work activity and can be hidden in the collapsed
"Worked" drawer. Do not bypass the shared renderer to fix fixture data.

The runner compiles a temporary native host and builds a fresh self-contained
chat resource bundle, then removes both when the fixture closes. If Node headers
are not installed in the usual Node/Homebrew location, set `RADIUS_NODE_HEADERS`.
