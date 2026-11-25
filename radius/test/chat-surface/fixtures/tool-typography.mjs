// Synthetic completed-turn data for the genuine packaged Radius renderer.
// Does not call a provider, execute a command, or authenticate to a service.
export function toolTypographyFixture({
  now = 1795500000000,
  archivePath = '/tmp/radius-tool-typography-fixture/output.txt',
  conversationId = `synthetic-tool-typography-${globalThis.crypto.randomUUID()}`,
} = {}) {
  const turnId = `${conversationId}-turn`
  const runId = `${conversationId}-run`
  const commands = [
    ...['alpha.ts', 'beta.ts', 'gamma.ts'].map(path => ({ command: `cat ${path}`, kind: 'read', path })),
    { command: 'ls src', kind: 'ls' },
    ...Array.from({ length: 15 }, (_, i) => ({ command: `printf 'synthetic check ${i + 1}'`, kind: 'terminal' })),
  ]
  const tools = commands.map(({ command, kind, path }, index) => ({
    kind: 'tool', key: `typography-tool-${index}`, callId: `typography-tool-${index}`, runId,
    status: 'completed', toolName: 'CodexCommandExec', label: `Ran ${command}`,
    tool: { kind, protocol: 'bash', isExploreLike: true, command },
    payload: { args: { command, ...(path ? { path } : {}) }, result: { success: {
      command, stdout: 'Synthetic output; no command was executed.', exitCode: 0,
      ...(path ? { path } : {}),
      ...(index === 18 ? { outputArchive: { path: archivePath, bytes: 171 * 1024 } } : {}),
    } } },
  }))
  let seq = 0
  const event = (kind, payload = {}, parentId) => ({
    protocol: 'radius.agent.event', version: 1, eventId: `${turnId}:${++seq}`,
    conversationId, turnId, runId, source: 'codex', seq, createdAt: now + seq * 1000,
    kind, status: kind.endsWith('started') ? 'running' : 'completed', payload,
    ...(parentId ? { parentId } : {}),
  })
  const events = [
    event('turn.started'),
    event('message.completed', { itemId: 'typography-commentary', phase: 'commentary',
      text: 'Synthetic fixture: resolved merge before pushing.', startedAtMs: now }),
    ...tools.flatMap(tool => [
      event('tool.started', { toolId: tool.callId, toolName: tool.toolName, tool: tool.tool,
        label: tool.label, args: tool.payload.args }, tool.callId),
      event('tool.completed', { toolId: tool.callId, toolName: tool.toolName, tool: tool.tool,
        label: tool.label, ...tool.payload }, tool.callId),
    ]),
    event('message.completed', { itemId: 'typography-answer', phase: 'final_answer',
      text: 'TYPOGRAPHY_COMPLETE — synthetic completed-turn replay; no live model or command execution.', startedAtMs: now + 42000 }),
    event('turn.completed'),
  ]
  return { conversationId, turnId, runId, tools, events,
    expectedSummary: 'Explored 3 files, 1 list, ran 15 commands',
    expectedArchive: 'Open saved output (171 KiB)',
  }
}

// Evaluate this function in the real chat page, without changing DOM or CSS.
export function inspectToolTypography() {
  const styles = element => {
    const style = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    return { text: element.textContent, tag: element.tagName, classes: element.className,
      fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight,
      lineHeight: style.lineHeight, letterSpacing: style.letterSpacing, color: style.color,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }
  }
  const collect = selector => [...document.querySelectorAll(selector)].map(styles)
  return {
    url: location.href, dpr: devicePixelRatio, width: innerWidth,
    fontsReady: document.fonts.status, theme: document.documentElement.className,
    body: styles(document.body),
    summary: collect('[data-streaming-style-part="interleaved-header"]'),
    archive: collect('[data-command-output-archive], [data-command-output-archive] button'),
    rows: collect('[data-streaming-style-part="interleaved-command-row"] button'),
    paragraphs: collect('p'),
  }
}
