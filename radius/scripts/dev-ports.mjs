#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

function lsof(args) {
  try {
    return execFileSync('lsof', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    // lsof exits 1 when there are no matches. Other errors must not look like
    // an unused port (and a disappearing process must not look like ours).
    if (error.status === 1 && !String(error.stderr || '').trim()) return ''
    throw error
  }
}

export function listenersForPort(port, websiteRoot) {
  const root = realpathSync(websiteRoot)
  const pids = [...new Set(lsof(['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp'])
    .split('\n').filter(line => /^p\d+$/.test(line)).map(line => Number(line.slice(1))))]
  return pids.map(pid => {
    const cwd = lsof(['-a', '-p', String(pid), '-d', 'cwd', '-Fn'])
      .split('\n').find(line => line.startsWith('n'))?.slice(1)
    let owned = false
    try {
      const command = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' })
      owned = Boolean(cwd && realpathSync(cwd) === root && /\bnext-server\b|next\/dist\/bin\/next\b/.test(command))
    } catch { /* Exited or inaccessible processes cannot be claimed. */ }
    return { pid, cwd, owned }
  })
}

export function selectDevSlot(startSlot, websiteRoot, inspect = listenersForPort) {
  if (!Number.isInteger(startSlot) || startSlot < 0 || startSlot > 6000) {
    throw new Error(`Invalid dev SLOT: ${startSlot}`)
  }
  for (let slot = startSlot; slot < Math.min(startSlot + 100, 6001); slot++) {
    const backend = inspect(3000 + slot * 10, websiteRoot)
    const vite = inspect(5180 + slot * 10, websiteRoot)
    // Check every listener: macOS can have different IPv4/IPv6 owners on the
    // same port, and curl and Node may connect to different ones.
    if (backend.every(listener => listener.owned) && vite.length === 0) return slot
  }
  throw new Error(`No free dev port pair found starting at SLOT=${startSlot}`)
}

export function ownedBackendPid(port, websiteRoot, inspect = listenersForPort) {
  const listeners = inspect(port, websiteRoot)
  const foreign = listeners.filter(listener => !listener.owned)
  if (foreign.length) {
    throw new Error(`Port ${port} belongs to another service: ${foreign.map(listener =>
      `pid ${listener.pid} (${listener.cwd || 'unknown directory'})`).join(', ')}. Run make dev again to select free ports.`)
  }
  return listeners[0]?.pid ?? ''
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [action, value, root] = process.argv.slice(2)
    if (action === 'select') {
      const slot = selectDevSlot(Number(value), root)
      if (slot !== Number(value)) {
        console.error(`==> Dev ports for SLOT=${value} are occupied; using ports from SLOT=${slot} (backend ${3000 + slot * 10}, Vite ${5180 + slot * 10}); keeping the original dev profile`)
      }
      console.log(slot)
    } else if (action === 'inspect') {
      console.log(ownedBackendPid(Number(value), root))
    } else {
      throw new Error('Usage: dev-ports.mjs select <slot> <website-root> | inspect <port> <website-root>')
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
