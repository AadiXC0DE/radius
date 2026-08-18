import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildBookmarksBarItems,
  collectBookmarkFolderEntries,
  type BookmarkNode,
} from '../../src/renderer/features/bookmarks/lib/bookmark-tree.ts'

const tree: BookmarkNode[] = [{
  id: '0',
  title: '',
  children: [
    {
      id: '1',
      title: 'Bookmarks bar',
      children: [
        { id: '10', parentId: '1', title: 'Radius', url: 'https://radiusbrowser.com/' },
        {
          id: '11',
          parentId: '1',
          title: 'Projects',
          children: [
            { id: '12', parentId: '11', title: 'Inspector', url: 'https://example.com/inspector' },
            {
              id: '13',
              parentId: '11',
              title: 'Archive',
              children: [
                { id: '14', parentId: '13', title: '2025', url: 'https://example.com/2025' },
              ],
            },
          ],
        },
      ],
    },
    {
      id: '2',
      title: 'Other bookmarks',
      children: [{
        id: '20',
        parentId: '2',
        title: 'Reading',
        children: [{ id: '21', parentId: '20', title: 'Later', children: [] }],
      }],
    },
    { id: '3', title: 'Mobile bookmarks', children: [] },
  ],
}]

test('bookmark bar items preserve folders and nested ordering', () => {
  assert.deepEqual(buildBookmarksBarItems(tree), [
    {
      type: 'bookmark',
      id: '10',
      title: 'Radius',
      url: 'https://radiusbrowser.com/',
      faviconUrl: 'https://radiusbrowser.com/favicon.ico',
    },
    {
      type: 'folder',
      id: '11',
      title: 'Projects',
      children: [
        {
          type: 'bookmark',
          id: '12',
          title: 'Inspector',
          url: 'https://example.com/inspector',
          faviconUrl: 'https://example.com/favicon.ico',
        },
        {
          type: 'folder',
          id: '13',
          title: 'Archive',
          children: [{
            type: 'bookmark',
            id: '14',
            title: '2025',
            url: 'https://example.com/2025',
            faviconUrl: 'https://example.com/favicon.ico',
          }],
        },
      ],
    },
  ])
})

test('folder picker entries include deeply nested folders with unambiguous paths', () => {
  assert.deepEqual(collectBookmarkFolderEntries(tree), [
    { id: '1', title: 'Bookmarks Bar' },
    { id: '11', title: 'Bookmarks Bar / Projects' },
    { id: '13', title: 'Bookmarks Bar / Projects / Archive' },
    { id: '2', title: 'Other Bookmarks' },
    { id: '20', title: 'Other Bookmarks / Reading' },
    { id: '21', title: 'Other Bookmarks / Reading / Later' },
  ])
})
