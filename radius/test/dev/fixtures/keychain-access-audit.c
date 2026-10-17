#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static void record(const char* event, CFDictionaryRef query) {
  const char* path = getenv("RADIUS_KEYCHAIN_AUDIT_PATH");
  if (!path) return;
  char service[256] = "";
  if (query) {
    CFTypeRef value = CFDictionaryGetValue(query, kSecAttrService);
    if (value && CFGetTypeID(value) == CFStringGetTypeID())
      CFStringGetCString(value, service, sizeof(service), kCFStringEncodingUTF8);
  }
  // Only classify our test service. Never log queries, values, or other names.
  int reproduction_service = strcmp(service, "Radius Sentry Reproduction Safe Storage") == 0;
  char line[512];
  int length = snprintf(line, sizeof(line), "{\"pid\":%d,\"event\":\"%s\",\"reproductionService\":%s}\n", getpid(), event, reproduction_service ? "true" : "false");
  int fd = open(path, O_WRONLY | O_CREAT | O_APPEND, 0600);
  if (fd >= 0) { write(fd, line, length); close(fd); }
}
__attribute__((constructor)) static void loaded(void) { record("loaded", NULL); }
static OSStatus denyCopy(CFDictionaryRef query, CFTypeRef* result) {
  record("SecItemCopyMatching", query);
  if (result) *result = NULL;
  return errSecInteractionNotAllowed;
}
static OSStatus denyAdd(CFDictionaryRef query, CFTypeRef* result) {
  record("SecItemAdd", query);
  if (result) *result = NULL;
  return errSecInteractionNotAllowed;
}
static OSStatus denyUpdate(CFDictionaryRef query, CFDictionaryRef attributes) {
  record("SecItemUpdate", query);
  return errSecInteractionNotAllowed;
}
static OSStatus denyDelete(CFDictionaryRef query) {
  record("SecItemDelete", query);
  return errSecInteractionNotAllowed;
}
#define INTERPOSE(replacement, original) \
  __attribute__((used, section("__DATA,__interpose"))) static const struct { const void* replace; const void* original; } interpose_##original = { (const void*)replacement, (const void*)original };
INTERPOSE(denyCopy, SecItemCopyMatching)
INTERPOSE(denyAdd, SecItemAdd)
INTERPOSE(denyUpdate, SecItemUpdate)
INTERPOSE(denyDelete, SecItemDelete)
