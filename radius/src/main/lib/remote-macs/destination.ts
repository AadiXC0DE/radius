import { posix } from 'node:path'

import { folderExists, foldersIn, foldersNear, type RemoteHost } from './host.ts'

/**
 * Where an agent asked to continue: a Mac, and a folder there when it named
 * one (absolute, or `~/…` for a folder in that Mac's home).
 */
export interface MoveDestination {
  host: string
  cwd: string | null
}

export type ResolvedFolder =
  | { ok: true; cwd: string }
  | { ok: false; message: string }

export interface FolderLookups {
  folderExists?: typeof folderExists
  foldersNear?: typeof foldersNear
  foldersIn?: typeof foldersIn
}

/** A folder that can be told to be wrong without asking the other Mac, as a sentence for the model. */
export function askedFolderProblem(to: MoveDestination): string | null {
  const asked = to.cwd?.trim() ?? ''
  const inHome = asked === '' || asked === '~' || asked.startsWith('~/')
  if (inHome || asked.startsWith('/')) return null
  return `"${asked}" is not an absolute path. Give one, or leave the path out to start in the home folder on ${to.host}.`
}

/** What the model needs after naming a folder that is not there: what does exist, and the way in without a path. */
async function describeSurroundings(host: RemoteHost, cwd: string, home: string, lookups: FolderLookups): Promise<string> {
  const startInHome = 'Leave the path out to start in the home folder.'
  const near = await (lookups.foldersNear ?? foldersNear)(host, cwd, home).catch(() => null)
  if (!near) return `The home folder there is ${home}. ${startInHome}`
  const contents = near.names.length > 0 ? `it has these folders: ${near.names.join(', ')}` : 'it has no folders in it'
  return near.folder === home
    ? `The home folder there is ${home}; ${contents}. ${startInHome}`
    : `The closest folder that exists is ${near.folder}; ${contents}. The home folder there is ${home}. ${startInHome}`
}

/**
 * The folder a session would work in on a Mac whose home folder is known. No
 * folder means that home folder, and `~/…` is a folder in it. A folder that
 * is not there is answered with what is, so the next try is not a guess.
 */
export async function resolveFolderOnHost(
  host: RemoteHost,
  to: MoveDestination,
  hostHome: string,
  lookups: FolderLookups = {},
): Promise<ResolvedFolder> {
  const problem = askedFolderProblem(to)
  if (problem) return { ok: false, message: problem }
  const asked = to.cwd?.trim() ?? ''
  const inHome = !asked.startsWith('/')
  const home = hostHome.replace(/\/+$/u, '') || '/'
  const joined = inHome ? `${home}/${asked.slice(2)}` : asked
  const cwd = joined.replace(/\/+$/u, '') || '/'
  if (!await (lookups.folderExists ?? folderExists)(host, cwd)) {
    return { ok: false, message: `There is no folder ${cwd} on ${to.host}. ${await describeSurroundings(host, cwd, home, lookups)}` }
  }
  return { ok: true, cwd }
}

/**
 * The folder a project on another Mac is filed under: as `resolveFolderOnHost`,
 * and written the one way such a folder is written, with no `.` in it and
 * nothing doubled, so `~/code/./app` and `~/code/app` are one project.
 *
 * A path with `..` in it is not taken. Where part of the path is a link, the
 * folder it names is not the one it reads as with the `..` worked out, and
 * both can exist: a project filed under the one would have its chats work in
 * the other.
 */
export async function resolveProjectFolderOnHost(
  host: RemoteHost,
  to: MoveDestination,
  hostHome: string,
  lookups: FolderLookups = {},
): Promise<ResolvedFolder> {
  const asked = to.cwd?.trim() ?? ''
  if (asked.split('/').includes('..')) {
    return { ok: false, message: `"${asked}" has ".." in it. Write the folder's own path on ${to.host}.` }
  }
  const resolved = await resolveFolderOnHost(host, to, hostHome, lookups)
  if (!resolved.ok) return resolved
  // Without "..", this only drops "." and doubled slashes: the same folder, whatever is a link.
  return { ok: true, cwd: posix.normalize(resolved.cwd).replace(/\/+$/u, '') || '/' }
}

export type ListedFolders =
  | { ok: true; path: string; names: string[] }
  | { ok: false; message: string }

/**
 * The folders in a folder on another Mac, for a person choosing one: `asked`
 * is a whole path, `~/…` for a folder in the home folder there, or nothing for
 * the home folder. `path` is the folder as it is really named there (links
 * followed, no `..`), so the folder above it is the one its path reads as.
 */
export async function listFoldersOnHost(host: RemoteHost, asked: string, lookups: FolderLookups = {}): Promise<ListedFolders> {
  const folder = asked.trim()
  if (folder !== '' && folder !== '~' && !folder.startsWith('~/') && !folder.startsWith('/')) {
    return { ok: false, message: `Write the whole path of "${folder}" on ${host.name}, starting with / or ~.` }
  }
  const found = await (lookups.foldersIn ?? foldersIn)(host, folder)
  if (!found) return { ok: false, message: `There is no folder ${folder || '~'} on ${host.name} that can be opened.` }
  return { ok: true, path: found.folder, names: found.names }
}
