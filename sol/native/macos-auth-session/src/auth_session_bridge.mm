#import <AppKit/AppKit.h>
#import <AuthenticationServices/AuthenticationServices.h>

#include <node_api.h>
#include <string>

@interface SolAuthSessionPresentationProvider : NSObject <ASWebAuthenticationPresentationContextProviding>
+ (NSWindow*)currentPresentationAnchor;
@end

@implementation SolAuthSessionPresentationProvider

+ (BOOL)isPreferredPresentationAnchor:(NSWindow*)window {
  return window && window.isVisible && ![window isKindOfClass:NSPanel.class];
}

+ (NSWindow*)currentPresentationAnchor {
  NSWindow* keyWindow = [NSApp keyWindow];
  if ([self isPreferredPresentationAnchor:keyWindow]) return keyWindow;

  NSWindow* mainWindow = [NSApp mainWindow];
  if ([self isPreferredPresentationAnchor:mainWindow]) return mainWindow;

  for (NSWindow* window in [NSApp windows]) {
    if ([self isPreferredPresentationAnchor:window]) return window;
  }

  if (keyWindow && keyWindow.isVisible) return keyWindow;
  if (mainWindow && mainWindow.isVisible) return mainWindow;

  for (NSWindow* window in [NSApp windows]) {
    if (window.isVisible) return window;
  }

  return [NSApp windows].firstObject;
}

- (ASPresentationAnchor)presentationAnchorForWebAuthenticationSession:(ASWebAuthenticationSession*)session {
  return [SolAuthSessionPresentationProvider currentPresentationAnchor];
}

@end

namespace {

static ASWebAuthenticationSession* gCurrentSession = nil;
static SolAuthSessionPresentationProvider* gPresentationProvider = nil;
static napi_env gCurrentEnv = nullptr;
static napi_deferred gCurrentDeferred = nullptr;

// #region agent-log H2
NSString* RedactedUrlForOAuthLog(NSURL* url) {
  if (!url) return @"(nil)";
  NSURLComponents* components = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
  NSMutableArray<NSString*>* queryKeys = [NSMutableArray array];
  for (NSURLQueryItem* item in components.queryItems ?: @[]) {
    if (item.name.length > 0) [queryKeys addObject:item.name];
  }
  components.query = nil;
  components.fragment = nil;
  return [NSString stringWithFormat:@"%@ queryKeys=%@",
                                    components.string ?: url.absoluteString,
                                    [queryKeys componentsJoinedByString:@","]];
}
// #endregion agent-log

void ClearCurrentSession() {
  gCurrentSession = nil;
  gPresentationProvider = nil;
  gCurrentEnv = nullptr;
  gCurrentDeferred = nullptr;
}

std::string GetStringArgument(napi_env env, napi_value value) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
    return "";
  }

  std::string result(length + 1, '\0');
  napi_get_value_string_utf8(env, value, result.data(), result.size(), &length);
  result.resize(length);
  return result;
}

