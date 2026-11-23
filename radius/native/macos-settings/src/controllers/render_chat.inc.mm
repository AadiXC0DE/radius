#pragma mark - Rendering: Chat

static const void* kChatDefaultPayloadKey = &kChatDefaultPayloadKey;
static const void* kChatIsDefaultProviderKey = &kChatIsDefaultProviderKey;
static const void* kChatIsConfiguredHarnessKey = &kChatIsConfiguredHarnessKey;
static const void* kChatDisconnectPayloadKey = &kChatDisconnectPayloadKey;
static const void* kChatMenuActionLabelKey = &kChatMenuActionLabelKey;
static const void* kChatSecondaryPayloadKey = &kChatSecondaryPayloadKey;
static const void* kChatSecondaryActionLabelKey = &kChatSecondaryActionLabelKey;
static const void* kChatApiKeyFieldKey = &kChatApiKeyFieldKey;
static const void* kChatApiKeySaveButtonKey = &kChatApiKeySaveButtonKey;
static const void* kChatApiKeyRemoveButtonKey = &kChatApiKeyRemoveButtonKey;
static const void* kChatApiKeySiblingButtonKey = &kChatApiKeySiblingButtonKey;
static const void* kChatApiKeySaveSpinnerKey = &kChatApiKeySaveSpinnerKey;
static const void* kChatApiKeyConfiguredMaskKey = &kChatApiKeyConfiguredMaskKey;
static const void* kChatApiKeyRemovePayloadKey = &kChatApiKeyRemovePayloadKey;
static const void* kChatAdvancedSetupHelpTitleKey = &kChatAdvancedSetupHelpTitleKey;
static const void* kChatAdvancedSetupHelpTextKey = &kChatAdvancedSetupHelpTextKey;
static const void* kChatAdvancedSetupHelpDocsURLKey = &kChatAdvancedSetupHelpDocsURLKey;
static const void* kChatSetupLaneAgentIdKey = &kChatSetupLaneAgentIdKey;
static const void* kChatSetupLaneRuntimeProviderKey = &kChatSetupLaneRuntimeProviderKey;
static const void* kChatSetupLaneIdsKey = &kChatSetupLaneIdsKey;
static NSString* const kChatProviderTableColumnIdentifier = @"provider";
static NSString* const kChatProviderCellIdentifier = @"ChatProviderCell";
static NSString* const kChatConfiguredApiKeyMaskValue = @"radius-configured-api-key-mask";
static const CGFloat kChatApiKeyActionButtonGap = 0.0;

