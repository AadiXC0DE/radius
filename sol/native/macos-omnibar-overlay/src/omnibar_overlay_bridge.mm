// Browser-shell native module: macOS omnibar overlay.
//
// The renderer owns the collapsed address bar, but focused editing needs to sit
// above content views. This module presents that focused surface as a real
// AppKit child panel so it layers with browser content like native chrome.

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

#import "omnibar_inline_stickiness.h"

#include <node_api.h>
#include <memory>
#include <string>

namespace {

static constexpr CGFloat kOmnibarRowIconX = 13.0;
static constexpr CGFloat kOmnibarRowTextX = 37.0;
static constexpr CGFloat kOmnibarRowTrailingInset = 12.0;
static constexpr CGFloat kOmnibarActionButtonGap = 6.0;
static constexpr CGFloat kOmnibarActionButtonHeight = 22.0;
static constexpr CGFloat kOmnibarActionButtonMinWidth = 44.0;
static constexpr CGFloat kOmnibarActionButtonMaxWidth = 112.0;
static constexpr CGFloat kOmnibarDeleteButtonWidth = 22.0;
static constexpr NSUInteger kOmnibarMaxActionButtons = 7;
static constexpr CGFloat kOmnibarTailRowFallbackTextRatio = 0.32;
static constexpr CGFloat kOmnibarTailRowMaxTextRatio = 0.42;
static constexpr CGFloat kOmnibarTailRowMinTextWidth = 280.0;
static constexpr CGFloat kOmnibarTailPrefixWidthScale = 0.92;
static constexpr CGFloat kOmnibarInputFontSize = 13.0;
static constexpr CGFloat kOmnibarSuggestionFontSize = kOmnibarInputFontSize;
static constexpr NSUInteger kOmnibarMaxVisibleSuggestions = 8;
static constexpr NSTimeInterval kOmnibarSuggestionShrinkDebounceSeconds = 0.12;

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

NSView* SourceViewFromHandleBuffer(napi_env env, napi_value value) {
  void* data = nullptr;
  size_t length = 0;
  if (napi_get_buffer_info(env, value, &data, &length) != napi_ok ||
      length < sizeof(NSView*)) {
    return nil;
  }
  void* raw = nullptr;
  memcpy(&raw, data, sizeof(raw));
  return (__bridge NSView*)raw;
}

NSDictionary* ParseJsonPayload(NSString* json) {
  if (json.length == 0) return nil;
  NSData* data = [json dataUsingEncoding:NSUTF8StringEncoding];
  if (!data) return nil;
  id object = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  return [object isKindOfClass:[NSDictionary class]] ? (NSDictionary*)object
                                                     : nil;
}

napi_value CreateBoolean(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

NSRect AnchorRectFromPayload(NSDictionary* payload) {
  NSDictionary* anchor = payload[@"anchorRect"];
  if (![anchor isKindOfClass:[NSDictionary class]]) return NSZeroRect;
  return NSMakeRect([anchor[@"x"] doubleValue], [anchor[@"y"] doubleValue],
                    [anchor[@"width"] doubleValue],
                    [anchor[@"height"] doubleValue]);
}

NSString* StringFromPayload(NSDictionary* payload, NSString* key,
                            NSString* fallback) {
  id raw = payload[key];
  return [raw isKindOfClass:[NSString class]] ? (NSString*)raw : fallback;
}

NSString* NormalizeExternalOmniboxText(NSString* value) {
  NSString* trimmed = [value stringByTrimmingCharactersInSet:
      NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (trimmed.length == 0) return @"";
  NSRegularExpression* lineBreaks =
      [NSRegularExpression regularExpressionWithPattern:@"[\\r\\n\\t]+"
                                                options:0
                                                  error:nil];
  return [lineBreaks stringByReplacingMatchesInString:trimmed
                                              options:0
                                                range:NSMakeRange(0, trimmed.length)
                                         withTemplate:@" "];
}

NSString* ExternalOmniboxTextFromPasteboard(NSPasteboard* pasteboard) {
  NSString* text = [pasteboard stringForType:NSPasteboardTypeString];
  if (text.length == 0) {
    text = [pasteboard stringForType:NSPasteboardTypeURL];
  }
  return NormalizeExternalOmniboxText(text ?: @"");
}

void AddUniqueOmniboxDisplayCandidate(NSMutableArray<NSString*>* candidates,
                                      NSString* value) {
  if (value.length == 0 || [candidates containsObject:value]) return;
  [candidates addObject:value];
}

NSArray<NSString*>* OmniboxDisplayCandidatesForValue(NSString* value) {
  NSMutableArray<NSString*>* candidates = [NSMutableArray array];
  NSString* normalized = NormalizeExternalOmniboxText(value ?: @"");
  AddUniqueOmniboxDisplayCandidate(candidates, normalized);

  NSRange schemeRange = [normalized rangeOfString:@"://"];
  NSString* withoutScheme = normalized;
  if (schemeRange.location != NSNotFound) {
    withoutScheme = [normalized substringFromIndex:NSMaxRange(schemeRange)];
    AddUniqueOmniboxDisplayCandidate(candidates, withoutScheme);
  }
  if ([withoutScheme hasPrefix:@"www."] && withoutScheme.length > 4) {
    AddUniqueOmniboxDisplayCandidate(candidates,
                                     [withoutScheme substringFromIndex:4]);
  }
  return candidates;
}

NSString* InlineAutocompletionSuffixForFullValue(NSString* fullValue,
                                                 NSString* typed) {
  if (typed.length == 0) return @"";
  for (NSString* candidate in OmniboxDisplayCandidatesForValue(fullValue)) {
    if (candidate.length <= typed.length) continue;
    NSRange prefixRange = NSMakeRange(0, typed.length);
    if ([candidate compare:typed
                   options:NSCaseInsensitiveSearch
                     range:prefixRange] == NSOrderedSame) {
      return [candidate substringFromIndex:typed.length];
    }
  }
  return @"";
}

BOOL BoolFromPayload(NSDictionary* payload, NSString* key, BOOL fallback) {
  id raw = payload[key];
  return [raw respondsToSelector:@selector(boolValue)] ? [raw boolValue]
                                                       : fallback;
}

BOOL OmnibarPayloadUsesDarkAppearance(NSDictionary* payload) {
  id raw = payload[@"appearance"];
  return [raw isKindOfClass:[NSString class]] &&
         [(NSString*)raw isEqualToString:@"dark"];
}

NSAppearance* OmnibarAppearanceForDarkMode(BOOL darkMode) {
  if (@available(macOS 10.14, *)) {
    return [NSAppearance appearanceNamed:darkMode ? NSAppearanceNameDarkAqua
                                                  : NSAppearanceNameAqua];
  }
  return nil;
}

NSColor* OmnibarAdaptiveColor(BOOL darkMode,
                              CGFloat lightRed,
                              CGFloat lightGreen,
                              CGFloat lightBlue,
                              CGFloat lightAlpha,
                              CGFloat darkRed,
                              CGFloat darkGreen,
                              CGFloat darkBlue,
                              CGFloat darkAlpha) {
  return darkMode
      ? [NSColor colorWithSRGBRed:darkRed green:darkGreen blue:darkBlue alpha:darkAlpha]
      : [NSColor colorWithSRGBRed:lightRed green:lightGreen blue:lightBlue alpha:lightAlpha];
}

NSInteger IntegerFromPayload(NSDictionary* payload, NSString* key,
                             NSInteger fallback) {
  id raw = payload[key];
  if (![raw respondsToSelector:@selector(integerValue)]) return fallback;
  return MAX(0, [raw integerValue]);
}

NSColor* ColorFromCssString(NSString* value, NSColor* fallback) {
  NSString* trimmed = [value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (trimmed.length == 0) return fallback;

  if ([trimmed hasPrefix:@"#"]) {
    NSString* hex = [trimmed substringFromIndex:1];
    if (hex.length == 3) {
      unichar r = [hex characterAtIndex:0];
      unichar g = [hex characterAtIndex:1];
      unichar b = [hex characterAtIndex:2];
      hex = [NSString stringWithFormat:@"%C%C%C%C%C%C", r, r, g, g, b, b];
    }
    unsigned int rgb = 0;
    if (hex.length == 6 && [[NSScanner scannerWithString:hex] scanHexInt:&rgb]) {
      return [NSColor colorWithSRGBRed:((rgb >> 16) & 0xff) / 255.0
                                 green:((rgb >> 8) & 0xff) / 255.0
                                  blue:(rgb & 0xff) / 255.0
                                 alpha:1.0];
    }
  }

  NSRegularExpression* regex = [NSRegularExpression regularExpressionWithPattern:@"[0-9]*\\.?[0-9]+"
                                                                         options:0
                                                                           error:nil];
  NSArray<NSTextCheckingResult*>* matches = [regex matchesInString:trimmed
                                                           options:0
                                                             range:NSMakeRange(0, trimmed.length)];
  if (([trimmed hasPrefix:@"rgb("] || [trimmed hasPrefix:@"rgba("]) && matches.count >= 3) {
    CGFloat red = [[trimmed substringWithRange:matches[0].range] doubleValue] / 255.0;
    CGFloat green = [[trimmed substringWithRange:matches[1].range] doubleValue] / 255.0;
    CGFloat blue = [[trimmed substringWithRange:matches[2].range] doubleValue] / 255.0;
    CGFloat alpha = matches.count >= 4 ? [[trimmed substringWithRange:matches[3].range] doubleValue] : 1.0;
    return [NSColor colorWithSRGBRed:red green:green blue:blue alpha:alpha];
  }

  return fallback;
}

NSColor* MixColors(NSColor* color, NSColor* otherColor, CGFloat otherAmount) {
  NSColor* lhs = [color colorUsingColorSpace:NSColorSpace.sRGBColorSpace] ?: color;
  NSColor* rhs = [otherColor colorUsingColorSpace:NSColorSpace.sRGBColorSpace] ?: otherColor;
  CGFloat amount = MIN(1.0, MAX(0.0, otherAmount));
  CGFloat keep = 1.0 - amount;
  return [NSColor colorWithSRGBRed:(lhs.redComponent * keep) + (rhs.redComponent * amount)
                             green:(lhs.greenComponent * keep) + (rhs.greenComponent * amount)
                              blue:(lhs.blueComponent * keep) + (rhs.blueComponent * amount)
                             alpha:(lhs.alphaComponent * keep) + (rhs.alphaComponent * amount)];
}

CGFloat OmnibarActionButtonWidth(NSString* title) {
  NSFont* font = [NSFont systemFontOfSize:11.0 weight:NSFontWeightMedium];
  NSDictionary* attributes = @{ NSFontAttributeName: font };
  CGFloat textWidth = ceil([title ?: @"" sizeWithAttributes:attributes].width);
  return MIN(kOmnibarActionButtonMaxWidth,
             MAX(kOmnibarActionButtonMinWidth, textWidth + 18.0));
}

NSDictionary* SelectedSuggestionPayload(NSDictionary* suggestion, NSInteger index) {
  if (![suggestion isKindOfClass:[NSDictionary class]] || index < 0) return nil;
  NSString* suggestionId = [suggestion[@"id"] isKindOfClass:[NSString class]]
      ? suggestion[@"id"]
      : @"";
  if (suggestionId.length == 0) return nil;

  NSMutableDictionary* payload = [NSMutableDictionary dictionary];
  payload[@"id"] = suggestionId;
  payload[@"index"] = @(index);
  NSArray<NSString*>* stringKeys = @[ @"requestId", @"url", @"fillIntoEdit", @"type" ];
  for (NSString* key in stringKeys) {
    NSString* value = [suggestion[key] isKindOfClass:[NSString class]]
        ? suggestion[key]
        : nil;
    if (value.length > 0) {
      payload[key] = value;
    }
  }
  id nativeLineIndex = suggestion[@"nativeLineIndex"];
  if ([nativeLineIndex respondsToSelector:@selector(integerValue)] &&
      [nativeLineIndex integerValue] >= 0) {
    payload[@"nativeLineIndex"] = @([nativeLineIndex integerValue]);
  }
  id actionIndex = suggestion[@"actionIndex"];
  if ([actionIndex respondsToSelector:@selector(integerValue)] &&
      [actionIndex integerValue] >= 0) {
    payload[@"actionIndex"] = @([actionIndex integerValue]);
  }
  id tabSwitchConfirmed = suggestion[@"tabSwitchConfirmed"];
  if ([tabSwitchConfirmed respondsToSelector:@selector(boolValue)] &&
      [tabSwitchConfirmed boolValue]) {
    payload[@"tabSwitchConfirmed"] = @YES;
  }
  return payload;
}

BOOL IsSwitchToTabActionHint(NSString* hint) {
  if (![hint isKindOfClass:[NSString class]]) return NO;
  NSString* normalized = [[hint stringByTrimmingCharactersInSet:
      NSCharacterSet.whitespaceAndNewlineCharacterSet] lowercaseString];
  return [normalized isEqualToString:@"switch to this tab"];
}

BOOL IsOpenTabSuggestion(NSDictionary* suggestion) {
  if (![suggestion isKindOfClass:[NSDictionary class]]) return NO;
  NSString* type = [suggestion[@"type"] isKindOfClass:[NSString class]]
      ? suggestion[@"type"]
      : @"";
  if ([type isEqualToString:@"open-tab"] || [type isEqualToString:@"tab-switch"]) {
    return YES;
  }
  id hasTabMatch = suggestion[@"hasTabMatch"];
  if ([hasTabMatch respondsToSelector:@selector(boolValue)] &&
      [hasTabMatch boolValue]) {
    return YES;
  }
  NSArray* actionHints = [suggestion[@"actionHints"] isKindOfClass:[NSArray class]]
      ? suggestion[@"actionHints"]
      : @[];
  for (id hint in actionHints) {
    if ([hint isKindOfClass:[NSString class]] &&
        IsSwitchToTabActionHint((NSString*)hint)) {
      return YES;
    }
  }
  return NO;
}

NSString* NormalizedOmnibarComparisonText(NSString* value) {
  if (![value isKindOfClass:[NSString class]]) return @"";
  NSString* trimmed = [value stringByTrimmingCharactersInSet:
      NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (trimmed.length == 0) return @"";
  NSArray<NSString*>* parts =
      [trimmed componentsSeparatedByCharactersInSet:
          NSCharacterSet.whitespaceAndNewlineCharacterSet];
  NSMutableArray<NSString*>* words = [NSMutableArray array];
  for (NSString* part in parts) {
    if (part.length > 0) [words addObject:part];
  }
  return [[words componentsJoinedByString:@" "] lowercaseString];
}

BOOL IsExtensionOmniboxSuggestion(NSDictionary* suggestion) {
  if (![suggestion isKindOfClass:[NSDictionary class]]) return NO;
  NSString* provider = [suggestion[@"provider"] isKindOfClass:[NSString class]]
      ? suggestion[@"provider"]
      : @"";
  NSString* type = [suggestion[@"type"] isKindOfClass:[NSString class]]
      ? suggestion[@"type"]
      : @"";
  return [provider isEqualToString:@"extension-omnibox"] ||
      [type isEqualToString:@"extension-keyword"] ||
      [type isEqualToString:@"extension-keyword-suggestion"];
}

BOOL IsSearchSubmitSuggestion(NSDictionary* suggestion) {
  if (![suggestion isKindOfClass:[NSDictionary class]]) return NO;
  NSString* type = [suggestion[@"type"] isKindOfClass:[NSString class]]
      ? suggestion[@"type"]
      : @"";
  if ([type isEqualToString:@"page-search"]) return YES;
  id keywordMode = suggestion[@"keywordMode"];
  id keywordHint = suggestion[@"keywordHint"];
  return [type containsString:@"search"] &&
      !([keywordMode respondsToSelector:@selector(boolValue)] &&
        [keywordMode boolValue]) &&
      !([keywordHint respondsToSelector:@selector(boolValue)] &&
        [keywordHint boolValue]) &&
      !IsExtensionOmniboxSuggestion(suggestion);
}

BOOL IsLikelyStaleOmnibarPrefix(NSString* candidate, NSString* latestInput) {
  NSString* candidateKey = NormalizedOmnibarComparisonText(candidate);
  NSString* latestKey = NormalizedOmnibarComparisonText(latestInput);
  return candidateKey.length > 0 &&
      latestKey.length > candidateKey.length &&
      [latestKey hasPrefix:candidateKey];
}

BOOL ShouldSubmitCurrentValueInsteadOfSearchSuggestion(NSDictionary* suggestion,
                                                       NSString* currentValue,
                                                       NSString* target) {
  if (!IsSearchSubmitSuggestion(suggestion) || currentValue.length == 0) {
    return NO;
  }
  NSArray<NSString*>* candidates = @[
    target ?: @"",
    [suggestion[@"fillIntoEdit"] isKindOfClass:[NSString class]]
        ? suggestion[@"fillIntoEdit"]
        : @"",
    [suggestion[@"title"] isKindOfClass:[NSString class]]
        ? suggestion[@"title"]
        : @"",
    [suggestion[@"url"] isKindOfClass:[NSString class]]
        ? suggestion[@"url"]
        : @"",
  ];
  for (NSString* candidate in candidates) {
    if (IsLikelyStaleOmnibarPrefix(candidate, currentValue)) {
      return YES;
    }
  }
  return NO;
}

BOOL SuggestionActionIndexIsSwitchToTab(NSDictionary* suggestion,
                                        NSInteger actionIndex) {
  if (![suggestion isKindOfClass:[NSDictionary class]] || actionIndex < 0) {
    return NO;
  }
  NSArray* actionHints = [suggestion[@"actionHints"] isKindOfClass:[NSArray class]]
      ? suggestion[@"actionHints"]
      : @[];
  if (actionIndex >= (NSInteger)actionHints.count) return NO;
  id hint = actionHints[(NSUInteger)actionIndex];
  return [hint isKindOfClass:[NSString class]] &&
      IsSwitchToTabActionHint((NSString*)hint);
}

NSString* SuggestionStableIdentity(NSDictionary* suggestion) {
  if (![suggestion isKindOfClass:[NSDictionary class]]) return @"";
  NSString* identifier = [suggestion[@"id"] isKindOfClass:[NSString class]]
      ? suggestion[@"id"]
      : @"";
  if (identifier.length == 0) return @"";
  NSString* requestId = [suggestion[@"requestId"] isKindOfClass:[NSString class]]
      ? suggestion[@"requestId"]
      : @"";
  return requestId.length > 0
      ? [NSString stringWithFormat:@"%@:%@", requestId, identifier]
      : identifier;
}

NSInteger SuggestionIndexForIdentity(NSArray<NSDictionary*>* suggestions,
                                     NSString* identity) {
  if (identity.length == 0) return -1;
  for (NSUInteger index = 0; index < suggestions.count; ++index) {
    if ([SuggestionStableIdentity(suggestions[index]) isEqualToString:identity]) {
      return static_cast<NSInteger>(index);
    }
  }
  return -1;
}

NSInteger SuggestionIndexForMatchId(NSArray<NSDictionary*>* suggestions,
                                    NSString* matchId) {
  if (matchId.length == 0) return -1;
  for (NSUInteger index = 0; index < suggestions.count; ++index) {
    NSDictionary* suggestion = suggestions[index];
    NSString* identifier = [suggestion[@"id"] isKindOfClass:[NSString class]]
        ? suggestion[@"id"]
        : @"";
    if ([identifier isEqualToString:matchId]) {
      return static_cast<NSInteger>(index);
    }
  }
  return -1;
}

NSInteger BoundedSuggestionIndex(NSInteger index,
                                NSArray<NSDictionary*>* suggestions) {
  if (index < 0 || index >= (NSInteger)suggestions.count) return -1;
  return index;
}

NSString* SerializeResponse(NSString* action,
                            NSString* value,
                            NSDictionary* selectedSuggestion,
                            NSInteger selectedSuggestionIndex) {
  NSMutableDictionary* dict = [NSMutableDictionary dictionary];
  dict[@"action"] = action ?: @"dismiss";
  dict[@"value"] = value ?: [NSNull null];
  NSDictionary* selectedPayload =
      SelectedSuggestionPayload(selectedSuggestion, selectedSuggestionIndex);
  if (selectedPayload) {
    dict[@"selectedSuggestion"] = selectedPayload;
  }
  NSData* data = [NSJSONSerialization dataWithJSONObject:dict
                                                 options:0
                                                   error:nil];
  if (!data) return @"{\"action\":\"dismiss\",\"value\":null}";
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

NSString* SerializeInputEvent(NSString* promptId,
                              NSString* value,
                              NSString* type,
                              BOOL keywordHintActivated,
                              BOOL preventInlineAutocomplete,
                              NSDictionary* selectedSuggestion,
                              NSInteger selectedSuggestionIndex) {
  NSMutableDictionary* dict = [NSMutableDictionary dictionary];
  dict[@"promptId"] = promptId ?: @"";
  dict[@"value"] = value ?: @"";
  dict[@"type"] = type ?: @"input";
  if (keywordHintActivated) {
    dict[@"keywordHintActivated"] = @YES;
  }
  if (preventInlineAutocomplete) {
    dict[@"preventInlineAutocomplete"] = @YES;
  }
  NSDictionary* selectedPayload =
      SelectedSuggestionPayload(selectedSuggestion, selectedSuggestionIndex);
  if (selectedPayload) {
    dict[@"selectedSuggestion"] = selectedPayload;
  }
  NSData* data = [NSJSONSerialization dataWithJSONObject:dict
                                                 options:0
                                                   error:nil];
  if (!data) return @"{\"promptId\":\"\",\"value\":\"\",\"type\":\"input\"}";
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

NSString* SerializeDeleteSuggestionEvent(NSString* promptId,
                                         NSString* value,
                                         NSDictionary* suggestion,
                                         NSInteger index) {
  NSMutableDictionary* dict = [NSMutableDictionary dictionary];
  dict[@"promptId"] = promptId ?: @"";
  dict[@"value"] = value ?: @"";
  dict[@"type"] = @"delete-suggestion";
  NSDictionary* selectedPayload = SelectedSuggestionPayload(suggestion, index);
  if (selectedPayload) {
    dict[@"selectedSuggestion"] = selectedPayload;
  }
  NSData* data = [NSJSONSerialization dataWithJSONObject:dict
                                                 options:0
                                                   error:nil];
  if (!data) {
    return @"{\"promptId\":\"\",\"value\":\"\",\"type\":\"delete-suggestion\"}";
  }
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

NSImage* ImageFromDataUri(NSString* dataUri) {
  if (![dataUri isKindOfClass:[NSString class]] ||
      ![dataUri hasPrefix:@"data:"]) {
    return nil;
  }
  NSRange comma = [dataUri rangeOfString:@","];
  if (comma.location == NSNotFound) return nil;
  NSString* metadata = [dataUri substringToIndex:comma.location];
  NSString* payload = [dataUri substringFromIndex:comma.location + 1];
  NSData* data = nil;
  if ([metadata containsString:@";base64"]) {
    data = [[NSData alloc] initWithBase64EncodedString:payload options:0];
  } else {
    NSString* decoded = [payload stringByRemovingPercentEncoding];
    data = [decoded dataUsingEncoding:NSUTF8StringEncoding];
  }
  if (!data) return nil;
  return [[NSImage alloc] initWithData:data];
}

NSString* KeywordShortcutSymbolName(NSDictionary* suggestion, NSString* title) {
  NSString* keyword = [suggestion[@"keyword"] isKindOfClass:[NSString class]]
      ? suggestion[@"keyword"]
      : @"";
  NSString* candidate = keyword.length > 0 ? keyword : (title ?: @"");
  NSString* normalized = [[candidate stringByTrimmingCharactersInSet:
      NSCharacterSet.whitespaceAndNewlineCharacterSet] lowercaseString];
  if ([normalized hasPrefix:@"@bookmark"]) return @"bookmark";
  if ([normalized hasPrefix:@"@history"]) return @"clock.arrow.circlepath";
  if ([normalized hasPrefix:@"@tabs"]) return @"rectangle.stack";
  if ([normalized hasPrefix:@"@page"]) return @"doc.text.magnifyingglass";
  if ([normalized hasPrefix:@"@ask"] ||
      [normalized hasPrefix:@"@gemini"]) {
    return @"sparkles";
  }
  return nil;
}

BOOL IsTailSearchSuggestionType(NSString* type) {
  return [type isEqualToString:@"search-suggest-tail"];
}

CGFloat WidthForString(NSString* value, NSFont* font) {
  if (value.length == 0 || !font) return 0;
  return ceil([value sizeWithAttributes:@{NSFontAttributeName: font}].width);
}

NSUInteger TailSuggestionBodyStart(NSString* title) {
  if (title.length == 0) return 0;
  NSUInteger index = 0;
  if ([title hasPrefix:@"..."]) {
    index = 3;
  } else if ([title hasPrefix:@"…"]) {
    index = 1;
  }
  NSCharacterSet* whitespace = NSCharacterSet.whitespaceAndNewlineCharacterSet;
  while (index < title.length &&
         [whitespace characterIsMember:[title characterAtIndex:index]]) {
    index += 1;
  }
  return index;
}

CGFloat TailSuggestionTextX(NSDictionary* suggestion, NSFont* font, CGFloat rowWidth) {
  NSString* contentsPrefix = [suggestion[@"contentsPrefix"] isKindOfClass:[NSString class]]
      ? suggestion[@"contentsPrefix"]
      : @"";
  CGFloat targetX = floor(rowWidth * kOmnibarTailRowFallbackTextRatio);
  CGFloat measuredPrefixWidth = WidthForString(contentsPrefix, font);
  if (measuredPrefixWidth > 0) {
    targetX = kOmnibarRowTextX +
        floor(measuredPrefixWidth * kOmnibarTailPrefixWidthScale);
  }

  CGFloat maxTextXByRatio = floor(rowWidth * kOmnibarTailRowMaxTextRatio);
  CGFloat maxTextXByAvailableWidth = rowWidth - kOmnibarTailRowMinTextWidth;
  CGFloat maxTextX = MAX(kOmnibarRowTextX, MIN(maxTextXByRatio, maxTextXByAvailableWidth));
  return floor(MIN(MAX(targetX, kOmnibarRowTextX), maxTextX));
}

NSRange TailSuggestionBoldRange(NSString* title, NSString* typedPrefix) {
  NSUInteger bodyStart = TailSuggestionBodyStart(title);
  if (bodyStart >= title.length) return NSMakeRange(NSNotFound, 0);

  NSString* body = [title substringFromIndex:bodyStart];
  NSString* lowerBody = [body lowercaseString];
  NSString* lowerPrefix =
      [[typedPrefix ?: @"" stringByTrimmingCharactersInSet:
          NSCharacterSet.whitespaceAndNewlineCharacterSet] lowercaseString];
  NSCharacterSet* whitespace = NSCharacterSet.whitespaceAndNewlineCharacterSet;
  NSUInteger matchedLength = 0;
  for (NSUInteger start = 0; start < lowerPrefix.length; ++start) {
    if (start > 0 &&
        ![whitespace characterIsMember:[lowerPrefix characterAtIndex:start - 1]]) {
      continue;
    }
    NSString* suffix = [lowerPrefix substringFromIndex:start];
    if (suffix.length > matchedLength && [lowerBody hasPrefix:suffix]) {
      matchedLength = suffix.length;
    }
  }

  NSUInteger boldOffset = matchedLength;
  while (boldOffset < body.length &&
         [whitespace characterIsMember:[body characterAtIndex:boldOffset]]) {
    boldOffset += 1;
  }
  if (boldOffset >= body.length) return NSMakeRange(NSNotFound, 0);
  return NSMakeRange(bodyStart + boldOffset, title.length - (bodyStart + boldOffset));
}

}  // namespace

@interface BSOmnibarPanel : NSPanel
@end

@implementation BSOmnibarPanel
- (BOOL)canBecomeKeyWindow {
  return YES;
}
- (BOOL)canBecomeMainWindow {
  return NO;
}
@end

@interface BSOmnibarContentView : NSView
@end

@implementation BSOmnibarContentView
- (BOOL)isFlipped {
  return YES;
}
@end

@interface BSOmnibarActionPill : NSView
- (instancetype)initWithFrame:(NSRect)frame title:(NSString*)title darkMode:(BOOL)darkMode;
@end

@implementation BSOmnibarActionPill
- (instancetype)initWithFrame:(NSRect)frame title:(NSString*)title darkMode:(BOOL)darkMode {
  self = [super initWithFrame:frame];
  if (!self) return nil;

  self.wantsLayer = YES;
  self.layer.cornerRadius = frame.size.height / 2.0;
  self.layer.masksToBounds = YES;
  self.layer.backgroundColor = OmnibarAdaptiveColor(
      darkMode, 1, 1, 1, 0.94, 0.16, 0.15, 0.20, 0.96).CGColor;
  self.layer.borderWidth = 1;
  self.layer.borderColor = OmnibarAdaptiveColor(
      darkMode, 0.90, 0.90, 0.90, 1.0, 0.34, 0.31, 0.43, 0.72).CGColor;

  NSTextField* plus = [NSTextField labelWithString:@"+"];
  plus.font = [NSFont systemFontOfSize:19 weight:NSFontWeightRegular];
  plus.textColor = OmnibarAdaptiveColor(
      darkMode, 0.48, 0.48, 0.48, 1.0, 0.72, 0.68, 0.82, 1.0);
  plus.alignment = NSTextAlignmentCenter;
  plus.frame = NSMakeRect(12, 5, 12, 18);
  [self addSubview:plus];

  NSTextField* label = [NSTextField labelWithString:title];
  label.font = [NSFont systemFontOfSize:14 weight:NSFontWeightRegular];
  label.textColor = OmnibarAdaptiveColor(
      darkMode, 0.42, 0.42, 0.42, 1.0, 0.76, 0.72, 0.86, 1.0);
  label.frame = NSMakeRect(32, 6, frame.size.width - 42, 18);
  [self addSubview:label];

  return self;
}

- (BOOL)isFlipped {
  return YES;
}
@end

@interface BSOmnibarIconButton : NSControl
- (instancetype)initWithFrame:(NSRect)frame
                   symbolName:(NSString*)symbolName
                     circular:(BOOL)circular
                     darkMode:(BOOL)darkMode;
@end

@implementation BSOmnibarIconButton {
  NSImageView* _iconView;
}

- (instancetype)initWithFrame:(NSRect)frame
                   symbolName:(NSString*)symbolName
                     circular:(BOOL)circular
                     darkMode:(BOOL)darkMode {
  self = [super initWithFrame:frame];
  if (!self) return nil;

  self.wantsLayer = YES;
  self.layer.cornerRadius = circular ? frame.size.height / 2.0 : 8;
  self.layer.masksToBounds = YES;
  self.layer.backgroundColor =
      circular ? OmnibarAdaptiveColor(
                     darkMode, 0.95, 0.95, 0.95, 1.0, 0.20, 0.19, 0.25, 1.0).CGColor
               : NSColor.clearColor.CGColor;

  if (@available(macOS 11.0, *)) {
    NSImage* image = [NSImage imageWithSystemSymbolName:symbolName
                               accessibilityDescription:nil];
    image.size = circular ? NSMakeSize(15, 15) : NSMakeSize(14, 14);
    _iconView = [[NSImageView alloc]
        initWithFrame:NSMakeRect((frame.size.width - image.size.width) / 2.0,
                                 (frame.size.height - image.size.height) / 2.0,
                                 image.size.width,
                                 image.size.height)];
    _iconView.image = image;
    _iconView.contentTintColor = OmnibarAdaptiveColor(
        darkMode, 0.62, 0.62, 0.62, 1.0, 0.68, 0.64, 0.78, 1.0);
    [self addSubview:_iconView];
  }

  return self;
}

- (BOOL)isFlipped {
  return YES;
}
@end

@interface BSOmnibarKeycapView : NSView
@property(nonatomic, assign) BOOL pressed;
@property(nonatomic, assign) BOOL darkMode;
@end

@implementation BSOmnibarKeycapView
- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  self.wantsLayer = YES;
  return self;
}

- (BOOL)isFlipped {
  return YES;
}

- (BOOL)isOpaque {
  return NO;
}

- (void)setPressed:(BOOL)pressed {
  _pressed = pressed;
  self.needsDisplay = YES;
}

- (void)setDarkMode:(BOOL)darkMode {
  _darkMode = darkMode;
  self.needsDisplay = YES;
}

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  NSRect keycapRect = NSInsetRect(self.bounds, 0.5, 0.5);
  NSBezierPath* keycapPath =
      [NSBezierPath bezierPathWithRoundedRect:keycapRect xRadius:5 yRadius:5];
  NSColor* background = self.pressed
      ? OmnibarAdaptiveColor(self.darkMode, 0.89, 0.89, 0.89, 1.0, 0.29, 0.27, 0.35, 1.0)
      : OmnibarAdaptiveColor(self.darkMode, 0.94, 0.94, 0.94, 1.0, 0.22, 0.21, 0.28, 1.0);
  NSColor* border = self.pressed
      ? OmnibarAdaptiveColor(self.darkMode, 0.72, 0.72, 0.72, 1.0, 0.45, 0.40, 0.56, 1.0)
      : OmnibarAdaptiveColor(self.darkMode, 0.84, 0.84, 0.84, 1.0, 0.36, 0.32, 0.45, 1.0);
  [background setFill];
  [keycapPath fill];
  [border setStroke];
  keycapPath.lineWidth = 1;
  [keycapPath stroke];
  if (self.pressed) {
    NSBezierPath* innerRim =
        [NSBezierPath bezierPathWithRoundedRect:NSInsetRect(keycapRect, 2.0, 2.0)
                                        xRadius:4
                                        yRadius:4];
    [OmnibarAdaptiveColor(self.darkMode, 0, 0, 0, 0.03, 1, 1, 1, 0.04) setStroke];
    innerRim.lineWidth = 1;
    [innerRim stroke];
  }

  NSMutableParagraphStyle* paragraph = [[NSMutableParagraphStyle alloc] init];
  paragraph.alignment = NSTextAlignmentCenter;
  NSDictionary* attributes = @{
    NSFontAttributeName: [NSFont systemFontOfSize:(self.pressed ? 10.0 : 11.0)
                                          weight:NSFontWeightMedium],
    NSForegroundColorAttributeName: OmnibarAdaptiveColor(
        self.darkMode, 0.42, 0.42, 0.42, 1.0, 0.78, 0.74, 0.86, 1.0),
    NSParagraphStyleAttributeName: paragraph,
  };
  NSAttributedString* title = [[NSAttributedString alloc] initWithString:@"Tab"
                                                              attributes:attributes];
  NSSize titleSize = title.size;
  CGFloat titleOffsetY = self.pressed ? 1.0 : 0.0;
  NSRect titleRect = NSMakeRect(0,
                                floor((self.bounds.size.height - titleSize.height) / 2.0) +
                                    titleOffsetY,
                                self.bounds.size.width,
                                ceil(titleSize.height));
  [title drawInRect:titleRect];
}
@end

@interface BSOmnibarChatButton : NSControl
@property(nonatomic, copy) void (^onClick)(void);
- (instancetype)initWithFrame:(NSRect)frame darkMode:(BOOL)darkMode;
- (void)setTabPressed:(BOOL)pressed;
@end

@implementation BSOmnibarChatButton {
  NSTextField* _label;
  BSOmnibarKeycapView* _keycap;
}

- (instancetype)initWithFrame:(NSRect)frame darkMode:(BOOL)darkMode {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  self.wantsLayer = YES;
  self.layer.cornerRadius = frame.size.height / 2.0;
  self.layer.masksToBounds = YES;
  self.layer.backgroundColor = OmnibarAdaptiveColor(
      darkMode, 1, 1, 1, 0.94, 0.16, 0.15, 0.20, 0.96).CGColor;
  self.layer.borderWidth = 1;
  self.layer.borderColor = OmnibarAdaptiveColor(
      darkMode, 0.88, 0.88, 0.88, 1.0, 0.34, 0.31, 0.43, 0.72).CGColor;

  _label = [NSTextField labelWithString:@"to chat"];
  _label.font = [NSFont systemFontOfSize:13 weight:NSFontWeightMedium];
  _label.textColor = OmnibarAdaptiveColor(
      darkMode, 0.36, 0.36, 0.36, 1.0, 0.78, 0.74, 0.86, 1.0);
  _label.frame = NSMakeRect(49, 7, 50, 18);
  [self addSubview:_label];

  _keycap = [[BSOmnibarKeycapView alloc] initWithFrame:NSMakeRect(15, 7, 30, 18)];
  _keycap.darkMode = darkMode;
  [self addSubview:_keycap];
  return self;
}

- (BOOL)isFlipped {
  return YES;
}

- (void)mouseDown:(NSEvent*)event {
  if (self.onClick) self.onClick();
}

- (void)setTabPressed:(BOOL)pressed {
  _keycap.pressed = pressed;
}
@end

@interface BSOmnibarGoogleButton : NSControl
@property(nonatomic, copy) void (^onClick)(void);
- (instancetype)initWithFrame:(NSRect)frame
                  accentColor:(NSColor*)accentColor
                     darkMode:(BOOL)darkMode;
- (void)setHasQuery:(BOOL)hasQuery;
@end

@implementation BSOmnibarGoogleButton {
  NSTextField* _label;
  NSImageView* _returnIcon;
  NSColor* _activeBackground;
  NSColor* _disabledBackground;
}
- (instancetype)initWithFrame:(NSRect)frame
                  accentColor:(NSColor*)accentColor
                     darkMode:(BOOL)darkMode {
  self = [super initWithFrame:frame];
  if (!self) return nil;

  NSColor* baseAccent = accentColor ?: NSColor.controlAccentColor;
  _activeBackground = MixColors(baseAccent, NSColor.blackColor, 0.18);
  _disabledBackground = darkMode
      ? MixColors(baseAccent, [NSColor colorWithSRGBRed:0.16 green:0.15 blue:0.20 alpha:1.0], 0.54)
      : MixColors(baseAccent, NSColor.whiteColor, 0.56);

  self.wantsLayer = YES;
  self.layer.cornerRadius = frame.size.height / 2.0;
  self.layer.masksToBounds = YES;

  _label = [NSTextField labelWithString:@"Google"];
  _label.font = [NSFont systemFontOfSize:14 weight:NSFontWeightBold];
  _label.frame = NSMakeRect(17, 7, 50, 18);
  [self addSubview:_label];

  if (@available(macOS 11.0, *)) {
    NSImage* image = [NSImage imageWithSystemSymbolName:@"return"
                               accessibilityDescription:nil];
    if (!image) {
      image = [NSImage imageWithSystemSymbolName:@"arrow.turn.down.left"
                        accessibilityDescription:nil];
    }
    image.size = NSMakeSize(12, 12);
    _returnIcon = [[NSImageView alloc] initWithFrame:NSMakeRect(70, 10, 12, 12)];
    _returnIcon.image = image;
    [self addSubview:_returnIcon];
  }

  [self setHasQuery:NO];
  return self;
}

- (BOOL)isFlipped {
  return YES;
}

- (void)mouseDown:(NSEvent*)event {
  if (!self.enabled) return;
  if (self.onClick) self.onClick();
}

- (void)setHasQuery:(BOOL)hasQuery {
  self.enabled = hasQuery;
  self.layer.backgroundColor = (hasQuery ? _activeBackground : _disabledBackground).CGColor;
  CGFloat contentAlpha = hasQuery ? 1.0 : 0.62;
  _label.textColor = [NSColor colorWithSRGBRed:1 green:1 blue:1 alpha:contentAlpha];
  _returnIcon.contentTintColor = [NSColor colorWithSRGBRed:1 green:1 blue:1 alpha:hasQuery ? 0.72 : 0.46];
}
@end

@interface BSOmnibarTextField : NSTextField
@property(nonatomic, copy) void (^onExternalTextCommit)(NSString* value);
- (BOOL)commitExternalTextFromPasteboard:(NSPasteboard*)pasteboard;
@end

@implementation BSOmnibarTextField
- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  [self registerForDraggedTypes:@[ NSPasteboardTypeString, NSPasteboardTypeURL ]];
  return self;
}

- (void)commitExternalText:(NSString*)value {
  NSString* normalized = NormalizeExternalOmniboxText(value ?: @"");
  if (normalized.length == 0) return;
  self.stringValue = normalized;
  NSText* editor = self.currentEditor;
  if (editor) {
    [editor setString:normalized];
    [editor setSelectedRange:NSMakeRange(normalized.length, 0)];
  }
  if (self.onExternalTextCommit) self.onExternalTextCommit(normalized);
}

- (BOOL)commitExternalTextFromPasteboard:(NSPasteboard*)pasteboard {
  NSString* text = ExternalOmniboxTextFromPasteboard(pasteboard);
  if (text.length == 0) return NO;
  [self commitExternalText:text];
  return YES;
}

- (void)paste:(id)sender {
  [self commitExternalTextFromPasteboard:NSPasteboard.generalPasteboard];
}

- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {
  return ExternalOmniboxTextFromPasteboard(sender.draggingPasteboard).length > 0
      ? NSDragOperationCopy
      : NSDragOperationNone;
}

- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)sender {
  return [self draggingEntered:sender];
}

- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
  return [self commitExternalTextFromPasteboard:sender.draggingPasteboard];
}
@end

@interface BSOmnibarResultRow : NSControl
@property(nonatomic, copy) void (^onClick)(void);
@property(nonatomic, copy) void (^onHover)(void);
@property(nonatomic, copy) void (^onActionClick)(NSInteger actionIndex);
@property(nonatomic, copy) void (^onDeleteClick)(void);
@property(nonatomic, assign) BOOL selected;
@property(nonatomic, assign) BOOL tabSwitchActionConfirmed;
- (instancetype)initWithFrame:(NSRect)frame darkMode:(BOOL)darkMode;
- (void)setAccentColor:(NSColor*)accentColor;
- (void)setSuggestion:(NSDictionary*)suggestion typedPrefix:(NSString*)typedPrefix;
@end

@implementation BSOmnibarResultRow {
  NSTextField* _titleLabel;
  NSImageView* _iconView;
  NSMutableArray<NSButton*>* _actionButtons;
  NSButton* _deleteButton;
  NSColor* _hoverBackground;
  NSColor* _selectedBackground;
  NSColor* _accentColor;
  BOOL _hovered;
  BOOL _usesTailLayout;
  CGFloat _tailTextX;
  BOOL _darkMode;
  NSDictionary* _lastRenderedSuggestion;
  NSString* _lastRenderedTypedPrefix;
}

- (instancetype)initWithFrame:(NSRect)frame darkMode:(BOOL)darkMode {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  _darkMode = darkMode;

  self.wantsLayer = YES;
  self.layer.cornerRadius = 11;
  self.layer.masksToBounds = YES;
  [self setAccentColor:NSColor.controlAccentColor];

  if (@available(macOS 11.0, *)) {
    NSImage* image = [NSImage imageWithSystemSymbolName:@"magnifyingglass"
                               accessibilityDescription:nil];
    image.size = NSMakeSize(14, 14);
    _iconView = [[NSImageView alloc] initWithFrame:NSMakeRect(kOmnibarRowIconX, 11, 16, 16)];
    _iconView.image = image;
    _iconView.contentTintColor = OmnibarAdaptiveColor(
        darkMode, 0.46, 0.46, 0.46, 1.0, 0.68, 0.64, 0.78, 1.0);
    _iconView.wantsLayer = YES;
    [self addSubview:_iconView];
  }

  _titleLabel = [NSTextField labelWithString:@""];
  _titleLabel.font = [NSFont systemFontOfSize:kOmnibarSuggestionFontSize weight:NSFontWeightRegular];
  _titleLabel.textColor = OmnibarAdaptiveColor(
      darkMode, 0.18, 0.18, 0.18, 1.0, 0.92, 0.89, 0.98, 1.0);
  _titleLabel.lineBreakMode = NSLineBreakByTruncatingTail;
  _titleLabel.frame = NSMakeRect(kOmnibarRowTextX, 9, frame.size.width - (kOmnibarRowTextX + 18), 22);
  [self addSubview:_titleLabel];
  _actionButtons = [NSMutableArray array];
  _deleteButton = [[NSButton alloc] initWithFrame:NSZeroRect];
  _deleteButton.bordered = NO;
  _deleteButton.buttonType = NSButtonTypeMomentaryChange;
  _deleteButton.imagePosition = NSImageOnly;
  _deleteButton.focusRingType = NSFocusRingTypeNone;
  _deleteButton.hidden = YES;
  _deleteButton.target = self;
  _deleteButton.action = @selector(omnibarDeleteButtonPressed:);
  if (@available(macOS 11.0, *)) {
    NSImage* image = [NSImage imageWithSystemSymbolName:@"xmark.circle.fill"
                               accessibilityDescription:@"Delete suggestion"];
    image.size = NSMakeSize(14, 14);
    _deleteButton.image = image;
  } else {
    _deleteButton.title = @"×";
  }
  [self addSubview:_deleteButton];
  _usesTailLayout = NO;
  _tailTextX = kOmnibarRowTextX;
  return self;
}

- (BOOL)isFlipped {
  return YES;
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  for (NSTrackingArea* area in self.trackingAreas) {
    [self removeTrackingArea:area];
  }
  [self addTrackingArea:[[NSTrackingArea alloc]
                            initWithRect:self.bounds
                                  options:NSTrackingMouseEnteredAndExited |
                                          NSTrackingActiveInKeyWindow |
                                          NSTrackingInVisibleRect
                                    owner:self
                                 userInfo:nil]];
}

- (void)mouseEntered:(NSEvent*)event {
  _hovered = YES;
  if (self.onHover) self.onHover();
  [self updateBackground];
}

- (void)mouseExited:(NSEvent*)event {
  _hovered = NO;
  [self updateBackground];
}

- (void)mouseDown:(NSEvent*)event {
  if (self.onClick) self.onClick();
}

- (void)setSelected:(BOOL)selected {
  if (_selected == selected) return;
  _selected = selected;
  [self updateBackground];
}

- (void)updateBackground {
  if (self.selected) {
    self.layer.backgroundColor = _selectedBackground.CGColor;
  } else if (_hovered) {
    self.layer.backgroundColor = _hoverBackground.CGColor;
  } else {
    self.layer.backgroundColor = NSColor.clearColor.CGColor;
  }
}

- (void)setTabSwitchActionConfirmed:(BOOL)tabSwitchActionConfirmed {
  if (_tabSwitchActionConfirmed == tabSwitchActionConfirmed) return;
  _tabSwitchActionConfirmed = tabSwitchActionConfirmed;
  [self applyActionButtonStyles];
}

- (void)setAccentColor:(NSColor*)accentColor {
  NSColor* baseAccent = accentColor ?: NSColor.controlAccentColor;
  _accentColor = baseAccent;
  NSColor* mixBase = _darkMode
      ? [NSColor colorWithSRGBRed:0.11 green:0.10 blue:0.15 alpha:1.0]
      : NSColor.whiteColor;
  _selectedBackground = [MixColors(baseAccent, mixBase, _darkMode ? 0.68 : 0.72)
      colorWithAlphaComponent:_darkMode ? 0.44 : 0.55];
  _hoverBackground = [MixColors(baseAccent, mixBase, _darkMode ? 0.78 : 0.84)
      colorWithAlphaComponent:_darkMode ? 0.32 : 0.38];
  NSColor* accessoryTint = OmnibarAdaptiveColor(
      _darkMode, 0.44, 0.44, 0.44, 1.0, 0.70, 0.66, 0.76, 1.0);
  _deleteButton.contentTintColor = accessoryTint;
  for (NSButton* button in _actionButtons) {
    button.contentTintColor = baseAccent;
  }
  [self applyActionButtonStyles];
  [self updateBackground];
}

- (void)clearActionButtons {
  for (NSButton* button in _actionButtons) {
    [button removeFromSuperview];
  }
  [_actionButtons removeAllObjects];
}

- (void)configureActionButtons:(NSArray*)actionHints {
  [self clearActionButtons];
  NSUInteger configuredCount = 0;
  for (NSUInteger index = 0; index < actionHints.count; ++index) {
    if (configuredCount >= kOmnibarMaxActionButtons) break;
    id rawHint = actionHints[index];
    if (![rawHint isKindOfClass:[NSString class]]) continue;
    NSString* title = [(NSString*)rawHint
        stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (title.length == 0) continue;

    NSButton* button = [[NSButton alloc] initWithFrame:NSZeroRect];
    button.title = title;
    button.tag = static_cast<NSInteger>(index);
    button.bezelStyle = NSBezelStyleRounded;
    button.bordered = NO;
    button.controlSize = NSControlSizeSmall;
    button.font = [NSFont systemFontOfSize:11.0 weight:NSFontWeightMedium];
    button.focusRingType = NSFocusRingTypeNone;
    button.wantsLayer = YES;
    button.layer.cornerRadius = 6.0;
    button.layer.masksToBounds = YES;
    button.target = self;
    button.action = @selector(omnibarActionButtonPressed:);
    button.toolTip = title;
    if ([button.cell respondsToSelector:@selector(setLineBreakMode:)]) {
      button.cell.lineBreakMode = NSLineBreakByTruncatingTail;
    }
    [_actionButtons addObject:button];
    [self addSubview:button];
    configuredCount++;
  }
  [self applyActionButtonStyles];
}

- (void)applyActionButtonStyles {
  NSColor* accent = _accentColor ?: NSColor.controlAccentColor;
  NSColor* borderColor = [accent colorUsingColorSpace:[NSColorSpace sRGBColorSpace]] ?: accent;
  NSColor* backgroundMixBase = _darkMode
      ? [NSColor colorWithSRGBRed:0.22 green:0.20 blue:0.29 alpha:1.0]
      : NSColor.whiteColor;
  NSColor* buttonBackground = [MixColors(accent, backgroundMixBase, _darkMode ? 0.74 : 0.80)
      colorWithAlphaComponent:_darkMode ? 0.68 : 0.78];
  NSColor* titleColor = OmnibarAdaptiveColor(
      _darkMode, 0.25, 0.23, 0.31, 1.0, 0.95, 0.92, 1.0, 1.0);
  for (NSButton* button in _actionButtons) {
    button.contentTintColor = accent;
    button.attributedTitle = [[NSAttributedString alloc] initWithString:button.title
                                                             attributes:@{
      NSForegroundColorAttributeName: titleColor,
      NSFontAttributeName: [NSFont systemFontOfSize:11.0 weight:NSFontWeightMedium],
    }];
    if (!button.layer) continue;
    BOOL confirmedSwitchAction =
        _tabSwitchActionConfirmed && IsSwitchToTabActionHint(button.title);
    button.layer.backgroundColor = buttonBackground.CGColor;
    button.layer.borderWidth = confirmedSwitchAction ? 1.5 : 0.0;
    button.layer.borderColor =
        confirmedSwitchAction ? borderColor.CGColor : NSColor.clearColor.CGColor;
  }
}

- (void)omnibarActionButtonPressed:(id)sender {
  if (![sender isKindOfClass:[NSButton class]]) return;
  if (self.onActionClick) self.onActionClick(((NSButton*)sender).tag);
}

- (void)omnibarDeleteButtonPressed:(id)sender {
  if (self.onDeleteClick) self.onDeleteClick();
}

- (void)layoutContent {
  CGFloat textX = _usesTailLayout ? _tailTextX : kOmnibarRowTextX;
  _iconView.frame = NSMakeRect(kOmnibarRowIconX, 11, 16, 16);
  CGFloat accessoryRight = self.bounds.size.width - kOmnibarRowTrailingInset;
  CGFloat minAccessoryX = textX + 90.0;
  if (!_deleteButton.hidden) {
    CGFloat deleteX = accessoryRight - kOmnibarDeleteButtonWidth;
    if (deleteX >= minAccessoryX) {
      _deleteButton.frame = NSMakeRect(deleteX, 7,
                                       kOmnibarDeleteButtonWidth,
                                       kOmnibarDeleteButtonWidth);
      accessoryRight = deleteX - kOmnibarActionButtonGap;
    } else {
      _deleteButton.hidden = YES;
    }
  }
  for (NSButton* button in _actionButtons) {
    CGFloat buttonWidth = OmnibarActionButtonWidth(button.title);
    CGFloat buttonX = accessoryRight - buttonWidth;
    if (buttonX < minAccessoryX) {
      button.hidden = YES;
      continue;
    }
    button.hidden = NO;
    button.frame = NSMakeRect(buttonX, 7, buttonWidth,
                              kOmnibarActionButtonHeight);
    accessoryRight = buttonX - kOmnibarActionButtonGap;
  }
  _titleLabel.frame = NSMakeRect(textX, 9, MAX(0, accessoryRight - textX - 8), 22);
}

- (void)setSuggestion:(NSDictionary*)suggestion typedPrefix:(NSString*)typedPrefix {
  NSString* normalizedTypedPrefix = typedPrefix ?: @"";
  if (_lastRenderedSuggestion &&
      [_lastRenderedSuggestion isEqualToDictionary:suggestion] &&
      [_lastRenderedTypedPrefix isEqualToString:normalizedTypedPrefix]) {
    return;
  }
  _lastRenderedSuggestion = [suggestion copy];
  _lastRenderedTypedPrefix = [normalizedTypedPrefix copy];
  NSString* title = [suggestion[@"title"] isKindOfClass:[NSString class]]
      ? suggestion[@"title"]
      : @"";
  NSString* subtitle = [suggestion[@"subtitle"] isKindOfClass:[NSString class]]
      ? suggestion[@"subtitle"]
      : @"";
  NSString* type = [suggestion[@"type"] isKindOfClass:[NSString class]]
      ? suggestion[@"type"]
      : @"";
  NSString* faviconDataUri = [suggestion[@"faviconDataUri"] isKindOfClass:[NSString class]]
      ? suggestion[@"faviconDataUri"]
      : @"";
  NSString* entityId = [suggestion[@"entityId"] isKindOfClass:[NSString class]]
      ? suggestion[@"entityId"]
      : @"";
  NSString* answerHeadline = [suggestion[@"answerHeadline"] isKindOfClass:[NSString class]]
      ? suggestion[@"answerHeadline"]
      : @"";
  NSString* answerSubhead = [suggestion[@"answerSubhead"] isKindOfClass:[NSString class]]
      ? suggestion[@"answerSubhead"]
      : @"";
  NSString* affordance = [suggestion[@"affordance"] isKindOfClass:[NSString class]]
      ? suggestion[@"affordance"]
      : @"";
  NSArray* actionHints = [suggestion[@"actionHints"] isKindOfClass:[NSArray class]]
      ? suggestion[@"actionHints"]
      : @[];
  BOOL hasTakeoverAction =
      [suggestion[@"hasTakeoverAction"] respondsToSelector:@selector(boolValue)] &&
      [suggestion[@"hasTakeoverAction"] boolValue];
  BOOL deletable =
      [suggestion[@"deletable"] respondsToSelector:@selector(boolValue)] &&
      [suggestion[@"deletable"] boolValue];
  NSInteger answerType = [suggestion[@"answerType"] respondsToSelector:@selector(integerValue)]
      ? [suggestion[@"answerType"] integerValue]
      : 0;
  BOOL isEntity = [type containsString:@"entity"] ||
      entityId.length > 0;
  BOOL isAnswer = answerType > 0 ||
      answerHeadline.length > 0 ||
      answerSubhead.length > 0;
  BOOL isSearch = [type containsString:@"search"] &&
      ![type containsString:@"history"] &&
      ![type containsString:@"bookmark"] &&
      ![type containsString:@"url"] &&
      ![type containsString:@"current-page"];
  BOOL isTailSuggestion = IsTailSearchSuggestionType(type);
  if (answerHeadline.length > 0) {
    title = answerHeadline;
  }
  if (isAnswer && answerSubhead.length > 0) {
    subtitle = answerSubhead;
  }
  if (isTailSuggestion) {
    subtitle = @"";
    affordance = @"";
  }
  BOOL rendersActionButtons =
      !hasTakeoverAction && !isTailSuggestion && actionHints.count > 0;
  [self configureActionButtons:rendersActionButtons ? actionHints : @[]];
  _deleteButton.hidden = isTailSuggestion || !deletable;
  if (rendersActionButtons && IsOpenTabSuggestion(suggestion)) {
    affordance = @"";
  }
  if (affordance.length == 0 && !rendersActionButtons) {
    for (id actionHint in actionHints) {
      if ([actionHint isKindOfClass:[NSString class]] &&
          [(NSString*)actionHint length] > 0) {
        affordance = (NSString*)actionHint;
        break;
      }
    }
  }
  if (title.length == 0) title = [suggestion[@"url"] isKindOfClass:[NSString class]] ? suggestion[@"url"] : @"";
  NSString* prefix = [normalizedTypedPrefix stringByTrimmingCharactersInSet:
      NSCharacterSet.whitespaceAndNewlineCharacterSet];
  NSFont* titleRegularFont = [NSFont systemFontOfSize:kOmnibarSuggestionFontSize weight:NSFontWeightRegular];
  NSFont* titleMatchFont = titleRegularFont;
  NSMutableAttributedString* line =
      [[NSMutableAttributedString alloc] initWithString:title
                                             attributes:@{
        NSForegroundColorAttributeName: OmnibarAdaptiveColor(
            _darkMode, 0.16, 0.16, 0.16, 1.0, 0.92, 0.89, 0.98, 1.0),
        NSFontAttributeName: titleRegularFont,
      }];
  if (isTailSuggestion) {
    NSRange boldRange = TailSuggestionBoldRange(title, prefix);
    if (boldRange.location != NSNotFound && boldRange.length > 0) {
      [line addAttribute:NSFontAttributeName
                   value:titleMatchFont
                   range:boldRange];
    }
  } else if (prefix.length > 0 && prefix.length < title.length) {
    NSRange prefixRange = [title rangeOfString:prefix
                                       options:NSCaseInsensitiveSearch | NSAnchoredSearch];
    if (prefixRange.location == 0 && NSMaxRange(prefixRange) < title.length) {
      [line addAttribute:NSFontAttributeName
                   value:titleMatchFont
                   range:NSMakeRange(NSMaxRange(prefixRange),
                                     title.length - NSMaxRange(prefixRange))];
    }
  }
  if (subtitle.length > 0 && ![subtitle isEqualToString:title]) {
    NSString* suffix = [NSString stringWithFormat:@"  —  %@", subtitle];
    [line appendAttributedString:[[NSAttributedString alloc] initWithString:suffix
                                                                 attributes:@{
      NSForegroundColorAttributeName: OmnibarAdaptiveColor(
          _darkMode, 0.50, 0.50, 0.50, 1.0, 0.64, 0.60, 0.72, 1.0),
      NSFontAttributeName: [NSFont systemFontOfSize:kOmnibarSuggestionFontSize weight:NSFontWeightRegular],
    }]];
  }
  if (affordance.length > 0) {
    NSString* suffix = [NSString stringWithFormat:@"  ·  %@", affordance];
    [line appendAttributedString:[[NSAttributedString alloc] initWithString:suffix
                                                                 attributes:@{
      NSForegroundColorAttributeName: [NSColor controlAccentColor],
      NSFontAttributeName: [NSFont systemFontOfSize:kOmnibarSuggestionFontSize weight:NSFontWeightRegular],
    }]];
  }
  _titleLabel.attributedStringValue = line;
  _usesTailLayout = isTailSuggestion;
  _tailTextX = isTailSuggestion
      ? TailSuggestionTextX(suggestion, titleRegularFont, self.bounds.size.width)
      : kOmnibarRowTextX;
  _iconView.hidden = isTailSuggestion;
  [self layoutContent];
  if (isTailSuggestion) {
    _iconView.image = nil;
    _iconView.contentTintColor = nil;
    _iconView.layer.cornerRadius = 0;
    _iconView.layer.masksToBounds = NO;
    return;
  }
  NSImage* favicon = ImageFromDataUri(faviconDataUri);
  if (favicon) {
    favicon.size = NSMakeSize(18, 18);
    _iconView.image = favicon;
    _iconView.contentTintColor = nil;
    _iconView.layer.cornerRadius = 3;
    _iconView.layer.masksToBounds = YES;
  } else if (@available(macOS 11.0, *)) {
    NSString* shortcutSymbol = KeywordShortcutSymbolName(suggestion, title);
    NSString* symbol = shortcutSymbol.length > 0
        ? shortcutSymbol
        : isAnswer
        ? @"info.circle"
        : isEntity
            ? @"person.crop.square"
            : isSearch ? @"magnifyingglass" : @"globe";
    NSImage* image = [NSImage imageWithSystemSymbolName:symbol accessibilityDescription:nil];
    image.size = NSMakeSize(17, 17);
    _iconView.image = image;
    _iconView.contentTintColor = OmnibarAdaptiveColor(
        _darkMode, 0.46, 0.46, 0.46, 1.0, 0.68, 0.64, 0.78, 1.0);
    _iconView.layer.cornerRadius = 0;
    _iconView.layer.masksToBounds = NO;
  }
}

- (void)setFrame:(NSRect)frame {
  [super setFrame:frame];
  [self layoutContent];
}
@end

@class BSOmnibarOverlay;
static NSMutableDictionary<NSString*, BSOmnibarOverlay*>* OmnibarSessions() {
  static NSMutableDictionary<NSString*, BSOmnibarOverlay*>* sessions;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sessions = [[NSMutableDictionary alloc] init];
  });
  return sessions;
}

static constexpr CGFloat kOmnibarTopInset = 14.0;
static constexpr CGFloat kOmnibarInputHeight = 31.0;
static constexpr CGFloat kOmnibarRowsTop = 58.0;
static constexpr CGFloat kOmnibarRowHeight = 36.0;
static constexpr CGFloat kOmnibarRowPitch = 41.0;
static constexpr CGFloat kOmnibarActionRowHeight = 42.0;
static constexpr CGFloat kOmnibarBottomInset = 12.0;
static constexpr CGFloat kOmnibarShadowSideInset = 24.0;
static constexpr CGFloat kOmnibarShadowBottomInset = 64.0;

CGFloat OmnibarHeightForSuggestionCount(NSUInteger count) {
  NSUInteger visibleCount = MIN(kOmnibarMaxVisibleSuggestions, count);
  if (visibleCount == 0) {
    return kOmnibarTopInset + kOmnibarInputHeight +
           kOmnibarActionRowHeight + kOmnibarBottomInset;
  }
  return kOmnibarRowsTop + (visibleCount - 1) * kOmnibarRowPitch +
         kOmnibarRowHeight + kOmnibarActionRowHeight + kOmnibarBottomInset;
}

BOOL OmnibarDebugGeometryEnabled() {
  static BOOL enabled = NO;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    NSString* value = NSProcessInfo.processInfo.environment[@"OMNIBAR_DEBUG_GEOMETRY"];
    enabled = [value isEqualToString:@"1"] ||
              [[value lowercaseString] isEqualToString:@"true"];
  });
  return enabled;
}

