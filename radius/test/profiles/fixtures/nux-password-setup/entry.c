#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

// Disposable .app entrypoint: preserve the hidden NSWorkspace launch and exact
// PID while collecting startup diagnostics before Electron loads JavaScript.
int main(int argc, char** argv) {
  (void)argc;
  const char* directory = getenv("NUX_FIXTURE_DIR");
  const char* application = getenv("NUX_FIXTURE_ELECTRON_APP");
  if (!directory || !application || !getenv("CODEX_VIRTUAL_DISPLAY_ID")) return 2;
  char log[4096], executable[4096];
  snprintf(log, sizeof(log), "%s/process.log", directory);
  snprintf(executable, sizeof(executable), "%s/Contents/MacOS/Electron", application);
  if (!freopen(log, "a", stdout) || !freopen(log, "a", stderr)) return 3;
  argv[0] = executable;
  execv(executable, argv);
  perror("fixture exec");
  return 4;
}
