export interface RendererNativeTabMutationAckBinding {
  enabled: boolean
  onAck: (ack: BrowserShellElectronWebContentsTabMutationAck) => void
}

interface RendererNativeTabMutationAckServiceDependencies {
  subscribe?: (
    listener: (ack: BrowserShellElectronWebContentsTabMutationAck) => void,
  ) => (() => void) | null | undefined
}

function defaultSubscribe(
  listener: (ack: BrowserShellElectronWebContentsTabMutationAck) => void,
): (() => void) | null | undefined {
  if (
    typeof window === 'undefined'
    || !window.webContents
    || typeof window.webContents.onCurrentWindowTabMutationAck !== 'function'
  ) {
    return null
  }
  return window.webContents.onCurrentWindowTabMutationAck(listener)
}

/**
 * Owns the window-lifetime compact tab-mutation acknowledgement stream.
 *
 * Electron remains the mutation authority. This service only keeps the
 * native event subscription alive independently of React render/effect
 * timing and fences callbacks from obsolete renderer-window owners.
 */
export class RendererNativeTabMutationAckService {
  private owner: object | null = null
  private binding: RendererNativeTabMutationAckBinding | null = null
  private generation = 0
  private unsubscribe: (() => void) | null = null
  private readonly subscribe: NonNullable<
    RendererNativeTabMutationAckServiceDependencies['subscribe']
  >

  constructor(
    dependencies: RendererNativeTabMutationAckServiceDependencies = {},
  ) {
    this.subscribe = dependencies.subscribe ?? defaultSubscribe
  }

  bind(owner: object, binding: RendererNativeTabMutationAckBinding): void {
    if (this.owner === owner) {
      this.binding = binding
      this.syncSubscription(owner, this.generation)
      return
    }

    this.clear()
    this.owner = owner
    this.binding = binding
    this.generation += 1
    this.syncSubscription(owner, this.generation)
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.clear()
    this.owner = null
    this.binding = null
    this.generation += 1
    return true
  }

  private syncSubscription(owner: object, generation: number): void {
    const binding = this.currentBinding(owner, generation)
    if (!binding?.enabled) {
      this.clear()
      return
    }
    if (this.unsubscribe) return
    this.unsubscribe = this.subscribe((ack) => {
      const current = this.currentBinding(owner, generation)
      if (!current?.enabled) return
      current.onAck(ack)
    }) ?? null
  }

  private currentBinding(
    owner: object,
    generation: number,
  ): RendererNativeTabMutationAckBinding | null {
    return this.owner === owner && this.generation === generation ? this.binding : null
  }

  private clear(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
  }
}

export const rendererNativeTabMutationAckService =
  new RendererNativeTabMutationAckService()