CGFloat OmnibarCardWidthForPanelWidth(CGFloat panelWidth) {
  return MAX(0.0, panelWidth - (kOmnibarShadowSideInset * 2.0));
}

@interface BSOmnibarShadowCanvas : NSView
@property(nonatomic, assign) NSRect cardRect;
@property(nonatomic, assign) CGFloat cornerRadius;
@property(nonatomic, assign) BOOL debugGeometry;
@property(nonatomic, assign) BOOL darkMode;
- (void)updateWithPanelWidth:(CGFloat)panelWidth
                       cardX:(CGFloat)cardX
                   cardWidth:(CGFloat)cardWidth
                  cardHeight:(CGFloat)cardHeight;
@end

@implementation BSOmnibarShadowCanvas
- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  self.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  self.cardRect = NSZeroRect;
  self.cornerRadius = 18;
  return self;
}

- (BOOL)isFlipped {
  return YES;
}

- (BOOL)isOpaque {
  return NO;
}

- (void)updateWithPanelWidth:(CGFloat)panelWidth
                       cardX:(CGFloat)cardX
                   cardWidth:(CGFloat)cardWidth
                  cardHeight:(CGFloat)cardHeight {
  self.frame = NSMakeRect(0, 0, panelWidth, cardHeight + kOmnibarShadowBottomInset);
  self.cardRect = NSMakeRect(cardX, 0, cardWidth, cardHeight);
  self.needsDisplay = YES;
}

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  if (NSIsEmptyRect(self.cardRect)) return;

  CGFloat gutterTop = NSMaxY(self.cardRect);
  CGFloat gutterHeight = MAX(0.0, self.bounds.size.height - gutterTop);
  if (self.debugGeometry && gutterHeight > 0) {
    [[NSColor colorWithSRGBRed:0 green:1 blue:1 alpha:0.30] setFill];
    NSRectFillUsingOperation(NSMakeRect(0, gutterTop, self.bounds.size.width, gutterHeight),
                             NSCompositingOperationSourceOver);
  }

  NSBezierPath* cardPath =
      [NSBezierPath bezierPathWithRoundedRect:self.cardRect
                                      xRadius:self.cornerRadius
                                      yRadius:self.cornerRadius];
  NSColor* shadowCasterFill = OmnibarAdaptiveColor(
      self.darkMode, 1, 1, 1, 1.0, 0.12, 0.11, 0.16, 1.0);

  CGFloat productionOffsetY = -11.0;
  CGFloat productionBlurRadius = 18.0;
  CGFloat productionShadowAlpha = self.darkMode ? 0.30 : 0.08;

  NSShadow* ambientShadow = [[NSShadow alloc] init];
  ambientShadow.shadowOffset = NSMakeSize(0, self.debugGeometry ? -18 : productionOffsetY);
  ambientShadow.shadowBlurRadius = self.debugGeometry ? 26 : productionBlurRadius;
  ambientShadow.shadowColor =
      self.debugGeometry
          ? [NSColor colorWithSRGBRed:1 green:0 blue:0.85 alpha:0.70]
          : [NSColor colorWithSRGBRed:0 green:0 blue:0 alpha:productionShadowAlpha];
  [NSGraphicsContext saveGraphicsState];
  [ambientShadow set];
  [shadowCasterFill setFill];
  [cardPath fill];
  [NSGraphicsContext restoreGraphicsState];

  if (self.debugGeometry && gutterHeight > 0) {
    [[NSColor colorWithSRGBRed:0 green:1 blue:0 alpha:1] setStroke];
    NSBezierPath* bottomEdge = [NSBezierPath bezierPath];
    [bottomEdge moveToPoint:NSMakePoint(0, gutterTop + 2)];
    [bottomEdge lineToPoint:NSMakePoint(self.bounds.size.width, gutterTop + 2)];
    bottomEdge.lineWidth = 4;
    [bottomEdge stroke];
  }
}
@end

