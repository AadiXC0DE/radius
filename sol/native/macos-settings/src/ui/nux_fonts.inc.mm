static NSFont* SolNuxAteliaFont(CGFloat size, NSFontWeight weight) {
  NSArray<NSString*>* preferredNames = @[ @"Atelia", @"Atelia Display", @"Atelia Text" ];
  for (NSString* name in preferredNames) {
    NSFont* font = [NSFont fontWithName:name size:size];
    if (font) return font;
  }
  return [NSFont systemFontOfSize:size weight:weight];
}

static NSFont* SolNuxDisplayFont(CGFloat size, NSFontWeight weight) {
  return SolNuxAteliaFont(size, weight);
}

static NSString* SolNuxDisplayText(NSString* string) {
  return [(string ?: @"") uppercaseString];
}

static NSFont* SolNuxScreenTitleFont(BOOL useNuxTitleFont, CGFloat size, NSFontWeight weight) {
  if (useNuxTitleFont) return SolNuxDisplayFont(size, weight);
  return [NSFont systemFontOfSize:size weight:weight];
}

static NSString* SolNuxScreenTitleText(BOOL useNuxTitleFont, NSString* string) {
  if (useNuxTitleFont) return SolNuxDisplayText(string);
  return string ?: @"";
}