static void ConfigureChatApiKeyField(NSSecureTextField* field, NSString* placeholder, BOOL hasConfiguredApiKey) {
  field.placeholderString = placeholder;
  field.font = [NSFont systemFontOfSize:13];
  field.controlSize = NSControlSizeRegular;
  field.bezelStyle = NSTextFieldRoundedBezel;
  field.drawsBackground = YES;

  // API keys routinely exceed the visible width. Keep the secure editor on
  // one horizontally scrolling line so AppKit follows the insertion point
  // instead of clipping the masked glyphs at the field edge.
  field.cell.usesSingleLineMode = YES;
  field.cell.wraps = NO;
  field.cell.scrollable = YES;
  field.cell.lineBreakMode = NSLineBreakByClipping;

  if (hasConfiguredApiKey) {
    // This is deliberately synthetic content, not the saved credential. Using
    // secure-field content instead of placeholder text gives configured keys
    // the normal dark masked appearance without loading the key into the UI.
    field.stringValue = kChatConfiguredApiKeyMaskValue;
    field.toolTip = @"An API key is configured. Enter a new key to replace it.";
    objc_setAssociatedObject(field, kChatApiKeyConfiguredMaskKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
}

static NSString* ChatApiKeyReplacementAfterEditingConfiguredMask(NSString* value) {
  NSString* mask = kChatConfiguredApiKeyMaskValue;
  NSUInteger maskLength = mask.length;
  NSUInteger valueLength = value.length;
  NSUInteger prefixLength = 0;
  while (prefixLength < maskLength && prefixLength < valueLength && [mask characterAtIndex:prefixLength] == [value characterAtIndex:prefixLength]) {
    prefixLength++;
  }

  NSUInteger suffixLength = 0;
  while (suffixLength < maskLength - prefixLength && suffixLength < valueLength - prefixLength && [mask characterAtIndex:maskLength - suffixLength - 1] == [value characterAtIndex:valueLength - suffixLength - 1]) {
    suffixLength++;
  }

  return [value substringWithRange:NSMakeRange(prefixLength, valueLength - prefixLength - suffixLength)];
}

static void AttachChatApiKeyActionSpinner(NSButton* button) {
  if (!button) return;
  NSRect spinnerFrame = NSMakeRect(
    floor((NSWidth(button.bounds) - 16.0) / 2.0), floor((NSHeight(button.bounds) - 16.0) / 2.0), 16.0, 16.0);
  NSProgressIndicator* spinner = [[NSProgressIndicator alloc] initWithFrame:spinnerFrame];
  spinner.style = NSProgressIndicatorStyleSpinning;
  spinner.controlSize = NSControlSizeSmall;
  spinner.indeterminate = YES;
  spinner.displayedWhenStopped = NO;
  spinner.hidden = YES;
  spinner.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin | NSViewMinYMargin | NSViewMaxYMargin;
  [button addSubview:spinner];

  objc_setAssociatedObject(button, kChatApiKeySaveSpinnerKey, spinner, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

static void AttachChatApiKeyActionControls(NSSecureTextField* field, NSButton* saveButton, NSButton* removeButton) {
  AttachChatApiKeyActionSpinner(saveButton);
  AttachChatApiKeyActionSpinner(removeButton);

  objc_setAssociatedObject(field, kChatApiKeySaveButtonKey, saveButton, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(field, kChatApiKeyRemoveButtonKey, removeButton, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(saveButton, kChatApiKeyFieldKey, field, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(saveButton, kChatApiKeySiblingButtonKey, removeButton, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  if (removeButton) {
    objc_setAssociatedObject(removeButton, kChatApiKeyFieldKey, field, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    objc_setAssociatedObject(removeButton, kChatApiKeySiblingButtonKey, saveButton, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
}

static NSString* ChatProviderSetupStatus(NSDictionary* agent) {
  NSString* setupStatus = NativeString(DictionaryValue(agent, @"setupStatus"), @"");
  if (setupStatus.length > 0) return setupStatus;

  NSString* connectionStatus = NativeString(DictionaryValue(agent, @"connectionStatus"), @"disconnected");
  if ([connectionStatus isEqualToString:@"connected"]) return @"configured";
  if ([connectionStatus isEqualToString:@"connecting"]) return @"configuring";
  return @"missing";
}

static BOOL ChatProviderIsConfigured(NSDictionary* agent) {
  return [ChatProviderSetupStatus(agent) isEqualToString:@"configured"];
}

static BOOL ChatProviderHasConfiguredApiKey(NSDictionary* lane) {
  NSString* credentialType = NativeString(DictionaryValue(lane, @"credentialType"), @"");
  return [credentialType isEqualToString:@"api-key"] && ChatProviderIsConfigured(lane);
}

static BOOL ChatProviderIsConfiguring(NSDictionary* agent) {
  return [ChatProviderSetupStatus(agent) isEqualToString:@"configuring"];
}

static NSString* ChatProviderStatusLabel(NSDictionary* agent) {
  if (ChatProviderIsConfigured(agent)) return @"Configured";
  if (ChatProviderIsConfiguring(agent)) return @"Configuring";
  return @"Needs setup";
}

static NSString* ChatProviderConnectionLabel(NSDictionary* agent) {
  NSString* connectionLabel = ChatProviderIsConfigured(agent) ? @"Connected" : @"Not connected";
  NSArray* setupLanes = NativeArray(DictionaryValue(agent, @"setupLanes")) ?: @[];
  if (setupLanes.count == 0) return connectionLabel;

  NSString* activeSetupLaneId = NativeString(DictionaryValue(agent, @"activeSetupLaneId"), @"");
  NSDictionary* activeLane = nil;
  if (activeSetupLaneId.length > 0) {
    for (NSDictionary* lane in setupLanes) {
      if ([NativeString(DictionaryValue(lane, @"id"), @"") isEqualToString:activeSetupLaneId]) {
        activeLane = NativeDictionary(lane);
        break;
      }
    }
  }
  if (!activeLane) {
    for (NSDictionary* lane in setupLanes) {
      id activeValue = DictionaryValue(lane, @"active");
      if ([activeValue respondsToSelector:@selector(boolValue)] && [activeValue boolValue]) {
        activeLane = NativeDictionary(lane);
        break;
      }
    }
  }
  if (!activeLane && setupLanes.count == 1) {
    activeLane = NativeDictionary(setupLanes.firstObject);
  }
  if (!activeLane) return connectionLabel;

  NSString* credentialType = NativeString(DictionaryValue(activeLane, @"credentialType"), @"");
  NSString* laneLabel = NativeString(DictionaryValue(activeLane, @"label"), @"");
  NSString* normalizedLaneLabel = laneLabel.lowercaseString ?: @"";
  NSString* sourceLabel = @"";
  if ([credentialType isEqualToString:@"api-key"] || [normalizedLaneLabel containsString:@"api key"]) {
    sourceLabel = @"API Key";
  } else if ([normalizedLaneLabel containsString:@"cli"] || [credentialType isEqualToString:@"ambient"] || [credentialType isEqualToString:@"oauth"]) {
    sourceLabel = @"CLI";
  }

  return sourceLabel.length > 0
    ? [NSString stringWithFormat:@"%@ · %@", connectionLabel, sourceLabel]
    : connectionLabel;
}

// The subscription lane signs in with the provider account; "CLI" is how it is
// stored, not what the person is choosing between.
static NSString* ChatSetupLaneAccountLabel(NSString* agentId) {
  if ([agentId isEqualToString:@"claude-code"]) return @"Claude account";
  if ([agentId isEqualToString:@"codex"]) return @"Codex account";
  return @"Account";
}

static NSColor* ChatProviderStatusColor(NSDictionary* agent) {
  if (ChatProviderIsConfigured(agent)) return [NSColor systemGreenColor];
  if (ChatProviderIsConfiguring(agent)) return [NSColor systemYellowColor];
  return [NSColor systemGrayColor];
}

static NSString* ChatProviderPreferenceValue(NSDictionary* agent) {
  NSString* fallback = NativeString(DictionaryValue(agent, @"id"), @"");
  return NativeString(DictionaryValue(agent, @"preferenceValue"), fallback);
}

static BOOL ChatProviderIsDefaultRow(NSDictionary* agent, NSString* defaultId) {
  id explicitDefault = DictionaryValue(agent, @"defaultProvider");
  if ([explicitDefault respondsToSelector:@selector(boolValue)]) {
    return [explicitDefault boolValue];
  }
  NSString* preferenceValue = ChatProviderPreferenceValue(agent) ?: @"";
  return [preferenceValue isEqualToString:defaultId ?: @""];
}

static BOOL ChatProviderButtonTitlePrefersSecondaryStyle(NSString* title) {
  NSString* normalizedTitle = [title stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] ?: @"";
  return [normalizedTitle isEqualToString:@"Configure"] ||
         [normalizedTitle hasPrefix:@"Configure "] ||
         [normalizedTitle hasPrefix:@"Open "] ||
         [normalizedTitle hasPrefix:@"Setup "] ||
         [normalizedTitle isEqualToString:@"Disconnect"];
}

static BOOL ChatProviderButtonDebugLoggingEnabled(void) {
  NSString* value = NSProcessInfo.processInfo.environment[@"RADIUS_DEBUG_SETTINGS_PROVIDER_BUTTONS"];
  return [value isEqualToString:@"1"] ||
         [value caseInsensitiveCompare:@"true"] == NSOrderedSame ||
         [value caseInsensitiveCompare:@"yes"] == NSOrderedSame;
}

static CGFloat ChatProviderMeasuredTextWidth(NSString* text, NSFont* font) {
  NSString* value = text ?: @"";
  NSDictionary* attributes = @{ NSFontAttributeName : font ?: [NSFont systemFontOfSize:13] };
  return ceil([value sizeWithAttributes:attributes].width);
}

static CGFloat ChatProviderActionButtonWidth(NSString* title) {
  CGFloat measuredWidth = ChatProviderMeasuredTextWidth(title, [NSFont systemFontOfSize:13]) + 26.0;
  return MIN(168.0, MAX(96.0, measuredWidth));
}

static CGFloat ChatProviderStatusBadgeWidth(NSString* status) {
  CGFloat measuredWidth = ChatProviderMeasuredTextWidth(status, [NSFont systemFontOfSize:11 weight:NSFontWeightSemibold]) + 28.0;
  return MIN(132.0, MAX(96.0, measuredWidth));
}

- (NSArray<NSDictionary*>*)chatAgentRowsForPane:(NSDictionary*)pane {
  NSDictionary* chat = NativeDictionary(DictionaryValue(pane, @"chat")) ?: @{};
  return NativeArray(DictionaryValue(chat, @"agentRows")) ?: @[];
}

- (NSArray<NSDictionary*>*)chatDefaultOptionsForPane:(NSDictionary*)pane {
  NSDictionary* chat = NativeDictionary(DictionaryValue(pane, @"chat")) ?: @{};
  return NativeArray(DictionaryValue(chat, @"defaultAgentOptions")) ?: @[];
}

- (NSString*)defaultChatAgentIdForPane:(NSDictionary*)pane {
  for (NSDictionary* option in [self chatDefaultOptionsForPane:pane]) {
    id selected = DictionaryValue(option, @"selected");
    if ([selected respondsToSelector:@selector(boolValue)] && [selected boolValue]) {
      return NativeString(DictionaryValue(option, @"id"), @"");
    }
  }
  return @"";
}

- (NSDictionary*)selectedChatAgentForPane:(NSDictionary*)pane {
  NSArray<NSDictionary*>* agents = [self chatAgentRowsForPane:pane];
  NSString* defaultId = [self defaultChatAgentIdForPane:pane];
  NSString* selectedId = self.selectedChatAgentId.length > 0 ? self.selectedChatAgentId : defaultId;

  if (selectedId.length > 0) {
    for (NSDictionary* agent in agents) {
      if ([NativeString(DictionaryValue(agent, @"id"), @"") isEqualToString:selectedId]) {
        return agent;
      }
    }
  }

  return agents.firstObject;
}

- (NSDictionary*)chatAgentWithId:(NSString*)agentId inPane:(NSDictionary*)pane {
  if (agentId.length == 0) return nil;
  for (NSDictionary* agent in [self chatAgentRowsForPane:pane]) {
    if ([NativeString(DictionaryValue(agent, @"id"), @"") isEqualToString:agentId]) {
      return agent;
    }
  }
  return nil;
}

- (NSDictionary*)defaultSelectionPayloadForAgentId:(NSString*)agentId inPane:(NSDictionary*)pane {
  for (NSDictionary* option in [self chatDefaultOptionsForPane:pane]) {
    if ([NativeString(DictionaryValue(option, @"id"), @"") isEqualToString:agentId]) {
      return ActionPayloadForRow(option);
    }
  }
  return nil;
}

- (NSDictionary*)disconnectPayloadForAgent:(NSDictionary*)agent {
  id payload = DictionaryValue(agent, @"disconnectActionPayload");
  return [payload isKindOfClass:[NSDictionary class]] ? (NSDictionary*)payload : nil;
}

- (void)applyChatButtonStyle:(NSString*)style title:(NSString*)title enabled:(BOOL)enabled toButton:(NSButton*)button {
  NSString* requestedStyle = style ?: @"";
  BOOL forcedSecondary = ChatProviderButtonTitlePrefersSecondaryStyle(title);
  NSString* buttonStyle = forcedSecondary ? @"secondary" : requestedStyle;
  if ([button isKindOfClass:RadiusSettingsActionButton.class]) {
    ((RadiusSettingsActionButton*)button).prominent = ![buttonStyle isEqual:@"secondary"] && ![buttonStyle isEqual:@"menu"];
    ((RadiusSettingsActionButton*)button).plain = [buttonStyle isEqual:@"menu"];
  }

  if ([buttonStyle isEqualToString:@"menu"]) {
    button.title = @"\u22EF";
    button.enabled = YES;
    button.bordered = NO;
    button.bezelStyle = NSBezelStyleRounded;
    button.font = [NSFont systemFontOfSize:18 weight:NSFontWeightMedium];
    button.action = @selector(showChatAgentMenu:);
    if (@available(macOS 11.0, *)) {
      button.bezelColor = nil;
      button.contentTintColor = HexColor(0x7B7575);
    }
    if (ChatProviderButtonDebugLoggingEnabled()) {
      NSLog(@"[macos-settings:provider-buttons] apply title=%@ requestedStyle=%@ resolvedStyle=%@ forcedSecondary=%@ enabled=yes menu=yes",
            title ?: @"",
            requestedStyle,
            buttonStyle,
            forcedSecondary ? @"yes" : @"no");
    }
    return;
  }

  button.title = title ?: @"";
  button.enabled = enabled;
  button.bordered = YES;
  button.bezelStyle = NSBezelStyleRounded;
  button.action = @selector(performNativeRowAction:);
  button.font =
    [buttonStyle isEqualToString:@"secondary"]
      ? [NSFont systemFontOfSize:13]
      : [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
  button.controlSize = NSControlSizeRegular;

  if (@available(macOS 11.0, *)) {
    if ([buttonStyle isEqualToString:@"secondary"]) {
      button.bezelColor = nil;
      button.contentTintColor = enabled ? nil : HexColor(0x7B7474);
      if (!enabled) {
        SettingsApplyButtonTitleColor(button, HexColor(0x7B7474));
      }
    } else if (enabled) {
      button.bezelColor = [NSColor systemBlueColor];
      button.contentTintColor = [NSColor whiteColor];
      SettingsApplyButtonTitleColor(button, [NSColor whiteColor]);
    } else {
      button.bezelColor = nil;
      button.contentTintColor = HexColor(0x7B7474);
      SettingsApplyButtonTitleColor(button, HexColor(0x7B7474));
    }
  } else if (![buttonStyle isEqualToString:@"secondary"] && enabled) {
    SettingsApplyButtonTitleColor(button, [NSColor whiteColor]);
  }

  if (ChatProviderButtonDebugLoggingEnabled()) {
    id bezelColor = @"unavailable";
    id contentTintColor = @"unavailable";
    if (@available(macOS 11.0, *)) {
      bezelColor = button.bezelColor ?: @"nil";
      contentTintColor = button.contentTintColor ?: @"nil";
    }
    id attributedTitleColor = @"nil";
    if (button.attributedTitle.length > 0) {
      attributedTitleColor = [button.attributedTitle attribute:NSForegroundColorAttributeName
                                                        atIndex:0
                                                 effectiveRange:nil] ?: @"nil";
    }
    NSLog(@"[macos-settings:provider-buttons] apply title=%@ requestedStyle=%@ resolvedStyle=%@ forcedSecondary=%@ enabled=%@ bezelColor=%@ contentTintColor=%@ attributedTitleColor=%@",
          title ?: @"",
          requestedStyle,
          buttonStyle,
          forcedSecondary ? @"yes" : @"no",
          enabled ? @"yes" : @"no",
          bezelColor,
          contentTintColor,
          attributedTitleColor);
  }
}

- (NSTextField*)makeChatLabel:(NSString*)text
                         font:(NSFont*)font
                        color:(NSColor*)color
                        frame:(NSRect)frame {
  NSTextField* label = [NSTextField labelWithString:text ?: @""];
  label.font = font;
  label.textColor = color;
  label.lineBreakMode = NSLineBreakByTruncatingTail;
  label.frame = frame;
  return label;
}

- (CGFloat)addChatSectionHeader:(NSString*)title
                         startY:(CGFloat)y
                          width:(CGFloat)width
                       document:(NSView*)document {
  CGFloat contentX = 0.0;
  CGFloat contentWidth = MAX(0.0, width - (contentX * 2.0));
  NSTextField* header = [self makeChatLabel:title
                                       font:[NSFont systemFontOfSize:13 weight:NSFontWeightSemibold]
                                      color:[NSColor labelColor]
                                      frame:NSMakeRect(contentX, y, contentWidth, 18.0)];
  [document addSubview:header];
  return y + 24.0;
}

- (FlippedView*)addChatDetailCardAtY:(CGFloat)y
                               width:(CGFloat)width
                              height:(CGFloat)height
                            document:(NSView*)document {
  CGFloat cardX = 0.0;
  CGFloat cardWidth = MAX(0.0, width - (cardX * 2.0));
  FlippedView* card = [[FlippedView alloc] initWithFrame:NSMakeRect(cardX, y, cardWidth, height)];
  card.wantsLayer = YES;
  card.layer.backgroundColor = SettingsCardBackgroundColorForView(document).CGColor;
  card.layer.cornerRadius = RadiusSettingsGroupRadius;
  card.layer.borderColor = SettingsCardBorderColorForView(document).CGColor;
  card.layer.borderWidth = 0.0;
  [document addSubview:card];
  return card;
}

- (void)addChatStatusBadgeForRow:(NSDictionary*)row
                          inCard:(NSView*)card
                            yPos:(CGFloat)yPos {
  NSString* status = ChatProviderStatusLabel(row);
  NSColor* statusColor = ChatProviderStatusColor(row);
  CGFloat badgeWidth = ChatProviderStatusBadgeWidth(status);
  CGFloat badgeX = MAX(14.0, card.frame.size.width - badgeWidth - 14.0);
  NSView* badge = [[NSView alloc] initWithFrame:NSMakeRect(badgeX, yPos, badgeWidth, 22.0)];
  badge.wantsLayer = YES;
  badge.layer.cornerRadius = 11.0;
  badge.layer.backgroundColor = [statusColor colorWithAlphaComponent:0.16].CGColor;
  [card addSubview:badge];

  NSTextField* badgeLabel = [self makeChatLabel:status
                                           font:[NSFont systemFontOfSize:11 weight:NSFontWeightSemibold]
                                          color:statusColor
                                          frame:NSMakeRect(10.0, 3.0, badgeWidth - 20.0, 16.0)];
  badgeLabel.alignment = NSTextAlignmentCenter;
  [badge addSubview:badgeLabel];
}

- (NSString*)selectedSetupLaneIdForAgentId:(NSString*)agentId
                                setupLanes:(NSArray*)setupLanes {
  if (setupLanes.count == 0) return @"";
  for (NSDictionary* lane in setupLanes) {
    NSDictionary* laneDictionary = NativeDictionary(lane);
    id activeValue = DictionaryValue(laneDictionary, @"active");
    if ([activeValue respondsToSelector:@selector(boolValue)] && [activeValue boolValue]) {
      NSString* laneId = NativeString(DictionaryValue(laneDictionary, @"id"), @"");
      if (laneId.length > 0) return laneId;
    }
  }
  NSString* selectedId = agentId.length > 0 ? self.selectedChatSetupLaneIds[agentId] : @"";
  if (selectedId.length > 0) {
    for (NSDictionary* lane in setupLanes) {
      if ([NativeString(DictionaryValue(lane, @"id"), @"") isEqualToString:selectedId]) {
        return selectedId;
      }
    }
  }
  NSDictionary* firstLane = NativeDictionary(setupLanes.firstObject);
  return NativeString(DictionaryValue(firstLane, @"id"), @"");
}

- (NSDictionary*)setupLaneWithId:(NSString*)laneId
                       setupLanes:(NSArray*)setupLanes {
  if (laneId.length == 0) return NativeDictionary(setupLanes.firstObject);
  for (NSDictionary* lane in setupLanes) {
    if ([NativeString(DictionaryValue(lane, @"id"), @"") isEqualToString:laneId]) {
      return lane;
    }
  }
  return NativeDictionary(setupLanes.firstObject);
}

- (CGFloat)addChatSetupLaneSelectorForAgentId:(NSString*)agentId
                              runtimeProvider:(NSString*)runtimeProvider
                                   setupLanes:(NSArray*)setupLanes
                               selectedLaneId:(NSString*)selectedLaneId
                                       startY:(CGFloat)y
                                        width:(CGFloat)width
                                     document:(NSView*)document {
  if (setupLanes.count <= 1) return y;

  NSMutableArray<NSString*>* labels = [NSMutableArray array];
  NSMutableArray<NSString*>* laneIds = [NSMutableArray array];
  NSInteger selectedSegment = 0;
  for (NSUInteger index = 0; index < setupLanes.count; index++) {
    NSDictionary* lane = NativeDictionary(setupLanes[index]);
    NSString* label = NativeString(DictionaryValue(lane, @"label"), @"");
    NSString* laneId = NativeString(DictionaryValue(lane, @"id"), @"");
    NSString* displayLabel = [label isEqualToString:@"CLI"] ? ChatSetupLaneAccountLabel(agentId) : (label.length > 0 ? label : laneId);
    [labels addObject:displayLabel];
    [laneIds addObject:laneId];
    if ([laneId isEqualToString:selectedLaneId]) selectedSegment = (NSInteger)index;
  }

  CGFloat selectorWidth = MIN(width, 280.0);
  RadiusSettingsSegmentedControl* selector = [[RadiusSettingsSegmentedControl alloc]
    initWithFrame:NSMakeRect((width-selectorWidth)/2.0, y, selectorWidth, 28.0)];
  selector.segmentCount = labels.count;
  selector.trackingMode = NSSegmentSwitchTrackingSelectOne;
  selector.target = self;
  selector.action = @selector(selectActiveChatSetupLaneFromSegment:);
  selector.identifier = [@"chat-auth-method-" stringByAppendingString:agentId];
  selector.accessibilityLabel = @"Authentication method";
  for (NSUInteger index = 0; index < labels.count; index++) [selector setLabel:labels[index] forSegment:index];
  selector.selectedSegment = selectedSegment;
  objc_setAssociatedObject(selector, kChatSetupLaneAgentIdKey, agentId ?: @"", OBJC_ASSOCIATION_COPY_NONATOMIC);
  objc_setAssociatedObject(selector, kChatSetupLaneRuntimeProviderKey, runtimeProvider ?: @"", OBJC_ASSOCIATION_COPY_NONATOMIC);
  objc_setAssociatedObject(selector, kChatSetupLaneIdsKey, laneIds, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [document addSubview:selector];
  return y + 40.0;
}

- (void)selectActiveChatSetupLaneFromSegment:(NSSegmentedControl*)sender {
  id agentAssociated = objc_getAssociatedObject(sender, kChatSetupLaneAgentIdKey);
  id providerAssociated = objc_getAssociatedObject(sender, kChatSetupLaneRuntimeProviderKey);
  id laneAssociated = objc_getAssociatedObject(sender, kChatSetupLaneIdsKey);
  NSString* agentId = [agentAssociated isKindOfClass:[NSString class]] ? (NSString*)agentAssociated : @"";
  NSString* runtimeProvider = [providerAssociated isKindOfClass:[NSString class]] ? (NSString*)providerAssociated : @"";
  NSArray* laneIds = [laneAssociated isKindOfClass:[NSArray class]] ? (NSArray*)laneAssociated : nil;
  NSInteger selectedSegment = sender.selectedSegment;
  if (agentId.length == 0 || selectedSegment < 0 || selectedSegment >= (NSInteger)laneIds.count) return;
  NSString* laneId = NativeString(laneIds[(NSUInteger)selectedSegment], @"");
  if (laneId.length == 0) return;
  self.selectedChatSetupLaneIds[agentId] = laneId;

  NSDictionary* pane = SnapshotPane(self.snapshot, self.selectedPaneId ?: @"chat");
  NSDictionary* selectedAgent = [self selectedChatAgentForPane:pane];
  if (selectedAgent) {
    NSMutableDictionary* localAgent = [selectedAgent mutableCopy];
    NSMutableArray* localSetupLanes = [NSMutableArray array];
    NSArray* setupLanes = NativeArray(DictionaryValue(selectedAgent, @"setupLanes")) ?: @[];
    for (NSDictionary* setupLane in setupLanes) {
      NSDictionary* setupLaneDictionary = NativeDictionary(setupLane);
      if (!setupLaneDictionary) continue;
      NSMutableDictionary* localSetupLane = [setupLaneDictionary mutableCopy];
      NSString* setupLaneId = NativeString(DictionaryValue(localSetupLane, @"id"), @"");
      localSetupLane[@"active"] = @([setupLaneId isEqualToString:laneId]);
      [localSetupLanes addObject:localSetupLane];
    }
    localAgent[@"setupLanes"] = localSetupLanes;
    localAgent[@"activeSetupLaneId"] = laneId;

    NSDictionary* advancedSetup = NativeDictionary(DictionaryValue(selectedAgent, @"advancedSetup"));
    NSDictionary* advancedAction = ActionPayloadForRow(advancedSetup);
    if (advancedSetup && advancedAction) {
      NSMutableDictionary* localAdvancedSetup = [advancedSetup mutableCopy];
      NSMutableDictionary* localAdvancedAction = [advancedAction mutableCopy];
      localAdvancedAction[@"setupLaneId"] = laneId;
      localAdvancedSetup[@"actionPayload"] = localAdvancedAction;
      localAgent[@"advancedSetup"] = localAdvancedSetup;
    }
    [self refreshChatDetailForAgent:localAgent];
  }

  NSMutableDictionary* payload = [@{
    @"type" : @"set-harness-active-setup-lane",
    @"harnessId" : agentId,
    @"setupLaneId" : laneId,
  } mutableCopy];
  if (runtimeProvider.length > 0) {
    payload[@"provider"] = runtimeProvider;
  }
  EmitActionPayload(payload);
}

- (void)selectChatSetupLaneFromSegment:(NSSegmentedControl*)sender {
  [self selectActiveChatSetupLaneFromSegment:sender];
}

- (NSDictionary*)chatProviderTableAgentAtRow:(NSInteger)row {
  if (row < 0 || row >= (NSInteger)self.chatProviderTableAgents.count) return nil;
  id agent = self.chatProviderTableAgents[(NSUInteger)row];
  return [agent isKindOfClass:[NSDictionary class]] ? (NSDictionary*)agent : nil;
}

- (NSInteger)chatProviderTableRowForAgentId:(NSString*)agentId {
  if (agentId.length == 0) return -1;
  for (NSUInteger i = 0; i < self.chatProviderTableAgents.count; i++) {
    NSDictionary* agent = self.chatProviderTableAgents[i];
    if ([NativeString(DictionaryValue(agent, @"id"), @"") isEqualToString:agentId]) {
      return (NSInteger)i;
    }
  }
  return -1;
}

- (CGFloat)chatProviderTableMaxScrollY {
  NSScrollView* scrollView = self.chatProviderTableView.enclosingScrollView;
  if (!scrollView || !scrollView.documentView) return 0.0;
  return MAX(0.0, scrollView.documentView.frame.size.height - scrollView.contentView.bounds.size.height);
}

- (void)restoreChatProviderTableScrollY:(CGFloat)scrollY {
  NSScrollView* scrollView = self.chatProviderTableView.enclosingScrollView;
  if (!scrollView) return;
  CGFloat clampedY = MIN(MAX(0.0, scrollY), [self chatProviderTableMaxScrollY]);
  [scrollView.contentView scrollToPoint:NSMakePoint(0.0, clampedY)];
  [scrollView reflectScrolledClipView:scrollView.contentView];
}

- (void)selectChatProviderTableAgent:(NSDictionary*)selectedAgent {
  NSTableView* tableView = self.chatProviderTableView;
  if (!tableView) return;

  NSString* selectedId = NativeString(DictionaryValue(selectedAgent, @"id"), @"");
  self.selectedChatAgentId = selectedId;
  NSInteger selectedRow = [self chatProviderTableRowForAgentId:selectedId];
  self.updatingChatProviderTableSelection = YES;
  if (selectedRow >= 0) {
    [tableView selectRowIndexes:[NSIndexSet indexSetWithIndex:(NSUInteger)selectedRow] byExtendingSelection:NO];
  } else {
    [tableView deselectAll:nil];
  }
  self.updatingChatProviderTableSelection = NO;
}

- (void)reloadChatProviderTableForPane:(NSDictionary*)pane
                         selectedAgent:(NSDictionary*)selectedAgent {
  NSTableView* tableView = self.chatProviderTableView;
  if (!tableView) return;

  NSScrollView* scrollView = tableView.enclosingScrollView;
  CGFloat previousScrollY = scrollView ? scrollView.contentView.bounds.origin.y : 0.0;

  self.chatProviderTableAgents = [self chatAgentRowsForPane:pane];
  if (self.selectedChatAgentId.length > 0 && ![self chatAgentWithId:self.selectedChatAgentId inPane:pane]) {
    self.selectedChatAgentId = nil;
  }

  NSDictionary* effectiveSelection = selectedAgent ?: [self selectedChatAgentForPane:pane];

  [tableView reloadData];
  [self selectChatProviderTableAgent:effectiveSelection];
  if (scrollView) {
    [self restoreChatProviderTableScrollY:previousScrollY];
  }
}

- (NSInteger)numberOfRowsInTableView:(NSTableView*)tableView {
  if (tableView != self.chatProviderTableView) return 0;
  return (NSInteger)self.chatProviderTableAgents.count;
}

- (NSView*)tableView:(NSTableView*)tableView
  viewForTableColumn:(NSTableColumn*)tableColumn
                 row:(NSInteger)row {
  if (tableView != self.chatProviderTableView) return nil;
  NSDictionary* agent = [self chatProviderTableAgentAtRow:row];
  if (!agent) return nil;

  ChatProviderTableCellView* cell =
    (ChatProviderTableCellView*)[tableView makeViewWithIdentifier:kChatProviderCellIdentifier owner:self];
  if (!cell) {
    CGFloat width = tableColumn ? tableColumn.width : tableView.bounds.size.width;
    cell = [[ChatProviderTableCellView alloc] initWithFrame:NSMakeRect(0, 0, width, 49.0)];
  }

  NSDictionary* pane = SnapshotPane(self.snapshot, self.selectedPaneId ?: @"chat");
  NSDictionary* selectedAgent = [self selectedChatAgentForPane:pane];
  NSString* selectedId = NativeString(DictionaryValue(selectedAgent, @"id"), @"");
  NSString* defaultId = [self defaultChatAgentIdForPane:pane];
  NSString* agentId = NativeString(DictionaryValue(agent, @"id"), @"");
  BOOL isSelected = [agentId isEqualToString:selectedId];
  BOOL isDefault = ChatProviderIsDefaultRow(agent, defaultId);
  BOOL drawsSeparator = row < (NSInteger)self.chatProviderTableAgents.count - 1;

  [cell configureWithAgent:agent
                  selected:isSelected
                 isDefault:isDefault
            drawsSeparator:drawsSeparator
               statusColor:ChatProviderStatusColor(agent)
               statusLabel:ChatProviderStatusLabel(agent)
           connectionLabel:ChatProviderConnectionLabel(agent)];
  return cell;
}

- (CGFloat)tableView:(NSTableView*)tableView heightOfRow:(NSInteger)row {
  if (tableView != self.chatProviderTableView) return 48.0;
  return row < (NSInteger)self.chatProviderTableAgents.count - 1 ? 49.0 : 48.0;
}

- (BOOL)tableView:(NSTableView*)tableView shouldSelectRow:(NSInteger)row {
  return tableView == self.chatProviderTableView && [self chatProviderTableAgentAtRow:row] != nil;
}

- (void)tableViewSelectionDidChange:(NSNotification*)notification {
  NSTableView* tableView = self.chatProviderTableView;
  if (notification.object != tableView || self.updatingChatProviderTableSelection) return;

  NSDictionary* agent = [self chatProviderTableAgentAtRow:tableView.selectedRow];
  NSString* agentId = NativeString(DictionaryValue(agent, @"id"), @"");
  if (agentId.length == 0 || [agentId isEqualToString:self.selectedChatAgentId ?: @""]) return;

  NSString* previousId = self.selectedChatAgentId ?: @"";
  NSInteger previousRow = [self chatProviderTableRowForAgentId:previousId];
  NSInteger selectedRow = tableView.selectedRow;
  self.selectedChatAgentId = agentId;

  NSMutableIndexSet* rowsToReload = [NSMutableIndexSet indexSet];
  if (previousRow >= 0) [rowsToReload addIndex:(NSUInteger)previousRow];
  if (selectedRow >= 0) [rowsToReload addIndex:(NSUInteger)selectedRow];
  if (rowsToReload.count > 0) {
    [tableView reloadDataForRowIndexes:rowsToReload columnIndexes:[NSIndexSet indexSetWithIndex:0]];
  }

  NSDictionary* pane = SnapshotPane(self.snapshot, self.selectedPaneId ?: @"chat");
  NSDictionary* selectedAgent = [self selectedChatAgentForPane:pane];
  [self refreshChatProviderBottomBarForPane:pane selectedAgent:selectedAgent];
  [self refreshChatDetailForAgent:selectedAgent];
}

- (void)refreshChatProviderBottomBarForPane:(NSDictionary*)pane
                              selectedAgent:(NSDictionary*)selectedAgent {
  FlippedView* listContainer = self.chatProviderListContainer;
  if (!listContainer) return;

  if (self.chatProviderBottomBar) {
    [self.chatProviderBottomBar removeFromSuperview];
    self.chatProviderBottomBar = nil;
  }

  NSArray<NSDictionary*>* agents = [self chatAgentRowsForPane:pane];
  CGFloat innerWidth = listContainer.frame.size.width;
  CGFloat bottomBarHeight = 34.0;
  CGFloat containerHeight = listContainer.frame.size.height;
  NSString* selectedPreferenceId = ChatProviderPreferenceValue(selectedAgent);
  NSString* defaultId = [self defaultChatAgentIdForPane:pane];

  FlippedView* bottomBar = [[FlippedView alloc] initWithFrame:NSMakeRect(0, containerHeight - bottomBarHeight, innerWidth, bottomBarHeight)];
  bottomBar.wantsLayer = YES;
  bottomBar.layer.backgroundColor = SettingsListFooterBackgroundColorForView(listContainer).CGColor;

  [bottomBar addSubview:SettingsListFooterSeparator(innerWidth, listContainer)];

  // Prefer the highlighted provider when it needs setup, mirroring the
  // selection-aware remove button; otherwise fall back to the first
  // unconfigured harness so "+" still works when nothing actionable is selected.
  NSDictionary* setupTarget = nil;
  if (selectedAgent && !ChatProviderIsConfigured(selectedAgent) && ActionPayloadForRow(selectedAgent)) {
    setupTarget = selectedAgent;
  } else {
    for (NSDictionary* agent in agents) {
      if (!ChatProviderIsConfigured(agent) && ActionPayloadForRow(agent)) {
        setupTarget = agent;
        break;
      }
    }
  }

  CGFloat btnW = 30.0;
  CGFloat btnH = 26.0;
  CGFloat btnY = floor((bottomBarHeight - btnH) / 2.0) + 1.0;

  HoverableRowView* addWrap = [[HoverableRowView alloc] initWithFrame:NSMakeRect(2, btnY, btnW, btnH)];
  addWrap.wantsLayer = YES;
  addWrap.layer.cornerRadius = 4.0;
  NSButton* addProviderButton = [RadiusSettingsActionButton buttonWithTitle:@"+" target:self action:@selector(performNativeRowAction:)];
  addProviderButton.bordered = NO;
  addProviderButton.font = [NSFont systemFontOfSize:17 weight:NSFontWeightRegular];
  addProviderButton.contentTintColor = [NSColor secondaryLabelColor];
  addProviderButton.enabled = setupTarget != nil;
  addProviderButton.frame = NSMakeRect(0, 0, btnW, btnH);
  if (setupTarget) {
    objc_setAssociatedObject(addProviderButton, kActionPayloadKey, ActionPayloadForRow(setupTarget), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
  [addWrap addSubview:addProviderButton];
  [bottomBar addSubview:addWrap];

  HoverableRowView* removeWrap = [[HoverableRowView alloc] initWithFrame:NSMakeRect(2 + btnW, btnY, btnW, btnH)];
  removeWrap.wantsLayer = YES;
  removeWrap.layer.cornerRadius = 4.0;
  NSButton* removeButton = [RadiusSettingsActionButton buttonWithTitle:@"\u2013" target:self action:@selector(performNativeRowAction:)];
  removeButton.bordered = NO;
  removeButton.font = [NSFont systemFontOfSize:17 weight:NSFontWeightRegular];
  removeButton.contentTintColor = [NSColor secondaryLabelColor];
  NSDictionary* selectedDisconnectPayload = [self disconnectPayloadForAgent:selectedAgent];
  NSDictionary* selectedSecondaryPayload = NativeDictionary(DictionaryValue(selectedAgent, @"secondaryActionPayload"));
  removeButton.enabled = selectedDisconnectPayload != nil;
  removeButton.frame = NSMakeRect(0, 0, btnW, btnH);
  if (selectedDisconnectPayload) {
    objc_setAssociatedObject(removeButton, kActionPayloadKey, selectedDisconnectPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
  [removeWrap addSubview:removeButton];
  [bottomBar addSubview:removeWrap];

  HoverableRowView* moreWrap = [[HoverableRowView alloc] initWithFrame:NSMakeRect(innerWidth - btnW - 4, btnY, btnW, btnH)];
  moreWrap.wantsLayer = YES;
  moreWrap.layer.cornerRadius = 4.0;
  NSButton* moreButton = [RadiusSettingsActionButton buttonWithTitle:@"\u2026" target:self action:@selector(showChatAgentMenu:)];
  moreButton.bordered = NO;
  moreButton.font = [NSFont systemFontOfSize:17 weight:NSFontWeightRegular];
  moreButton.contentTintColor = [NSColor secondaryLabelColor];
  moreButton.frame = NSMakeRect(0, 0, btnW, btnH);
  moreButton.enabled = selectedAgent != nil;
  objc_setAssociatedObject(moreButton, kActionPayloadKey, ActionPayloadForRow(selectedAgent), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatDisconnectPayloadKey, selectedDisconnectPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatMenuActionLabelKey, NativeString(DictionaryValue(selectedAgent, @"menuActionLabel"), @""), OBJC_ASSOCIATION_COPY_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatSecondaryPayloadKey, selectedSecondaryPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatSecondaryActionLabelKey, NativeString(DictionaryValue(selectedAgent, @"secondaryActionLabel"), @""), OBJC_ASSOCIATION_COPY_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatDefaultPayloadKey, [self defaultSelectionPayloadForAgentId:selectedPreferenceId inPane:pane], OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatIsDefaultProviderKey, @(ChatProviderIsDefaultRow(selectedAgent, defaultId)), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatIsConfiguredHarnessKey, @(ChatProviderIsConfigured(selectedAgent)), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [moreWrap addSubview:moreButton];
  [bottomBar addSubview:moreWrap];

  [listContainer addSubview:bottomBar];
  self.chatProviderBottomBar = bottomBar;
}

- (void)addChatProviderListToContainer:(FlippedView*)listContainer
                                  pane:(NSDictionary*)pane
                         selectedAgent:(NSDictionary*)selectedAgent {
  CGFloat innerWidth = listContainer.frame.size.width;
  CGFloat bottomBarHeight = 34.0;
  CGFloat containerHeight = listContainer.frame.size.height;
  CGFloat listViewportHeight = containerHeight - bottomBarHeight;

  NSScrollView* scrollView = [[RadiusSettingsOverlayScrollView alloc] initWithFrame:NSMakeRect(0, 0, innerWidth, listViewportHeight)];
  scrollView.borderType = NSNoBorder;
  scrollView.hasVerticalScroller = NO;
  scrollView.hasHorizontalScroller = NO;
  scrollView.autohidesScrollers = YES;
  scrollView.drawsBackground = NO;
  scrollView.verticalScrollElasticity = NSScrollElasticityAutomatic;
  self.chatProviderListContainer = listContainer;
  [listContainer addSubview:scrollView];

  ChatProviderTableView* tableView = [[ChatProviderTableView alloc] initWithFrame:NSMakeRect(0, 0, innerWidth, listViewportHeight)];
  tableView.headerView = nil;
  tableView.delegate = self;
  tableView.dataSource = self;
  tableView.rowHeight = 49.0;
  tableView.intercellSpacing = NSMakeSize(0, 0);
  tableView.allowsMultipleSelection = NO;
  tableView.allowsEmptySelection = NO;
  tableView.selectionHighlightStyle = NSTableViewSelectionHighlightStyleNone;
  tableView.focusRingType = NSFocusRingTypeNone;
  tableView.usesAlternatingRowBackgroundColors = NO;
  tableView.backgroundColor = NSColor.clearColor;
  tableView.gridStyleMask = NSTableViewGridNone;
  if (@available(macOS 11.0, *)) {
    tableView.style = NSTableViewStylePlain;
  }

  NSTableColumn* column = [[NSTableColumn alloc] initWithIdentifier:kChatProviderTableColumnIdentifier];
  column.width = innerWidth;
  column.minWidth = innerWidth;
  column.maxWidth = innerWidth;
  column.resizingMask = NSTableColumnAutoresizingMask;
  [tableView addTableColumn:column];
  tableView.autoresizingMask = NSViewWidthSizable;
  scrollView.documentView = tableView;
  self.chatProviderTableView = tableView;

  [self reloadChatProviderTableForPane:pane selectedAgent:selectedAgent];
  [self refreshChatProviderBottomBarForPane:pane selectedAgent:selectedAgent];
}

- (CGFloat)addChatSetupLanesSection:(NSArray*)setupLanes
                              agent:(NSDictionary*)agent
                            startY:(CGFloat)y
                             width:(CGFloat)width
                          document:(NSView*)document {
  if (setupLanes.count == 0) return y;

  CGFloat cardOuterPadding = 0.0;
  CGFloat cardWidth = MAX(0.0, width - (cardOuterPadding * 2.0));
  NSString* agentId = NativeString(DictionaryValue(agent, @"id"), @"");
  NSString* runtimeProvider = NativeString(DictionaryValue(agent, @"runtimeProvider"), @"");
  NSString* selectedLaneId = [self selectedSetupLaneIdForAgentId:agentId setupLanes:setupLanes];
  y = [self addChatSetupLaneSelectorForAgentId:agentId
                               runtimeProvider:runtimeProvider
                                    setupLanes:setupLanes
                                selectedLaneId:selectedLaneId
                                        startY:y
                                         width:width
                                      document:document];
  NSDictionary* selectedLane = [self setupLaneWithId:selectedLaneId setupLanes:setupLanes];
  NSArray* visibleSetupLanes = selectedLane ? @[ selectedLane ] : @[];
  for (NSUInteger index = 0; index < visibleSetupLanes.count; index++) {
    NSDictionary* lane = NativeDictionary(visibleSetupLanes[index]);
    if (!lane) continue;

    NSString* label = NativeString(DictionaryValue(lane, @"label"), @"");
    NSString* description = NativeString(DictionaryValue(lane, @"description"), ChatProviderStatusLabel(lane));
    NSString* buttonLabel = NativeString(DictionaryValue(lane, @"buttonLabel"), @"");
    NSString* buttonAccessoryLabel = NativeString(DictionaryValue(lane, @"buttonAccessoryLabel"), @"");
    NSString* apiKeyPlaceholder = NativeString(DictionaryValue(lane, @"apiKeyPlaceholder"), @"API key");
    BOOL hasConfiguredApiKey = ChatProviderHasConfiguredApiKey(lane);
    NSString* apiKeySaveButtonLabel = NativeString(DictionaryValue(lane, @"apiKeySaveButtonLabel"), @"Save");
    NSArray* detailRows = NativeArray(DictionaryValue(lane, @"detailRows")) ?: @[];
    NSDictionary* actionPayload = ActionPayloadForRow(lane);
    NSDictionary* buttonAccessoryPayload = NativeDictionary(DictionaryValue(lane, @"buttonAccessoryActionPayload"));
    NSDictionary* apiKeySavePayload = NativeDictionary(DictionaryValue(lane, @"apiKeySaveActionPayload"));
    NSDictionary* apiKeyRemovePayload = NativeDictionary(DictionaryValue(lane, @"disconnectActionPayload"));
    id apiKeyEditableValue = DictionaryValue(lane, @"apiKeyEditable");
    BOOL apiKeyEditable = [apiKeyEditableValue respondsToSelector:@selector(boolValue)] && [apiKeyEditableValue boolValue] && apiKeySavePayload != nil;
    BOOL showsApiKeyRemoveButton = hasConfiguredApiKey && apiKeyRemovePayload != nil;
    id buttonEnabledValue = DictionaryValue(lane, @"buttonEnabled");
    BOOL buttonEnabled = [buttonEnabledValue respondsToSelector:@selector(boolValue)] ? [buttonEnabledValue boolValue] : YES;
    NSString* buttonStyle = NativeString(DictionaryValue(lane, @"buttonStyle"), @"secondary");
    if (ChatProviderIsConfigured(lane) && !apiKeyEditable && apiKeyRemovePayload.count) {
      buttonLabel = @"Disconnect";
      actionPayload = apiKeyRemovePayload;
      buttonEnabled = YES;
      buttonStyle = @"secondary";
    }
    BOOL hasPrimaryButton = buttonLabel.length > 0 && actionPayload;
    CGFloat buttonWidth = ChatProviderActionButtonWidth(buttonLabel);
    BOOL hasAccessoryButton = buttonAccessoryLabel.length > 0 && buttonAccessoryPayload;
    CGFloat accessoryWidth = ChatProviderActionButtonWidth(buttonAccessoryLabel);
    CGFloat projectedInnerWidth = MAX(0.0, cardWidth - 32.0);
    CGFloat horizontalActionWidth = !apiKeyEditable && hasPrimaryButton
      ? buttonWidth + (hasAccessoryButton ? accessoryWidth + 8.0 : 0.0)
      : 0.0;
    BOOL stacksButtons = hasAccessoryButton && horizontalActionWidth > projectedInnerWidth;
    BOOL showsDetailRows = detailRows.count > 0;
    BOOL showsApiKeyEditorBelowCard = showsDetailRows && apiKeyEditable;
    BOOL showsPrimaryButtonBelowCard = showsDetailRows && !apiKeyEditable && hasPrimaryButton;
    CGFloat cardHeight = showsDetailRows
      ? 80.0
      : apiKeyEditable ? 146.0 : stacksButtons ? 156.0 : hasPrimaryButton ? 118.0 : 96.0;
    if (index > 0) y += 12.0;

    FlippedView* card = [self addChatDetailCardAtY:y
                                             width:width
                                            height:cardHeight
                                          document:document];
    CGFloat innerX = 16.0;
    CGFloat innerWidth = MAX(0.0, card.frame.size.width - (innerX * 2.0));
    CGFloat titleWidth = innerWidth;

    if (showsDetailRows) {
      CGFloat rowHeight = 34.0;
      CGFloat rowTop = 8.0;
      CGFloat rowTextOffsetY = 6.0;
      CGFloat rowLabelWidth = MIN(116.0, floor(innerWidth * 0.34));
      CGFloat rowValueX = innerX + rowLabelWidth;
      CGFloat rowValueWidth = MAX(0.0, innerWidth - rowLabelWidth);
      NSUInteger rowCount = MIN((NSUInteger)2, detailRows.count);
      for (NSUInteger rowIndex = 0; rowIndex < rowCount; rowIndex++) {
        NSDictionary* row = NativeDictionary(detailRows[rowIndex]);
        CGFloat rowY = rowTop + ((CGFloat)rowIndex * rowHeight);
        NSString* rowLabel = NativeString(DictionaryValue(row, @"label"), @"");
        NSString* rowValue = NativeString(DictionaryValue(row, @"value"), @"");
        NSTextField* rowLabelField = [self makeChatLabel:rowLabel
                                                    font:[NSFont systemFontOfSize:12]
                                                   color:[NSColor secondaryLabelColor]
                                                   frame:NSMakeRect(innerX, rowY + rowTextOffsetY, rowLabelWidth - 10.0, 18.0)];
        [card addSubview:rowLabelField];

        NSTextField* rowValueField = [self makeChatLabel:rowValue
                                                    font:[NSFont systemFontOfSize:13]
                                                   color:[NSColor labelColor]
                                                   frame:NSMakeRect(rowValueX, rowY + rowTextOffsetY, rowValueWidth, 18.0)];
        rowValueField.alignment = NSTextAlignmentRight;
        [card addSubview:rowValueField];

        if (rowIndex + 1 < rowCount) {
          NSBox* separator = [[NSBox alloc] initWithFrame:NSMakeRect(innerX, rowY + rowHeight, innerWidth, 1.0)];
          separator.boxType = NSBoxSeparator;
          [card addSubview:separator];
        }
      }
    } else {
      NSTextField* labelField = [self makeChatLabel:label
                                               font:[NSFont systemFontOfSize:13 weight:NSFontWeightSemibold]
                                              color:[NSColor labelColor]
                                              frame:NSMakeRect(innerX, 14.0, titleWidth, 18.0)];
      [card addSubview:labelField];

      NSTextField* detailField = [self makeChatLabel:description
                                                font:[NSFont systemFontOfSize:12]
                                               color:[NSColor secondaryLabelColor]
                                               frame:NSMakeRect(innerX, 40.0, innerWidth, 36.0)];
      detailField.lineBreakMode = NSLineBreakByWordWrapping;
      detailField.maximumNumberOfLines = 2;
      detailField.cell.wraps = YES;
      [card addSubview:detailField];
    }

    if (apiKeyEditable && !showsApiKeyEditorBelowCard) {
      NSLog(@"[browser-shell:settings:api-key] render inline editor agent=%@ lane=%@ actionType=%@ provider=%@ harnessId=%@ setupLaneId=%@",
        agentId,
        selectedLaneId,
        NativeString(DictionaryValue(apiKeySavePayload, @"type"), @""),
        NativeString(DictionaryValue(apiKeySavePayload, @"provider"), @""),
        NativeString(DictionaryValue(apiKeySavePayload, @"harnessId"), @""),
        NativeString(DictionaryValue(apiKeySavePayload, @"setupLaneId"), @""));
      CGFloat saveButtonWidth = apiKeySaveButtonLabel.length > 8 ? 88.0 : 70.0;
      CGFloat removeButtonWidth = ChatProviderActionButtonWidth(@"Remove");
      CGFloat buttonGroupWidth = saveButtonWidth + (showsApiKeyRemoveButton ? removeButtonWidth + kChatApiKeyActionButtonGap : 0.0);
      CGFloat fieldWidth = MAX(80.0, innerWidth - buttonGroupWidth - 10.0);
      NSSecureTextField* apiKeyField = [[NSSecureTextField alloc] initWithFrame:NSMakeRect(innerX, 98.0, fieldWidth, 28.0)];
      ConfigureChatApiKeyField(apiKeyField, apiKeyPlaceholder, hasConfiguredApiKey);
      apiKeyField.delegate = self;
      apiKeyField.target = self;
      apiKeyField.action = @selector(saveChatApiKeyFromTextField:);
      objc_setAssociatedObject(apiKeyField, kActionPayloadKey, apiKeySavePayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      objc_setAssociatedObject(apiKeyField, kChatApiKeyRemovePayloadKey, apiKeyRemovePayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [card addSubview:apiKeyField];

      CGFloat actionButtonX = innerX + fieldWidth + 10.0;
      NSButton* removeButton = nil;
      if (showsApiKeyRemoveButton) {
        removeButton = [RadiusSettingsActionButton buttonWithTitle:@"" target:self action:nil];
        removeButton.frame = NSMakeRect(actionButtonX, 97.0, removeButtonWidth, 30.0);
        [self applyChatButtonStyle:@"secondary" title:@"Remove" enabled:YES toButton:removeButton];
        removeButton.action = @selector(removeChatApiKeyFromButton:);
        if (@available(macOS 11.0, *)) {
          removeButton.contentTintColor = [NSColor systemRedColor];
          SettingsApplyButtonTitleColor(removeButton, [NSColor systemRedColor]);
        }
        objc_setAssociatedObject(removeButton, kActionPayloadKey, apiKeyRemovePayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        [card addSubview:removeButton];
        actionButtonX += removeButtonWidth + kChatApiKeyActionButtonGap;
      }

      NSButton* saveButton = [RadiusSettingsActionButton buttonWithTitle:@"" target:self action:nil];
      saveButton.frame = NSMakeRect(actionButtonX, 97.0, saveButtonWidth, 30.0);
      [self applyChatButtonStyle:@"secondary" title:apiKeySaveButtonLabel enabled:YES toButton:saveButton];
      saveButton.action = @selector(saveChatApiKeyFromButton:);
      objc_setAssociatedObject(saveButton, kActionPayloadKey, apiKeySavePayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      AttachChatApiKeyActionControls(apiKeyField, saveButton, removeButton);
      [card addSubview:saveButton];
    } else if (hasPrimaryButton && !showsPrimaryButtonBelowCard) {
      NSButton* button = [RadiusSettingsActionButton buttonWithTitle:@"" target:self action:nil];
      CGFloat actionY = stacksButtons ? 84.0 : cardHeight - 40.0;
      CGFloat totalButtonWidth = buttonWidth + (hasAccessoryButton && !stacksButtons ? accessoryWidth + 8.0 : 0.0);
      CGFloat buttonX = card.frame.size.width - totalButtonWidth - 16.0;
      CGFloat primaryWidth = buttonWidth;
      if (stacksButtons) {
        buttonX = innerX;
        primaryWidth = innerWidth;
      }
      button.frame = NSMakeRect(buttonX, actionY, primaryWidth, 28.0);
      [self applyChatButtonStyle:buttonStyle title:buttonLabel enabled:buttonEnabled toButton:button];
      objc_setAssociatedObject(button, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [card addSubview:button];

      if (hasAccessoryButton) {
        NSButton* accessoryButton = [RadiusSettingsActionButton buttonWithTitle:@"" target:self action:nil];
        accessoryButton.frame = stacksButtons
                                  ? NSMakeRect(innerX, actionY + 36.0, innerWidth, 28.0)
                                  : NSMakeRect(buttonX + buttonWidth + 8.0, actionY, accessoryWidth, 28.0);
        [self applyChatButtonStyle:@"secondary" title:buttonAccessoryLabel enabled:YES toButton:accessoryButton];
        objc_setAssociatedObject(accessoryButton, kActionPayloadKey, buttonAccessoryPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        [card addSubview:accessoryButton];
      }
    }

    y += cardHeight;

    if (showsApiKeyEditorBelowCard) {
      NSLog(@"[browser-shell:settings:api-key] render below-card editor agent=%@ lane=%@ actionType=%@ provider=%@ harnessId=%@ setupLaneId=%@",
        agentId,
        selectedLaneId,
        NativeString(DictionaryValue(apiKeySavePayload, @"type"), @""),
        NativeString(DictionaryValue(apiKeySavePayload, @"provider"), @""),
        NativeString(DictionaryValue(apiKeySavePayload, @"harnessId"), @""),
        NativeString(DictionaryValue(apiKeySavePayload, @"setupLaneId"), @""));
      CGFloat fieldY = y + 8.0;
      CGFloat saveButtonWidth = apiKeySaveButtonLabel.length > 8 ? 88.0 : 70.0;
      NSRect apiKeyFieldFrame = NSInsetRect(NSMakeRect(0.0, fieldY, width, 28.0), 3.0, 0.0);
      NSSecureTextField* apiKeyField = [[NSSecureTextField alloc] initWithFrame:apiKeyFieldFrame];
      ConfigureChatApiKeyField(apiKeyField, apiKeyPlaceholder, hasConfiguredApiKey);
      apiKeyField.delegate = self;
      apiKeyField.target = self;
      apiKeyField.action = @selector(saveChatApiKeyFromTextField:);
      objc_setAssociatedObject(apiKeyField, kActionPayloadKey, apiKeySavePayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      objc_setAssociatedObject(apiKeyField, kChatApiKeyRemovePayloadKey, apiKeyRemovePayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [document addSubview:apiKeyField];

      CGFloat saveButtonY = fieldY + 36.0;
      CGFloat removeButtonWidth = ChatProviderActionButtonWidth(@"Remove");
      CGFloat saveButtonX = MAX(0.0, width - saveButtonWidth);
      NSButton* removeButton = nil;
      if (showsApiKeyRemoveButton) {
        removeButton = [RadiusSettingsActionButton buttonWithTitle:@"" target:self action:nil];
        removeButton.frame = NSMakeRect(
          MAX(0.0, saveButtonX - removeButtonWidth - kChatApiKeyActionButtonGap),
          saveButtonY,
          removeButtonWidth,
          30.0);
        [self applyChatButtonStyle:@"secondary" title:@"Remove" enabled:YES toButton:removeButton];
        removeButton.action = @selector(removeChatApiKeyFromButton:);
        if (@available(macOS 11.0, *)) {
          removeButton.contentTintColor = [NSColor systemRedColor];
          SettingsApplyButtonTitleColor(removeButton, [NSColor systemRedColor]);
        }
        objc_setAssociatedObject(removeButton, kActionPayloadKey, apiKeyRemovePayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        [document addSubview:removeButton];
      }

      NSButton* saveButton = [RadiusSettingsActionButton buttonWithTitle:@"" target:self action:nil];
      saveButton.frame = NSMakeRect(saveButtonX, saveButtonY, saveButtonWidth, 30.0);
      [self applyChatButtonStyle:@"secondary" title:apiKeySaveButtonLabel enabled:YES toButton:saveButton];
      saveButton.action = @selector(saveChatApiKeyFromButton:);
      objc_setAssociatedObject(saveButton, kActionPayloadKey, apiKeySavePayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      AttachChatApiKeyActionControls(apiKeyField, saveButton, removeButton);
      [document addSubview:saveButton];
      y = saveButtonY + 30.0;
    }

    if (showsPrimaryButtonBelowCard) {
      CGFloat buttonY = y + 8.0;
      NSButton* button = [RadiusSettingsActionButton buttonWithTitle:@"" target:self action:nil];
      button.frame = NSMakeRect(MAX(0.0, width - buttonWidth), buttonY, buttonWidth, 28.0);
      [self applyChatButtonStyle:buttonStyle title:buttonLabel enabled:buttonEnabled toButton:button];
      objc_setAssociatedObject(button, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [document addSubview:button];
      y = buttonY + 28.0;
    }
  }

  return y + 14.0;
}

- (BOOL)chatAdvancedSetupHasAction:(NSDictionary*)advancedSetup {
  if (!advancedSetup) return NO;
  NSString* buttonLabel = NativeString(DictionaryValue(advancedSetup, @"buttonLabel"), @"");
  NSDictionary* actionPayload = ActionPayloadForRow(advancedSetup);
  return buttonLabel.length > 0 && actionPayload != nil;
}

- (CGFloat)addChatAdvancedSetupFooterButton:(NSDictionary*)advancedSetup
                                     startY:(CGFloat)y
                                      width:(CGFloat)width
                                   document:(NSView*)document {
  if (![self chatAdvancedSetupHasAction:advancedSetup]) return y;

  NSString* buttonLabel = NativeString(DictionaryValue(advancedSetup, @"buttonLabel"), @"");
  NSString* label = NativeString(DictionaryValue(advancedSetup, @"label"), @"Advanced setup");
  NSString* description = NativeString(DictionaryValue(advancedSetup, @"description"), @"");
  NSString* docsURL = NativeString(DictionaryValue(advancedSetup, @"docsUrl"), @"");
  NSDictionary* actionPayload = ActionPayloadForRow(advancedSetup);
  CGFloat buttonWidth = ChatProviderActionButtonWidth(buttonLabel);
  CGFloat buttonX = MAX(0.0, width - buttonWidth);

  NSButton* button = [RadiusSettingsActionButton buttonWithTitle:@"" target:self action:nil];
  button.frame = NSMakeRect(buttonX, y, buttonWidth, 28.0);
  [self applyChatButtonStyle:@"secondary" title:buttonLabel enabled:YES toButton:button];
  objc_setAssociatedObject(button, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [document addSubview:button];

  if (description.length > 0) {
    const CGFloat helpButtonSize = 24.0;
    const CGFloat helpButtonGap = 4.0;
    NSButton* helpButton = [RadiusSettingsActionButton buttonWithTitle:@"" target:self action:@selector(showChatAdvancedSetupHelp:)];
    helpButton.frame = NSMakeRect(
      MAX(0.0, buttonX - helpButtonSize - helpButtonGap), y + 2.0, helpButtonSize, helpButtonSize);
    helpButton.bordered = NO;
    helpButton.imagePosition = NSImageOnly;
    helpButton.image = [NSImage imageWithSystemSymbolName:@"questionmark.circle" accessibilityDescription:@"About authentication settings"];
    helpButton.symbolConfiguration = [NSImageSymbolConfiguration configurationWithPointSize:13.0 weight:NSFontWeightRegular];
    helpButton.contentTintColor = [NSColor secondaryLabelColor];
    helpButton.toolTip = @"About CLI authentication and configuration overrides";
    helpButton.accessibilityLabel = @"About CLI authentication and configuration overrides";
    objc_setAssociatedObject(helpButton, kChatAdvancedSetupHelpTitleKey, label, OBJC_ASSOCIATION_COPY_NONATOMIC);
    objc_setAssociatedObject(helpButton, kChatAdvancedSetupHelpTextKey, description, OBJC_ASSOCIATION_COPY_NONATOMIC);
    objc_setAssociatedObject(helpButton, kChatAdvancedSetupHelpDocsURLKey, docsURL, OBJC_ASSOCIATION_COPY_NONATOMIC);
    [document addSubview:helpButton];
  }
  return y + 34.0;
}

// Shared default permission policy ("Permissions" popup). Only rendered
// when the snapshot carries a permissionsControl for this agent (Claude Code /
// Codex); Pi and Cursor rows have none. Selecting an item emits its
// set-default-agent-permissions payload via settingsPopupSelectionChanged:.
- (CGFloat)chatPermissionsControlHeightForAgent:(NSDictionary*)agent {
  NSDictionary* control = NativeDictionary(DictionaryValue(agent, @"permissionsControl"));
  if (!control) return 0.0;
  NSArray* menuOptions = NativeArray(DictionaryValue(control, @"menuOptions")) ?: @[];
  if (menuOptions.count == 0) return 0.0;

  NSString* description = NativeString(DictionaryValue(control, @"description"), @"");
  CGFloat height = 6.0 + 30.0 + 2.0;
  if (description.length > 0) height += 36.0;
  return height;
}

- (CGFloat)addChatPermissionsControlForAgent:(NSDictionary*)agent
                                      startY:(CGFloat)y
                                       width:(CGFloat)width
                                    document:(NSView*)document {
  NSDictionary* control = NativeDictionary(DictionaryValue(agent, @"permissionsControl"));
  if (!control) return y;
  NSArray* menuOptions = NativeArray(DictionaryValue(control, @"menuOptions")) ?: @[];
  if (menuOptions.count == 0) return y;

  NSString* label = NativeString(DictionaryValue(control, @"label"), @"Permissions");
  NSString* description = NativeString(DictionaryValue(control, @"description"), @"");

  y += 6.0;
  CGFloat popupWidth = MIN(210.0, MAX(150.0, floor(width * 0.45)));
  const CGFloat controlRowHeight = 30.0;
  const CGFloat labelHeight = 18.0;
  const CGFloat popupHeight = 26.0;
  const CGFloat popupYOffset = 2.0;
  CGFloat labelY = y + floor((controlRowHeight - labelHeight) / 2.0);
  CGFloat popupY = y + floor((controlRowHeight - popupHeight) / 2.0) + popupYOffset;
  NSTextField* labelField = [self makeChatLabel:label
                                           font:[NSFont systemFontOfSize:13 weight:NSFontWeightSemibold]
                                          color:[NSColor labelColor]
                                          frame:NSMakeRect(0.0, labelY, MAX(0.0, width - popupWidth - 10.0), labelHeight)];
  [document addSubview:labelField];

  NSPopUpButton* popup = [[RadiusSettingsPopUpButton alloc] initWithFrame:NSMakeRect(MAX(0.0, width - popupWidth), popupY, popupWidth, popupHeight) pullsDown:NO];
  popup.target = self;
  popup.action = @selector(settingsPopupSelectionChanged:);
  popup.controlSize = NSControlSizeRegular;
  popup.font = [NSFont systemFontOfSize:13];
  [popup removeAllItems];
  popup.menu.autoenablesItems = NO;
  if ([popup.menu respondsToSelector:@selector(setShowsStateColumn:)]) {
    [popup.menu setShowsStateColumn:NO];
  }

  NSInteger selectedIndex = -1;
  for (NSUInteger optionIndex = 0; optionIndex < menuOptions.count; optionIndex++) {
    NSDictionary* option = NativeDictionary(menuOptions[optionIndex]);
    NSString* optionLabel = NativeString(DictionaryValue(option, @"label"), @"");
    if (optionLabel.length == 0) continue;
    [popup addItemWithTitle:optionLabel];
    NSMenuItem* item = popup.lastItem;
        item.toolTip = NativeString(option[@"description"], @"");
    NSDictionary* optionActionPayload = ActionPayloadForRow(option);
    if (optionActionPayload) {
      objc_setAssociatedObject(item, kActionPayloadKey, optionActionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    id selectedValue = DictionaryValue(option, @"selected");
    if (selectedIndex < 0 && [selectedValue respondsToSelector:@selector(boolValue)] && [selectedValue boolValue]) {
      selectedIndex = popup.numberOfItems - 1;
    }
  }
  if (selectedIndex >= 0) {
    [popup selectItemAtIndex:selectedIndex];
  }
  for (NSMenuItem* item in popup.itemArray) {
    item.state = NSControlStateValueOff;
  }
  [document addSubview:popup];
  y += controlRowHeight + 2.0;

  if (description.length > 0) {
    NSTextField* descriptionField = [self makeChatLabel:description
                                                   font:[NSFont systemFontOfSize:12]
                                                  color:[NSColor secondaryLabelColor]
                                                  frame:NSMakeRect(0.0, y, width, 30.0)];
    descriptionField.lineBreakMode = NSLineBreakByWordWrapping;
    descriptionField.maximumNumberOfLines = 2;
    descriptionField.cell.wraps = YES;
    [document addSubview:descriptionField];
    y += 36.0;
  }

  return y;
}

- (void)addChatDetailForAgent:(NSDictionary*)agent
                      atFrame:(NSRect)frame
                    container:(NSView*)container {
  if (!agent) return;

  NSArray* setupLanes = NativeArray(DictionaryValue(agent, @"setupLanes"))
    ?: NativeArray(DictionaryValue(agent, @"authLanes"))
    ?: @[];
  NSDictionary* advancedSetup = NativeDictionary(DictionaryValue(agent, @"advancedSetup"));

  FlippedView* detail = [[FlippedView alloc] initWithFrame:frame];
  detail.wantsLayer = YES;
  detail.layer.backgroundColor = NSColor.clearColor.CGColor;
  [container addSubview:detail];

  CGFloat detailScrollHeight = frame.size.height;
  NSScrollView* detailScrollView = [[RadiusSettingsOverlayScrollView alloc] initWithFrame:NSMakeRect(0, 0, frame.size.width, detailScrollHeight)];
  detailScrollView.borderType = NSNoBorder;
  detailScrollView.hasVerticalScroller = YES;
  detailScrollView.scrollerStyle = NSScrollerStyleOverlay;
  detailScrollView.hasHorizontalScroller = NO;
  detailScrollView.autohidesScrollers = YES;
  detailScrollView.drawsBackground = NO;
  detailScrollView.verticalScrollElasticity = NSScrollElasticityAutomatic;

  FlippedView* detailDocument = [[FlippedView alloc] initWithFrame:NSMakeRect(0, 0, frame.size.width, detailScrollHeight)];
  detailDocument.wantsLayer = YES;
  detailDocument.layer.backgroundColor = NSColor.clearColor.CGColor;
  detailScrollView.documentView = detailDocument;
  [detail addSubview:detailScrollView];

  NSString* caption = NativeString(agent[@"description"],@"");
  NSString* runtimeVersion = NativeString(agent[@"runtimeVersion"],@"");
  if (runtimeVersion.length) {
    NSString* versionLabel = [agent[@"id"] isEqual:@"claude-code"] ? @"Agent SDK version" : @"Version";
    caption = [NSString stringWithFormat:@"%@%@%@ %@",caption,caption.length ? @"\n" : @"",versionLabel,runtimeVersion];
  }
  CGFloat y = RadiusSettingsIntro(detailDocument,NativeString(agent[@"label"],@"Agent"),caption,@"chat",@"sparkles",NativeString(agent[@"logo"],NativeString(agent[@"id"],@"")));
  if (setupLanes.count == 0 && ActionPayloadForRow(agent)) {
    NSButton* action = [self makeButton:NativeString(agent[@"buttonLabel"],@"Manage") action:@selector(performNativeRowAction:)];
    objc_setAssociatedObject(action,kActionPayloadKey,ActionPayloadForRow(agent),OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    action.frame = NSMakeRect((frame.size.width-action.frame.size.width)/2,y,action.frame.size.width,28);
    [detailDocument addSubview:action]; y += 38;
  }
  y = [self addChatSetupLanesSection:setupLanes
                               agent:agent
                             startY:y
                              width:frame.size.width
                           document:detailDocument];
  // Keep actions formerly exposed by the list menu on the agent's detail page.
  // Setup/auth controls already render the primary and lane-specific actions.
  NSString* selectedLaneId = [self selectedSetupLaneIdForAgentId:NativeString(agent[@"id"],@"") setupLanes:setupLanes];
  NSDictionary* selectedLane = [self setupLaneWithId:selectedLaneId setupLanes:setupLanes];
  NSMutableArray* visiblePayloads = [NSMutableArray array];
  for (NSString* key in @[@"actionPayload",@"buttonAccessoryActionPayload",@"disconnectActionPayload"]) {
    NSDictionary* payload = NativeDictionary(selectedLane[key]);
    BOOL isApiKeyRemoval = [key isEqual:@"disconnectActionPayload"];
    if (payload && (!isApiKeyRemoval || ChatProviderIsConfigured(selectedLane))) [visiblePayloads addObject:payload];
  }
  if (setupLanes.count == 0 && ActionPayloadForRow(agent)) [visiblePayloads addObject:ActionPayloadForRow(agent)];
  NSArray* detailActions = @[
    @{@"label":NativeString(agent[@"secondaryActionLabel"],@"More Options"),@"payload":NativeDictionary(agent[@"secondaryActionPayload"]) ?: @{}},
    @{@"label":@"Disconnect",@"payload":[self disconnectPayloadForAgent:agent] ?: @{}}
  ];
  for (NSDictionary* item in detailActions) {
    NSDictionary* payload = item[@"payload"];
    if (!payload.count || [payload[@"type"] isEqual:@"noop"] || [visiblePayloads containsObject:payload]) continue;
    NSButton* action = [self makeButton:item[@"label"] action:@selector(performNativeRowAction:)];
    action.enabled = item[@"enabled"] ? [item[@"enabled"] boolValue] : YES;
    action.accessibilityLabel = item[@"label"];
    objc_setAssociatedObject(action,kActionPayloadKey,payload,OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    action.frame = NSMakeRect(MAX(0,frame.size.width-action.frame.size.width),y,action.frame.size.width,28);
    [detailDocument addSubview:action]; y += 38;
    [visiblePayloads addObject:payload];
  }
  BOOL hasAdvancedSetupAction = [self chatAdvancedSetupHasAction:advancedSetup];
  CGFloat advancedSetupY = hasAdvancedSetupAction ? detailScrollHeight - 42.0 : detailScrollHeight;
  CGFloat permissionsHeight = [self chatPermissionsControlHeightForAgent:agent];
  if (permissionsHeight > 0.0) {
    CGFloat bottomAlignedPermissionsY = hasAdvancedSetupAction
      ? advancedSetupY - permissionsHeight - 8.0
      : detailScrollHeight - permissionsHeight;
    CGFloat permissionsY = MAX(y, bottomAlignedPermissionsY);
    y = [self addChatPermissionsControlForAgent:agent
                                         startY:permissionsY
                                          width:frame.size.width
                                       document:detailDocument];
  }
  if (hasAdvancedSetupAction) {
    advancedSetupY = MAX(y + 6.0, advancedSetupY);
    y = [self addChatAdvancedSetupFooterButton:advancedSetup
                                        startY:advancedSetupY
                                         width:frame.size.width
                                      document:detailDocument];
  }

  [detailDocument setFrameSize:NSMakeSize(frame.size.width, MAX(detailScrollHeight, y + 8.0))];
}

- (void)refreshChatDetailForAgent:(NSDictionary*)agent {
  FlippedView* detailContainer = self.chatDetailContainer;
  if (!detailContainer) return;

  NSMutableDictionary* segmentMotion = [NSMutableDictionary dictionary];
  RadiusSettingsCaptureSegmentMotion(detailContainer, segmentMotion);
  for (NSView* subview in detailContainer.subviews.copy) {
    [subview removeFromSuperview];
  }

  [self addChatDetailForAgent:agent
                      atFrame:detailContainer.bounds
                    container:detailContainer];
  RadiusSettingsRestoreSegmentMotion(detailContainer, segmentMotion);
}

- (CGFloat)addChatExtraRows:(NSArray*)rows startY:(CGFloat)y width:(CGFloat)width {
  RadiusSettingsPageView* host = [[RadiusSettingsPageView alloc] initWithFrame:NSMakeRect(0,y,width,0)];
  FlippedView* original = self.paneContainer; self.paneContainer = host;
  [self renderRowsPane:@{@"id":@"chat",@"rows":rows}]; self.paneContainer = original;
  [original addSubview:host]; return y + host.frame.size.height;
}

- (void)showChatAgentsList:(id)sender { [self visitSettingsRoute:@{@"paneId":@"chat"}]; }
- (void)showChatAgentDetail:(id)sender {
  NSString* agentId = objc_getAssociatedObject(sender,kActionPayloadKey);
  if (![agentId isKindOfClass:NSString.class]) return;
  [self visitSettingsRoute:@{@"paneId":@"chat",@"agentId":agentId}];
}

- (void)renderChatPane:(NSDictionary*)pane {
  @try {
    CGFloat paneWidth = self.paneContainer.bounds.size.width;
    CGFloat sidePadding = RadiusSettingsPageInset;
    CGFloat paneHeight = MAX(self.settingsViewportSize.height,340);
    CGFloat contentWidth = paneWidth-2*sidePadding;
    if (self.showingChatDetail && ![self chatAgentWithId:self.selectedChatAgentId inPane:pane]) self.showingChatDetail = NO;
    NSDictionary* selectedAgent = [self selectedChatAgentForPane:pane];
    CGFloat contentHeight = paneHeight;
    if (!selectedAgent) self.showingChatDetail = NO;
    // Keep the existing detail renderer and incremental setup/auth refreshes.
    // Only navigation and outer geometry change.
    if (self.showingChatDetail) {
      FlippedView* list = [[FlippedView alloc] initWithFrame:NSMakeRect(20,40,contentWidth,100)];
      list.hidden = YES; [self.paneContainer addSubview:list];
      [self addChatProviderListToContainer:list pane:pane selectedAgent:selectedAgent];
      FlippedView* detail = [[FlippedView alloc] initWithFrame:NSMakeRect(20,0,contentWidth,paneHeight-20)];
      self.chatDetailContainer = detail; [self.paneContainer addSubview:detail]; [self refreshChatDetailForAgent:selectedAgent];
    } else {
      self.chatDetailContainer = nil; self.chatProviderTableView = nil;
      CGFloat y = RadiusSettingsIntro(self.paneContainer,NativeString(pane[@"title"],@"AI"),@"Choose agents, connect accounts, and customize conversations.",@"chat",@"sparkles");
      NSArray* defaults = [self chatDefaultOptionsForPane:pane];
      if (defaults.count) y = [self addChatExtraRows:@[@{@"label":@"Default agent",@"menuOptions":defaults}] startY:y-20 width:paneWidth];
      NSArray* agents = [self chatAgentRowsForPane:pane];
      RadiusSettingsGroupView* group = RadiusSettingsGroup(NSMakeRect(20,y,contentWidth,54*agents.count),YES);
      [self.paneContainer addSubview:group]; CGFloat rowY = 0;
      for (NSDictionary* agent in agents) {
        NSString* agentId = NativeString(agent[@"id"], @"");
        RadiusSettingsDisclosureButton* button = [RadiusSettingsDisclosureButton buttonWithTitle:NativeString(agent[@"label"],agentId) target:self action:@selector(showChatAgentDetail:)];
        button.detail = ChatProviderConnectionLabel(agent); button.symbol = @"sparkles";
        button.artwork.agentLogoId = NativeString(agent[@"logo"],agentId);
        button.frame = NSMakeRect(0,rowY,contentWidth,54); button.accessibilityLabel = button.title;
        button.accessibilityHelp = @"Open settings for this agent";
        objc_setAssociatedObject(button,kActionPayloadKey,agentId,OBJC_ASSOCIATION_COPY_NONATOMIC); [group addSubview:button];
        rowY += 54;
        if (rowY < group.bounds.size.height) [group addSubview:[[RadiusSettingsDividerView alloc] initWithFrame:NSMakeRect(10,rowY,contentWidth-20,0.5)]];
      }
      y += group.frame.size.height+10;
      NSArray* extra = NativeArray(pane[@"rows"]) ?: @[];
      if (extra.count) y = [self addChatExtraRows:extra startY:y width:paneWidth];
      contentHeight = MAX(contentHeight,y+20);
    }

    [self.paneContainer setFrameSize:NSMakeSize(paneWidth, contentHeight)];
  } @catch (NSException* exception) {
    NSLog(@"[macos-settings] renderChatPane exception: %@ %@", exception.name, exception.reason);
  }
}

- (BOOL)applyChatPaneSnapshotIfPossible:(NSDictionary*)pane {
  if (![NativeString(DictionaryValue(pane, @"kind"), @"") isEqualToString:@"chat"]) return NO;
  if (!self.chatProviderListContainer ||
      !self.chatProviderTableView ||
      !self.chatDetailContainer) {
    return NO;
  }

  if (self.selectedChatAgentId.length > 0 && ![self chatAgentWithId:self.selectedChatAgentId inPane:pane]) {
    self.selectedChatAgentId = nil;
  }

  NSDictionary* selectedAgent = [self selectedChatAgentForPane:pane];
  [self reloadChatProviderTableForPane:pane selectedAgent:selectedAgent];
  [self refreshChatProviderBottomBarForPane:pane selectedAgent:selectedAgent];
  [self refreshChatDetailForAgent:selectedAgent];
  return YES;
}

- (void)renderResilientChatPaneWithPlaceholder:(NSString*)placeholder
                                  popupEnabled:(BOOL)popupEnabled
                           defaultAgentOptions:(NSArray<NSDictionary*>*)defaultAgentOptions
                                     agentRows:(NSArray<NSDictionary*>*)agentRows {
  (void)placeholder;
  (void)popupEnabled;
  (void)defaultAgentOptions;
  (void)agentRows;
}
