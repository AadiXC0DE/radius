import { compactTccString } from '@inspector/contracts'

import { getWorkOSAuthSession } from '@main/lib/workos-auth'
import { getWorkOSAuthUserDisplayName } from '@shared/workos-auth/user'
import type { RadiusAgentHostTelemetryUser } from '@shared/agent-runtime/agent-host-contracts'

export async function resolvePiTccTelemetryUser(): Promise<RadiusAgentHostTelemetryUser | undefined> {
  const session = await getWorkOSAuthSession().catch(() => null)
  if (!session?.authenticated || !session.user) return undefined

  const userEmail = compactTccString(session.user.email)?.toLowerCase()
  const userName = compactTccString(getWorkOSAuthUserDisplayName(session.user)) ?? userEmail
  return {
    userId: compactTccString(session.user.id),
    userName,
    userEmail,
  }
}