@interface BSOmnibarOverlay : NSObject <NSWindowDelegate, NSTextFieldDelegate>
@property(nonatomic, copy) NSString* promptId;
@property(nonatomic, copy) void (^resolve)(NSString* action,
                                           NSString* value,
                                           NSDictionary* selectedSuggestion,
                                           NSInteger selectedSuggestionIndex);
@property(nonatomic, copy) void (^inputChanged)(NSString* value,
                                                BOOL keywordHintActivated,
                                                BOOL preventInlineAutocomplete,
                                                NSDictionary* selectedSuggestion,
                                                NSInteger selectedSuggestionIndex);
@property(nonatomic, copy) void (^selectionChanged)(NSDictionary* selectedSuggestion,
                                                   NSInteger selectedSuggestionIndex,
                                                   NSString* value);
@property(nonatomic, copy) void (^deleteSuggestion)(NSDictionary* suggestion, NSInteger index, NSString* value);
@property(nonatomic, strong) BSOmnibarPanel* panel;
@property(nonatomic, strong) BSOmnibarShadowCanvas* shadowCanvas;
@property(nonatomic, strong) NSView* cardView;
@property(nonatomic, strong) BSOmnibarTextField* textField;
@property(nonatomic, strong) NSTextField* scopeLabel;
@property(nonatomic, strong) NSView* scopeSeparator;
@property(nonatomic, strong) BSOmnibarGoogleButton* googleButton;
@property(nonatomic, strong) BSOmnibarChatButton* chatButton;
@property(nonatomic, strong) id keyMonitor;
@property(nonatomic, strong) id outsideClickMonitor;
@property(nonatomic, strong) id parentCloseObserver;
@property(nonatomic, strong) NSTimer* suggestionShrinkTimer;
@property(nonatomic, weak) NSWindow* parentWindow;
@property(nonatomic, strong) NSArray<NSView*>* revealViews;
@property(nonatomic, strong) NSArray<BSOmnibarResultRow*>* resultRows;
@property(nonatomic, strong) NSArray<NSDictionary*>* suggestions;
@property(nonatomic, strong) NSTimer* suggestionShrinkDebounceTimer;
@property(nonatomic, assign) BOOL finished;
@property(nonatomic, assign) BOOL hasUserEditedInput;
@property(nonatomic, assign) BOOL tabShortcutArmed;
@property(nonatomic, copy) NSString* tabSwitchConfirmationIdentity;
@property(nonatomic, assign) BOOL preventInlineAutocompleteForNextTextChange;
@property(nonatomic, assign) NSInteger selectedSuggestionIndex;
@property(nonatomic, copy) NSString* selectedSuggestionIdentity;
@property(nonatomic, assign) BOOL hasNativeSelectionMetadata;
@property(nonatomic, assign) NSUInteger renderedSuggestionCount;
@property(nonatomic, assign) NSUInteger pendingShrinkSuggestionCount;
@property(nonatomic, copy) NSString* plainPlaceholder;
@property(nonatomic, copy) NSString* activeScopeKeyword;
@property(nonatomic, copy) NSString* activeScopeLabel;
@property(nonatomic, copy) NSString* activeScopePlaceholder;
@property(nonatomic, copy) NSString* userTypedRawValue;
@property(nonatomic, copy) NSString* inlineAutocompletionDisplayValue;
@property(nonatomic, assign) NSRange inlineAutocompletionRange;
@property(nonatomic, assign) CGFloat textFieldBaseX;
@property(nonatomic, assign) CGFloat textFieldRightX;
@property(nonatomic, assign) BOOL previewingSelectionValue;
@property(nonatomic, assign) BOOL inlineAutocompletionActive;
@property(nonatomic, assign) BOOL lastDefaultMatchChanged;
@property(nonatomic, assign) BOOL scopeStateInitialized;
@property(nonatomic, assign) BOOL suppressTextChangeHandling;
@property(nonatomic, assign) BOOL selectInitialTextOnShow;
@property(nonatomic, assign) BOOL selectionHighlightVisible;
@property(nonatomic, assign) NSInteger initialSelectionLocation;
@property(nonatomic, assign) BOOL darkMode;
- (instancetype)initWithPromptId:(NSString*)promptId
                      sourceView:(NSView*)sourceView
                         payload:(NSDictionary*)payload
                         resolve:(void (^)(NSString* action,
                                            NSString* value,
                                            NSDictionary* selectedSuggestion,
                                            NSInteger selectedSuggestionIndex))resolve
                    inputChanged:(void (^)(NSString* value,
                                            BOOL keywordHintActivated,
                                            BOOL preventInlineAutocomplete,
                                            NSDictionary* selectedSuggestion,
                                            NSInteger selectedSuggestionIndex))inputChanged
                 selectionChanged:(void (^)(NSDictionary* selectedSuggestion,
                                             NSInteger selectedSuggestionIndex,
                                             NSString* value))selectionChanged
                 deleteSuggestion:(void (^)(NSDictionary* suggestion, NSInteger index, NSString* value))deleteSuggestion;
