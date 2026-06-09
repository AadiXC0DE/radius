// Browser-shell native module: macOS ASWebAuthenticationSession bridge.
//
// Replaces the old "open the auth URL in Chrome app-mode and then puppeteer
// Chrome's windows with AppleScript/Accessibility" approach. The system
// `ASWebAuthenticationSession` (AuthenticationServices.framework) opens the
// authorize URL in a system-managed browser session, captures the redirect to
// our custom callback scheme without any loopback HTTP server, and returns
// focus to Sol on completion — so there are no windows to raise, minimize, or
// hide afterward, and Google accepts it as a real (non-embedded) user agent.
//
// JS surface (mirrors the callback-with-JSON idiom used by the other native
// bridges in this repo):
//
//   startWebAuth(url, callbackScheme, prefersEphemeral, (json) => { ... })
//     -> boolean (true if the session started)
//
// The callback fires exactly once with a JSON string:
//   { "ok": true,  "callbackUrl": "sol://auth/callback?code=...&state=..." }
//   { "ok": false, "canceled": true }                       // user dismissed
//   { "ok": false, "error": "<message>" }                   // anything else
//
//   cancelWebAuth() -> boolean   // cancels an in-flight session, if any.

#import <AppKit/AppKit.h>
#import <AuthenticationServices/AuthenticationServices.h>

#include <node_api.h>
#include <memory>
#include <string>

namespace {

NSString* GetStringArgument(napi_env env, napi_value value) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
    return nil;
  }
  std::string buffer(length + 1, '\0');
  if (napi_get_value_string_utf8(env, value, buffer.data(), buffer.size(),
        &length) != napi_ok) {
    return nil;
  }
  return [[NSString alloc] initWithUTF8String:buffer.c_str()];
}

bool GetBoolArgument(napi_env env, napi_value value, bool fallback) {
  bool result = fallback;
  if (napi_get_value_bool(env, value, &result) != napi_ok) {
    return fallback;
  }
  return result;
}

napi_value CreateBoolean(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

struct ResultPayload {
  std::string json;
};

void TsfnInvokeJsCallback(napi_env env, napi_value js_callback, void* /*ctx*/,
  void* data) {
  std::unique_ptr<ResultPayload> payload(static_cast<ResultPayload*>(data));
  if (!env || !js_callback) return;
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  napi_value arg;
  napi_create_string_utf8(env, payload->json.c_str(), payload->json.size(),
    &arg);
  napi_call_function(env, undefined, js_callback, 1, &arg, nullptr);
}

NSString* JsonEscape(NSString* value) {
  NSData* data = [NSJSONSerialization dataWithJSONObject:@[ value ?: @"" ]
                                                 options:0
                                                   error:nil];
  if (!data) return @"\"\"";
  NSString* wrapped = [[NSString alloc] initWithData:data
                                            encoding:NSUTF8StringEncoding];
  // Strip the surrounding array brackets the serializer added.
  return [wrapped substringWithRange:NSMakeRange(1, wrapped.length - 2)];
}

} // namespace

// Presentation anchor provider — ASWebAuthenticationSession uses this window
// only as a *placement hint* for where the system opens the browser auth
// window (macOS gives no API to size or position it directly). Anchoring to a
// window that's in a macOS fullscreen Space makes the browser open fullscreen
// too, so we prefer a normal (non-fullscreen) visible window when one exists.
@interface BSWebAuthPresentationProvider
    : NSObject <ASWebAuthenticationPresentationContextProviding>
@end

@implementation BSWebAuthPresentationProvider
- (ASPresentationAnchor)presentationAnchorForWebAuthenticationSession:
  (ASWebAuthenticationSession*)session {
  NSApplication* app = NSApplication.sharedApplication;
  for (NSWindow* window in app.windows) {
    if (!window.isVisible) continue;
    if ((window.styleMask & NSWindowStyleMaskFullScreen) != 0) continue;
    return window;
  }
  return app.keyWindow ?: app.mainWindow ?
                                         : app.windows.firstObject;
}
@end

