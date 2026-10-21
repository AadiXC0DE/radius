import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { ToolHostProvider } from '../../../../packages/chat-ui/src/tools/ToolHostContext'
import { SharedAssistantTextView } from '../../../../packages/chat-ui/src/agent-items/SharedAssistantTextView'
import type { VisualizationHost } from '@inspector/chat-core/visualization'

async function api(route: string, body?: unknown) {
  const url = location.protocol === 'chrome-extension:' && route === 'reference' ? './reference.json' : '/api/' + route
  const response = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)
  const value = await response.json()
  if (!response.ok) throw new Error(value.error)
  return value
}

function App() {
  const [text, setText] = React.useState('')
  const [streaming, setStreaming] = React.useState(false)
  const [mounted, setMounted] = React.useState(true)
  const [narrow, setNarrow] = React.useState(false)
  const [actions, setActions] = React.useState<string[]>([])
  const [dark, setDark] = React.useState(false)
  const [writeWaiting, setWriteWaiting] = React.useState(false)
  const [preparedDocumentBytes, setPreparedDocumentBytes] = React.useState(0)
  const writeGate = React.useRef<{ promise: Promise<boolean>; finish: (success: boolean) => void } | null>(null)
  const ref = React.useRef('')
  React.useEffect(() => { void api('reference').then(value => { ref.current = value.marker; setText(value.marker) }) }, [])
  const host = React.useMemo<VisualizationHost>(() => ({
    conversationId: 'visualization-test',
    viewportSelector: '[data-browser-shell-chat-presentation]',
    load: (sourceId, reference) => window.browserShell?.visualizations
      ? window.browserShell.visualizations.load({ conversationId: 'visualization-test', sourceId, path: reference.path }) : api('load'),
    saveWidgetState: async (artifactId, widgetState) => {
      if (writeGate.current) {
        setWriteWaiting(true)
        const success = await writeGate.current.promise
        setWriteWaiting(false)
        if (!success) throw new Error('Test save failed')
      }
      if (window.browserShell?.visualizations) await window.browserShell.visualizations.saveState({ conversationId: 'visualization-test', artifactId, widgetState })
      else await api('state', { artifactId, widgetState })
    },
    saveDesignState: (artifactId, designState) => window.browserShell?.visualizations
      ? window.browserShell.visualizations.saveState({ conversationId: 'visualization-test', artifactId, designState }) : api('state', { artifactId, designState }),
    ...(window.browserShell?.visualizations ? {
      prepareFrame: (artifactId: string, document: string) => {
        setPreparedDocumentBytes(new TextEncoder().encode(document).byteLength)
        return window.browserShell.visualizations.prepareFrame({ conversationId: 'visualization-test', artifactId, document })
      },
      releaseFrame: (url: string) => window.browserShell.visualizations.releaseFrame({ conversationId: 'visualization-test', url }),
    } : {}),
    openExternal: async href => { setActions(old => [...old, 'Opened: ' + href]) },
    sendFollowUp: async prompt => { setActions(old => [...old, 'Sent: ' + prompt]) },
  }), [])
  return <main data-browser-shell-chat-presentation="default" data-prepared-document-bytes={preparedDocumentBytes} style={{ maxWidth: narrow ? 320 : 736, height: 850, overflow: 'auto', margin: '24px auto', font: '14px system-ui', color: dark ? '#ddd' : '#222', background: dark ? '#202020' : '#fff' }}>
    <h1>Visualization verification</h1>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <button onClick={() => setMounted(value => !value)}>{mounted ? 'Unmount' : 'Mount'}</button>
      <button onClick={() => setText(value => value + '\n\nMore streamed text.')}>Append text</button>
      <button onClick={() => { setStreaming(true); setText(ref.current.slice(0, 18)) }}>Partial marker</button>
      <button onClick={() => { setText(ref.current); setStreaming(false) }}>Complete marker</button>
      <button onClick={() => setNarrow(value => !value)}>Toggle narrow</button>
      <button onClick={() => { document.documentElement.classList.toggle('dark', !dark); setDark(!dark) }}>Toggle theme</button>
      <button onClick={() => { let finish!: (success: boolean) => void; const promise = new Promise<boolean>(resolve => { finish = resolve }); writeGate.current = { promise, finish } }}>Pause widget saves</button>
      <button onClick={() => { writeGate.current?.finish(true); writeGate.current = null }}>Release widget saves</button>
      <button onClick={() => { writeGate.current?.finish(false); writeGate.current = null }}>Fail widget saves</button>
      <output data-widget-write-waiting={writeWaiting}>{writeWaiting ? 'Widget save waiting' : ''}</output>
    </div>
    <ToolHostProvider value={{ isGlobalStreaming: streaming, pendingMcpToolCalls: [], approvalMode: 'run_everything', visualization: host }}>
      {mounted && <SharedAssistantTextView runId="run" segmentId="message-segment-assistant-request" text={text} isFinal={!streaming} />}
    </ToolHostProvider>
    <section aria-label="Confirmed actions">{actions.map((action, index) => <pre key={index} style={{ whiteSpace: 'pre-wrap' }}>{action}</pre>)}</section>
  </main>
}
createRoot(document.getElementById('root')!).render(<App />)
