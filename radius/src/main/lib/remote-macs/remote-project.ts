import { mkdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'

import { expandRadiusBrowserHomePath } from '@main/lib/persistence/radius-browser-state.ts'

/**
 * A project whose folder is on one of the person's other Macs.
 *
 * On this Mac it is a folder of Radius's own that stands for the one over
 * there: `<Radius home>/remote-projects/<Mac>/<the folder's path there>`. It
 * is an ordinary, empty folder, so everything that expects a project to be a
 * folder here (the sidebar group, restoring a session, recent projects) works
 * as it does for any other, and nothing about machines is added to a project.
 * Which Mac and which folder are read back from the path, when a chat in the
 * project starts its agent: a conversation's first turn starts there.
 */
export interface RemoteProject {
  /** A name from `listRemoteHosts()`. */
  host: string
  /** The folder on that Mac. */
  cwd: string
}

const FOLDER = 'remote-projects'

/** Where the stand-in folders are kept. Read from the environment each time: the Codex runner is a process of its own. */
export function remoteProjectsRoot(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.RADIUS_HOME?.trim()
  return join(configured ? expandRadiusBrowserHomePath(configured) : join(homedir(), '.radius'), FOLDER)
}

/** A Mac's name as one folder name: allows SSH host names and Cloud Mac display names, never a path escape. */
function isHostFolderName(host: string): boolean {
  if (!host || host !== host.trim() || host === '.' || host === '..') return false
  if (host.includes('/') || host.includes('\\') || host.includes('\0')) return false
  return /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,63}$/u.test(host)
}

function isRemoteFolder(cwd: string): boolean {
  return cwd.startsWith('/') && !cwd.includes('\0') && !cwd.split('/').some((segment) => segment === '..' || segment === '.')
}

/** The folder on this Mac that stands for a folder on another one. Nothing is created. */
export function remoteProjectPath(project: RemoteProject, env: NodeJS.ProcessEnv = process.env): string {
  if (!isHostFolderName(project.host)) throw new Error(`"${project.host}" cannot be used as the name of a Mac here.`)
  if (!isRemoteFolder(project.cwd)) throw new Error(`"${project.cwd}" is not an absolute path.`)
  return join(remoteProjectsRoot(env), project.host, ...project.cwd.split('/').filter(Boolean))
}

/** Makes the stand-in folder for a project on another Mac, and returns it. */
export function ensureRemoteProjectFolder(project: RemoteProject, env: NodeJS.ProcessEnv = process.env): string {
  const folder = remoteProjectPath(project, env)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  return folder
}

function within(root: string, path: string): string[] | null {
  const rest = relative(root, path)
  if (!rest || rest.startsWith('..') || isAbsolute(rest)) return null
  return rest.split(sep)
}

function resolved(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/**
 * The Mac and folder a project folder on this Mac stands for; null for every
 * other folder. A path that reached here through a link (a home folder kept
 * on another volume) is recognised too.
 */
export function remoteProjectOf(localPath: string | null | undefined, env: NodeJS.ProcessEnv = process.env): RemoteProject | null {
  if (!localPath || !isAbsolute(localPath)) return null
  const root = remoteProjectsRoot(env)
  const segments = within(root, localPath) ?? within(resolved(root), resolved(localPath))
  if (!segments) return null
  const [host, ...folder] = segments
  if (!host || !isHostFolderName(host)) return null
  const cwd = `/${folder.join('/')}`
  return isRemoteFolder(cwd) ? { host, cwd } : null
}

/** How a project on another Mac is named in the sidebar: its folder there, and the Mac. */
export function remoteProjectLabel(project: RemoteProject): string {
  const name = project.cwd.split('/').filter(Boolean).at(-1) ?? '/'
  return `${name} (${project.host})`
}
