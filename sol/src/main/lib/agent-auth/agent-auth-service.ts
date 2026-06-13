import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { app, BrowserWindow, dialog, ipcMain, nativeImage, shell, type NativeImage } from 'electron'

import {
  AGENT_AUTH_CHANGED_EVENT,
  AGENT_AUTH_GET_STATUSES_CHANNEL,
  type BrowserShellAgentAuthStatuses,
} from '@shared/agent-auth/contracts'
import {
  getPiInferenceProviderDefinition,
  parsePiInferenceProviderId,
  PI_DEFAULT_INFERENCE_PROVIDER_ID,
  PI_INFERENCE_PROVIDERS,
  type PiInferenceProviderId,
} from '@shared/pi/inference-providers'

import {
  clearPiOAuthProviderAuth,
  getPiProviderAuthStatus,
  loginToPiOAuthProvider,
} from '@main/lib/pi/pi-auth'
import { resetIdlePiSessions } from '@main/lib/pi/pi-runner'

type AgentAuthResult = {
  ok: boolean
  message?: string
}

const listeners = new Set<() => void>()
let registered = false
const connectInFlightByProvider = new Map<PiInferenceProviderId, Promise<AgentAuthResult>>()
let solDialogIcon: NativeImage | null | undefined

type ElectronProcess = NodeJS.Process & {
  resourcesPath?: string
}

function getSolDialogIcon(): NativeImage | undefined {
  if (solDialogIcon !== undefined) {
    return solDialogIcon ?? undefined
  }

  const resourcesPath = (process as ElectronProcess).resourcesPath
  const candidatePaths = [
    join(app.getAppPath(), 'resources', 'build', 'icons', 'sol-prod.png'),
    resourcesPath ? join(resourcesPath, 'icon.icns') : undefined,
    resourcesPath ? join(resourcesPath, 'sol-prod.png') : undefined,
  ].filter((value): value is string => Boolean(value))

  for (const iconPath of candidatePaths) {
    if (!existsSync(iconPath)) continue
    const icon = nativeImage.createFromPath(iconPath)
    if (!icon.isEmpty()) {
      solDialogIcon = icon.resize({ width: 64, height: 64 })
      return solDialogIcon
    }
  }

  solDialogIcon = null
  return undefined
}

export function onAgentAuthChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

async function broadcastAgentAuthChanged(): Promise<void> {
  const statuses = await getAgentAuthStatuses()
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      // Keep auth notifications best-effort.
    }
  }
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    window.webContents.send(AGENT_AUTH_CHANGED_EVENT, statuses)
  }
}

export function emitAgentAuthChanged(): void {
  void broadcastAgentAuthChanged().catch((error) => {
    console.warn('[browser-shell:agent-auth] failed to broadcast auth change:', error)
  })
}

export async function getAgentAuthStatuses(): Promise<BrowserShellAgentAuthStatuses> {
  const statuses = {} as BrowserShellAgentAuthStatuses
  let firstConnectedProvider: PiInferenceProviderId | null = null
  let firstError: string | undefined

  for (const provider of PI_INFERENCE_PROVIDERS) {
    try {
      const authStatus = await getPiProviderAuthStatus(provider.id)
      const connected = authStatus.connected
      statuses[provider.id] = {
        connected,
        source: connected ? provider.id : 'none',
        credentialSource: authStatus.source,
        credentialType: authStatus.credentialType,
      }
      if (connected && !firstConnectedProvider) {
        firstConnectedProvider = provider.id
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      statuses[provider.id] = {
        connected: false,
        source: 'none',
        credentialSource: 'none',
        credentialType: 'none',
        error: message,
      }
      firstError ??= message
    }
  }

  statuses.pi = {
    connected: firstConnectedProvider !== null,
    source: firstConnectedProvider ?? 'none',
    credentialSource: firstConnectedProvider
      ? statuses[firstConnectedProvider]?.credentialSource
      : 'none',
    credentialType: firstConnectedProvider
      ? statuses[firstConnectedProvider]?.credentialType
      : 'none',
    error: firstConnectedProvider ? undefined : firstError,
  }

  return statuses
}

async function connectAgentAuthOnce(providerId: PiInferenceProviderId): Promise<AgentAuthResult> {
  const provider = getPiInferenceProviderDefinition(providerId)
  if (provider.authKind !== 'oauth') {
    return {
      ok: false,
      message: `${provider.label} is configured through Pi auth.json, environment variables, or models.json. Open Settings > Providers and use Configure instead of browser login.`,
    }
  }

  try {
    await loginToPiOAuthProvider(providerId, {
      openExternal: (url) => shell.openExternal(url),
      onAuth: (info) => {
        if (!info.instructions) return
        const focusedWindow = BrowserWindow.getFocusedWindow()
        void dialog.showMessageBox(focusedWindow ?? undefined, {
          type: 'info',
          icon: getSolDialogIcon(),
          message: `${provider.label} login`,
          detail: info.instructions,
        }).catch(() => {})
      },
      onProgress: (message) => {
        console.info(`[browser-shell:pi-auth:${providerId}]`, message)
      },
      onPrompt: (prompt) => {
        if (prompt.allowEmpty) return Promise.resolve('')
        return Promise.reject(new Error(
          `${prompt.message} ${provider.label} login needs an interactive prompt that is not available in Settings yet.`,
        ))
      },
    })
    resetIdlePiSessions()
    emitAgentAuthChanged()
    return {
      ok: true,
      message: provider.connectedMessage,
    }
  } catch (error) {
    emitAgentAuthChanged()
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    }
  }
}

export function connectAgentAuth(
  provider: PiInferenceProviderId = PI_DEFAULT_INFERENCE_PROVIDER_ID,
): Promise<AgentAuthResult> {
  const providerId = parsePiInferenceProviderId(provider)
  let inFlight = connectInFlightByProvider.get(providerId)
  if (!inFlight) {
    inFlight = connectAgentAuthOnce(providerId).finally(() => {
      connectInFlightByProvider.delete(providerId)
    })
    connectInFlightByProvider.set(providerId, inFlight)
  }
  return inFlight
}

export async function disconnectAgentAuth(
  provider: PiInferenceProviderId = PI_DEFAULT_INFERENCE_PROVIDER_ID,
): Promise<void> {
  await clearPiOAuthProviderAuth(parsePiInferenceProviderId(provider))
  resetIdlePiSessions()
  emitAgentAuthChanged()
}

export function registerAgentAuthIpcHandlers(): void {
  if (registered) return
  registered = true
  ipcMain.handle(AGENT_AUTH_GET_STATUSES_CHANNEL, () => {
    return getAgentAuthStatuses()
  })
}
