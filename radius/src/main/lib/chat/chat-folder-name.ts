import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * How the folders Radius makes for work are named: `<date>-<what it is
 * called>`, under `~/Documents/Radius`. A chat outside any project gets one
 * (`chat-cwd.ts`), and so does a project that was given a name and no folder.
 */

export function todayStamp(): string {
  const d = new Date()
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

export function slugify(input: string, max = 40): string {
  let s = (input || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (!s) s = 'chat'
  if (s.length > max) s = s.slice(0, max).replace(/-+$/g, '') || s.slice(0, max)
  return s
}

/**
 * A new folder for a project that was given a name and no folder: where a chat
 * outside any project gets its own. A name that is taken today gets a number
 * after it, so two projects never share a folder.
 */
export function createFolderForNewProject(name: string, root = join(homedir(), 'Documents', 'Radius')): string {
  // A name with nothing a folder name is made of still gets a folder.
  const base = join(root, `${todayStamp()}-${/[a-z0-9]/iu.test(name) ? slugify(name) : 'project'}`)
  let candidate = base
  for (let attempt = 2; existsSync(candidate); attempt += 1) candidate = `${base}-${attempt}`
  mkdirSync(candidate, { recursive: true })
  return candidate
}
