#include "native_browser_bridge.h"

// This target imports the fork's C ABI into Swift; it does not implement or
// link a replacement browser. The one export is resolved from the running fork.
_Static_assert(sizeof(ElectronNativeBrowserStateV1) == 32, "state ABI");
_Static_assert(sizeof(ElectronNativeBrowserActivateV1) == 32, "command ABI");
_Static_assert(sizeof(ElectronNativeBrowserCommandResultV1) == 48, "result ABI");
