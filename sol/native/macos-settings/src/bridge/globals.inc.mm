static const void* kActionPayloadKey = &kActionPayloadKey;

static napi_env gCallbackEnv = nullptr;
static napi_ref gOnActionRef = nullptr;
static napi_ref gOnCloseRef = nullptr;

static void DisableWritingToolsMenuItems(NSMenu* menu) {
  if (!menu) return;
  SEL selector = NSSelectorFromString(@"setAutomaticallyInsertsWritingToolsItems:");
  if ([menu respondsToSelector:selector]) {
    using SetBoolMessage = void (*)(id, SEL, BOOL);
    reinterpret_cast<SetBoolMessage>(objc_msgSend)(menu, selector, NO);
  }
}
