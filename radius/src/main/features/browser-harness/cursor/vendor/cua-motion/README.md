# Cua live cursor

Motion modules copied unchanged from eval-893's MIT-licensed Cua vendor at the
commit in UPSTREAM.json. Live presentation uses the same `dc-comet-swoop` plan.
The adapter preserves Cua's native Fitts timing, curved path, easing, and
arrival/heading settle. Continuous pointer travel is deliberately not retimed
to the shared 80 ms duration for discrete UI feedback: that compressed the
visible travel to about 20 ms and made it look like a jump. Browser actions wait
for native arrival, with a bounded fallback when presentation is unavailable.
Interrupted moves start at the current
position and ease their heading from the current orientation using the shared
80 ms interaction token. Native playback retains its clock across label/theme
updates. Held input is sampled along the requested path using Cua timing and
easing; the native cursor tracks those same dispatched positions. Slow dispatch
stretches the timeline without skipping spatial samples. Reduced Motion disables
travel, held-input pacing, and effects.

`macos-browser-harness-cursor/src/cursor_overlay.inc.mm` draws the upstream
`cua.default` CURSOR_PATH at a 22-point size in a click-through AppKit view.
It uses the owning window's composited sent-message bubble tint for the cursor,
glow, trail, and action tag, with the sent-message text color and regular system
font at 11 pt. This is
a native renderer of the Cua artwork, not the replay Canvas renderer. The
overlay stays out of the page DOM, accessibility tree, and page screenshots.

Keep the MIT license and upstream provenance when updating these modules.
