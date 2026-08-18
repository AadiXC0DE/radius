/**
 * Radius-UI affordances this renderer can drive for harness slash commands.
 *
 * A harness may declare a command as `handling: { kind: 'radius-ui', affordance }`
 * when selecting it must open a dedicated Radius surface instead of sending
 * `/name` as message text. The `/` popup only lists such a command when its
 * affordance id appears here (see `composerVisibleSlashCommands`) — a renderer
 * that doesn't know the affordance hides the command rather than mis-handling
 * it as raw text.
 *
 * Registering a new affordance means: add its id here AND branch on it in the
 * suggestion `command()` handler (browser-shell-skill-suggestion.tsx) so
 * selection actually drives the surface.
 */
export const SUPPORTED_SLASH_COMMAND_AFFORDANCES: ReadonlySet<string> = new Set<string>([])
