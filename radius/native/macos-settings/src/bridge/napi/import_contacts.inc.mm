// Only called after Bring In. Discovery must never request Contacts permission.
struct RadiusContactsImport {
  napi_async_work work;
  napi_deferred deferred;
  std::string json;
  std::string error;
};
static napi_value ReadImportContact(napi_env env, napi_callback_info info) {
  auto* task = new RadiusContactsImport{};
  napi_value promise, name;
  napi_create_promise(env, &task->deferred, &promise);
  napi_create_string_utf8(env, "Radius My Card import", NAPI_AUTO_LENGTH, &name);
  napi_create_async_work(env, nullptr, name, [](napi_env, void* raw) {
    auto* task = static_cast<RadiusContactsImport*>(raw);
    @autoreleasepool {
      // TCC terminates processes that request Contacts without a usage string.
      // Packaged Radius supplies it; generic development Electron does not.
      NSString* usage = [[NSBundle mainBundle] objectForInfoDictionaryKey:@"NSContactsUsageDescription"];
      if (![usage isKindOfClass:NSString.class] || usage.length == 0) {
        task->error = "Import from Contacts requires a packaged Radius build with Contacts permission support.";
        return;
      }
      CNContactStore* store = [[CNContactStore alloc] init];
      __block BOOL allowed = [CNContactStore authorizationStatusForEntityType:CNEntityTypeContacts] == CNAuthorizationStatusAuthorized;
      if ([CNContactStore authorizationStatusForEntityType:CNEntityTypeContacts] == CNAuthorizationStatusNotDetermined) {
        dispatch_semaphore_t done = dispatch_semaphore_create(0);
        [store requestAccessForEntityType:CNEntityTypeContacts completionHandler:^(BOOL granted, NSError* error) {
          allowed = granted; dispatch_semaphore_signal(done);
        }];
        dispatch_semaphore_wait(done, DISPATCH_TIME_FOREVER);
      }
      if (!allowed) { task->error = "Allow Radius to access Contacts, then try again."; return; }
      NSError* error = nil;
      CNContact* contact = [store unifiedMeContactWithKeysToFetch:@[CNContactGivenNameKey, CNContactFamilyNameKey, CNContactOrganizationNameKey, CNContactPostalAddressesKey, CNContactEmailAddressesKey, CNContactPhoneNumbersKey] error:&error];
      if (!contact) { task->error = "Set your My Card in Contacts, then try again."; return; }
      NSMutableArray* addresses = [NSMutableArray array];
      for (CNLabeledValue<CNPostalAddress*>* item in contact.postalAddresses) {
        CNPostalAddress* postal = item.value;
        if (!postal.street.length) continue;
        NSDictionary* values = @{
          @"NAME_FULL": [[NSString stringWithFormat:@"%@ %@", contact.givenName, contact.familyName] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet],
          @"COMPANY_NAME": contact.organizationName, @"ADDRESS_HOME_STREET_ADDRESS": postal.street,
          @"ADDRESS_HOME_CITY": postal.city, @"ADDRESS_HOME_STATE": postal.state,
          @"ADDRESS_HOME_ZIP": postal.postalCode, @"ADDRESS_HOME_COUNTRY": postal.ISOCountryCode.uppercaseString,
          @"EMAIL_ADDRESS": contact.emailAddresses.firstObject.value ?: @"",
          @"PHONE_HOME_WHOLE_NUMBER": contact.phoneNumbers.firstObject.value.stringValue ?: @""
        };
        NSMutableArray* fields = [NSMutableArray array];
        for (NSString* type in values) if ([values[type] length]) [fields addObject:@{@"type":type, @"value":values[type]}];
        [addresses addObject:@{@"fields":fields}];
      }
      NSData* data = [NSJSONSerialization dataWithJSONObject:addresses options:0 error:&error];
      if (!data) { task->error = "Could not read your contact card."; return; }
      task->json.assign(static_cast<const char*>(data.bytes), data.length);
    }
  }, [](napi_env env, napi_status status, void* raw) {
    auto* task = static_cast<RadiusContactsImport*>(raw);
    napi_value value;
    if (status != napi_ok || !task->error.empty()) {
      napi_value message;
      napi_create_string_utf8(env, task->error.empty() ? "Contacts import stopped." : task->error.c_str(), NAPI_AUTO_LENGTH, &message);
      napi_create_error(env, nullptr, message, &value); napi_reject_deferred(env, task->deferred, value);
    } else {
      napi_create_string_utf8(env, task->json.c_str(), task->json.size(), &value); napi_resolve_deferred(env, task->deferred, value);
    }
    napi_delete_async_work(env, task->work); delete task;
  }, task, &task->work);
  napi_queue_async_work(env, task->work);
  return promise;
}
