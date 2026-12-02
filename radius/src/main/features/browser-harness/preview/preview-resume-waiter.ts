import type { BrowserHarnessPreviewResumeResponse } from '@shared/browser-harness/preview-contracts'

/** Wait on real presentation updates, never turn a timeout into off-screen. */
export function waitForPreviewResume(
  read: () => Omit<BrowserHarnessPreviewResumeResponse, 'epoch'> | null,
  subscribe: (changed: () => void) => () => void,
  epoch: number,
  targets: number[],
  timeoutMs = 1500,
): Promise<BrowserHarnessPreviewResumeResponse> {
  return new Promise(resolve => {
    let done = false
    let unsubscribe = () => {}
    const finish = (value: BrowserHarnessPreviewResumeResponse) => {
      if (done) return
      done = true; clearTimeout(timeout); unsubscribe(); resolve(value)
    }
    const unknown = () => finish({ epoch, revision: null, targets: targets.map(targetWebContentsId => ({ targetWebContentsId, targetVisible: null })) })
    const timeout = setTimeout(unknown, timeoutMs)
    timeout.unref?.()
    const check = () => {
      try {
        const value = read()
        if (value?.revision && value.targets.every(target => target.targetVisible !== null)) finish({ ...value, epoch })
      } catch { unknown() }
    }
    try {
      const release = subscribe(check)
      unsubscribe = release
      if (done) release()
      else check()
    } catch { unknown() }
  })
}
