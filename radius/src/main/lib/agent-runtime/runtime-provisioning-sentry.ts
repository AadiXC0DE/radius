import { withSentryMain } from '@main/lib/observability/sentry-runtime'

import type { AgentRuntimeProvisioningStatus } from './runtime-provisioner.ts'

function runtimeProvisioningFailureKind(message: string): string {
  if (/timed? out|timeout/iu.test(message)) return 'timeout'
  if (/HTTP \d+/u.test(message)) return 'http'
  if (/integrity/iu.test(message)) return 'integrity'
  if (/signature|signed|Team Identifier/iu.test(message)) return 'signature'
  if (/architecture|does not support/iu.test(message)) return 'compatibility'
  if (/ENOSPC|no space left/iu.test(message)) return 'disk-full'
  if (/EACCES|EPERM|permission denied/iu.test(message)) return 'permission'
  if (/lock/iu.test(message)) return 'install-lock'
  if (/manifest/iu.test(message)) return 'manifest'
  if (/trusted npm registry|redirected away/iu.test(message)) return 'untrusted-download'
  return 'unknown'
}

export function captureAgentRuntimeProvisioningFailure(
  status: AgentRuntimeProvisioningStatus,
): void {
  if (status.phase !== 'error') return

  const message = status.message ?? 'Unknown agent runtime provisioning failure.'
  const failureKind = runtimeProvisioningFailureKind(message)
  const extra = {
    agentId: status.agentId,
    trigger: status.trigger,
    failureKind,
    message,
    ...(status.version ? { version: status.version } : {}),
    ...(status.target ? { target: status.target } : {}),
  }

  withSentryMain((Sentry) => {
    Sentry.logger?.error('agent-runtime.provisioning.failed', extra)
    Sentry.captureMessage(`Agent runtime provisioning failed for ${status.agentId}`, {
      level: 'error',
      tags: {
        component: 'agent-runtime',
        agentRuntimeId: status.agentId,
        agentRuntimeTrigger: status.trigger,
        agentRuntimeFailureKind: failureKind,
        ...(status.version ? { agentRuntimeVersion: status.version } : {}),
        ...(status.target ? { agentRuntimeTarget: status.target } : {}),
      },
      extra,
      fingerprint: [
        'agent-runtime-provisioning',
        status.agentId,
        status.trigger,
        failureKind,
      ],
    })
  })
}
