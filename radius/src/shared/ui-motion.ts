/** Short UI transitions; mirrors RadiusNativeMotionConfiguration in AppKit. */
export const RADIUS_INTERACTION_DURATION_MS = 80

/** Content reveal, deliberately slower than control feedback: the requested
 * Invisible Ink effect needs time for a spatial wave and synchronized text fade. */
export const RADIUS_INVISIBLE_INK_REVEAL_MS = 480

/** Measured from the supplied Messages recording: five seconds from entry to
 * re-cover, followed by a three-second accelerating text/particle crossfade. */
export const RADIUS_INVISIBLE_INK_HOLD_MS = 5000
export const RADIUS_INVISIBLE_INK_CONCEAL_MS = 3000
