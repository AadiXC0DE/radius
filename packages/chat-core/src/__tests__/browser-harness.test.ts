import { describe, expect, it } from 'vitest'

import { getBrowserHarnessToolInfo } from '../agent/browser-harness'

describe('browser harness tool metadata', () => {
  it('omits absent browser tab ids while preserving explicit nulls', () => {
    const info = getBrowserHarnessToolInfo('browser_run', undefined, {
      success: {
        details: {
          tab: {
            url: 'https://example.com/path',
            browserTabId: undefined,
          },
        },
      },
    })

    expect(info).toEqual({
      action: 'interact',
      target: {
        url: 'https://example.com/path',
        host: 'example.com',
        label: 'example.com',
      },
    })
    expect(info?.target).not.toHaveProperty('browserTabId')

    const detachedInfo = getBrowserHarnessToolInfo('browser_run', undefined, {
      success: {
        details: {
          tab: {
            url: 'https://example.com/path',
            browserTabId: null,
          },
        },
      },
    })

    expect(detachedInfo?.target).toMatchObject({
      browserTabId: null,
    })
  })
})
