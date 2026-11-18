import { app, session, type Session } from 'electron'

/** SDK 7 initializes its protocol once. Forward later partitions through its existing handler. */
export function installSentrySessionProtocol(namespace = 'sentry-ipc'): void {
  const register = async (created: Session) => {
    await app.whenReady()
    if (created === session.defaultSession || await created.protocol.isProtocolHandled(namespace)) return
    created.protocol.handle(namespace, request => session.defaultSession.fetch(request))
  }
  app.on('session-created', created => { void register(created).catch(() => { /* Classic IPC remains available. */ }) })
}
