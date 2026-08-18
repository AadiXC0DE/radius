import type { FileEntry } from './project-git-diff-panel-types'

export type ProjectGitDiffFileTreeFile = Pick<
  FileEntry,
  'additions' | 'deletions' | 'hasLineStats' | 'key' | 'path' | 'status'
>

export type ProjectGitDiffFileTreeDirectoryNode = {
  kind: 'directory'
  id: string
  name: string
  path: string
  childFileCount: number
  children: ProjectGitDiffFileTreeNode[]
  searchText: string
}

export type ProjectGitDiffFileTreeFileNode = {
  kind: 'file'
  id: string
  name: string
  path: string
  fileKey: string
  status: FileEntry['status']
  additions: number
  deletions: number
  hasLineStats: boolean
  searchText: string
}

export type ProjectGitDiffFileTreeNode =
  | ProjectGitDiffFileTreeDirectoryNode
  | ProjectGitDiffFileTreeFileNode

export type ProjectGitDiffFileTreeVisibleNode = {
  node: ProjectGitDiffFileTreeNode
  depth: number
}

export function normalizeDiffFileTreePath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
}

export function buildProjectGitDiffFileTree(
  files: readonly ProjectGitDiffFileTreeFile[],
): ProjectGitDiffFileTreeDirectoryNode {
  const root = createDirectoryNode('', '')
  const directoriesByPath = new Map<string, ProjectGitDiffFileTreeDirectoryNode>([['', root]])

  for (const file of files) {
    const normalizedPath = normalizeDiffFileTreePath(file.path)
    if (!normalizedPath) continue

    const parts = normalizedPath.split('/').filter(Boolean)
    if (parts.length === 0) continue

    let parent = root
    let directoryPath = ''
    const ancestors: ProjectGitDiffFileTreeDirectoryNode[] = [root]

    for (const part of parts.slice(0, -1)) {
      directoryPath = directoryPath ? `${directoryPath}/${part}` : part
      let directory = directoriesByPath.get(directoryPath)
      if (!directory) {
        directory = createDirectoryNode(part, directoryPath)
        directoriesByPath.set(directoryPath, directory)
        parent.children.push(directory)
      }
      parent = directory
      ancestors.push(directory)
    }

    const fileName = parts[parts.length - 1]
    parent.children.push({
      kind: 'file',
      id: `file:${file.key}`,
      name: fileName,
      path: normalizedPath,
      fileKey: file.key,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      hasLineStats: file.hasLineStats,
      searchText: createSearchText(fileName, normalizedPath),
    })

    for (const directory of ancestors) {
      directory.childFileCount += 1
    }
  }

  sortDirectoryChildren(root)
  return root
}

export function filterProjectGitDiffFileTree(
  root: ProjectGitDiffFileTreeDirectoryNode,
  filterText: string,
): ProjectGitDiffFileTreeDirectoryNode {
  const tokens = getFilterTokens(filterText)
  if (tokens.length === 0) return root
  return filterDirectory(root, tokens, false)
}

export function flattenProjectGitDiffFileTree(
  root: ProjectGitDiffFileTreeDirectoryNode,
  collapsedDirectoryPaths: ReadonlySet<string>,
  options: { forceExpanded?: boolean } = {},
): ProjectGitDiffFileTreeVisibleNode[] {
  const rows: ProjectGitDiffFileTreeVisibleNode[] = []
  const walk = (nodes: readonly ProjectGitDiffFileTreeNode[], depth: number) => {
    for (const node of nodes) {
      rows.push({ node, depth })
      if (
        node.kind === 'directory'
        && node.children.length > 0
        && (options.forceExpanded || !collapsedDirectoryPaths.has(node.path))
      ) {
        walk(node.children, depth + 1)
      }
    }
  }
  walk(root.children, 0)
  return rows
}

function createDirectoryNode(name: string, path: string): ProjectGitDiffFileTreeDirectoryNode {
  return {
    kind: 'directory',
    id: `directory:${path}`,
    name,
    path,
    childFileCount: 0,
    children: [],
    searchText: createSearchText(name, path),
  }
}

function createSearchText(name: string, path: string): string {
  return `${name} ${path}`.toLocaleLowerCase()
}

function getFilterTokens(filterText: string): string[] {
  return filterText
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean)
}

function filterDirectory(
  directory: ProjectGitDiffFileTreeDirectoryNode,
  tokens: readonly string[],
  forceIncludeChildren: boolean,
): ProjectGitDiffFileTreeDirectoryNode {
  const directoryMatches = forceIncludeChildren || matchesTokens(directory.searchText, tokens)
  const children: ProjectGitDiffFileTreeNode[] = []
  let childFileCount = 0

  for (const child of directory.children) {
    if (child.kind === 'file') {
      if (directoryMatches || matchesTokens(child.searchText, tokens)) {
        children.push(child)
        childFileCount += 1
      }
      continue
    }

    const filteredChild = filterDirectory(child, tokens, directoryMatches)
    if (filteredChild.childFileCount > 0) {
      children.push(filteredChild)
      childFileCount += filteredChild.childFileCount
    }
  }

  return {
    ...directory,
    childFileCount,
    children,
  }
}

function matchesTokens(value: string, tokens: readonly string[]): boolean {
  return tokens.every((token) => value.includes(token))
}

function sortDirectoryChildren(directory: ProjectGitDiffFileTreeDirectoryNode): void {
  directory.children.sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'directory' ? -1 : 1
    return left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: 'base' })
  })

  for (const child of directory.children) {
    if (child.kind === 'directory') sortDirectoryChildren(child)
  }
}