napi_value CreateBoolean(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

napi_value CreateString(napi_env env, const char* value) {
  napi_value result;
  napi_create_string_utf8(env, value, NAPI_AUTO_LENGTH, &result);
  return result;
}

void SetNamedProperty(napi_env env, napi_value object, const char* name, napi_value value) {
  napi_set_named_property(env, object, name, value);
}

napi_value CreateResultObject(napi_env env, bool success, NSString* callbackUrl, bool canceled, NSString* errorMessage) {
  napi_value result;
  napi_create_object(env, &result);
  SetNamedProperty(env, result, "success", CreateBoolean(env, success));

  if (callbackUrl.length > 0) {
    SetNamedProperty(env, result, "callbackUrl", CreateString(env, callbackUrl.UTF8String));
  }
  if (canceled) {
    SetNamedProperty(env, result, "canceled", CreateBoolean(env, true));
  }
  if (errorMessage.length > 0) {
    SetNamedProperty(env, result, "error", CreateString(env, errorMessage.UTF8String));
  }

  return result;
}

void ResolveCurrentSession(bool success, NSURL* callbackUrl, bool canceled, NSError* error) {
  if (!gCurrentEnv || !gCurrentDeferred) return;

  napi_handle_scope scope;
  if (napi_open_handle_scope(gCurrentEnv, &scope) != napi_ok) return;

  NSString* errorMessage = nil;
  if (error && !canceled) {
    errorMessage = error.localizedDescription ?: @"Authentication session failed.";
  }

  // #region agent-log H2
  NSLog(@"[OAUTH][H2] macos-auth-session resolve success=%d canceled=%d callback=%@ errorDomain=%@ errorCode=%ld error=%@",
        success ? 1 : 0,
        canceled ? 1 : 0,
        RedactedUrlForOAuthLog(callbackUrl),
        error.domain ?: @"",
        static_cast<long>(error.code),
        errorMessage ?: @"");
  // #endregion agent-log

  napi_value result = CreateResultObject(
    gCurrentEnv,
    success,
    callbackUrl.absoluteString,
    canceled,
    errorMessage);
  napi_resolve_deferred(gCurrentEnv, gCurrentDeferred, result);
  napi_close_handle_scope(gCurrentEnv, scope);

  ClearCurrentSession();
}

bool IsCanceledError(NSError* error) {
  if (!error) return false;
  if (![error.domain isEqualToString:ASWebAuthenticationSessionErrorDomain]) return false;
  return error.code == ASWebAuthenticationSessionErrorCodeCanceledLogin;
}

void StartSessionOnMainQueue(NSString* urlString, NSString* callbackScheme) {
  if (!gCurrentEnv || !gCurrentDeferred) return;

  if (gCurrentSession) {
    // #region agent-log H2
    NSLog(@"[OAUTH][H2] macos-auth-session rejected existing-session");
    // #endregion agent-log
    NSError* error = [NSError errorWithDomain:@"SolAuthSession"
                                         code:1
                                     userInfo:@{NSLocalizedDescriptionKey : @"Another authentication session is already running."}];
    ResolveCurrentSession(false, nil, false, error);
    return;
  }

  NSURL* url = [NSURL URLWithString:urlString];
  if (!url || callbackScheme.length == 0) {
    // #region agent-log H2
    NSLog(@"[OAUTH][H2] macos-auth-session invalid-input hasUrl=%d callbackSchemeLength=%lu",
          url ? 1 : 0,
          static_cast<unsigned long>(callbackScheme.length));
    // #endregion agent-log
    NSError* error = [NSError errorWithDomain:@"SolAuthSession"
                                         code:2
                                     userInfo:@{NSLocalizedDescriptionKey : @"Invalid authentication session URL."}];
    ResolveCurrentSession(false, nil, false, error);
    return;
  }

  if (![SolAuthSessionPresentationProvider currentPresentationAnchor]) {
    // #region agent-log H2
    NSLog(@"[OAUTH][H2] macos-auth-session missing-presentation-anchor windowCount=%lu",
          static_cast<unsigned long>([NSApp windows].count));
    // #endregion agent-log
    NSError* error = [NSError errorWithDomain:@"SolAuthSession"
                                         code:3
                                     userInfo:@{NSLocalizedDescriptionKey : @"Authentication needs an app window to present from."}];
    ResolveCurrentSession(false, nil, false, error);
    return;
  }

  // #region agent-log H2
  NSLog(@"[OAUTH][H2] macos-auth-session start url=%@ callbackScheme=%@ windowCount=%lu",
        RedactedUrlForOAuthLog(url),
        callbackScheme,
        static_cast<unsigned long>([NSApp windows].count));
  // #endregion agent-log

  gPresentationProvider = [SolAuthSessionPresentationProvider new];
  gCurrentSession = [[ASWebAuthenticationSession alloc]
          initWithURL:url
    callbackURLScheme:callbackScheme
    completionHandler:^(NSURL* callbackURL, NSError* error) {
      dispatch_async(dispatch_get_main_queue(), ^{
        // #region agent-log H2
        NSLog(@"[OAUTH][H2] macos-auth-session completion callback=%@ errorDomain=%@ errorCode=%ld",
              RedactedUrlForOAuthLog(callbackURL),
              error.domain ?: @"",
              static_cast<long>(error.code));
        // #endregion agent-log
        if (callbackURL) {
          ResolveCurrentSession(true, callbackURL, false, nil);
          return;
        }
        ResolveCurrentSession(false, nil, IsCanceledError(error), error);
      });
    }];

  gCurrentSession.presentationContextProvider = gPresentationProvider;
  gCurrentSession.prefersEphemeralWebBrowserSession = NO;

  if (![gCurrentSession start]) {
    // #region agent-log H2
    NSLog(@"[OAUTH][H2] macos-auth-session start-returned-false");
    // #endregion agent-log
    NSError* error = [NSError errorWithDomain:@"SolAuthSession"
                                         code:4
                                     userInfo:@{NSLocalizedDescriptionKey : @"Could not start authentication session."}];
    ResolveCurrentSession(false, nil, false, error);
  } else {
    // #region agent-log H2
    NSLog(@"[OAUTH][H2] macos-auth-session start-returned-true");
    // #endregion agent-log
  }
}

napi_value StartAuthSession(napi_env env, napi_callback_info info) {
  napi_value promise;
  napi_deferred deferred;
  napi_create_promise(env, &deferred, &promise);

  if (gCurrentSession || gCurrentDeferred) {
    napi_value result = CreateResultObject(env, false, nil, false, @"Another authentication session is already running.");
    napi_resolve_deferred(env, deferred, result);
    return promise;
  }

  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  if (argc < 2) {
    napi_value result = CreateResultObject(env, false, nil, false, @"Missing authentication session arguments.");
    napi_resolve_deferred(env, deferred, result);
    return promise;
  }

  std::string url = GetStringArgument(env, args[0]);
  std::string callbackScheme = GetStringArgument(env, args[1]);

  // #region agent-log H2
  NSLog(@"[OAUTH][H2] macos-auth-session napi-start urlLength=%zu callbackScheme=%s",
        url.size(),
        callbackScheme.c_str());
  // #endregion agent-log

  gCurrentEnv = env;
  gCurrentDeferred = deferred;

  NSString* nsUrl = [NSString stringWithUTF8String:url.c_str()];
  NSString* nsCallbackScheme = [NSString stringWithUTF8String:callbackScheme.c_str()];

  if ([NSThread isMainThread]) {
    @autoreleasepool {
      StartSessionOnMainQueue(nsUrl, nsCallbackScheme);
    }
  } else {
    dispatch_async(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        StartSessionOnMainQueue(nsUrl, nsCallbackScheme);
      }
    });
  }

  return promise;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
    {"startAuthSession", nullptr, StartAuthSession, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  return exports;
}

} // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