- (void)finishWithAction:(NSString*)action
                   value:(NSString*)value
      selectedSuggestion:(NSDictionary*)selectedSuggestion
                   index:(NSInteger)selectedSuggestionIndex;
- (void)dispatchInputChanged:(NSString*)value
        keywordHintActivated:(BOOL)keywordHintActivated
   preventInlineAutocomplete:(BOOL)preventInlineAutocomplete
          selectedSuggestion:(NSDictionary*)selectedSuggestion
                       index:(NSInteger)selectedSuggestionIndex;
- (void)dispatchSelectionChanged;
- (void)clearTabSwitchConfirmation;
- (BOOL)confirmSelectedTabSwitchIfAvailable;
- (BOOL)isSelectedTabSwitchConfirmed;
- (BOOL)activateKeywordHintIfAvailable;
- (BOOL)deleteSelectedSuggestionIfAvailable;
- (BOOL)acceptInlineAutocompletionIfAvailable;
- (BOOL)deleteToBeginningOfLineFromInlineAutocompletionIfNeeded;
- (BOOL)deleteWordBackwardFromInlineAutocompletionIfNeeded;
- (BOOL)applyInlineAutocompletionIfAvailable;
- (BOOL)applyInlineAutocompletionDisplay:(NSString*)display
                            typedDisplay:(NSString*)typedDisplay
                                  editor:(NSText*)editor;
- (NSString*)normalizedInlineAutocompletionForSuggestion:(NSDictionary*)suggestion
                                            typedDisplay:(NSString*)typedDisplay
                                                fallback:(NSString*)fallback;
- (BOOL)restoreInlineAutocompletionFromPreviousDisplay:(NSString*)previousDisplay
                                              rawValue:(NSString*)rawValue
                       preventInlineAutocomplete:(BOOL)preventInlineAutocomplete;
- (BOOL)preserveInlineAutocompletionThroughPrimerSuggestionsForTypedDisplay:(NSString*)typedDisplay
                                                                     editor:(NSText*)editor;
- (BOOL)suggestionsAreInlineAutocompletionPrimersOnly;
- (void)clearInlineAutocompletionState;
- (NSUInteger)wordBackwardDeletionLocationForDisplayValue:(NSString*)displayValue;
- (void)replaceInlineAutocompletionWithDisplayValue:(NSString*)displayValue;
- (void)updateScopeFromPayload:(id)scopePayload;
- (void)syncActionButtonsForValue:(NSString*)value;
- (void)refreshVisibleSuggestionRows;
- (void)applySelectionPreviewIfNeeded;
- (void)restoreUserTypedValueFromSelectionPreview;
- (void)selectInitialEditorText;
- (void)placeCaretAtInitialSelection;
- (void)focusTextFieldAfterShow;
- (void)show;
- (void)dismiss;
- (void)updateSuggestions:(NSArray*)suggestions;
- (void)updateSuggestions:(NSArray*)suggestions
                selection:(NSDictionary*)selection
             defaultIndex:(NSNumber*)defaultIndex;
- (void)updateSuggestions:(NSArray*)suggestions
                selection:(NSDictionary*)selection
             defaultIndex:(NSNumber*)defaultIndex
      defaultMatchChanged:(BOOL)defaultMatchChanged;
- (void)applyNormalizedSuggestions:(NSArray<NSDictionary*>*)normalized;
- (void)applyNormalizedSuggestions:(NSArray<NSDictionary*>*)normalized
                         selection:(NSDictionary*)selection
                      defaultIndex:(NSNumber*)defaultIndex;
- (void)applyNormalizedSuggestions:(NSArray<NSDictionary*>*)normalized
                         selection:(NSDictionary*)selection
                      defaultIndex:(NSNumber*)defaultIndex
               defaultMatchChanged:(BOOL)defaultMatchChanged;
- (void)scheduleResizeForSuggestionCount:(NSUInteger)count;
- (void)resizeForSuggestionCount:(NSUInteger)count;
- (void)syncShadowCanvasWithCardFrame;
- (void)syncActionButtonsWithCardFrame;
@end

@implementation BSOmnibarOverlay

