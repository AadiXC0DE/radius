// Native renderer regression: row height comes from renderRowsPane, never from
// a test-manufactured RadiusSettingsImportChoiceRow frame.
#define RADIUS_SETTINGS_STUB_ACTION(json) ((void)0)
#import "../src/macos_settings_bridge.mm"

static NSArray<RadiusSettingsImportChoiceRow*>* ImportChoices(NSView* root) {
  NSMutableArray* rows = [NSMutableArray array];
  for (NSView* view in root.subviews) {
    if ([view isKindOfClass:RadiusSettingsImportChoiceRow.class]) [rows addObject:view];
    [rows addObjectsFromArray:ImportChoices(view)];
  }
  return rows;
}

static NSArray<NSString*>* ImportCaptionCorpus(void) {
  NSString* profile = @"Arc · A long source profile name with project details and 日本語 to distinguish otherwise identical Spaces";
  return @[
    @"Arc · Personal · 1 pinned · 20 other · 3 groups",
    [profile stringByAppendingString:@" and another project · 1 pinned · 20 other · 3 groups"],
    [profile stringByAppendingString:@" · Preview after unlock"],
    [profile stringByAppendingString:@" · Preview unavailable"],
    @"Arc · 研究開発とデザインシステム 🚀 équipe العربية — 共同作業のプロファイルと長いスペース名 · 123 pinned · 4567 other · 89 groups",
    [[profile stringByAppendingString:[@"" stringByPaddingToLength:220 withString:@" and another project" startingAtIndex:0]]
      stringByAppendingString:@" · 1 pinned · 20 other · 3 groups"],
    [[@"Arc · " stringByAppendingString:[@"" stringByPaddingToLength:190 withString:@"長い名前Abc" startingAtIndex:0]]
      stringByAppendingString:@" · Preview after unlock"],
  ];
}

static FlippedView* RenderImportChoices(PreferencesWindowController* controller, CGFloat rowWidth,
  NSArray<NSString*>* captions, BOOL selected) {
  FlippedView* page = [[RadiusSettingsPageView alloc] initWithFrame:NSMakeRect(0, 0, rowWidth + 2 * RadiusSettingsPageInset, 600)];
  controller.paneContainer = page;
  NSMutableArray* rows = [NSMutableArray array];
  for (NSUInteger i = 0; i < captions.count; i++) {
    [rows addObject:@{
      @"id" : [NSString stringWithFormat:@"import-select-%lu", (unsigned long)i],
      @"label" : i % 2 ? @"An extremely long Arc Space name — プロジェクトと共同研究" : @"Research Space",
      @"description" : captions[i],
      @"kind" : @"selection",
      @"selected" : @(selected),
      @"enabled" : @YES,
      @"actionPayload" : @{@"type" : @"import-data", @"operation" : @"select", @"id" : @(i)}
    }];
  }
  [controller renderRowsPane:@{@"id" : @"imports", @"rows" : rows}];
  [page layoutSubtreeIfNeeded];
  return page;
}

static CGFloat RequiredImportCaptionHeight(RadiusSettingsImportChoiceRow* row) {
  NSMutableParagraphStyle* paragraph = [NSMutableParagraphStyle new];
  paragraph.lineBreakMode = NSLineBreakByWordWrapping;
  return ceil([row.detail boundingRectWithSize:NSMakeSize(row.detailDrawingRect.size.width, CGFLOAT_MAX)
                                       options:NSStringDrawingUsesLineFragmentOrigin
                                    attributes:@{NSFontAttributeName : [NSFont systemFontOfSize:12], NSParagraphStyleAttributeName : paragraph}
                                       context:nil]
      .size.height);
}

int main(int argc, char** argv) {
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    NSUInteger checks = 0, failures = 0;
    NSMutableArray* cases = [NSMutableArray array];
    PreferencesWindowController* controller = [PreferencesWindowController new];
    for (NSString* theme in @[ @"light", @"dark" ]) {
      for (NSNumber* width in @[ @240, @320, @400, @540, @560, @760 ]) {
        for (NSNumber* selected in @[ @NO, @YES ]) {
          FlippedView* page = RenderImportChoices(controller, width.doubleValue, ImportCaptionCorpus(), selected.boolValue);
          page.appearance = [NSAppearance appearanceNamed:[theme isEqual:@"dark"] ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
          NSArray* rows = ImportChoices(page);
          if (rows.count != ImportCaptionCorpus().count) {
            fprintf(stderr, "Expected all import choices to be rendered\n");
            return 1;
          }
          for (NSUInteger i = 0; i < rows.count; i++) {
            RadiusSettingsImportChoiceRow* row = rows[i];
            CGFloat required = RequiredImportCaptionHeight(row);
            NSRect detail = row.detailDrawingRect;
            BOOL heightFits = required <= NSHeight(detail);
            BOOL contained = NSMinX(detail) >= 0 && NSMaxX(detail) <= NSWidth(row.bounds) - 26 && NSMaxY(detail) <= NSHeight(row.bounds);
            BOOL accessibility = [row.accessibilityHelp isEqual:ImportCaptionCorpus()[i]];
            checks += 3;
            failures += !heightFits + !contained + !accessibility;
            if (!heightFits) fprintf(stderr, "CLIPPED width=%.0f case=%lu theme=%s selected=%d required=%.0f available=%.0f\n",
              width.doubleValue, (unsigned long)i, theme.UTF8String, selected.boolValue, required, NSHeight(detail));
            [cases addObject:@{@"width" : width,
              @"case" : @(i),
              @"theme" : theme,
              @"selected" : selected,
              @"requiredHeight" : @(required),
              @"availableHeight" : @(NSHeight(detail)),
              @"rowHeight" : @(NSHeight(row.bounds)),
              @"textWidth" : @(NSWidth(detail)),
              @"heightFits" : @(heightFits),
              @"contained" : @(contained),
              @"accessibilityComplete" : @(accessibility)}];
          }
        }
      }
    }
    [controller.window close];
    if (argc > 1) {
      NSDictionary* report = @{@"checks" : @(checks),
        @"failures" : @(failures),
        @"cases" : cases};
      [[NSJSONSerialization dataWithJSONObject:report options:NSJSONWritingPrettyPrinted error:nil]
        writeToFile:[NSString stringWithUTF8String:argv[1]]
         atomically:YES];
    }
    printf("Native import choice layout: %lu checks, %lu failures\n", (unsigned long)checks, (unsigned long)failures);
    return failures ? 1 : 0;
  }
}
