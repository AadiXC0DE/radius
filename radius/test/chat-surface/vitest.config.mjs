import { fileURLToPath, URL } from 'node:url'
import { buildRadiusViteAliases, RADIUS_VITE_DEDUPE, RADIUS_VITE_RESOLVE_EXTENSIONS } from '../../build/radius-vite-aliases.ts'
const root = fileURLToPath(new URL('../../../', import.meta.url))
export default {
  root,
  // Exercise the same shared renderers and UI adapters as the Radius build.
  resolve: {
    alias: buildRadiusViteAliases({
      rootDir: `${root}/radius`, packagesDir: `${root}/packages`,
      stubsDir: `${root}/radius/src/renderer/shared/inspector-stubs`,
      prependAliases: [
        // The hook needs only QuestionPrompt; avoid loading unrelated optional tools.
        { find: '@inspector/chat-ui/tools', replacement: `${root}/packages/chat-ui/src/tools/QuestionPrompt.tsx` },
        { find: 'react-dom', replacement: `${root}/radius/node_modules/react-dom` },
        { find: 'react', replacement: `${root}/radius/node_modules/react` },
      ],
    }),
    dedupe: [...RADIUS_VITE_DEDUPE],
    extensions: [...RADIUS_VITE_RESOLVE_EXTENSIONS],
  },
  test: { include: [
    'radius/test/chat-surface/codex-model-dropdown.test.tsx',
    'radius/test/chat-surface/model-catalog-delivery.test.tsx',
    'radius/test/chat-surface/agent-auth-model-availability.test.tsx',
    'packages/chat-ui/src/composer/__tests__/ModelSelector.test.tsx',
    'packages/chat-ui/src/tools/__tests__/codex-command-output.test.tsx',
    'radius/test/chat-surface/async-question-flow.test.tsx',
    'radius/test/chat-surface/question-steer-race.test.tsx',
    'packages/chat-ui/src/tools/__tests__/QuestionPrompt.test.tsx',
    'packages/chat-ui/src/shells/__tests__/ChatScrollableTranscript.actions.test.tsx',
    'packages/chat-core/src/__tests__/chat-turn-render-manifest.test.ts',
    'packages/chat-core/src/__tests__/canonical-radius-events.test.ts',
    'packages/chat-ui/src/shells/__tests__/chatTurnDeterministicLayout.test.ts',
  ] },
}