- (instancetype)initWithPromptId:(NSString*)promptId
                      sourceView:(NSView*)sourceView
                         payload:(NSDictionary*)payload
                         resolve:(void (^)(NSString* action,
                                            NSString* value,
                                            NSDictionary* selectedSuggestion,
                                            NSInteger selectedSuggestionIndex))resolve
                    inputChanged:(void (^)(NSString* value,
                                            BOOL keywordHintActivated,
                                            BOOL preventInlineAutocomplete,
                                            NSDictionary* selectedSuggestion,
                                            NSInteger selectedSuggestionIndex))inputChanged
                 selectionChanged:(void (^)(NSDictionary* selectedSuggestion,
                                             NSInteger selectedSuggestionIndex,
                                             NSString* value))selectionChanged
                 deleteSuggestion:(void (^)(NSDictionary* suggestion, NSInteger index, NSString* value))deleteSuggestion {
  self = [super init];
  if (!self) return nil;

  self.promptId = promptId;
  self.resolve = resolve;
  self.inputChanged = inputChanged;
  self.selectionChanged = selectionChanged;
  self.deleteSuggestion = deleteSuggestion;
  self.selectedSuggestionIndex = -1;
  self.selectedSuggestionIdentity = @"";
  self.hasNativeSelectionMetadata = NO;
  self.renderedSuggestionCount = 0;
  self.pendingShrinkSuggestionCount = 0;
  self.hasUserEditedInput = NO;
  self.lastDefaultMatchChanged = YES;
  self.tabShortcutArmed = NO;
  self.tabSwitchConfirmationIdentity = @"";
  self.activeScopeKeyword = @"";
  self.activeScopeLabel = @"";
  self.activeScopePlaceholder = @"";
  self.userTypedRawValue = @"";
  self.inlineAutocompletionDisplayValue = @"";
  self.inlineAutocompletionRange = NSMakeRange(NSNotFound, 0);
  self.previewingSelectionValue = NO;
  self.inlineAutocompletionActive = NO;
  self.scopeStateInitialized = NO;
  self.suppressTextChangeHandling = NO;
  self.selectInitialTextOnShow = BoolFromPayload(payload, @"selectInitialText", YES);
  self.selectionHighlightVisible = NO;
  self.initialSelectionLocation = IntegerFromPayload(payload, @"initialSelectionStart", 0);
  self.darkMode = OmnibarPayloadUsesDarkAppearance(payload);
  self.parentWindow = sourceView.window;
  __weak BSOmnibarOverlay* weakSelf = self;
  if (self.parentWindow) {
    self.parentCloseObserver =
        [NSNotificationCenter.defaultCenter addObserverForName:NSWindowWillCloseNotification
                                                        object:self.parentWindow
                                                         queue:nil
                                                    usingBlock:^(NSNotification* notification) {
      [weakSelf dismiss];
    }];
  }

  NSRect domRect = AnchorRectFromPayload(payload);
  if (NSIsEmptyRect(domRect)) {
    domRect = NSMakeRect(80, 44, 720, 150);
  }
  NSRect (^screenRectForDomRect)(NSRect) = ^NSRect(NSRect rect) {
    NSRect localCocoa = rect;
    if (!sourceView.isFlipped) {
      localCocoa.origin.y = sourceView.bounds.size.height -
                            rect.origin.y - rect.size.height;
    }
    NSRect windowRect = [sourceView convertRect:localCocoa toView:nil];
    return [sourceView.window convertRectToScreen:windowRect];
  };

  NSRect screenRect = screenRectForDomRect(domRect);
  NSRect panelRect = screenRect;
  panelRect.origin.x -= kOmnibarShadowSideInset;
  panelRect.size.width += kOmnibarShadowSideInset * 2.0;
  panelRect.origin.y -= kOmnibarShadowBottomInset;
  panelRect.size.height += kOmnibarShadowBottomInset;
  CGFloat cardX = kOmnibarShadowSideInset;
  CGFloat cardWidth = screenRect.size.width;

  self.panel = [[BSOmnibarPanel alloc]
      initWithContentRect:panelRect
                styleMask:NSWindowStyleMaskBorderless
                  backing:NSBackingStoreBuffered
                    defer:NO];
  self.panel.delegate = self;
  self.panel.title = @"Radius Omnibar";
  self.panel.opaque = NO;
  self.panel.backgroundColor = NSColor.clearColor;
  self.panel.hasShadow = NO;
  self.panel.releasedWhenClosed = NO;
  self.panel.hidesOnDeactivate = NO;
  NSAppearance* overlayAppearance = OmnibarAppearanceForDarkMode(self.darkMode);
  if (overlayAppearance) {
    self.panel.appearance = overlayAppearance;
  }

  BSOmnibarContentView* content = [[BSOmnibarContentView alloc]
      initWithFrame:NSMakeRect(0, 0, panelRect.size.width, panelRect.size.height)];
  content.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  content.wantsLayer = YES;
  content.layer.backgroundColor = NSColor.clearColor.CGColor;
  if (overlayAppearance) {
    content.appearance = overlayAppearance;
  }
  self.panel.contentView = content;

  BOOL debugGeometry = OmnibarDebugGeometryEnabled();
  if (debugGeometry) {
    content.layer.backgroundColor = [NSColor colorWithSRGBRed:0 green:1 blue:1 alpha:0.10].CGColor;
    content.layer.borderWidth = 1;
    content.layer.borderColor = [NSColor colorWithSRGBRed:1 green:0 blue:0 alpha:0.65].CGColor;
  }

  self.shadowCanvas = [[BSOmnibarShadowCanvas alloc]
      initWithFrame:NSMakeRect(0, 0, panelRect.size.width, panelRect.size.height)];
  self.shadowCanvas.debugGeometry = debugGeometry;
  self.shadowCanvas.darkMode = self.darkMode;
  self.shadowCanvas.alphaValue = debugGeometry ? 1 : 0;
  [self.shadowCanvas updateWithPanelWidth:panelRect.size.width
                                    cardX:cardX
                                cardWidth:cardWidth
                               cardHeight:45];
  [content addSubview:self.shadowCanvas];

  self.cardView = [[NSView alloc]
      initWithFrame:NSMakeRect(cardX, 14, cardWidth, 31)];
  self.cardView.wantsLayer = YES;
  self.cardView.layer.cornerRadius = 12;
  self.cardView.layer.masksToBounds = NO;
  self.cardView.layer.backgroundColor =
      (debugGeometry
           ? [NSColor colorWithSRGBRed:1 green:1 blue:0 alpha:0.90]
           : OmnibarAdaptiveColor(
                 self.darkMode, 1, 1, 1, 1.0, 0.12, 0.11, 0.16, 1.0)).CGColor;
  self.cardView.layer.borderWidth = 0.0;
  self.cardView.layer.borderColor = NSColor.clearColor.CGColor;
  if (debugGeometry) {
    self.cardView.layer.borderWidth = 1;
    self.cardView.layer.borderColor =
        [NSColor colorWithSRGBRed:0 green:0.25 blue:1 alpha:0.85].CGColor;
  }
  [content addSubview:self.cardView];

  // Search lens at panel x=21 so it aligns with the result row icons
  // (rows at panel x=8 with kOmnibarRowIconX=13 → panel x=21). 16x16 frame
  // with a 14x14 glyph mirrors BSOmnibarResultRow's search icon exactly.
  if (@available(macOS 11.0, *)) {
    NSImage* image = [NSImage imageWithSystemSymbolName:@"magnifyingglass"
                               accessibilityDescription:nil];
    image.size = NSMakeSize(14, 14);
    NSImageView* icon = [[NSImageView alloc] initWithFrame:NSMakeRect(cardX + 21, 21, 16, 16)];
    icon.image = image;
    icon.contentTintColor = OmnibarAdaptiveColor(
        self.darkMode, 0.46, 0.46, 0.46, 1.0, 0.70, 0.66, 0.80, 1.0);
    [content addSubview:icon];
  }

  NSString* initialValue = StringFromPayload(payload, @"initialValue", @"");
  self.userTypedRawValue = initialValue;
  NSString* placeholder = StringFromPayload(payload, @"placeholder", @"Search or enter URL");
  self.plainPlaceholder = placeholder;
  NSColor* accentColor = ColorFromCssString(StringFromPayload(payload, @"accentColor", @""),
                                            NSColor.controlAccentColor);
  // Panel extends 32px left of the address bar to host the lens. Text field
  // at panel x=46 lands at addressBarLeft + 14 in screen coords, exactly
  // where the React input's pl-3.5 typed text sits, so there is no jump
  // when the overlay opens.
  self.textFieldBaseX = cardX + 46;
  self.textFieldRightX = cardX + cardWidth - 14;

  self.scopeLabel = [NSTextField labelWithString:@""];
  self.scopeLabel.hidden = YES;
  self.scopeLabel.font = [NSFont systemFontOfSize:kOmnibarInputFontSize weight:NSFontWeightRegular];
  self.scopeLabel.textColor = accentColor;
  self.scopeLabel.lineBreakMode = NSLineBreakByTruncatingTail;
  self.scopeLabel.cell.wraps = NO;
  self.scopeLabel.cell.scrollable = NO;
  [content addSubview:self.scopeLabel];

  self.scopeSeparator = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 1, 22)];
  self.scopeSeparator.hidden = YES;
  self.scopeSeparator.wantsLayer = YES;
  self.scopeSeparator.layer.backgroundColor =
      OmnibarAdaptiveColor(
          self.darkMode, 0.64, 0.64, 0.64, 0.55, 0.55, 0.50, 0.66, 0.62).CGColor;
  self.scopeSeparator.layer.cornerRadius = 0.5;
  [content addSubview:self.scopeSeparator];

  self.textField = [[BSOmnibarTextField alloc] initWithFrame:NSMakeRect(cardX + 46, 20, cardWidth - 60, 26)];
  self.textField.accessibilityIdentifier = @"sol.omnibar.input";
  self.textField.accessibilityLabel = @"Address bar";
  self.textField.autoresizingMask = NSViewWidthSizable;
  self.textField.stringValue = initialValue;
  self.textField.placeholderString = placeholder;
  self.textField.delegate = self;
  self.textField.font = [NSFont systemFontOfSize:kOmnibarInputFontSize weight:NSFontWeightRegular];
  self.textField.textColor = OmnibarAdaptiveColor(
      self.darkMode, 0.09, 0.09, 0.09, 1.0, 0.94, 0.91, 0.99, 1.0);
  self.textField.drawsBackground = NO;
  self.textField.bezeled = NO;
  self.textField.bordered = NO;
  self.textField.focusRingType = NSFocusRingTypeNone;
  self.textField.usesSingleLineMode = YES;
  self.textField.lineBreakMode = NSLineBreakByClipping;
  self.textField.cell.wraps = NO;
  self.textField.cell.scrollable = YES;
  self.textField.onExternalTextCommit = ^(NSString* value) {
    BSOmnibarOverlay* strongSelf = weakSelf;
    if (!strongSelf) return;
    NSString* rawValue = [strongSelf rawValueForDisplayValue:value ?: @""];
    [strongSelf clearInlineAutocompletionState];
    strongSelf.previewingSelectionValue = NO;
    strongSelf.userTypedRawValue = rawValue;
    strongSelf.hasUserEditedInput = YES;
    strongSelf.selectedSuggestionIndex = -1;
    strongSelf.selectedSuggestionIdentity = @"";
    [strongSelf clearTabSwitchConfirmation];
    strongSelf.hasNativeSelectionMetadata = NO;
    strongSelf.selectionHighlightVisible = NO;
    [strongSelf.suggestionShrinkDebounceTimer invalidate];
    strongSelf.suggestionShrinkDebounceTimer = nil;
    [strongSelf syncSelectedRow];
    [strongSelf updateSuggestions:@[]];
    [strongSelf syncActionButtonsForValue:rawValue];
    [strongSelf dispatchInputChanged:rawValue
                  keywordHintActivated:NO
             preventInlineAutocomplete:YES
                    selectedSuggestion:nil
                                 index:-1];
  };
  [content addSubview:self.textField];
  [self updateScopeFromPayload:payload[@"scope"]];

  NSMutableArray<BSOmnibarResultRow*>* rows = [NSMutableArray array];
  for (NSInteger index = 0; index < (NSInteger)kOmnibarMaxVisibleSuggestions; ++index) {
    BSOmnibarResultRow* row = [[BSOmnibarResultRow alloc]
        initWithFrame:NSMakeRect(cardX + 8, kOmnibarRowsTop + (index * kOmnibarRowPitch),
                                 cardWidth - 16, kOmnibarRowHeight)
             darkMode:self.darkMode];
    [row setAccentColor:accentColor];
    row.autoresizingMask = NSViewWidthSizable;
    row.hidden = YES;
    __weak BSOmnibarOverlay* weakRowSelf = self;
    __weak BSOmnibarResultRow* weakRow = row;
    row.onClick = ^{
      BSOmnibarOverlay* strongSelf = weakRowSelf;
      BSOmnibarResultRow* strongRow = weakRow;
      if (!strongSelf || !strongRow) return;
      NSUInteger rowIndex = [strongSelf.resultRows indexOfObject:strongRow];
      if (rowIndex == NSNotFound || rowIndex >= strongSelf.suggestions.count) return;
      NSDictionary* suggestion = strongSelf.suggestions[rowIndex];
      NSString* url = [suggestion[@"url"] isKindOfClass:[NSString class]] ? suggestion[@"url"] : @"";
      NSString* fill = [suggestion[@"fillIntoEdit"] isKindOfClass:[NSString class]] ? suggestion[@"fillIntoEdit"] : @"";
      strongSelf.selectedSuggestionIndex = (NSInteger)rowIndex;
      strongSelf.selectedSuggestionIdentity = SuggestionStableIdentity(suggestion);
      [strongSelf clearTabSwitchConfirmation];
      strongSelf.selectionHighlightVisible = YES;
      [strongSelf syncSelectedRow];
      [strongSelf finishWithAction:@"submit"
                              value:url.length > 0 ? url : fill
                 selectedSuggestion:suggestion
                              index:(NSInteger)rowIndex];
    };
    row.onActionClick = ^(NSInteger actionIndex) {
      BSOmnibarOverlay* strongSelf = weakRowSelf;
      BSOmnibarResultRow* strongRow = weakRow;
      if (!strongSelf || !strongRow) return;
      NSUInteger rowIndex = [strongSelf.resultRows indexOfObject:strongRow];
      if (rowIndex == NSNotFound || rowIndex >= strongSelf.suggestions.count) return;
      NSDictionary* suggestion = strongSelf.suggestions[rowIndex];
      NSString* url = [suggestion[@"url"] isKindOfClass:[NSString class]] ? suggestion[@"url"] : @"";
      NSString* fill = [suggestion[@"fillIntoEdit"] isKindOfClass:[NSString class]] ? suggestion[@"fillIntoEdit"] : @"";
      NSMutableDictionary* actionSuggestion = [suggestion mutableCopy];
      actionSuggestion[@"actionIndex"] = @(actionIndex);
      if (SuggestionActionIndexIsSwitchToTab(suggestion, actionIndex)) {
        actionSuggestion[@"tabSwitchConfirmed"] = @YES;
      }
      strongSelf.selectedSuggestionIndex = (NSInteger)rowIndex;
      strongSelf.selectedSuggestionIdentity = SuggestionStableIdentity(suggestion);
      [strongSelf clearTabSwitchConfirmation];
      strongSelf.selectionHighlightVisible = YES;
      [strongSelf syncSelectedRow];
      NSString* value = url.length > 0 ? url : (fill.length > 0 ? fill : [strongSelf currentRawValue]);
      [strongSelf finishWithAction:@"submit"
                              value:value
                 selectedSuggestion:actionSuggestion
                              index:(NSInteger)rowIndex];
    };
    row.onDeleteClick = ^{
      BSOmnibarOverlay* strongSelf = weakRowSelf;
      BSOmnibarResultRow* strongRow = weakRow;
      if (!strongSelf || !strongRow) return;
      NSUInteger rowIndex = [strongSelf.resultRows indexOfObject:strongRow];
      if (rowIndex == NSNotFound || rowIndex >= strongSelf.suggestions.count) return;
      NSDictionary* suggestion = strongSelf.suggestions[rowIndex];
      strongSelf.selectedSuggestionIndex = (NSInteger)rowIndex;
      strongSelf.selectedSuggestionIdentity = SuggestionStableIdentity(suggestion);
      [strongSelf clearTabSwitchConfirmation];
      strongSelf.selectionHighlightVisible = YES;
      [strongSelf syncSelectedRow];
      [strongSelf deleteSelectedSuggestionIfAvailable];
    };
    row.onHover = ^{
      BSOmnibarOverlay* strongSelf = weakRowSelf;
      BSOmnibarResultRow* strongRow = weakRow;
      if (!strongSelf || !strongRow) return;
      NSUInteger rowIndex = [strongSelf.resultRows indexOfObject:strongRow];
      if (rowIndex == NSNotFound || rowIndex >= strongSelf.suggestions.count) return;
      [strongSelf restoreUserTypedValueFromSelectionPreview];
      strongSelf.selectedSuggestionIndex = (NSInteger)rowIndex;
      strongSelf.selectedSuggestionIdentity = SuggestionStableIdentity(strongSelf.suggestions[rowIndex]);
      [strongSelf clearTabSwitchConfirmation];
      strongSelf.selectionHighlightVisible = YES;
      [strongSelf syncSelectedRow];
      [strongSelf dispatchSelectionChanged];
    };
    [content addSubview:row];
    [rows addObject:row];
  }
  self.resultRows = rows;

  BSOmnibarGoogleButton* googleButton = [[BSOmnibarGoogleButton alloc]
      initWithFrame:NSMakeRect(cardX + cardWidth - 116, screenRect.size.height - 45, 100, 32)
        accentColor:accentColor
           darkMode:self.darkMode];
  googleButton.autoresizingMask = NSViewMinXMargin;
  googleButton.alphaValue = 0;
  googleButton.onClick = ^{
    [weakSelf submit];
  };
  [content addSubview:googleButton];
  self.googleButton = googleButton;

  BSOmnibarChatButton* chatButton = [[BSOmnibarChatButton alloc]
      initWithFrame:NSMakeRect(cardX + 16, screenRect.size.height - 45, 116, 32)
           darkMode:self.darkMode];
  chatButton.alphaValue = 0;
  chatButton.onClick = ^{
    [weakSelf chatInstead];
  };
  [content addSubview:chatButton];
  self.chatButton = chatButton;

  [self syncActionButtonsForValue:initialValue];
  self.revealViews =
      [initialValue stringByTrimmingCharactersInSet:
          NSCharacterSet.whitespaceAndNewlineCharacterSet].length > 0
          ? @[ googleButton ]
          : @[ googleButton, chatButton ];
  // First open is the compact address-bar state; rows appear after the user types.
  [self updateSuggestions:@[]];

  return self;
}

- (void)dealloc {
  if (self.outsideClickMonitor) {
    [NSEvent removeMonitor:self.outsideClickMonitor];
  }
  if (self.keyMonitor) {
    [NSEvent removeMonitor:self.keyMonitor];
  }
  if (self.parentCloseObserver) {
    [NSNotificationCenter.defaultCenter removeObserver:self.parentCloseObserver];
  }
  [self.suggestionShrinkDebounceTimer invalidate];
  self.suggestionShrinkDebounceTimer = nil;
  [self.suggestionShrinkTimer invalidate];
  self.suggestionShrinkTimer = nil;
}

- (void)syncShadowCanvasWithCardFrame {
  if (!self.shadowCanvas || !self.cardView || !self.panel.contentView) return;
  CGFloat panelWidth = self.panel.contentView.bounds.size.width;
  [self.shadowCanvas updateWithPanelWidth:panelWidth
                                    cardX:self.cardView.frame.origin.x
                                cardWidth:self.cardView.frame.size.width
                               cardHeight:self.cardView.frame.size.height];
  [self.shadowCanvas setNeedsDisplayInRect:self.shadowCanvas.bounds];
  [self.shadowCanvas displayIfNeeded];
}

- (void)syncActionButtonsWithCardFrame {
  if (!self.cardView || !self.googleButton || !self.chatButton) return;
  CGFloat actionY = NSMaxY(self.cardView.frame) - 45;
  self.googleButton.frame = NSMakeRect(NSMaxX(self.cardView.frame) - 116,
                                       actionY, 100, 32);
  self.chatButton.frame = NSMakeRect(self.cardView.frame.origin.x + 16,
                                     actionY, 116, 32);
}

- (void)show {
  if (self.parentWindow) {
    [self.parentWindow addChildWindow:self.panel ordered:NSWindowAbove];
  }
  [self.panel makeKeyAndOrderFront:nil];
  // resizeForSuggestionCount runs in init and snaps the cardView to
  // (0, 0, panelWidth, panelHeight) plus cornerRadius=18. Reset to the
  // URL-bar-shape initial state here so the animator below has a real
  // delta to interpolate (otherwise from==to and animation is invisible).
  CGFloat panelWidth = self.panel.contentView.bounds.size.width;
  CGFloat cardX = kOmnibarShadowSideInset;
  CGFloat cardWidth = OmnibarCardWidthForPanelWidth(panelWidth);
  self.cardView.frame = NSMakeRect(cardX, 14, cardWidth, 31);
  self.cardView.layer.cornerRadius = 12;
  CGFloat cardHeight = MAX(0.0, self.panel.contentView.bounds.size.height - kOmnibarShadowBottomInset);
  BOOL debugGeometry = OmnibarDebugGeometryEnabled();
  [self.shadowCanvas updateWithPanelWidth:panelWidth
                                    cardX:cardX
                                cardWidth:cardWidth
                               cardHeight:cardHeight];
  self.shadowCanvas.alphaValue = debugGeometry ? 1 : 0;
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = 0.08;
    context.timingFunction =
        [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
    [[self.cardView animator] setFrame:NSMakeRect(cardX, 0,
                                                  cardWidth,
                                                  cardHeight)];
    self.cardView.animator.layer.cornerRadius = 18;
    for (NSView* view in self.revealViews) {
      view.animator.alphaValue = 1;
    }
  } completionHandler:^{
    self.cardView.frame = NSMakeRect(cardX, 0, cardWidth, cardHeight);
    self.cardView.layer.cornerRadius = 18;
    [self syncActionButtonsWithCardFrame];
    [self syncShadowCanvasWithCardFrame];
    if (debugGeometry) {
      self.shadowCanvas.alphaValue = 1;
      return;
    }
    dispatch_async(dispatch_get_main_queue(), ^{
      [self syncActionButtonsWithCardFrame];
      [self syncShadowCanvasWithCardFrame];
      self.shadowCanvas.alphaValue = 1;
    });
  }];
  __weak BSOmnibarOverlay* weakSelf = self;
  [self focusTextFieldAfterShow];
  dispatch_async(dispatch_get_main_queue(), ^{
    BSOmnibarOverlay* strongSelf = weakSelf;
    if (!strongSelf) return;
    [strongSelf focusTextFieldAfterShow];
  });

  dispatch_async(dispatch_get_main_queue(), ^{
    BSOmnibarOverlay* strongSelf = weakSelf;
    if (!strongSelf || strongSelf.finished || strongSelf.outsideClickMonitor) {
      return;
    }
    strongSelf.outsideClickMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:
        NSEventMaskLeftMouseDown | NSEventMaskRightMouseDown
                                                                 handler:^NSEvent*(NSEvent* event) {
      BSOmnibarOverlay* monitorSelf = weakSelf;
      if (!monitorSelf) return event;
      if (event.window != monitorSelf.panel) {
        [monitorSelf dismiss];
      }
      return event;
    }];
  });

  self.keyMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyUp
                                                          handler:^NSEvent*(NSEvent* event) {
    BSOmnibarOverlay* strongSelf = weakSelf;
    if (!strongSelf) return event;
    if (event.keyCode == 48) {
      BOOL shouldChat = strongSelf.tabShortcutArmed;
      strongSelf.tabShortcutArmed = NO;
      [strongSelf.chatButton setTabPressed:NO];
      if (shouldChat) {
        [strongSelf chatInstead];
        return nil;
      }
    }
    return event;
  }];

}

- (BOOL)hasActiveScope {
  return self.activeScopeKeyword.length > 0 && self.activeScopeLabel.length > 0;
}

- (NSString*)editorDisplayValue {
  NSText* editor = self.textField.currentEditor;
  // NSText exposes its mutable live backing string. Snapshot it before any
  // inline restore mutates the editor, or the captured typed value can silently
  // become the full completion tail.
  if (editor) return [editor.string copy] ?: @"";
  return [self.textField.stringValue copy] ?: @"";
}

- (void)clearInlineAutocompletionState {
  self.inlineAutocompletionActive = NO;
  self.inlineAutocompletionDisplayValue = @"";
  self.inlineAutocompletionRange = NSMakeRange(NSNotFound, 0);
}

- (BOOL)selectedRangeMatchesInlineAutocompletion:(NSRange)selectedRange
                                           value:(NSString*)value {
  if (!self.inlineAutocompletionActive) return NO;
  if (self.inlineAutocompletionRange.location == NSNotFound ||
      self.inlineAutocompletionRange.length == 0 ||
      NSMaxRange(self.inlineAutocompletionRange) > value.length) {
    return NO;
  }
  return NSEqualRanges(selectedRange, self.inlineAutocompletionRange) &&
      [value isEqualToString:self.inlineAutocompletionDisplayValue ?: @""];
}

- (NSString*)editorDisplayValueExcludingInlineAutocompletion {
  NSString* value = [self editorDisplayValue];
  if (!self.inlineAutocompletionActive) return value;
  if (![value isEqualToString:self.inlineAutocompletionDisplayValue ?: @""]) {
    return value;
  }
  if (self.inlineAutocompletionRange.location == NSNotFound ||
      self.inlineAutocompletionRange.length == 0 ||
      NSMaxRange(self.inlineAutocompletionRange) != value.length) {
    return value;
  }
  NSText* editor = self.textField.currentEditor;
  if (editor &&
      ![self selectedRangeMatchesInlineAutocompletion:editor.selectedRange
                                                value:value]) {
    return value;
  }
  return [value substringToIndex:self.inlineAutocompletionRange.location];
}

- (NSString*)displayValueForRawValue:(NSString*)rawValue {
  NSString* raw = rawValue ?: @"";
  if (![self hasActiveScope]) return raw;
  NSString* keyword = self.activeScopeKeyword ?: @"";
  NSString* prefixWithSpace = [keyword stringByAppendingString:@" "];
  if ([raw isEqualToString:keyword]) return @"";
  if ([raw hasPrefix:prefixWithSpace]) {
    return [raw substringFromIndex:prefixWithSpace.length];
  }
  return raw;
}

- (NSString*)rawValueForDisplayValue:(NSString*)displayValue {
  NSString* display = displayValue ?: @"";
  if (![self hasActiveScope]) return display;
  NSString* keyword = self.activeScopeKeyword ?: @"";
  if (display.length == 0) {
    return [keyword stringByAppendingString:@" "];
  }
  return [NSString stringWithFormat:@"%@ %@", keyword, display];
}

- (NSString*)currentRawValue {
  return [self rawValueForDisplayValue:[self editorDisplayValueExcludingInlineAutocompletion]];
}