namespace {

// All access happens on the main (AppKit/JS) thread, so plain statics are safe.
ASWebAuthenticationSession* g_session = nil;
BSWebAuthPresentationProvider* g_presentationProvider = nil;
napi_threadsafe_function g_tsfn = nullptr;

void EmitResult(NSString* json) {
  if (!g_tsfn) return;
  auto* payload = new ResultPayload{};
  payload->json = std::string([json UTF8String]);
  napi_call_threadsafe_function(g_tsfn, payload, napi_tsfn_blocking);
  napi_release_threadsafe_function(g_tsfn, napi_tsfn_release);
  g_tsfn = nullptr;
}

void TeardownSession() {
  g_session = nil;
  g_presentationProvider = nil;
}

napi_value StartWebAuth(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return CreateBoolean(env, false);

  NSString* urlString = GetStringArgument(env, args[0]);
  NSString* scheme = GetStringArgument(env, args[1]);
  bool prefersEphemeral = GetBoolArgument(env, args[2], false);

  NSURL* url = urlString ? [NSURL URLWithString:urlString] : nil;
  if (!url || scheme.length == 0) return CreateBoolean(env, false);

  // Only one session at a time. Cancel any leftover before starting.
  if (g_session) {
    [g_session cancel];
    TeardownSession();
  }
  if (g_tsfn) {
    napi_release_threadsafe_function(g_tsfn, napi_tsfn_release);
    g_tsfn = nullptr;
  }

  napi_value resourceName;
  napi_create_string_utf8(env, "WebAuthSession", NAPI_AUTO_LENGTH,
    &resourceName);
  if (napi_create_threadsafe_function(env, args[3], nullptr, resourceName, 0, 1,
        nullptr, nullptr, nullptr,
        TsfnInvokeJsCallback,
        &g_tsfn) != napi_ok) {
    return CreateBoolean(env, false);
  }

  g_presentationProvider = [[BSWebAuthPresentationProvider alloc] init];

  ASWebAuthenticationSession* session = [[ASWebAuthenticationSession alloc]
          initWithURL:url
    callbackURLScheme:scheme
    completionHandler:^(NSURL* callbackURL, NSError* error) {
      NSString* json;
      if (error) {
        BOOL canceled =
          [error.domain
            isEqualToString:ASWebAuthenticationSessionErrorDomain] &&
          error.code == ASWebAuthenticationSessionErrorCodeCanceledLogin;
        if (canceled) {
          json = @"{\"ok\":false,\"canceled\":true}";
        } else {
          json = [NSString
            stringWithFormat:@"{\"ok\":false,\"error\":%@}",
            JsonEscape(error.localizedDescription
                         ?: @"Web authentication failed")];
        }
      } else if (callbackURL) {
        json = [NSString
          stringWithFormat:@"{\"ok\":true,\"callbackUrl\":%@}",
          JsonEscape(callbackURL.absoluteString)];
      } else {
        json = @"{\"ok\":false,\"error\":\"No callback URL returned\"}";
      }
      EmitResult(json);
      TeardownSession();
    }];

  session.presentationContextProvider = g_presentationProvider;
  session.prefersEphemeralWebBrowserSession = prefersEphemeral;
  g_session = session;

  BOOL started = [session start];
  if (!started) {
    EmitResult(@"{\"ok\":false,\"error\":\"Failed to start web auth session\"}");
    TeardownSession();
    return CreateBoolean(env, false);
  }
  return CreateBoolean(env, true);
}

napi_value CancelWebAuth(napi_env env, napi_callback_info info) {
  (void)info;
  if (!g_session) return CreateBoolean(env, false);
  [g_session cancel];
  TeardownSession();
  if (g_tsfn) {
    napi_release_threadsafe_function(g_tsfn, napi_tsfn_release);
    g_tsfn = nullptr;
  }
  return CreateBoolean(env, true);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptors[] = {
    {"startWebAuth", nullptr, StartWebAuth, nullptr, nullptr, nullptr,
      napi_default, nullptr},
    {"cancelWebAuth", nullptr, CancelWebAuth, nullptr, nullptr, nullptr,
      napi_default, nullptr},
  };
  napi_define_properties(env, exports, 2, descriptors);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)

} // namespace
