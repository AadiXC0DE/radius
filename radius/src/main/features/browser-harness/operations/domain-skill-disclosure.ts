import { app } from 'electron'

import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import {
  findDomainSkill,
  getBrowserHarnessStorageRoots,
} from '../workspace/workspace.ts'

type SessionWithDisclosures = {
  disclosedSkillDomains: Set<string>
}

function hostnameFrom(rawUrl: string | undefined): string | null {
  if (!rawUrl?.trim()) return null
  try {
    const url = new URL(rawUrl)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.hostname.toLowerCase()
  } catch {
    return null
  }
}

/**
 * The full domain skill is injected at turn start only for the domain the
 * turn began on; when the agent navigates elsewhere mid-run, this surfaces a
 * one-line pointer (name + path, never the body — observation payloads are
 * already the harness's context bottleneck) once per domain per session.
 */
export async function domainSkillDisclosureForUrl(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  session: SessionWithDisclosures,
  rawUrl: string | undefined,
): Promise<string | undefined> {
  const domain = hostnameFrom(rawUrl)
  if (!domain || session.disclosedSkillDomains.has(domain)) return undefined
  session.disclosedSkillDomains.add(domain)
  try {
    const roots = getBrowserHarnessStorageRoots(app.getPath('userData'), context)
    const skill = await findDomainSkill(roots, domain)
    console.info('[browser-harness:domain-skill] disclosure probe', {
      domain,
      profileRoot: roots.profileRoot,
      found: Boolean(skill),
    })
    if (!skill) return undefined
    return `A saved domain skill exists for ${domain}; read it before working on this site: ${skill.path}`
  } catch (error) {
    console.warn('[browser-harness:domain-skill] disclosure failed', { domain, error })
    return undefined
  }
}
