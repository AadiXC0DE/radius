// Side-effect installer so entry points can run the guard via a bare import
// before any dependency gets a chance to register fatal-signal listeners
// (`signal-exit` grabs SIGTRAP/SIGABRT/SIGSYS as soon as something uses it).
// Listeners registered during earlier hoisted imports are stripped by the
// install itself.
import { installFatalSignalGuard } from './fatal-signal-guard'

installFatalSignalGuard()
