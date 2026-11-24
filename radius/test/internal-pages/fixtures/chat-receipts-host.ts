import { fanOutInternalPageMessage } from '../../../src/renderer/features/tabs/internal-pages/newtab-host-bridge-helpers'
import { setChatDeliveryReporter } from '../../../src/shared/observability/chat-delivery-diagnostics'
import { RendererNewtabSnapshotService, type RendererNewtabSnapshotDependencies } from '../../../src/renderer/features/tabs/runtime/renderer-newtab-snapshot-service'
import type { NativeBrowserShellTabsSourceSnapshot } from '../../../src/renderer/features/native-shell/native-browser-shell-tabs-source'
import type { NewtabHostWebContents } from '../../../src/renderer/features/tabs/internal-pages/newtab-host-bridge-helpers'

function snapshots(target: NewtabHostWebContents) {
  const sourceUrl = target.url
  const posts: Array<{ channel: string; url: string }> = []
  const timers = new Map<number, () => void>()
  let timerId = 0
  let refresh = () => {}
  let ready: (request: { browserTabId: number }) => void = () => {}
  const state = <T>(snapshot: T) => ({ getSnapshot: () => snapshot, subscribe: () => () => {} })
  const post = (channel: string, payload: unknown) => {
    posts.push({ channel, url: target.url })
    fanOutInternalPageMessage(target, channel, payload)
  }
  const dependencies: RendererNewtabSnapshotDependencies = {
    agentAuth: state({ statuses: null, hydrated: true, revision: 1 }), archivedProjects: state([]),
    available: () => true, encodeGroupId: value => value,
    postGlobal: (_target, payload) => post('newtab:global-snapshot', payload),
    postTab: (_target, payload) => post('newtab:tab-snapshot', payload),
    recentProjects: state([]), resolveInitialRuntimeSelection: () => ({ provider: 'inspector', model: 'test', revision: 1 }) as ReturnType<RendererNewtabSnapshotDependencies['resolveInitialRuntimeSelection']>,
    settings: state({ preferences: {}, hydrated: true, revision: 1, enterDuringTurn: 'queue',
      declaredChatDefaults: { model: 'test', permissions: 'manual' }, chatLastUsedRuntime: { projects: {} }, piRuntimeModelOverrides: {}, agentHarnessRuntimeCatalogs: {}, agentHarnessModelCatalogs: {} }),
    skills: state({ status: 'ready', skills: [] }), tabExtras: state({}),
    subscribeReady: listener => { ready = listener; return () => {} },
    timers: { setTimeout: callback => { const id = ++timerId; timers.set(id, callback); return id },
      clearTimeout: handle => { timers.delete(handle as number) } },
  }
  const service = new RendererNewtabSnapshotService(dependencies)
  const owner = {}
  service.bind(owner, {
    // Deliberately retain the original tab URL to cover delayed native-source
    // notifications while the real WebContents has already navigated.
    getSnapshot: () => ({ activeTabId: target.id, tabs: [{ tabId: target.id, active: true, url: sourceUrl }],
      tabGroups: [], getWebContentsById: () => target }) as unknown as NativeBrowserShellTabsSourceSnapshot,
    subscribe: listener => { refresh = listener; return () => {} },
  })
  return { posts, refresh: () => refresh(), ready: () => ready({ browserTabId: target.id }),
    flush: () => { for (const [id, callback] of [...timers]) if (timers.delete(id)) callback() },
    stop: () => service.release(owner) }
}

const events: unknown[] = []
setChatDeliveryReporter((stage, context) => events.push({ stage, context }))
Object.assign(window, { fixtureHost: { send: fanOutInternalPageMessage, events, snapshots } })
