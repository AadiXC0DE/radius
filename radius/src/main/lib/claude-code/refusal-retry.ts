import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

// The SDK resolves its native home from the process environment. Isolate the
// offline session operation rather than changing the app's global environment
// while other Claude accounts/sessions are running.
const FORK_BEFORE_PROMPT = String.raw`
const { importSessionToStore, InMemorySessionStore, getSessionMessages, forkSession } = await import(process.argv[1]);
const { sessionId, promptUuid, cwd } = JSON.parse(process.argv[2]);
const store = new InMemorySessionStore();
const entries = [];
const append = store.append.bind(store);
store.append = async (key, batch) => { entries.push(...batch); await append(key, batch); };
await importSessionToStore(sessionId, store, { dir: cwd, includeSubagents: false });
const messages = await getSessionMessages(sessionId, { dir: cwd, sessionStore: store });
const index = messages.findIndex(message => message.uuid === promptUuid && message.type === 'user');
if (index < 0) throw new Error('The refused prompt is no longer in this Claude session.');
const prompt = entries.findLast(entry => entry.uuid === promptUuid);
if (!prompt || !Object.hasOwn(prompt, 'parentUuid')) throw new Error('Claude did not provide a safe rewind point.');
// Use the actual chain parent, including tool carriers and structured-output
// attachments which are omitted from the visible-message API.
if (prompt.parentUuid === null) {
  process.stdout.write(JSON.stringify({ sessionId: null }));
} else {
  if (typeof prompt.parentUuid !== 'string' || !entries.some(entry => entry.uuid === prompt.parentUuid)) {
    throw new Error('The previous Claude transcript entry is unavailable.');
  }
  const result = await forkSession(sessionId, { dir: cwd, upToMessageId: prompt.parentUuid });
  // Compare conversational messages. The SDK's visible-history API omits a
  // trailing system hook summary from a fork even though the raw chain keeps it.
  const forkedMessages = await getSessionMessages(result.sessionId, { dir: cwd });
  const retained = messages.slice(0, index);
  if (forkedMessages.length !== retained.length) {
    throw new Error('Claude could not verify the retained conversation in the retry branch.');
  }
  const uuidMap = {};
  for (let i = 0; i < retained.length; i++) {
    if (retained[i].type !== forkedMessages[i]?.type || JSON.stringify(retained[i].message) !== JSON.stringify(forkedMessages[i]?.message)) {
      throw new Error('Claude could not verify the retained conversation in the retry branch.');
    }
    uuidMap[retained[i].uuid] = forkedMessages[i].uuid;
  }
  process.stdout.write(JSON.stringify({ ...result, uuidMap }));
}
`

export async function forkClaudeSessionBeforePrompt(input: {
  sessionId: string
  promptUuid: string
  cwd: string
  homePath: string
}): Promise<{ sessionId: string | null; uuidMap?: Record<string, string> }> {
  const sdkUrl = pathToFileURL(createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk')).href
  const { stdout } = await execFileAsync(process.execPath, [
    '--input-type=module', '-e', FORK_BEFORE_PROMPT, sdkUrl,
    JSON.stringify({ sessionId: input.sessionId, promptUuid: input.promptUuid, cwd: input.cwd }),
  ], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', CLAUDE_CONFIG_DIR: input.homePath },
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
  }).catch((error: unknown) => {
    const stderr = error && typeof error === 'object' && 'stderr' in error ? String(error.stderr) : ''
    const message = stderr.match(/^Error: (.+)$/m)?.[1]
    throw new Error(message ?? 'Claude could not prepare the retry. The original conversation was kept.')
  })
  const result = JSON.parse(stdout) as { sessionId?: unknown; uuidMap?: Record<string, string> }
  if (result.sessionId !== null && typeof result.sessionId !== 'string') throw new Error('Invalid Claude rewind response.')
  return { sessionId: result.sessionId, ...(result.uuidMap ? { uuidMap: result.uuidMap } : {}) }
}
