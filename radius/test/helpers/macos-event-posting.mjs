import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import console from 'node:console'
import process from 'node:process'

let cached

/**
 * Whether this process tree may post synthetic CGEvents (kCGHIDEventTap).
 * macOS drops posted events silently without the Accessibility grant, so a
 * test that drives the real pointer or keyboard must skip, not fail, when the
 * grant is absent (CI runners, fresh machines). The probe runs as a child the
 * same way the tests' click/drag/type helpers do, so it inherits the same
 * responsible process for the TCC check.
 */
export function macosEventPostingAccess() {
  if (cached) return cached
  if (process.platform !== 'darwin') {
    cached = { allowed: false, reason: 'native CGEvent input requires macOS' }
    return cached
  }
  const dir = mkdtempSync(join(tmpdir(), 'radius-cgevent-access-'))
  const source = join(dir, 'probe.m')
  const binary = join(dir, 'probe')
  // Exit 1: no posting grant. Exit 2: the GUI session is not on the console
  // or its screen is locked, so posted events reach loginwindow, not apps.
  writeFileSync(source, `#import <ApplicationServices/ApplicationServices.h>
#import <stdio.h>
int main(void) {
  if (!CGPreflightPostEventAccess()) return 1;
  CFDictionaryRef session = CGSessionCopyCurrentDictionary();
  if (!session) return 2;
  CFBooleanRef onConsole = CFDictionaryGetValue(session, kCGSessionOnConsoleKey);
  CFBooleanRef locked = CFDictionaryGetValue(session, CFSTR("CGSSessionScreenIsLocked"));
  bool usable = onConsole && CFBooleanGetValue(onConsole) && !(locked && CFBooleanGetValue(locked));
  fprintf(stderr, "onConsole=%d locked=%d\\n", onConsole ? CFBooleanGetValue(onConsole) : -1, locked ? CFBooleanGetValue(locked) : -1);
  CFRelease(session);
  return usable ? 0 : 2;
}
`)
  const compile = spawnSync('/usr/bin/clang', ['-framework', 'ApplicationServices', source, '-o', binary], { encoding: 'utf8' })
  if (compile.status !== 0) {
    cached = { allowed: false, reason: `could not build the CGEvent access probe: ${compile.stderr.trim()}` }
    return cached
  }
  const probe = spawnSync(binary, [], { encoding: 'utf8' })
  cached = probe.status === 0
    ? { allowed: true, reason: '' }
    : probe.status === 2
      ? { allowed: false, reason: `the GUI session cannot receive posted input (${probe.stderr.trim() || 'no session'}); native input would be dropped` }
      : { allowed: false, reason: 'this process may not post CGEvents (grant Accessibility to the test runner); native input would be dropped' }
  console.log(`[native-input] CGEvent posting: ${cached.allowed ? 'usable' : cached.reason} ${probe.stderr.trim()}`)
  return cached
}
