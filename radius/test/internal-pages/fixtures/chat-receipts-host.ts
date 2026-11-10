import { fanOutInternalPageMessage } from '../../../src/renderer/features/tabs/internal-pages/newtab-host-bridge-helpers'
import { setChatDeliveryReporter } from '../../../src/shared/observability/chat-delivery-diagnostics'

const events: unknown[] = []
setChatDeliveryReporter((stage, context) => events.push({ stage, context }))
Object.assign(window, { fixtureHost: { send: fanOutInternalPageMessage, events } })
