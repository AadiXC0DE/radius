#pragma mark - JSON Helpers

static NSDictionary* ParseSnapshotJson(NSString* snapshotJson) {
  if (snapshotJson.length == 0) return nil;
  NSData* data = [snapshotJson dataUsingEncoding:NSUTF8StringEncoding];
  if (!data) return nil;
  NSError* error = nil;
  id object = [NSJSONSerialization JSONObjectWithData:data options:0 error:&error];
  if (error || ![object isKindOfClass:[NSDictionary class]]) return nil;
  return (NSDictionary*)object;
}

static NSString* NativeString(id value, NSString* fallback) {
  return [value isKindOfClass:[NSString class]] && [((NSString*)value) length] > 0 ? (NSString*)value : fallback;
}

static NSDictionary* NativeDictionary(id value) {
  return [value isKindOfClass:[NSDictionary class]] ? (NSDictionary*)value : nil;
}

static NSArray* NativeArray(id value) {
  return [value isKindOfClass:[NSArray class]] ? (NSArray*)value : nil;
}

static id DictionaryValue(id dictionaryLike, NSString* key) {
  NSDictionary* dict = NativeDictionary(dictionaryLike);
  return dict ? [dict objectForKey:key] : nil;
}

static NSArray<NSDictionary*>* SnapshotToolbarItems(NSDictionary* snapshot) {
  id items = DictionaryValue(snapshot, @"toolbarItems");
  return [items isKindOfClass:[NSArray class]] ? (NSArray<NSDictionary*>*)items : @[];
}

static NSDictionary* SnapshotPanes(NSDictionary* snapshot) {
  id panes = DictionaryValue(snapshot, @"panes");
  return [panes isKindOfClass:[NSDictionary class]] ? (NSDictionary*)panes : @{};
}

static NSDictionary* SnapshotPane(NSDictionary* snapshot, NSString* paneId) {
  id pane = [SnapshotPanes(snapshot) objectForKey:paneId];
  return [pane isKindOfClass:[NSDictionary class]] ? (NSDictionary*)pane : nil;
}

static NSString* PaneIdForToolbarItem(NSDictionary* snapshot, NSString* itemId) {
  for (NSDictionary* item in SnapshotToolbarItems(snapshot)) {
    if ([NativeString(DictionaryValue(item, @"id"), @"") isEqualToString:itemId])
      return NativeString(DictionaryValue(item, @"paneId"), @"account");
  }
  return @"account";
}

static NSString* JsonString(NSDictionary* payload) {
  NSData* data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
  if (!data) return nil;
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

static NSDictionary* ActionPayloadForRow(NSDictionary* row) {
  id payload = DictionaryValue(row, @"actionPayload");
  return [payload isKindOfClass:[NSDictionary class]] ? (NSDictionary*)payload : nil;
}

static NSDictionary* RowWithId(NSArray* rows, NSString* rowId) {
  for (NSDictionary* row in rows) {
    if ([NativeString(DictionaryValue(row, @"id"), @"") isEqualToString:rowId]) return row;
  }
  return nil;
}

static NSArray<NSDictionary*>* MenuOptionsForRow(NSDictionary* row) {
  id options = DictionaryValue(row, @"menuOptions");
  return [options isKindOfClass:[NSArray class]] ? (NSArray<NSDictionary*>*)options : @[];
}

static NSArray<NSDictionary*>* SegmentOptionsForRow(NSDictionary* row) {
  id options = DictionaryValue(row, @"segmentOptions");
  return [options isKindOfClass:[NSArray class]] ? (NSArray<NSDictionary*>*)options : @[];
}

// Rows opt into a label + caption layout with `showsDescription`;
// the caption text is the row's `description`.
static NSString* RowCaptionText(NSDictionary* row) {
  id shows = DictionaryValue(row, @"showsDescription");
  if (![shows respondsToSelector:@selector(boolValue)] || ![shows boolValue]) return @"";
  return NativeString(DictionaryValue(row, @"description"), @"");
}
