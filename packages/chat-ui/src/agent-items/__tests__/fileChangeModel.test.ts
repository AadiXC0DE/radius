import { describe, expect, it } from 'vitest'

import { describeFileChange } from '../fileChangeModel'

describe('describeFileChange', () => {
  it('keeps an explicit modify kind authoritative over content-like args', () => {
    expect(describeFileChange({
      args: { path: 'index.html', content: '<main>replacement</main>' },
      success: {
        path: 'index.html',
        kind: 'modify',
        newFile: true,
        diffString: '@@ -1 +1 @@\n-old\n+new',
      },
    })).toMatchObject({
      verb: 'edited',
      path: 'index.html',
      fileName: 'index.html',
      plus: 1,
      minus: 1,
    })
  })

  it('recognizes inferred creates and deletes when no canonical kind is available', () => {
    expect(describeFileChange({
      args: { path: 'src/new.ts', content: 'export const created = true' },
      success: {},
    }).verb).toBe('created')

    expect(describeFileChange({
      args: { path: 'src/old.ts' },
      success: { beforeFullFileContent: 'export const removed = true' },
    }).verb).toBe('deleted')
  })

  it('uses canonical data from a single-file aggregate snapshot', () => {
    expect(describeFileChange({
      args: { path: 'fallback.ts' },
      success: {
        files: [{
          path: 'src/app.ts',
          kind: { type: 'modify' },
          linesAdded: 8,
          linesRemoved: 3,
        }],
      },
    })).toMatchObject({
      verb: 'edited',
      path: 'src/app.ts',
      fileName: 'app.ts',
      plus: 8,
      minus: 3,
    })
  })
})
