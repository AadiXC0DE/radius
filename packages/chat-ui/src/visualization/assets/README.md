# Visualization compatibility runtime

`visualize.css`, `visualize.html`, and `calendar.js.txt` are vendored from the
bundled OpenAI visualize skill, version 1.0.50. Radius supplies its own host
bridge and host UI; no files are loaded from the user's plugin cache at runtime.

The compatibility kit's external script tags are replaced by the bundled copies
of Floating UI core 1.7.3, Floating UI DOM 1.7.4 (MIT), and Lucide 1.17.0 (ISC).
Their upstream license notices are retained in the files. These assets are data
for an isolated iframe, not executable modules in the Radius renderer.

Radius adaptations: short interaction transitions use the shared iframe timing
variable `--radius-interaction-duration` (80 ms), and Reduced Motion disables
motion. Keep the wire contract in `@inspector/chat-core/visualization` aligned
when updating the kit.

Plain semantic buttons receive theme-token defaults in the low-priority
`radius-visualization-defaults` cascade layer, including hover, keyboard focus,
and disabled states. Artifact styles and opt-in kit components remain higher
priority; do not add fixture-only CSS to demonstrate the default treatment.

The private theme bridge supplies `--radius-host-background` from the owning
chat surface. It is a fallback for `--background`, not an override of custom
artifact colors, and updates in place across theme changes without reloading
the artifact or losing widget state.