- (NSString*)currentTrimmedRawValue {
  return [[self currentRawValue]
      stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
}

- (NSString*)currentTrimmedDisplayValue {
  return [[self editorDisplayValueExcludingInlineAutocompletion]
      stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
}

- (NSString*)currentSuggestionHighlightDisplayValue {
  NSString* rawValue = self.previewingSelectionValue
      ? (self.userTypedRawValue ?: @"")
      : [self currentRawValue];
  return [[self displayValueForRawValue:rawValue]
      stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
}

- (void)setDisplayValueForRawValue:(NSString*)rawValue selectEnd:(BOOL)selectEnd {
  NSString* display = [self displayValueForRawValue:rawValue];
  self.suppressTextChangeHandling = YES;
  [self clearInlineAutocompletionState];
  self.textField.stringValue = display;
  NSText* editor = self.textField.currentEditor;
  if (editor) {
    [editor setString:display];
    if (selectEnd) {
      [editor setSelectedRange:NSMakeRange(display.length, 0)];
    }
  }
  self.suppressTextChangeHandling = NO;
}

- (void)clearInlineAutocompletionFromEditorIfNeeded {
  if (!self.inlineAutocompletionActive) return;
  NSString* display = [self editorDisplayValueExcludingInlineAutocompletion];
  self.suppressTextChangeHandling = YES;
  self.textField.stringValue = display;
  NSText* editor = self.textField.currentEditor;
  if (editor) {
    [editor setString:display];
    [editor setSelectedRange:NSMakeRange(display.length, 0)];
  }
  [self clearInlineAutocompletionState];
  self.suppressTextChangeHandling = NO;
}

- (BOOL)suggestionAllowsDefaultSelection:(NSDictionary*)suggestion {
  id rawAllowed = suggestion[@"allowedToBeDefaultMatch"];
  return ![rawAllowed respondsToSelector:@selector(boolValue)] ||
      [rawAllowed boolValue];
}

- (BOOL)isKeywordScopePlaceholderSuggestion:(NSDictionary*)suggestion {
  NSString* type = [suggestion[@"type"] isKindOfClass:[NSString class]]
      ? suggestion[@"type"]
      : @"";
  return [type isEqualToString:@"keyword-scope-placeholder"];
}

- (NSInteger)defaultSelectedSuggestionIndexForSuggestions:(NSArray<NSDictionary*>*)suggestions {
  for (NSUInteger index = 0; index < suggestions.count; ++index) {
    NSDictionary* suggestion = suggestions[index];
    if ([self isKeywordScopePlaceholderSuggestion:suggestion]) {
      return static_cast<NSInteger>(index);
    }
    if ([self suggestionAllowsDefaultSelection:suggestion]) {
      return static_cast<NSInteger>(index);
    }
  }
  return -1;
}

- (NSInteger)inlineAutocompletionSuggestionIndex {
  if ([self hasActiveScope]) return -1;
  if (self.selectionHighlightVisible &&
      self.selectedSuggestionIndex >= 0 &&
      self.selectedSuggestionIndex < (NSInteger)self.suggestions.count) {
    NSDictionary* selectedSuggestion =
        self.suggestions[(NSUInteger)self.selectedSuggestionIndex];
    NSString* inlineAutocompletion =
        [selectedSuggestion[@"inlineAutocompletion"] isKindOfClass:[NSString class]]
            ? selectedSuggestion[@"inlineAutocompletion"]
            : @"";
    return [self suggestionAllowsDefaultSelection:selectedSuggestion] &&
            inlineAutocompletion.length > 0
        ? self.selectedSuggestionIndex
        : -1;
  }
  for (NSUInteger index = 0; index < self.suggestions.count; ++index) {
    NSDictionary* suggestion = self.suggestions[index];
    if (![self suggestionAllowsDefaultSelection:suggestion]) continue;
    NSString* inlineAutocompletion =
        [suggestion[@"inlineAutocompletion"] isKindOfClass:[NSString class]]
            ? suggestion[@"inlineAutocompletion"]
            : @"";
    if (inlineAutocompletion.length > 0) {
      return static_cast<NSInteger>(index);
    }
  }
  return -1;
}

- (BOOL)applyInlineAutocompletionDisplay:(NSString*)display
                            typedDisplay:(NSString*)typedDisplay
                                  editor:(NSText*)editor {
  if (!editor || display.length <= typedDisplay.length) return NO;
  NSRange inlineRange = NSMakeRange(typedDisplay.length,
                                    display.length - typedDisplay.length);
  NSString* editorValue = editor.string ?: @"";
  if ([editorValue isEqualToString:display] &&
      NSEqualRanges(editor.selectedRange, inlineRange)) {
    self.inlineAutocompletionActive = YES;
    self.inlineAutocompletionDisplayValue = display;
    self.inlineAutocompletionRange = inlineRange;
    return YES;
  }

  self.suppressTextChangeHandling = YES;
  self.textField.stringValue = display;
  [editor setString:display];
  [editor setSelectedRange:inlineRange];
  self.inlineAutocompletionActive = YES;
  self.inlineAutocompletionDisplayValue = display;
  self.inlineAutocompletionRange = inlineRange;
  self.suppressTextChangeHandling = NO;
  return YES;
}

- (BOOL)restoreInlineAutocompletionFromPreviousDisplay:(NSString*)previousDisplay
                                              rawValue:(NSString*)rawValue
                       preventInlineAutocomplete:(BOOL)preventInlineAutocomplete {
  if (preventInlineAutocomplete || [self hasActiveScope]) return NO;
  NSText* editor = self.textField.currentEditor;
  if (!editor) return NO;
  NSString* typedDisplay = [self displayValueForRawValue:rawValue];
  if (typedDisplay.length == 0 ||
      typedDisplay.length >= previousDisplay.length ||
      ![previousDisplay hasPrefix:typedDisplay]) {
    return NO;
  }
  NSRange selectedRange = editor.selectedRange;
  if (selectedRange.length > 0 ||
      selectedRange.location != typedDisplay.length) {
    return NO;
  }
  return [self applyInlineAutocompletionDisplay:previousDisplay
                                   typedDisplay:typedDisplay
                                         editor:editor];
}

- (BOOL)suggestionsAreInlineAutocompletionPrimersOnly {
  if (self.suggestions.count == 0) return NO;
  for (NSDictionary* suggestion in self.suggestions) {
    if ([self isKeywordScopePlaceholderSuggestion:suggestion]) {
      continue;
    }
    NSString* identifier = [suggestion[@"id"] isKindOfClass:[NSString class]]
        ? suggestion[@"id"]
        : @"";
    if ([identifier isEqualToString:@"native-typed-search-fallback"] ||
        [identifier containsString:@":typed-search"]) {
      continue;
    }
    return NO;
  }
  return YES;
}

- (BOOL)preserveInlineAutocompletionThroughPrimerSuggestionsForTypedDisplay:(NSString*)typedDisplay
                                                                     editor:(NSText*)editor {
  if (!self.inlineAutocompletionActive || !editor) return NO;
  if (![self suggestionsAreInlineAutocompletionPrimersOnly]) return NO;
  NSString* display = self.inlineAutocompletionDisplayValue ?: @"";
  if (typedDisplay.length == 0 ||
      typedDisplay.length >= display.length ||
      ![display hasPrefix:typedDisplay]) {
    return NO;
  }
  NSRange inlineRange = NSMakeRange(typedDisplay.length,
                                    display.length - typedDisplay.length);
  NSString* editorValue = editor.string ?: @"";
  if (![editorValue isEqualToString:display] ||
      !NSEqualRanges(editor.selectedRange, inlineRange)) {
    return NO;
  }
  self.inlineAutocompletionRange = inlineRange;
  return YES;
}

- (NSString*)normalizedInlineAutocompletionForSuggestion:(NSDictionary*)suggestion
                                            typedDisplay:(NSString*)typedDisplay
                                                fallback:(NSString*)fallback {
  NSString* fallbackInlineAutocompletion = fallback ?: @"";
  if (![suggestion isKindOfClass:[NSDictionary class]]) {
    return fallbackInlineAutocompletion;
  }

  NSString* typed = typedDisplay ?: @"";
  if (typed.length == 0) return @"";

  NSString* fill = [suggestion[@"fillIntoEdit"] isKindOfClass:[NSString class]]
      ? suggestion[@"fillIntoEdit"]
      : @"";
  NSString* url = [suggestion[@"url"] isKindOfClass:[NSString class]]
      ? suggestion[@"url"]
      : @"";
  if (fill.length == 0 && url.length == 0) {
    return fallbackInlineAutocompletion;
  }
  NSString* fillSuffix = InlineAutocompletionSuffixForFullValue(fill, typed);
  if (fillSuffix.length > 0) return fillSuffix;
  NSString* urlSuffix = InlineAutocompletionSuffixForFullValue(url, typed);
  if (urlSuffix.length > 0) return urlSuffix;
  return @"";
}

- (BOOL)applyInlineAutocompletionIfAvailable {
  if (self.previewingSelectionValue || [self hasActiveScope]) {
    [self clearInlineAutocompletionFromEditorIfNeeded];
    return NO;
  }
  NSText* editor = self.textField.currentEditor;
  if (!editor) {
    [self clearInlineAutocompletionState];
    return NO;
  }

  NSString* editorValue = editor.string ?: @"";
  const BOOL selectionIsInline =
      [self selectedRangeMatchesInlineAutocompletion:editor.selectedRange
                                               value:editorValue];
  if (editor.selectedRange.length > 0 && !selectionIsInline) {
    return NO;
  }
  if (editor.selectedRange.length == 0 &&
      editor.selectedRange.location != editorValue.length) {
    return NO;
  }

  NSString* typedDisplay = [self editorDisplayValueExcludingInlineAutocompletion];
  if (typedDisplay.length == 0) {
    [self clearInlineAutocompletionFromEditorIfNeeded];
    return NO;
  }

  if (BSShouldPreserveInlineAutocompletion(
          self.lastDefaultMatchChanged, self.inlineAutocompletionActive,
          typedDisplay, self.inlineAutocompletionDisplayValue)) {
    return YES;
  }

  NSInteger suggestionIndex = [self inlineAutocompletionSuggestionIndex];
  if (suggestionIndex < 0) {
    if ([self preserveInlineAutocompletionThroughPrimerSuggestionsForTypedDisplay:typedDisplay
                                                                           editor:editor]) {
      return YES;
    }
    [self clearInlineAutocompletionFromEditorIfNeeded];
    return NO;
  }
  NSDictionary* suggestion = self.suggestions[(NSUInteger)suggestionIndex];
  NSString* inlineAutocompletion =
      [suggestion[@"inlineAutocompletion"] isKindOfClass:[NSString class]]
          ? suggestion[@"inlineAutocompletion"]
          : @"";
  inlineAutocompletion = [self normalizedInlineAutocompletionForSuggestion:suggestion
                                                              typedDisplay:typedDisplay
                                                                  fallback:inlineAutocompletion];
  if (inlineAutocompletion.length == 0) {
    [self clearInlineAutocompletionFromEditorIfNeeded];
    return NO;
  }

  NSString* display =
      [typedDisplay stringByAppendingString:inlineAutocompletion];
  return [self applyInlineAutocompletionDisplay:display
                                   typedDisplay:typedDisplay
                                         editor:editor];
}

- (NSString*)previewRawValueForSuggestion:(NSDictionary*)suggestion {
  if (![suggestion isKindOfClass:[NSDictionary class]]) return @"";
  NSString* fill = [suggestion[@"fillIntoEdit"] isKindOfClass:[NSString class]]
      ? suggestion[@"fillIntoEdit"]
      : @"";
  NSString* title = [suggestion[@"title"] isKindOfClass:[NSString class]]
      ? suggestion[@"title"]
      : @"";
  NSString* url = [suggestion[@"url"] isKindOfClass:[NSString class]]
      ? suggestion[@"url"]
      : @"";
  NSString* candidate = fill.length > 0 ? fill : (title.length > 0 ? title : url);
  if (candidate.length == 0) return @"";
  if ([self hasActiveScope] &&
      ![candidate hasPrefix:self.activeScopeKeyword ?: @""]) {
    return [self rawValueForDisplayValue:candidate];
  }
  return candidate;
}

- (void)applySelectionPreviewIfNeeded {
  if (!self.previewingSelectionValue) return;
  if (self.selectedSuggestionIndex < 0 ||
      self.selectedSuggestionIndex >= (NSInteger)self.suggestions.count) {
    [self restoreUserTypedValueFromSelectionPreview];
    return;
  }
  NSString* previewValue =
      [self previewRawValueForSuggestion:self.suggestions[self.selectedSuggestionIndex]];
  if (previewValue.length == 0) return;
  [self setDisplayValueForRawValue:previewValue selectEnd:YES];
  [self syncActionButtonsForValue:previewValue];
  [self refreshVisibleSuggestionRows];
}

- (void)restoreUserTypedValueFromSelectionPreview {
  if (!self.previewingSelectionValue) return;
  self.previewingSelectionValue = NO;
  NSString* typedValue = self.userTypedRawValue ?: @"";
  [self setDisplayValueForRawValue:typedValue selectEnd:YES];
  [self syncActionButtonsForValue:typedValue];
  [self refreshVisibleSuggestionRows];
}

- (void)selectInitialEditorText {
  NSText* editor = self.textField.currentEditor;
  NSString* editorValue = editor.string ?: self.textField.stringValue ?: @"";
  NSRange fullRange = NSMakeRange(0, editorValue.length);
  if (editor) {
    [editor setSelectedRange:fullRange];
    [editor scrollRangeToVisible:fullRange];
    return;
  }
  [self.textField selectText:nil];
}

- (void)placeCaretAtInitialSelection {
  NSText* editor = self.textField.currentEditor;
  NSString* editorValue = editor.string ?: self.textField.stringValue ?: @"";
  NSUInteger location =
      MIN((NSUInteger)self.initialSelectionLocation, editorValue.length);
  if (editor) {
    [editor setSelectedRange:NSMakeRange(location, 0)];
    [editor scrollRangeToVisible:NSMakeRange(location, 0)];
  }
}

- (void)focusTextFieldAfterShow {
  if (self.finished || self.hasUserEditedInput || !self.panel || !self.textField) {
    return;
  }
  [self.panel makeKeyAndOrderFront:nil];
  [self.panel makeFirstResponder:self.textField];
  if (self.selectInitialTextOnShow) {
    [self selectInitialEditorText];
  } else {
    [self placeCaretAtInitialSelection];
  }
}

- (void)layoutInputAffordance {
  if (!self.textField) return;
  BOOL hasScope = [self hasActiveScope];
  CGFloat nextTextX = self.textFieldBaseX;
  self.scopeLabel.hidden = !hasScope;
  self.scopeSeparator.hidden = !hasScope;
  if (hasScope) {
    NSString* scopeLabel = self.activeScopeLabel ?: @"";
    self.scopeLabel.stringValue = scopeLabel;
    CGFloat availableWidth = MAX(80.0, self.textFieldRightX - self.textFieldBaseX);
    CGFloat separatorWidth = 1.0;
    CGFloat gapBeforeSeparator = 12.0;
    CGFloat gapAfterSeparator = 14.0;
    CGFloat separatorHeight = 16.0;
    CGFloat minInputWidth = MIN(220.0, availableWidth * 0.45);
    CGFloat maxScopeWidth = MAX(40.0,
                                MIN(340.0,
                                    availableWidth -
                                    minInputWidth -
                                    separatorWidth -
                                    gapBeforeSeparator -
                                    gapAfterSeparator));
    NSDictionary* attributes = @{
      NSFontAttributeName: self.scopeLabel.font ?: [NSFont systemFontOfSize:kOmnibarInputFontSize],
    };
    CGFloat desiredScopeWidth =
        ceil([scopeLabel sizeWithAttributes:attributes].width) + 4.0;
    CGFloat scopeWidth = MIN(MAX(40.0, desiredScopeWidth), maxScopeWidth);
    self.scopeLabel.frame = NSMakeRect(self.textFieldBaseX, 20, scopeWidth, 26);
    self.scopeSeparator.frame = NSMakeRect(NSMaxX(self.scopeLabel.frame) + gapBeforeSeparator,
                                           22,
                                           separatorWidth,
                                           separatorHeight);
    nextTextX = NSMaxX(self.scopeSeparator.frame) + gapAfterSeparator;
  }
  self.textField.frame = NSMakeRect(nextTextX,
                                    self.textField.frame.origin.y,
                                    MAX(48.0, self.textFieldRightX - nextTextX),
                                    self.textField.frame.size.height);
  NSString* nextPlaceholder = hasScope && self.activeScopePlaceholder.length > 0
      ? self.activeScopePlaceholder
      : (self.plainPlaceholder ?: @"Search or enter URL");
  self.textField.placeholderString = nextPlaceholder;
  self.textField.placeholderAttributedString =
      [[NSAttributedString alloc] initWithString:nextPlaceholder
                                      attributes:@{
    NSFontAttributeName: self.textField.font ?: [NSFont systemFontOfSize:kOmnibarInputFontSize],
    NSForegroundColorAttributeName: OmnibarAdaptiveColor(
        self.darkMode, 0.54, 0.54, 0.54, 1.0, 0.56, 0.52, 0.64, 1.0),
  }];
}

- (NSString*)keywordFromScopePayload:(NSDictionary*)scopePayload {
  NSString* keyword = [scopePayload[@"keyword"] isKindOfClass:[NSString class]]
      ? scopePayload[@"keyword"]
      : @"";
  return [keyword stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
}

- (BOOL)isExtensionOmniboxSuggestion:(NSDictionary*)suggestion {
  NSString* provider = [suggestion[@"provider"] isKindOfClass:[NSString class]]
      ? suggestion[@"provider"]
      : @"";
  NSString* type = [suggestion[@"type"] isKindOfClass:[NSString class]]
      ? suggestion[@"type"]
      : @"";
  return [provider isEqualToString:@"extension-omnibox"] ||
      [type isEqualToString:@"extension-keyword"] ||
      [type isEqualToString:@"extension-keyword-suggestion"];
}

- (void)updateScopeFromPayload:(id)scopePayload {
  NSString* nextKeyword = @"";
  NSString* nextLabel = @"";
  NSString* nextPlaceholder = @"";
  if ([scopePayload isKindOfClass:[NSDictionary class]]) {
    NSDictionary* scope = (NSDictionary*)scopePayload;
    NSString* keyword = [self keywordFromScopePayload:scope];
    NSString* label = [scope[@"label"] isKindOfClass:[NSString class]]
        ? [scope[@"label"] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]
        : @"";
    NSString* placeholder = [scope[@"placeholder"] isKindOfClass:[NSString class]]
        ? [scope[@"placeholder"] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]
        : @"";
    if (keyword.length > 0 && label.length > 0) {
      nextKeyword = keyword;
      nextLabel = label;
      nextPlaceholder = placeholder.length > 0 ? placeholder : @"Enter a word or two";
    }
  }
  if (self.scopeStateInitialized &&
      BSOmnibarScopeStateMatches(
          self.activeScopeKeyword, self.activeScopeLabel,
          self.activeScopePlaceholder, nextKeyword, nextLabel,
          nextPlaceholder)) {
    return;
  }

  NSString* rawValue = self.textField
      ? (self.previewingSelectionValue ? (self.userTypedRawValue ?: @"") : [self currentRawValue])
      : @"";
  BOOL shouldRestoreInitialSelection =
      self.selectInitialTextOnShow && !self.hasUserEditedInput;
  self.scopeStateInitialized = YES;
  self.activeScopeKeyword = nextKeyword;
  self.activeScopeLabel = nextLabel;
  self.activeScopePlaceholder = nextPlaceholder;
  [self layoutInputAffordance];
  [self setDisplayValueForRawValue:rawValue selectEnd:NO];
  if (shouldRestoreInitialSelection) {
    [self selectInitialEditorText];
  }
}

- (NSString*)scopeSubjectFromSearchTitle:(NSString*)title {
  NSString* trimmed = [title ?: @""
      stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (trimmed.length == 0) return @"";
  NSRange searchPrefix = [trimmed rangeOfString:@"Search"
                                        options:NSCaseInsensitiveSearch | NSAnchoredSearch];
  if (searchPrefix.location == NSNotFound) return @"";
  NSRange onRange = [trimmed rangeOfString:@" on "
                                   options:NSCaseInsensitiveSearch | NSBackwardsSearch];
  if (onRange.location == NSNotFound || NSMaxRange(onRange) >= trimmed.length) return @"";
  return [[trimmed substringFromIndex:NSMaxRange(onRange)]
      stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
}

- (NSString*)scopeSubjectFromPressTabSubtitle:(NSString*)subtitle {
  NSString* trimmed = [subtitle ?: @""
      stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  NSRange prefix = [trimmed rangeOfString:@"Press Tab to search "
                                  options:NSCaseInsensitiveSearch | NSAnchoredSearch];
  if (prefix.location == NSNotFound) return @"";
  return [[trimmed substringFromIndex:NSMaxRange(prefix)]
      stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
}

- (NSString*)scopeLabelFromSuggestion:(NSDictionary*)suggestion {
  NSString* title = [suggestion[@"title"] isKindOfClass:[NSString class]]
      ? suggestion[@"title"]
      : @"";
  NSString* titleSubject = [self scopeSubjectFromSearchTitle:title];
  NSString* placeholder = [suggestion[@"keywordPlaceholder"] isKindOfClass:[NSString class]]
      ? suggestion[@"keywordPlaceholder"]
      : @"";
  NSString* keyword = [suggestion[@"keyword"] isKindOfClass:[NSString class]]
      ? suggestion[@"keyword"]
      : @"";
  NSString* subtitle = [suggestion[@"subtitle"] isKindOfClass:[NSString class]]
      ? suggestion[@"subtitle"]
      : @"";
  NSString* subtitleSubject = [self scopeSubjectFromPressTabSubtitle:subtitle];
  NSString* extensionSubject = @"";
  if ([self isExtensionOmniboxSuggestion:suggestion]) {
    if (subtitleSubject.length > 0) {
      extensionSubject = subtitleSubject;
    } else if (subtitle.length > 0 &&
               [subtitle caseInsensitiveCompare:keyword] != NSOrderedSame) {
      extensionSubject = subtitle;
    }
  }
  if (extensionSubject.length > 0) return extensionSubject;
  NSDictionary<NSString*, NSString*>* builtInLabels = @{
    @"@bookmark": @"Bookmarks",
    @"@bookmarks": @"Bookmarks",
    @"@history": @"History",
    @"@tabs": @"Tabs",
    @"@page": @"Page",
    @"@ask": @"Ask",
  };
  NSString* subject = titleSubject;
  if (subject.length == 0) subject = placeholder;
  if (subject.length == 0) subject = builtInLabels[keyword.lowercaseString] ?: keyword;
  subject = [subject stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if ([subject hasPrefix:@"@"]) {
    subject = [subject substringFromIndex:1];
  }
  NSRange searchPrefix = [subject rangeOfString:@"Search "
                                       options:NSCaseInsensitiveSearch | NSAnchoredSearch];
  if (searchPrefix.location != NSNotFound) {
    subject = [subject substringFromIndex:NSMaxRange(searchPrefix)];
  }
  NSRange searchSuffix = [subject rangeOfString:@" Search"
                                       options:NSCaseInsensitiveSearch | NSBackwardsSearch];
  if (searchSuffix.location != NSNotFound &&
      NSMaxRange(searchSuffix) == subject.length) {
    subject = [subject substringToIndex:searchSuffix.location];
  }
  subject = [subject stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (subject.length == 0) subject = @"Search";
  if ([subject caseInsensitiveCompare:@"Search"] == NSOrderedSame ||
      [subject rangeOfString:@"Search "
                     options:NSCaseInsensitiveSearch | NSAnchoredSearch].location != NSNotFound) {
    return subject;
  }
  return [NSString stringWithFormat:@"Search %@", subject];
}

- (void)clearScopeAndDispatchPreservingDisplayValue:(BOOL)preserveDisplayValue {
  NSString* displayValue = preserveDisplayValue ? [self editorDisplayValue] : @"";
  self.activeScopeKeyword = @"";
  self.activeScopeLabel = @"";
  self.activeScopePlaceholder = @"";
  [self layoutInputAffordance];
  [self clearInlineAutocompletionState];
  self.textField.stringValue = displayValue;
  NSText* editor = self.textField.currentEditor;
  if (editor) {
    [editor setString:displayValue];
    [editor setSelectedRange:NSMakeRange(displayValue.length, 0)];
  }
  self.hasUserEditedInput = YES;
  self.previewingSelectionValue = NO;
  self.userTypedRawValue = displayValue;
  self.selectedSuggestionIndex = -1;
  self.selectedSuggestionIdentity = @"";
  [self clearTabSwitchConfirmation];
  self.hasNativeSelectionMetadata = NO;
  self.selectionHighlightVisible = NO;
  [self updateSuggestions:@[]];
  [self syncActionButtonsForValue:displayValue];
  [self dispatchInputChanged:displayValue
        keywordHintActivated:NO
   preventInlineAutocomplete:YES
          selectedSuggestion:nil
                       index:-1];
}

- (void)finishWithAction:(NSString*)action
                   value:(NSString*)value
      selectedSuggestion:(NSDictionary*)selectedSuggestion
                   index:(NSInteger)selectedSuggestionIndex {
  if (self.finished) return;
  self.finished = YES;
  self.tabShortcutArmed = NO;
  self.tabSwitchConfirmationIdentity = @"";
  [self.chatButton setTabPressed:NO];
  [self syncActionButtonsForValue:[self currentRawValue]];
  void (^resolveBlock)(NSString*, NSString*, NSDictionary*, NSInteger) = self.resolve;
  self.resolve = nil;
  if (self.outsideClickMonitor) {
    [NSEvent removeMonitor:self.outsideClickMonitor];
    self.outsideClickMonitor = nil;
  }
  if (self.keyMonitor) {
    [NSEvent removeMonitor:self.keyMonitor];
    self.keyMonitor = nil;
  }
  if (self.parentCloseObserver) {
    [NSNotificationCenter.defaultCenter removeObserver:self.parentCloseObserver];
    self.parentCloseObserver = nil;
  }
  [self.suggestionShrinkTimer invalidate];
  self.suggestionShrinkTimer = nil;
  if (self.parentWindow) {
    [self.parentWindow removeChildWindow:self.panel];
  }
  [self.panel orderOut:nil];
  [OmnibarSessions() removeObjectForKey:self.promptId];
  if (resolveBlock) resolveBlock(action, value, selectedSuggestion, selectedSuggestionIndex);
}

- (void)submit {
  if ([self hasActiveScope] && [self currentTrimmedDisplayValue].length == 0) {
    return;
  }
  NSString* value = [self currentTrimmedRawValue];
  if (self.selectedSuggestionIndex >= 0 &&
      self.selectedSuggestionIndex < (NSInteger)self.suggestions.count) {
    NSDictionary* suggestion = self.suggestions[self.selectedSuggestionIndex];
    NSString* url = [suggestion[@"url"] isKindOfClass:[NSString class]] ? suggestion[@"url"] : @"";
    NSString* fill = [suggestion[@"fillIntoEdit"] isKindOfClass:[NSString class]] ? suggestion[@"fillIntoEdit"] : @"";
    NSString* target = url.length > 0 ? url : fill;
    if (target.length > 0 &&
        !ShouldSubmitCurrentValueInsteadOfSearchSuggestion(suggestion, value, target)) {
      NSDictionary* submittedSuggestion = suggestion;
      if ([self isSelectedTabSwitchConfirmed]) {
        NSMutableDictionary* confirmedSuggestion = [suggestion mutableCopy];
        confirmedSuggestion[@"tabSwitchConfirmed"] = @YES;
        submittedSuggestion = confirmedSuggestion;
      }
      [self finishWithAction:@"submit"
                       value:target
          selectedSuggestion:submittedSuggestion
                       index:self.selectedSuggestionIndex];
      return;
    }
  }
  if (value.length == 0) return;
  [self finishWithAction:@"submit"
                   value:value
      selectedSuggestion:nil
                   index:-1];
}

- (void)syncSelectedRow {
  BOOL selectedTabSwitchConfirmed = [self isSelectedTabSwitchConfirmed];
  for (NSUInteger index = 0; index < self.resultRows.count; ++index) {
    BOOL selected =
        self.selectionHighlightVisible &&
        self.selectedSuggestionIndex == (NSInteger)index &&
        index < self.suggestions.count;
    self.resultRows[index].selected = selected;
    self.resultRows[index].tabSwitchActionConfirmed =
        selected && selectedTabSwitchConfirmed;
  }
}

- (void)moveSelection:(NSInteger)delta {
  if (self.suggestions.count == 0) return;
  if (!self.previewingSelectionValue) {
    self.userTypedRawValue = [self currentRawValue];
  }
  NSInteger count = (NSInteger)self.suggestions.count;
  NSInteger next = self.selectionHighlightVisible
      ? self.selectedSuggestionIndex + delta
      : (self.selectedSuggestionIndex >= 0
             ? self.selectedSuggestionIndex
             : (delta > 0 ? 0 : count - 1));
  if (next < 0) next = count - 1;
  if (next >= count) next = 0;
  [self clearTabSwitchConfirmation];
  self.selectedSuggestionIndex = next;
  self.selectedSuggestionIdentity =
      SuggestionStableIdentity(self.suggestions[(NSUInteger)next]);
  self.selectionHighlightVisible = YES;
  self.previewingSelectionValue = YES;
  [self applySelectionPreviewIfNeeded];
  [self syncSelectedRow];
  [self dispatchSelectionChanged];
}

- (void)updateSuggestions:(NSArray*)suggestions {
  [self updateSuggestions:suggestions
                selection:nil
             defaultIndex:nil
      defaultMatchChanged:YES];
}

- (void)updateSuggestions:(NSArray*)suggestions
                selection:(NSDictionary*)selection
             defaultIndex:(NSNumber*)defaultIndex {
  [self updateSuggestions:suggestions
                selection:selection
             defaultIndex:defaultIndex
      defaultMatchChanged:YES];
}

- (void)updateSuggestions:(NSArray*)suggestions
                selection:(NSDictionary*)selection
             defaultIndex:(NSNumber*)defaultIndex
      defaultMatchChanged:(BOOL)defaultMatchChanged {
  NSMutableArray<NSDictionary*>* normalized = [NSMutableArray array];
  NSString* currentValue = [self currentTrimmedRawValue];
  BOOL shouldShowSuggestions =
      self.hasUserEditedInput &&
      (currentValue.length > 0 || [self hasActiveScope]);
  NSArray* effectiveSuggestions = shouldShowSuggestions ? suggestions : @[];
  for (id item in effectiveSuggestions) {
    if ([item isKindOfClass:[NSDictionary class]]) {
      [normalized addObject:(NSDictionary*)item];
      if (normalized.count == kOmnibarMaxVisibleSuggestions) break;
    }
  }
  if (normalized.count == 0 && currentValue.length > 0 && self.suggestions.count > 0) {
    [self.suggestionShrinkDebounceTimer invalidate];
    self.suggestionShrinkDebounceTimer = nil;
    return;
  }
  if (normalized.count == 0 && shouldShowSuggestions) {
    [normalized addObject:@{
      @"id": @"native-typed-search-fallback",
      @"title": currentValue,
      @"subtitle": @"Search",
      @"url": currentValue,
      @"fillIntoEdit": currentValue,
      @"type": @"search",
      @"allowedToBeDefaultMatch": @NO,
    }];
  }
  if (normalized.count < self.suggestions.count && currentValue.length > 0) {
    [self.suggestionShrinkDebounceTimer invalidate];
    NSString* scheduledValue = [currentValue copy];
    __weak BSOmnibarOverlay* weakSelf = self;
    self.suggestionShrinkDebounceTimer =
        [NSTimer scheduledTimerWithTimeInterval:kOmnibarSuggestionShrinkDebounceSeconds
                                        repeats:NO
                                          block:^(NSTimer* timer) {
      BSOmnibarOverlay* strongSelf = weakSelf;
      if (!strongSelf || strongSelf.suggestionShrinkDebounceTimer != timer) return;
      strongSelf.suggestionShrinkDebounceTimer = nil;
      NSString* latestValue = [strongSelf currentTrimmedRawValue];
      if (![latestValue isEqualToString:scheduledValue]) return;
      [strongSelf applyNormalizedSuggestions:normalized
                                   selection:selection
                                defaultIndex:defaultIndex
                         defaultMatchChanged:defaultMatchChanged];
    }];
    return;
  }
  [self.suggestionShrinkDebounceTimer invalidate];
  self.suggestionShrinkDebounceTimer = nil;
  [self applyNormalizedSuggestions:normalized
                         selection:selection
                      defaultIndex:defaultIndex
               defaultMatchChanged:defaultMatchChanged];
}

- (void)applyNormalizedSuggestions:(NSArray<NSDictionary*>*)normalized {
  [self applyNormalizedSuggestions:normalized
                         selection:nil
                      defaultIndex:nil
               defaultMatchChanged:YES];
}

- (void)applyNormalizedSuggestions:(NSArray<NSDictionary*>*)normalized
                         selection:(NSDictionary*)selection
                      defaultIndex:(NSNumber*)defaultIndex {
  [self applyNormalizedSuggestions:normalized
                         selection:selection
                      defaultIndex:defaultIndex
               defaultMatchChanged:YES];
}

- (void)applyNormalizedSuggestions:(NSArray<NSDictionary*>*)normalized
                         selection:(NSDictionary*)selection
                      defaultIndex:(NSNumber*)defaultIndex
               defaultMatchChanged:(BOOL)defaultMatchChanged {
  self.lastDefaultMatchChanged = defaultMatchChanged;
  NSString* previousIdentity = self.selectedSuggestionIdentity ?: @"";
  self.suggestions = normalized;
  [self scheduleResizeForSuggestionCount:normalized.count];

  NSInteger nextSelectionIndex = -1;
  BOOL hasNativeSelection = [selection isKindOfClass:[NSDictionary class]];
  BOOL hasNativeDefault =
      [defaultIndex respondsToSelector:@selector(integerValue)] &&
      [defaultIndex integerValue] >= 0;
  self.hasNativeSelectionMetadata = hasNativeSelection || hasNativeDefault;

  if (hasNativeSelection) {
    NSString* matchId = [selection[@"matchId"] isKindOfClass:[NSString class]]
        ? selection[@"matchId"]
        : @"";
    nextSelectionIndex = SuggestionIndexForMatchId(normalized, matchId);
    if (nextSelectionIndex < 0 &&
        [selection[@"line"] respondsToSelector:@selector(integerValue)]) {
      nextSelectionIndex =
          BoundedSuggestionIndex([selection[@"line"] integerValue], normalized);
    }
  }
  if (nextSelectionIndex < 0 && hasNativeDefault) {
    nextSelectionIndex =
        BoundedSuggestionIndex([defaultIndex integerValue], normalized);
  }
  if (nextSelectionIndex < 0 && previousIdentity.length > 0) {
    nextSelectionIndex = SuggestionIndexForIdentity(normalized, previousIdentity);
  }
  if (nextSelectionIndex < 0 && !self.hasNativeSelectionMetadata &&
      normalized.count > 0) {
    nextSelectionIndex =
        [self defaultSelectedSuggestionIndexForSuggestions:normalized];
  }
  self.selectedSuggestionIndex = nextSelectionIndex;
  self.selectedSuggestionIdentity =
      nextSelectionIndex >= 0 && nextSelectionIndex < (NSInteger)normalized.count
          ? SuggestionStableIdentity(normalized[(NSUInteger)nextSelectionIndex])
          : @"";
  if (![self isSelectedTabSwitchConfirmed]) {
    self.tabSwitchConfirmationIdentity = @"";
  }
  self.selectionHighlightVisible = nextSelectionIndex >= 0;
  for (NSUInteger index = 0; index < self.resultRows.count; ++index) {
    BSOmnibarResultRow* row = self.resultRows[index];
    if (index < normalized.count) {
      row.hidden = NO;
      [row setSuggestion:normalized[index]
             typedPrefix:[self currentSuggestionHighlightDisplayValue]];
    } else {
      row.hidden = YES;
    }
  }
  [self applySelectionPreviewIfNeeded];
  [self applyInlineAutocompletionIfAvailable];
  [self syncSelectedRow];
}

- (void)refreshVisibleSuggestionRows {
  NSString* typedPrefix = [self currentSuggestionHighlightDisplayValue];
  for (NSUInteger index = 0; index < self.resultRows.count; ++index) {
    BSOmnibarResultRow* row = self.resultRows[index];
    if (index < self.suggestions.count) {
      [row setSuggestion:self.suggestions[index] typedPrefix:typedPrefix];
    }
  }
}

- (void)scheduleResizeForSuggestionCount:(NSUInteger)count {
  if (count >= self.renderedSuggestionCount || count == 0 || !self.hasUserEditedInput) {
    [self.suggestionShrinkTimer invalidate];
    self.suggestionShrinkTimer = nil;
    self.pendingShrinkSuggestionCount = 0;
    [self resizeForSuggestionCount:count];
    return;
  }

  self.pendingShrinkSuggestionCount = count;
  [self.suggestionShrinkTimer invalidate];
  __weak BSOmnibarOverlay* weakSelf = self;
  self.suggestionShrinkTimer =
      [NSTimer scheduledTimerWithTimeInterval:0.14
                                      repeats:NO
                                        block:^(NSTimer* timer) {
    BSOmnibarOverlay* strongSelf = weakSelf;
    if (!strongSelf || strongSelf.finished || timer != strongSelf.suggestionShrinkTimer) {
      return;
    }
    NSUInteger pendingCount = strongSelf.pendingShrinkSuggestionCount;
    strongSelf.pendingShrinkSuggestionCount = 0;
    strongSelf.suggestionShrinkTimer = nil;
    if (pendingCount < strongSelf.renderedSuggestionCount &&
        pendingCount == strongSelf.suggestions.count) {
      [strongSelf resizeForSuggestionCount:pendingCount];
    }
  }];
}

- (void)resizeForSuggestionCount:(NSUInteger)count {
  if (!self.panel || !self.cardView) return;
  self.renderedSuggestionCount = count;
  CGFloat nextHeight = OmnibarHeightForSuggestionCount(count);
  CGFloat nextPanelHeight = nextHeight + kOmnibarShadowBottomInset;
  NSRect oldFrame = self.panel.frame;
  CGFloat panelWidth = self.panel.contentView.bounds.size.width;
  CGFloat cardX = kOmnibarShadowSideInset;
  CGFloat cardWidth = OmnibarCardWidthForPanelWidth(panelWidth);
  if (fabs(oldFrame.size.height - nextPanelHeight) < 0.5) {
    self.cardView.frame = NSMakeRect(cardX, 0, cardWidth, nextHeight);
    [self syncShadowCanvasWithCardFrame];
    [self syncActionButtonsWithCardFrame];
    return;
  }
  NSRect nextFrame = oldFrame;
  nextFrame.origin.y += oldFrame.size.height - nextPanelHeight;
  nextFrame.size.height = nextPanelHeight;
  [self.panel setFrame:nextFrame display:YES animate:NO];
  panelWidth = self.panel.contentView.bounds.size.width;
  cardWidth = OmnibarCardWidthForPanelWidth(panelWidth);
  self.cardView.frame = NSMakeRect(cardX, 0, cardWidth, nextHeight);
  self.cardView.layer.cornerRadius = 18;
  [self syncShadowCanvasWithCardFrame];
  [self syncActionButtonsWithCardFrame];
}

- (void)chatInstead {
  [self finishWithAction:@"chat"
                   value:@"browser-shell://newtab"
      selectedSuggestion:nil
                   index:-1];
}

- (void)dismiss {
  [self finishWithAction:@"dismiss"
                   value:nil
      selectedSuggestion:nil
                   index:-1];
}

- (void)windowWillClose:(NSNotification*)notification {
  [self dismiss];
}

- (void)dispatchInputChanged:(NSString*)value
        keywordHintActivated:(BOOL)keywordHintActivated
   preventInlineAutocomplete:(BOOL)preventInlineAutocomplete
          selectedSuggestion:(NSDictionary*)selectedSuggestion
                       index:(NSInteger)selectedSuggestionIndex {
  if (self.inputChanged) {
    self.inputChanged(value, keywordHintActivated, preventInlineAutocomplete,
                      selectedSuggestion, selectedSuggestionIndex);
  }
}

- (void)dispatchSelectionChanged {
  if (!self.selectionChanged) return;
  NSDictionary* suggestion = nil;
  if (self.selectedSuggestionIndex >= 0 &&
      self.selectedSuggestionIndex < (NSInteger)self.suggestions.count) {
    suggestion = self.suggestions[self.selectedSuggestionIndex];
  }
  NSString* value = [self currentTrimmedRawValue];
  self.selectionChanged(suggestion, self.selectedSuggestionIndex, value);
}

- (void)clearTabSwitchConfirmation {
  if (self.tabSwitchConfirmationIdentity.length == 0) return;
  self.tabSwitchConfirmationIdentity = @"";
}

- (BOOL)isSelectedTabSwitchConfirmed {
  if (self.tabSwitchConfirmationIdentity.length == 0 ||
      self.selectedSuggestionIndex < 0 ||
      self.selectedSuggestionIndex >= (NSInteger)self.suggestions.count) {
    return NO;
  }
  NSDictionary* suggestion = self.suggestions[(NSUInteger)self.selectedSuggestionIndex];
  if (!IsOpenTabSuggestion(suggestion)) return NO;
  return [SuggestionStableIdentity(suggestion)
      isEqualToString:self.tabSwitchConfirmationIdentity];
}

- (BOOL)confirmSelectedTabSwitchIfAvailable {
  if (!self.selectionHighlightVisible ||
      self.selectedSuggestionIndex < 0 ||
      self.selectedSuggestionIndex >= (NSInteger)self.suggestions.count) {
    return NO;
  }
  NSDictionary* suggestion = self.suggestions[(NSUInteger)self.selectedSuggestionIndex];
  if (!IsOpenTabSuggestion(suggestion)) return NO;

  self.selectedSuggestionIdentity = SuggestionStableIdentity(suggestion);
  self.tabSwitchConfirmationIdentity = self.selectedSuggestionIdentity;
  [self syncSelectedRow];
  return YES;
}

- (BOOL)isKeywordHintSuggestion:(NSDictionary*)suggestion {
  id raw = suggestion[@"keywordHint"];
  return [raw respondsToSelector:@selector(boolValue)] && [raw boolValue];
}

- (NSDictionary*)keywordHintSuggestionForActivation {
  NSDictionary* firstHint = nil;
  for (NSDictionary* candidate in self.suggestions) {
    if (![self isKeywordHintSuggestion:candidate]) continue;
    if (!firstHint) firstHint = candidate;
    if ([self isExtensionOmniboxSuggestion:candidate]) return candidate;
  }
  return firstHint;
}

- (BOOL)activateKeywordHintIfAvailable {
  NSDictionary* suggestion = nil;
  if (self.selectedSuggestionIndex >= 0 &&
      self.selectedSuggestionIndex < (NSInteger)self.suggestions.count &&
      [self isKeywordHintSuggestion:self.suggestions[self.selectedSuggestionIndex]]) {
    suggestion = self.suggestions[self.selectedSuggestionIndex];
  }
  if (!suggestion) {
    suggestion = [self keywordHintSuggestionForActivation];
  }
  if (!suggestion) return NO;

  NSString* fill = [suggestion[@"fillIntoEdit"] isKindOfClass:[NSString class]]
      ? suggestion[@"fillIntoEdit"]
      : @"";
  NSString* keyword = [suggestion[@"keyword"] isKindOfClass:[NSString class]]
      ? suggestion[@"keyword"]
      : @"";
  NSString* value = fill.length > 0
      ? fill
      : (keyword.length > 0 ? [keyword stringByAppendingString:@" "] : @"");
  if (value.length == 0) return NO;

  NSUInteger activatedIndex = [self.suggestions indexOfObjectIdenticalTo:suggestion];
  if (activatedIndex == NSNotFound) {
    activatedIndex = [self.suggestions indexOfObject:suggestion];
  }
  self.activeScopeKeyword =
      [[value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]
          componentsSeparatedByString:@" "].firstObject ?: @"";
  self.activeScopeLabel = [self scopeLabelFromSuggestion:suggestion];
  self.activeScopePlaceholder = @"Enter a word or two";
  [self layoutInputAffordance];
  [self setDisplayValueForRawValue:value selectEnd:YES];
  self.userTypedRawValue = value;
  self.previewingSelectionValue = NO;
  self.hasUserEditedInput = YES;
  self.selectedSuggestionIndex = -1;
  self.selectedSuggestionIdentity = @"";
  [self clearTabSwitchConfirmation];
  self.hasNativeSelectionMetadata = NO;
  self.selectionHighlightVisible = NO;
  [self.suggestionShrinkDebounceTimer invalidate];
  self.suggestionShrinkDebounceTimer = nil;
  [self syncSelectedRow];
  [self dispatchSelectionChanged];
  [self syncActionButtonsForValue:value];
  [self dispatchInputChanged:value
        keywordHintActivated:YES
   preventInlineAutocomplete:NO
          selectedSuggestion:suggestion
                       index:activatedIndex == NSNotFound
                           ? -1
                           : static_cast<NSInteger>(activatedIndex)];
  return YES;
}

- (BOOL)deleteSelectedSuggestionIfAvailable {
  if (self.selectedSuggestionIndex < 0 ||
      self.selectedSuggestionIndex >= (NSInteger)self.suggestions.count) {
    return NO;
  }
  NSDictionary* suggestion = self.suggestions[self.selectedSuggestionIndex];
  id rawDeletable = suggestion[@"deletable"];
  BOOL deletable = [rawDeletable respondsToSelector:@selector(boolValue)] &&
      [rawDeletable boolValue];
  if (!deletable || !self.deleteSuggestion) return NO;

  NSInteger deletedIndex = self.selectedSuggestionIndex;
  NSMutableArray<NSDictionary*>* remaining =
      [self.suggestions mutableCopy] ?: [NSMutableArray array];
  [remaining removeObjectAtIndex:(NSUInteger)deletedIndex];
  self.selectedSuggestionIndex = MIN(deletedIndex,
                                     (NSInteger)remaining.count - 1);
  self.selectedSuggestionIdentity = @"";
  [self clearTabSwitchConfirmation];
  self.hasNativeSelectionMetadata = NO;
  self.deleteSuggestion(suggestion, deletedIndex,
                        [self currentTrimmedRawValue]);
  [self.suggestionShrinkDebounceTimer invalidate];
  self.suggestionShrinkDebounceTimer = nil;
  [self applyNormalizedSuggestions:remaining];
  return YES;
}

- (BOOL)acceptInlineAutocompletionIfAvailable {
  NSText* editor = self.textField.currentEditor;
  if (!editor) return NO;
  NSRange selectedRange = editor.selectedRange;
  if (selectedRange.length == 0) return NO;
  NSString* value = editor.string ?: @"";
  if (NSMaxRange(selectedRange) > value.length) return NO;
  if (![self selectedRangeMatchesInlineAutocompletion:selectedRange
                                                value:value]) {
    return NO;
  }
  [editor setSelectedRange:NSMakeRange(value.length, 0)];
  self.textField.stringValue = value;
  NSString* rawValue = [self rawValueForDisplayValue:value];
  [self clearInlineAutocompletionState];
  self.previewingSelectionValue = NO;
  self.userTypedRawValue = rawValue;
  [self syncActionButtonsForValue:rawValue];
  [self dispatchInputChanged:rawValue
        keywordHintActivated:NO
   preventInlineAutocomplete:YES
          selectedSuggestion:nil
                       index:-1];
  return YES;
}

- (BOOL)deleteToBeginningOfLineFromInlineAutocompletionIfNeeded {
  if (!self.inlineAutocompletionActive) return NO;
  NSText* editor = self.textField.currentEditor;
  if (!editor) return NO;
  NSString* editorValue = editor.string ?: @"";
  if (![self selectedRangeMatchesInlineAutocompletion:editor.selectedRange
                                                value:editorValue]) {
    return NO;
  }

  [self replaceInlineAutocompletionWithDisplayValue:@""];
  return YES;
}

- (NSUInteger)wordBackwardDeletionLocationForDisplayValue:(NSString*)displayValue {
  NSUInteger location = displayValue.length;
  if (location == 0) return 0;

  NSCharacterSet* whitespace = NSCharacterSet.whitespaceAndNewlineCharacterSet;
  NSMutableCharacterSet* wordCharacters =
      [NSMutableCharacterSet alphanumericCharacterSet];
  [wordCharacters addCharactersInString:@"_"];
  while (location > 0 &&
         [whitespace characterIsMember:[displayValue characterAtIndex:location - 1]]) {
    location--;
  }
  if (location == 0) return 0;

  BOOL deletingWord =
      [wordCharacters characterIsMember:[displayValue characterAtIndex:location - 1]];
  while (location > 0) {
    unichar character = [displayValue characterAtIndex:location - 1];
    if (deletingWord) {
      if (![wordCharacters characterIsMember:character]) break;
    } else if ([wordCharacters characterIsMember:character] ||
               [whitespace characterIsMember:character]) {
      break;
    }
    location--;
  }
  return location;
}

- (BOOL)deleteWordBackwardFromInlineAutocompletionIfNeeded {
  if (!self.inlineAutocompletionActive) return NO;
  NSText* editor = self.textField.currentEditor;
  if (!editor) return NO;
  NSString* editorValue = editor.string ?: @"";
  if (![self selectedRangeMatchesInlineAutocompletion:editor.selectedRange
                                                value:editorValue]) {
    return NO;
  }

  NSString* typedDisplay = [self editorDisplayValueExcludingInlineAutocompletion];
  NSUInteger location = [self wordBackwardDeletionLocationForDisplayValue:typedDisplay];
  NSString* nextDisplay = [typedDisplay substringToIndex:location];
  [self replaceInlineAutocompletionWithDisplayValue:nextDisplay];
  return YES;
}

- (void)replaceInlineAutocompletionWithDisplayValue:(NSString*)displayValue {
  NSString* display = displayValue ?: @"";
  self.suppressTextChangeHandling = YES;
  self.textField.stringValue = display;
  NSText* editor = self.textField.currentEditor;
  if (editor) {
    [editor setString:display];
    [editor setSelectedRange:NSMakeRange(display.length, 0)];
  }
  [self clearInlineAutocompletionState];
  self.suppressTextChangeHandling = NO;

  NSString* rawValue = [self rawValueForDisplayValue:display];
  self.previewingSelectionValue = NO;
  self.userTypedRawValue = rawValue;
  self.hasUserEditedInput = YES;
  self.selectedSuggestionIndex = -1;
  self.selectedSuggestionIdentity = @"";
  [self clearTabSwitchConfirmation];
  self.hasNativeSelectionMetadata = NO;
  self.selectionHighlightVisible = NO;
  [self.suggestionShrinkDebounceTimer invalidate];
  self.suggestionShrinkDebounceTimer = nil;
  [self syncSelectedRow];
  [self syncActionButtonsForValue:rawValue];
  [self updateSuggestions:@[]];
  [self dispatchInputChanged:rawValue
        keywordHintActivated:NO
   preventInlineAutocomplete:YES
          selectedSuggestion:nil
                       index:-1];
}

- (void)syncActionButtonsForValue:(NSString*)value {
  NSString* comparable = [self hasActiveScope]
      ? [self displayValueForRawValue:value]
      : (value ?: @"");
  NSString* trimmed = [comparable stringByTrimmingCharactersInSet:
      NSCharacterSet.whitespaceAndNewlineCharacterSet];
  BOOL hasQuery = trimmed.length > 0;
  [self.googleButton setHasQuery:hasQuery];
  [self.chatButton setTabPressed:NO];
  self.chatButton.hidden = hasQuery || [self hasActiveScope];
  self.chatButton.alphaValue = hasQuery ? 0 : 1;
  if (hasQuery) {
    self.tabShortcutArmed = NO;
  }
}

- (void)controlTextDidChange:(NSNotification*)notification {
  if (self.suppressTextChangeHandling) return;
  BOOL hadInlineAutocompletion = self.inlineAutocompletionActive;
  NSString* previousInlineDisplay = self.inlineAutocompletionDisplayValue ?: @"";
  NSString* value = [self currentRawValue];
  BOOL preventInlineAutocomplete = self.preventInlineAutocompleteForNextTextChange;
  self.preventInlineAutocompleteForNextTextChange = NO;
  [self clearInlineAutocompletionState];
  self.previewingSelectionValue = NO;
  self.userTypedRawValue = value;
  self.hasUserEditedInput = YES;
  if (!self.hasNativeSelectionMetadata) {
    self.selectedSuggestionIndex =
        [self defaultSelectedSuggestionIndexForSuggestions:self.suggestions];
  } else {
    self.selectedSuggestionIndex =
        BoundedSuggestionIndex(self.selectedSuggestionIndex, self.suggestions);
  }
  self.selectedSuggestionIdentity =
      self.selectedSuggestionIndex >= 0 &&
              self.selectedSuggestionIndex < (NSInteger)self.suggestions.count
          ? SuggestionStableIdentity(self.suggestions[(NSUInteger)self.selectedSuggestionIndex])
          : @"";
  [self clearTabSwitchConfirmation];
  self.selectionHighlightVisible = self.selectedSuggestionIndex >= 0;
  [self.suggestionShrinkDebounceTimer invalidate];
  self.suggestionShrinkDebounceTimer = nil;
  [self syncSelectedRow];
  [self refreshVisibleSuggestionRows];
  if (hadInlineAutocompletion) {
    [self restoreInlineAutocompletionFromPreviousDisplay:previousInlineDisplay
                                                rawValue:value
                             preventInlineAutocomplete:preventInlineAutocomplete];
  }
  [self syncActionButtonsForValue:value];
  [self dispatchInputChanged:value
        keywordHintActivated:NO
   preventInlineAutocomplete:preventInlineAutocomplete
          selectedSuggestion:nil
                       index:-1];
}

- (BOOL)control:(NSControl*)control
       textView:(NSTextView*)textView
doCommandBySelector:(SEL)commandSelector {
  if (commandSelector == @selector(insertNewline:)) {
    [self submit];
    return YES;
  }
  if (commandSelector == @selector(insertTab:)) {
    NSString* value = [self currentTrimmedDisplayValue];
    if (value.length > 0 && [self confirmSelectedTabSwitchIfAvailable]) {
      return YES;
    }
    if (value.length > 0 && [self acceptInlineAutocompletionIfAvailable]) {
      return YES;
    }
    if ([self activateKeywordHintIfAvailable]) {
      return YES;
    }
    if (value.length > 0) {
      return YES;
    }
    self.tabShortcutArmed = YES;
    [self.chatButton setTabPressed:YES];
    return YES;
  }
  if (commandSelector == @selector(deleteBackward:) ||
      commandSelector == @selector(deleteForward:)) {
    NSEvent* event = NSApp.currentEvent;
    NSEventModifierFlags modifiers = event.modifierFlags &
        NSEventModifierFlagDeviceIndependentFlagsMask;
    if ((event.modifierFlags & NSEventModifierFlagShift) &&
        [self deleteSelectedSuggestionIfAvailable]) {
      return YES;
    }
    if (commandSelector == @selector(deleteBackward:) &&
        (modifiers & NSEventModifierFlagCommand) &&
        [self deleteToBeginningOfLineFromInlineAutocompletionIfNeeded]) {
      return YES;
    }
    if (commandSelector == @selector(deleteBackward:) &&
        !(modifiers & NSEventModifierFlagCommand) &&
        (modifiers & NSEventModifierFlagOption) &&
        [self deleteWordBackwardFromInlineAutocompletionIfNeeded]) {
      return YES;
    }
    if (commandSelector == @selector(deleteBackward:) &&
        [self hasActiveScope] &&
        [self currentTrimmedDisplayValue].length == 0) {
      [self clearScopeAndDispatchPreservingDisplayValue:NO];
      return YES;
    }
    self.preventInlineAutocompleteForNextTextChange = YES;
    return NO;
  }
  if (commandSelector == @selector(deleteToBeginningOfLine:) ||
      commandSelector == @selector(deleteToBeginningOfParagraph:)) {
    if ([self deleteToBeginningOfLineFromInlineAutocompletionIfNeeded]) {
      return YES;
    }
    self.preventInlineAutocompleteForNextTextChange = YES;
    return NO;
  }
  if (commandSelector == @selector(deleteWordBackward:)) {
    if ([self deleteWordBackwardFromInlineAutocompletionIfNeeded]) {
      return YES;
    }
    self.preventInlineAutocompleteForNextTextChange = YES;
    return NO;
  }
  if (commandSelector == @selector(moveDown:)) {
    [self moveSelection:1];
    return YES;
  }
  if (commandSelector == @selector(moveUp:)) {
    [self moveSelection:-1];
    return YES;
  }
  if (commandSelector == @selector(cancelOperation:)) {
    if ([self hasActiveScope]) {
      [self clearScopeAndDispatchPreservingDisplayValue:[self currentTrimmedDisplayValue].length > 0];
      return YES;
    }
    [self dismiss];
    return YES;
  }
  return NO;
}

@end

namespace {

struct ResolvePayload {
  std::string json;
};

void TsfnInvokeJsCallback(napi_env env, napi_value js_callback, void* /*ctx*/,
                          void* data) {
  std::unique_ptr<ResolvePayload> payload(static_cast<ResolvePayload*>(data));
  if (!env || !js_callback) return;
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  napi_value arg;
  if (napi_create_string_utf8(env, payload->json.c_str(),
                              payload->json.size(), &arg) != napi_ok) {
    return;
  }
  napi_call_function(env, undefined, js_callback, 1, &arg, nullptr);
}

bool DispatchResolve(napi_threadsafe_function tsfn, NSString* action,
                     NSString* value,
                     NSDictionary* selectedSuggestion,
                     NSInteger selectedSuggestionIndex) {
  auto* payloadOut = new ResolvePayload{};
  NSString* json = SerializeResponse(action, value, selectedSuggestion,
                                     selectedSuggestionIndex);
  payloadOut->json = std::string([json UTF8String]);
  if (napi_acquire_threadsafe_function(tsfn) != napi_ok) {
    delete payloadOut;
    return false;
  }
  napi_status callStatus =
      napi_call_threadsafe_function(tsfn, payloadOut, napi_tsfn_nonblocking);
  napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  if (callStatus != napi_ok) {
    delete payloadOut;
    return false;
  }
  return true;
}

bool DispatchInput(napi_threadsafe_function tsfn, NSString* promptId,
                   NSString* value,
                   BOOL keywordHintActivated,
                   BOOL preventInlineAutocomplete,
                   NSDictionary* selectedSuggestion,
                   NSInteger selectedSuggestionIndex) {
  auto* payloadOut = new ResolvePayload{};
  NSString* json = SerializeInputEvent(promptId, value, @"input",
                                       keywordHintActivated,
                                       preventInlineAutocomplete,
                                       selectedSuggestion,
                                       selectedSuggestionIndex);
  payloadOut->json = std::string([json UTF8String]);
  if (napi_acquire_threadsafe_function(tsfn) != napi_ok) {
    delete payloadOut;
    return false;
  }
  napi_status callStatus =
      napi_call_threadsafe_function(tsfn, payloadOut, napi_tsfn_nonblocking);
  napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  if (callStatus != napi_ok) {
    delete payloadOut;
    return false;
  }
  return true;
}

bool DispatchSelection(napi_threadsafe_function tsfn,
                       NSString* promptId,
                       NSString* value,
                       NSDictionary* suggestion,
                       NSInteger index) {
  auto* payloadOut = new ResolvePayload{};
  NSString* json = SerializeInputEvent(promptId, value, @"selection", NO, NO,
                                       suggestion, index);
  payloadOut->json = std::string([json UTF8String]);
  if (napi_acquire_threadsafe_function(tsfn) != napi_ok) {
    delete payloadOut;
    return false;
  }
  napi_status callStatus =
      napi_call_threadsafe_function(tsfn, payloadOut, napi_tsfn_nonblocking);
  napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  if (callStatus != napi_ok) {
    delete payloadOut;
    return false;
  }
  return true;
}

bool DispatchDeleteSuggestion(napi_threadsafe_function tsfn,
                              NSString* promptId,
                              NSString* value,
                              NSDictionary* suggestion,
                              NSInteger index) {
  auto* payloadOut = new ResolvePayload{};
  NSString* json = SerializeDeleteSuggestionEvent(promptId, value, suggestion,
                                                  index);
  payloadOut->json = std::string([json UTF8String]);
  if (napi_acquire_threadsafe_function(tsfn) != napi_ok) {
    delete payloadOut;
    return false;
  }
  napi_status callStatus =
      napi_call_threadsafe_function(tsfn, payloadOut, napi_tsfn_nonblocking);
  napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  if (callStatus != napi_ok) {
    delete payloadOut;
    return false;
  }
  return true;
}

bool ShowOverlayImpl(NSString* promptId,
                     NSView* sourceView,
                     NSDictionary* payload,
                     napi_threadsafe_function resolveTsfn,
                     napi_threadsafe_function inputTsfn) {
  if (!promptId || !sourceView || !sourceView.window || !payload) return false;
  BSOmnibarOverlay* existing = OmnibarSessions()[promptId];
  if (existing) [existing dismiss];

  BSOmnibarOverlay* overlay = [[BSOmnibarOverlay alloc]
      initWithPromptId:promptId
            sourceView:sourceView
               payload:payload
               resolve:^(NSString* action,
                         NSString* value,
                         NSDictionary* selectedSuggestion,
                         NSInteger selectedSuggestionIndex) {
                 DispatchResolve(resolveTsfn, action, value, selectedSuggestion,
                                 selectedSuggestionIndex);
                 napi_release_threadsafe_function(resolveTsfn, napi_tsfn_release);
                 napi_release_threadsafe_function(inputTsfn, napi_tsfn_release);
               }
          inputChanged:^(NSString* value,
                         BOOL keywordHintActivated,
                         BOOL preventInlineAutocomplete,
                         NSDictionary* selectedSuggestion,
                         NSInteger selectedSuggestionIndex) {
                 DispatchInput(inputTsfn, promptId, value,
                               keywordHintActivated,
                               preventInlineAutocomplete,
                               selectedSuggestion,
                               selectedSuggestionIndex);
               }
       selectionChanged:^(NSDictionary* selectedSuggestion,
                          NSInteger selectedSuggestionIndex,
                          NSString* value) {
                 DispatchSelection(inputTsfn, promptId, value,
                                   selectedSuggestion,
                                   selectedSuggestionIndex);
               }
       deleteSuggestion:^(NSDictionary* suggestion, NSInteger index, NSString* value) {
                 DispatchDeleteSuggestion(inputTsfn, promptId, value,
                                          suggestion, index);
               }];
  if (!overlay) return false;

  OmnibarSessions()[promptId] = overlay;
  [overlay show];
  return true;
}

bool HideOverlayImpl(NSString* promptId) {
  BSOmnibarOverlay* overlay = OmnibarSessions()[promptId];
  if (!overlay) return false;
  [overlay dismiss];
  return true;
}

bool UpdateOverlayImpl(NSString* promptId, NSDictionary* payload) {
  BSOmnibarOverlay* overlay = OmnibarSessions()[promptId];
  if (!overlay) return false;
  [overlay updateScopeFromPayload:payload[@"scope"]];
  NSArray* suggestions = [payload[@"suggestions"] isKindOfClass:[NSArray class]]
      ? payload[@"suggestions"]
      : @[];
  NSDictionary* selection = [payload[@"selection"] isKindOfClass:[NSDictionary class]]
      ? payload[@"selection"]
      : nil;
  NSNumber* defaultIndex =
      [payload[@"defaultIndex"] respondsToSelector:@selector(integerValue)]
          ? payload[@"defaultIndex"]
          : nil;
  BOOL defaultMatchChanged = YES;
  if ([payload[@"defaultMatchChanged"] isKindOfClass:[NSNumber class]]) {
    defaultMatchChanged = [payload[@"defaultMatchChanged"] boolValue];
  }
  [overlay updateSuggestions:suggestions
                   selection:selection
                defaultIndex:defaultIndex
         defaultMatchChanged:defaultMatchChanged];
  return true;
}

napi_value ShowOmnibarOverlay(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value args[5];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 5) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  napi_value resourceName;
  napi_create_string_utf8(env, "OmnibarOverlayResolve", NAPI_AUTO_LENGTH,
                          &resourceName);
  napi_threadsafe_function resolveTsfn = nullptr;
  if (napi_create_threadsafe_function(env, args[3], nullptr, resourceName, 0, 1,
                                      nullptr, nullptr, nullptr,
                                      &TsfnInvokeJsCallback, &resolveTsfn) != napi_ok) {
    return CreateBoolean(env, false);
  }
  napi_unref_threadsafe_function(env, resolveTsfn);

  napi_value inputResourceName;
  napi_create_string_utf8(env, "OmnibarOverlayInput", NAPI_AUTO_LENGTH,
                          &inputResourceName);
  napi_threadsafe_function inputTsfn = nullptr;
  if (napi_create_threadsafe_function(env, args[4], nullptr, inputResourceName,
                                      0, 1, nullptr, nullptr, nullptr,
                                      &TsfnInvokeJsCallback, &inputTsfn) !=
      napi_ok) {
    napi_release_threadsafe_function(resolveTsfn, napi_tsfn_release);
    return CreateBoolean(env, false);
  }
  napi_unref_threadsafe_function(env, inputTsfn);

  __block bool ok = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      ok = ShowOverlayImpl(promptId, sourceView, payload, resolveTsfn, inputTsfn);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        ok = ShowOverlayImpl(promptId, sourceView, payload, resolveTsfn, inputTsfn);
      }
    });
  }

  if (!ok) {
    napi_release_threadsafe_function(resolveTsfn, napi_tsfn_release);
    napi_release_threadsafe_function(inputTsfn, napi_tsfn_release);
  }

  return CreateBoolean(env, ok);
}

napi_value UpdateOmnibarOverlay(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 2) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSString* payloadJson = GetStringArgument(env, args[1]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = UpdateOverlayImpl(promptId, payload);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = UpdateOverlayImpl(promptId, payload);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value HideOmnibarOverlay(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = HideOverlayImpl(promptId);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = HideOverlayImpl(promptId);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
      {"showOmnibarOverlay", nullptr, ShowOmnibarOverlay, nullptr,
       nullptr, nullptr, napi_default, nullptr},
      {"updateOmnibarOverlay", nullptr, UpdateOmnibarOverlay, nullptr,
       nullptr, nullptr, napi_default, nullptr},
      {"hideOmnibarOverlay", nullptr, HideOmnibarOverlay, nullptr,
       nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports,
                         sizeof(properties) / sizeof(properties[0]),
                         properties);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
