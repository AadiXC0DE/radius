#ifndef RADIUS_NATIVE_OMNIBAR_INLINE_STICKINESS_H_
#define RADIUS_NATIVE_OMNIBAR_INLINE_STICKINESS_H_

#import <Foundation/Foundation.h>

// Chrome preserves an existing inline completion when an intermediate result
// batch did not change the default match and the completion still extends the
// user's literal input.
static inline BOOL BSShouldPreserveInlineAutocompletion(
  BOOL lastDefaultMatchChanged,
  BOOL inlineActive,
  NSString* typedDisplay,
  NSString* inlineDisplay) {
  if (lastDefaultMatchChanged || !inlineActive) return NO;
  if (typedDisplay == nil || inlineDisplay == nil || typedDisplay.length == 0)
    return NO;
  if (inlineDisplay.length <= typedDisplay.length) return NO;
  return [inlineDisplay hasPrefix:typedDisplay];
}

// Scope metadata is repeated on every result batch. Reapplying an unchanged
// scope rewrites the field editor and destroys an otherwise valid completion,
// so only real scope transitions should relayout the input.
static inline BOOL BSOmnibarScopeStateMatches(
  NSString* currentKeyword,
  NSString* currentLabel,
  NSString* currentPlaceholder,
  NSString* nextKeyword,
  NSString* nextLabel,
  NSString* nextPlaceholder) {
  return [(currentKeyword ?: @"") isEqualToString:(nextKeyword ?: @"")] &&
         [(currentLabel ?: @"") isEqualToString:(nextLabel ?: @"")] &&
         [(currentPlaceholder ?: @"") isEqualToString:(nextPlaceholder ?: @"")];
}

#endif // RADIUS_NATIVE_OMNIBAR_INLINE_STICKINESS_H_
