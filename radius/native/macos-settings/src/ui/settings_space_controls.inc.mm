#import "space_emoji_catalog.inc.mm"
static void RadiusDrawSpaceIcon(NSString* icon, NSRect rect, NSColor* color) {
  if (!icon.length) {
    [(color ?: NSColor.secondaryLabelColor) setFill];
    CGFloat diameter = rect.size.height * 0.32;
    [[NSBezierPath bezierPathWithOvalInRect:NSMakeRect(NSMidX(rect)-diameter/2, NSMidY(rect)-diameter/2, diameter, diameter)] fill];
    return;
  }
  if([icon hasPrefix:@"symbol:"]){NSImage* image=RadiusSettingsControlImage([NSImage imageWithSystemSymbolName:[icon substringFromIndex:7] accessibilityDescription:nil],color?:NSColor.labelColor);[image drawInRect:NSInsetRect(rect,2,2) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 respectFlipped:YES hints:nil];}
  else{NSDictionary* attributes=@{NSFontAttributeName:[NSFont systemFontOfSize:rect.size.height*0.80]};NSSize size=[icon sizeWithAttributes:attributes];[icon drawAtPoint:NSMakePoint(NSMidX(rect)-size.width/2,NSMidY(rect)-size.height/2) withAttributes:attributes];}
}
@interface RadiusSettingsSpaceIconButton : RadiusSettingsActionButton
@property(nonatomic,copy) NSString* spaceIcon;
@property(nonatomic,strong) NSColor* color;
@end
@implementation RadiusSettingsSpaceIconButton
- (void)drawRect:(NSRect)dirtyRect {
  NSRect r=NSInsetRect(self.bounds,1,1);[[(self.color?:NSColor.controlColor) colorWithAlphaComponent:0.16]setFill];NSBezierPath* path=[NSBezierPath bezierPathWithRoundedRect:r xRadius:MIN(14,r.size.width/4) yRadius:MIN(14,r.size.width/4)];[path fill];
  [[NSColor.labelColor colorWithAlphaComponent:0.10]setStroke];path.lineWidth=0.5;[path stroke];
  RadiusDrawSpaceIcon(self.spaceIcon?:@"",NSInsetRect(r,r.size.width*0.20,r.size.height*0.20),self.color);
}
@end
// NSCollectionView owns viewport realization and item reuse. No offscreen
// emoji buttons or tracking areas are created by the picker.
static NSUserInterfaceItemIdentifier RadiusSpaceIconItemIdentifier=@"space-icon";
@interface RadiusSettingsSpaceIconItem : NSCollectionViewItem
@end
@implementation RadiusSettingsSpaceIconItem
- (void)loadView {
  RadiusSettingsActionButton* button=[RadiusSettingsActionButton buttonWithTitle:@"" target:nil action:nil];
  button.plain=YES;button.frame=NSMakeRect(0,0,36,32);self.view=button;
}
- (void)setSelected:(BOOL)selected {
  [super setSelected:selected];[(NSButton*)self.view setHighlighted:selected];self.view.needsDisplay=YES;
}
@end
@interface RadiusSettingsSpaceIconCollectionView : NSCollectionView
@end
@implementation RadiusSettingsSpaceIconCollectionView
- (void)keyDown:(NSEvent*)event {
  if (event.keyCode==36 || event.keyCode==76 || event.keyCode==49) {
    NSIndexPath* path=self.selectionIndexPaths.anyObject;
    if (path) {
      [self scrollToItemsAtIndexPaths:[NSSet setWithObject:path] scrollPosition:NSCollectionViewScrollPositionNearestHorizontalEdge|NSCollectionViewScrollPositionNearestVerticalEdge];
      [self layoutSubtreeIfNeeded];
      [(NSButton*)[self itemAtIndexPath:path].view performClick:nil];
    }
    return;
  }
  [super keyDown:event];
}
@end
@interface RadiusSettingsSpaceIconPicker : FlippedView <NSTextFieldDelegate, NSCollectionViewDataSource>
@property(nonatomic,strong) RadiusSettingsMenuSearchField* search;
@property(nonatomic,strong) NSScrollView* scroll;
@property(nonatomic,strong) RadiusSettingsSpaceIconCollectionView* collection;
@property(nonatomic,copy) NSArray<NSArray<NSString*>*>* entries;
@property(nonatomic,strong) NSTextField* emptyLabel;
@property(nonatomic,strong) RadiusSettingsSegmentedControl* tabs;
@property(nonatomic,copy) void (^onChoose)(NSString* icon);
@property(nonatomic) NSInteger category;
@property(nonatomic,copy) NSString* selectedIcon;
- (void)rebuildGrid;
@end
@implementation RadiusSettingsSpaceIconPicker
- (instancetype)initWithFrame:(NSRect)frame {
  self=[super initWithFrame:NSMakeRect(0,0,320,382)];if(!self)return nil;
  self.search=[[RadiusSettingsMenuSearchField alloc]initWithFrame:NSMakeRect(12,12,296,26)];self.search.delegate=self;self.search.accessibilityLabel=@"Search Space icons";[self addSubview:self.search];
  self.scroll=[[RadiusSettingsOverlayScrollView alloc]initWithFrame:NSMakeRect(8,46,304,256)];self.scroll.drawsBackground=NO;self.scroll.hasVerticalScroller=YES;self.scroll.autohidesScrollers=YES;[self addSubview:self.scroll];
  NSCollectionViewFlowLayout* layout=[NSCollectionViewFlowLayout new];
  layout.itemSize=NSMakeSize(36,32);layout.minimumInteritemSpacing=2;layout.minimumLineSpacing=2;layout.sectionInset=NSEdgeInsetsMake(0,0,0,2);
  self.collection=[[RadiusSettingsSpaceIconCollectionView alloc]initWithFrame:NSMakeRect(0,0,304,256)];
  self.collection.wantsLayer=YES;
  self.collection.collectionViewLayout=layout;self.collection.dataSource=self;self.collection.selectable=YES;
  self.collection.allowsMultipleSelection=NO;self.collection.backgroundColors=@[NSColor.clearColor];
  self.collection.autoresizingMask=NSViewWidthSizable;
  [self.collection registerClass:RadiusSettingsSpaceIconItem.class forItemWithIdentifier:RadiusSpaceIconItemIdentifier];
  self.scroll.documentView=self.collection;
  self.emptyLabel=[NSTextField labelWithString:@"No matching icons"];self.emptyLabel.frame=NSMakeRect(20,62,270,20);self.emptyLabel.textColor=NSColor.secondaryLabelColor;self.emptyLabel.hidden=YES;[self addSubview:self.emptyLabel];
  NSArray* symbols=@[@"face.smiling",@"leaf",@"fork.knife",@"sportscourt",@"airplane",@"lightbulb",@"heart",@"flag"];
  NSArray* labels=@[@"Smileys & People",@"Animals & Nature",@"Food & Drink",@"Activity",@"Travel & Places",@"Objects",@"Symbols",@"Flags"];
  for(NSInteger i=0;i<8;i++){RadiusSettingsActionButton* b=[RadiusSettingsActionButton buttonWithTitle:@"" target:self action:@selector(selectCategory:)];b.tag=i+1;b.plain=YES;b.image=[NSImage imageWithSystemSymbolName:symbols[i] accessibilityDescription:nil];b.frame=NSMakeRect(12+i*37,308,34,26);b.accessibilityLabel=labels[i];[self addSubview:b];}
  self.tabs=[[RadiusSettingsSegmentedControl alloc]initWithFrame:NSMakeRect(76,344,168,28)];self.tabs.segmentCount=2;[self.tabs setLabel:@"Emoji" forSegment:0];[self.tabs setLabel:@"Icon" forSegment:1];self.tabs.selectedSegment=0;self.tabs.target=self;self.tabs.action=@selector(selectTab:);self.tabs.accessibilityLabel=@"Icon type";[self addSubview:self.tabs];[self rebuildGrid];return self;
}
- (void)selectCategory:(NSButton*)sender {self.category=sender.tag;self.tabs.selectedSegment=0;[self rebuildGrid];}
- (void)selectTab:(id)sender {self.category=0;[self rebuildGrid];}
- (void)controlTextDidChange:(NSNotification*)note {[self rebuildGrid];}
- (void)choose:(NSButton*)sender {
  self.selectedIcon=sender.identifier;
  NSUInteger selected=[self.entries indexOfObjectPassingTest:^BOOL(NSArray* entry,NSUInteger index,BOOL* stop){return [entry[0] isEqual:self.selectedIcon];}];
  if(selected!=NSNotFound) self.collection.selectionIndexPaths=[NSSet setWithObject:[NSIndexPath indexPathForItem:selected inSection:0]];
  for(NSCollectionViewItem* item in self.collection.visibleItems) {
    NSButton* button=(NSButton*)item.view;
    button.state=[button.identifier isEqual:self.selectedIcon] ? NSControlStateValueOn : NSControlStateValueOff;
    button.needsDisplay=YES;
  }
  if(self.onChoose)self.onChoose(self.selectedIcon);
}
- (void)rebuildGrid {
  for (NSView* view in self.subviews) if ([view isKindOfClass:RadiusSettingsActionButton.class] && view.tag>=1 && view.tag<=8) {
    NSButton* category=(NSButton*)view;category.state=self.tabs.selectedSegment==0 && self.category==category.tag ? NSControlStateValueOn : NSControlStateValueOff;category.needsDisplay=YES;
  }
  NSMutableArray* entries=[NSMutableArray array];NSString* query=self.search.stringValue;
  if(self.tabs.selectedSegment==0){
    for(NSArray* row in RadiusSpaceEmojiCatalog())if((query.length||self.category==0||[row[2]integerValue]==self.category)&&(!query.length||[row[1]localizedStandardContainsString:query]||[row[0]isEqual:query]))[entries addObject:row];
    // Pasted composed emoji/flags remain usable even on a newer OS catalogue.
    if(query.length&&[query rangeOfComposedCharacterSequenceAtIndex:0].length==query.length&&![query containsString:@" "])[entries insertObject:@[query,query] atIndex:0];
  }else{
    NSArray* symbols=@[@"leaf",@"house",@"briefcase",@"flask",@"bag",@"airplane",@"books.vertical",@"paintpalette",@"headphones",@"lightbulb",@"paperplane",@"safari",@"cup.and.saucer",@"target",@"cart",@"gift",@"star",@"heart",@"moon",@"sun.max",@"globe",@"folder",@"terminal",@"curlybraces",@"hammer",@"wrench",@"camera",@"music.note",@"gamecontroller",@"figure.walk",@"mountain.2",@"pawprint",@"sparkles",@"bolt",@"cloud",@"drop",@"flame",@"snowflake",@"graduationcap",@"pencil",@"calendar",@"clock",@"bookmark",@"flag",@"paperclip",@"link",@"lock",@"key",@"network",@"cpu",@"server.rack",@"externaldrive",@"desktopcomputer",@"iphone",@"display",@"square.stack.3d.up"];
    for(NSString* symbol in symbols)if(!query.length||[symbol localizedStandardContainsString:query])[entries addObject:@[[@"symbol:" stringByAppendingString:symbol],symbol]];
  }
  self.entries=entries;
  self.emptyLabel.hidden=entries.count!=0;
  // Keep the document and scroll view alive; reload only the filtered model.
  self.collection.selectionIndexPaths=[NSSet set];
  [self.scroll.contentView scrollToPoint:NSZeroPoint];
  [self.collection reloadData];
  [self.collection layoutSubtreeIfNeeded];
  [self.scroll reflectScrolledClipView:self.scroll.contentView];
  NSUInteger selected=[entries indexOfObjectPassingTest:^BOOL(NSArray* entry,NSUInteger index,BOOL* stop){return [entry[0] isEqual:self.selectedIcon];}];
  if(entries.count) self.collection.selectionIndexPaths=[NSSet setWithObject:[NSIndexPath indexPathForItem:selected==NSNotFound ? 0 : selected inSection:0]];
}
- (NSInteger)collectionView:(NSCollectionView*)collectionView numberOfItemsInSection:(NSInteger)section { return self.entries.count; }
- (NSCollectionViewItem*)collectionView:(NSCollectionView*)collectionView itemForRepresentedObjectAtIndexPath:(NSIndexPath*)indexPath {
  RadiusSettingsSpaceIconItem* item=(id)[collectionView makeItemWithIdentifier:RadiusSpaceIconItemIdentifier forIndexPath:indexPath];
  NSArray<NSString*>* entry=self.entries[indexPath.item];
  RadiusSettingsActionButton* button=(id)item.view;
  // Every mutable field is rebound because a reused cell may switch between
  // a composed emoji and an SF Symbol, or between unrelated search results.
  button.target=self;button.action=@selector(choose:);button.identifier=entry[0];
  button.title=@"";button.image=nil;button.font=[NSFont systemFontOfSize:23];
  button.highlighted=item.selected;button.hovered=NO;
  button.state=[entry[0] isEqual:self.selectedIcon] ? NSControlStateValueOn : NSControlStateValueOff;
  button.accessibilityLabel=entry[1];button.toolTip=entry[1];
  if([entry[0] hasPrefix:@"symbol:"]) button.image=[NSImage imageWithSystemSymbolName:[entry[0] substringFromIndex:7] accessibilityDescription:nil];
  else button.title=entry[0];
  return item;
}
@end

static NSArray<NSString*>* RadiusSpaceShortcutKeys(NSString* shortcut) {
  NSMutableArray* keys = [NSMutableArray array];
  [shortcut enumerateSubstringsInRange:NSMakeRange(0,shortcut.length) options:NSStringEnumerationByComposedCharacterSequences usingBlock:^(NSString* key, NSRange range, NSRange enclosing, BOOL* stop) { [keys addObject:key]; }];
  return keys;
}
static void RadiusDrawSpaceShortcut(NSString* shortcut, CGFloat x, CGFloat y) {
  NSDictionary* attrs = @{NSFontAttributeName:[NSFont systemFontOfSize:11], NSForegroundColorAttributeName:NSColor.secondaryLabelColor};
  for (NSString* key in RadiusSpaceShortcutKeys(shortcut)) {
    NSRect rect = NSMakeRect(x,y,15,17);
    [[NSColor.labelColor colorWithAlphaComponent:0.06] setFill];
    [[NSBezierPath bezierPathWithRoundedRect:rect xRadius:4 yRadius:4] fill];
    NSSize size = [key sizeWithAttributes:attrs];
    [key drawAtPoint:NSMakePoint(NSMidX(rect)-size.width/2,NSMidY(rect)-size.height/2) withAttributes:attrs];
    x += 17;
  }
}
static constexpr CGFloat RadiusSpaceRowHeight = 44;
static constexpr CGFloat RadiusSpaceListInset = 4;
// Select the nearest row center, using the original grab offset rather than
// the moving source view's frame or the pointer's position within that row.
static NSInteger RadiusSpaceDragDestination(NSUInteger count, CGFloat pointerY, CGFloat grabOffset) {
  if (!count) return NSNotFound;
  CGFloat center = pointerY - grabOffset + RadiusSpaceRowHeight / 2;
  return MAX(0, MIN((NSInteger)count-1, (NSInteger)floor((center-RadiusSpaceListInset)/RadiusSpaceRowHeight)));
}
static NSPasteboardType RadiusSpaceDragType=@"com.radius.settings.space";
@interface RadiusSettingsSpaceList : RadiusSettingsGroupView <NSDraggingDestination>
@property(nonatomic,strong) NSArray<NSString*>* spaceIds;
@property(nonatomic,copy) void (^onReorder)(NSArray<NSString*>* ids);
@property(nonatomic) NSInteger insertion;
- (void)previewOrder:(NSArray<NSString*>*)ids;
- (void)resetDrag;
@end
@interface RadiusSettingsSpaceRow : RadiusSettingsDisclosureButton <NSDraggingSource>
@property(nonatomic,copy) NSString* spaceId;
@property(nonatomic,copy) NSString* spaceIcon;
@property(nonatomic,copy) NSString* shortcut;
@property(nonatomic,strong) NSNumber* tabCount;
@property(nonatomic,copy) NSString* importCaption;
@property(nonatomic,strong) NSEvent* spaceMouseDown;
@property(nonatomic) BOOL spaceDragging;
@property(nonatomic) CGFloat spaceGrabOffset;
- (NSDraggingItem*)spaceDraggingItem;
@end
@implementation RadiusSettingsSpaceRow
- (BOOL)mouseDownCanMoveWindow { return NO; }
- (BOOL)acceptsFirstMouse:(NSEvent*)event { return YES; }
- (void)drawRect:(NSRect)dirtyRect {
  if(self.hovered||self.highlighted){[[NSColor.labelColor colorWithAlphaComponent:0.04]setFill];[[NSBezierPath bezierPathWithRoundedRect:self.bounds xRadius:8 yRadius:8]fill];}
  [[NSColor.labelColor colorWithAlphaComponent:0.20]setFill];for(int y=0;y<3;y++)for(int x=0;x<2;x++)[[NSBezierPath bezierPathWithOvalInRect:NSMakeRect(14+x*4,16+y*4,1.5,1.5)]fill];
  RadiusDrawSpaceIcon(self.spaceIcon?:@"",NSMakeRect(31,10,24,24),NSColor.secondaryLabelColor);
  NSMutableParagraphStyle* paragraph = [[NSMutableParagraphStyle alloc] init]; paragraph.lineBreakMode=NSLineBreakByTruncatingTail;
  NSDictionary* attributes=@{NSFontAttributeName:[NSFont systemFontOfSize:13],NSForegroundColorAttributeName:NSColor.labelColor,NSParagraphStyleAttributeName:paragraph};
  CGFloat keyWidth=RadiusSpaceShortcutKeys(self.shortcut).count*17;
  NSString* count=self.tabCount ? self.tabCount.integerValue==0 ? @"No tabs" : [NSString stringWithFormat:@"%ld %@",(long)self.tabCount.integerValue,self.tabCount.integerValue==1?@"tab":@"tabs"] : @"";
  NSDictionary* secondary=@{NSFontAttributeName:[NSFont systemFontOfSize:12],NSForegroundColorAttributeName:NSColor.secondaryLabelColor};
  CGFloat countWidth=[count sizeWithAttributes:secondary].width;
  CGFloat titleWidth=MIN([self.title sizeWithAttributes:attributes].width,MAX(40,self.bounds.size.width-62-46-keyWidth-countWidth-8));
  CGFloat titleY=self.importCaption.length?6:14;
  [self.title drawInRect:NSMakeRect(62,titleY,titleWidth,18) withAttributes:attributes];
  [count drawInRect:NSMakeRect(62+titleWidth+8,titleY,countWidth,18) withAttributes:secondary];
  if(self.importCaption.length){
    NSImage* link=RadiusSettingsControlImage([NSImage imageWithSystemSymbolName:@"link" accessibilityDescription:nil],NSColor.secondaryLabelColor);
    [link drawInRect:NSMakeRect(62,26,10,10) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 respectFlipped:YES hints:nil];
    [self.importCaption drawInRect:NSMakeRect(77,23,self.bounds.size.width-110-keyWidth,15) withAttributes:@{NSFontAttributeName:[NSFont systemFontOfSize:11],NSForegroundColorAttributeName:NSColor.secondaryLabelColor,NSParagraphStyleAttributeName:paragraph}];
  }
  RadiusDrawSpaceShortcut(self.shortcut,self.bounds.size.width-32-keyWidth,14);
  NSImage* chevron=[[NSImage imageWithSystemSymbolName:@"chevron.right" accessibilityDescription:nil]
    imageWithSymbolConfiguration:[NSImageSymbolConfiguration configurationWithPointSize:12 weight:NSFontWeightMedium]];
  chevron=RadiusSettingsControlImage(chevron,(self.hovered||self.highlighted||NSWorkspace.sharedWorkspace.accessibilityDisplayShouldIncreaseContrast) ? NSColor.labelColor : NSColor.secondaryLabelColor);
  [chevron drawInRect:NSMakeRect(self.bounds.size.width-21,(self.bounds.size.height-11)/2,7,11) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 respectFlipped:YES hints:nil];
}
- (NSDragOperation)draggingSession:(NSDraggingSession*)session sourceOperationMaskForDraggingContext:(NSDraggingContext)context {return NSDragOperationMove;}
- (BOOL)ignoreModifierKeysForDraggingSession:(NSDraggingSession*)session {return YES;}
- (void)mouseDown:(NSEvent*)event {
  self.spaceMouseDown=event;self.spaceDragging=NO;self.highlighted=YES;self.needsDisplay=YES;
  self.spaceGrabOffset=[self.superview convertPoint:event.locationInWindow fromView:nil].y-NSMinY(self.frame);
}
- (NSDraggingItem*)spaceDraggingItem {
  NSPasteboardItem* paste=[[NSPasteboardItem alloc]init];[paste setString:self.spaceId forType:RadiusSpaceDragType];
  NSDraggingItem* item=[[NSDraggingItem alloc]initWithPasteboardWriter:paste];
  NSBitmapImageRep* rep=[self bitmapImageRepForCachingDisplayInRect:self.bounds];[self cacheDisplayInRect:self.bounds toBitmapImageRep:rep];
  NSSize size=self.bounds.size;
  rep.size=size;
  NSImage* image=[[NSImage alloc]initWithSize:size];[image addRepresentation:rep];
  item.draggingFrame=self.bounds;
  // A row is not a file icon. The single-image convenience setter gives its
  // component the special icon key, allowing AppKit to shrink it to icon size.
  // A custom component retains the full row geometry, including on Retina.
  item.imageComponentsProvider=^NSArray<NSDraggingImageComponent*>* {
    NSDraggingImageComponent* row=[NSDraggingImageComponent draggingImageComponentWithKey:@"com.radius.settings.space-row"];
    row.contents=image;row.frame=NSMakeRect(0,0,size.width,size.height);
    return @[row];
  };
  return item;
}
- (void)mouseDragged:(NSEvent*)event {
  if (!self.spaceMouseDown || self.spaceDragging) return;
  NSPoint origin=self.spaceMouseDown.locationInWindow;
  if (hypot(event.locationInWindow.x-origin.x,event.locationInWindow.y-origin.y)<4) return;
  self.spaceDragging=YES;self.highlighted=NO;
  NSDraggingItem* item=[self spaceDraggingItem];
  self.alphaValue=0;
  NSDraggingSession* session=[self beginDraggingSessionWithItems:@[item] event:self.spaceMouseDown source:self];
  session.draggingFormation=NSDraggingFormationNone;
  session.animatesToStartingPositionsOnCancelOrFail=YES;
}
- (void)mouseUp:(NSEvent*)event {
  BOOL click=self.spaceMouseDown && !self.spaceDragging && NSPointInRect([self convertPoint:event.locationInWindow fromView:nil],self.bounds);
  self.spaceMouseDown=nil;self.highlighted=NO;self.needsDisplay=YES;
  if (click) [self sendAction:self.action to:self.target];
}
- (void)draggingSession:(NSDraggingSession*)session endedAtPoint:(NSPoint)point operation:(NSDragOperation)operation {
  self.alphaValue=1;self.spaceDragging=NO;self.spaceMouseDown=nil;self.highlighted=NO;
  [(RadiusSettingsSpaceList*)self.superview resetDrag];
}
- (BOOL)moveBy:(NSInteger)offset {
  RadiusSettingsSpaceList* list=(RadiusSettingsSpaceList*)self.superview;NSInteger from=[list.spaceIds indexOfObject:self.spaceId],to=from+offset;
  if(from==NSNotFound||to<0||to>=(NSInteger)list.spaceIds.count)return NO;
  NSMutableArray* ids=[list.spaceIds mutableCopy];[ids exchangeObjectAtIndex:from withObjectAtIndex:to];if(list.onReorder)list.onReorder(ids);return YES;
}
- (NSArray<NSAccessibilityCustomAction*>*)accessibilityCustomActions {
  __weak RadiusSettingsSpaceRow* weakSelf=self;
  return @[[[NSAccessibilityCustomAction alloc]initWithName:@"Move Up" handler:^BOOL(void){return [weakSelf moveBy:-1];}],[[NSAccessibilityCustomAction alloc]initWithName:@"Move Down" handler:^BOOL(void){return [weakSelf moveBy:1];}]];
}
@end
@implementation RadiusSettingsSpaceList
- (instancetype)initWithFrame:(NSRect)frame {self=[super initWithFrame:frame];if(self){self.flippedContent=YES;self.insertion=-1;[self registerForDraggedTypes:@[RadiusSpaceDragType]];}return self;}
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {return [self draggingUpdated:sender];}
- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)sender {
  NSString* identifier=[sender.draggingPasteboard stringForType:RadiusSpaceDragType];
  if (![sender.draggingSource isKindOfClass:RadiusSettingsSpaceRow.class] || [(NSView*)sender.draggingSource superview]!=self || ![self.spaceIds containsObject:identifier]) return NSDragOperationNone;
  NSPoint point=[self convertPoint:sender.draggingLocation fromView:nil];
  NSInteger insertion=RadiusSpaceDragDestination(self.spaceIds.count,point.y,((RadiusSettingsSpaceRow*)sender.draggingSource).spaceGrabOffset);
  if (insertion!=self.insertion) {
    self.insertion=insertion;
    NSInteger from=[self.spaceIds indexOfObject:identifier],to=insertion;
    NSMutableArray* ids=[self.spaceIds mutableCopy];[ids removeObjectAtIndex:from];[ids insertObject:identifier atIndex:to];
    [self previewOrder:ids]; self.needsDisplay=YES;
  }
  [self autoscroll: NSApp.currentEvent];
  return NSDragOperationMove;
}
- (void)previewOrder:(NSArray<NSString*>*)ids {
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration=NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion ? 0 : RadiusInteractionDuration;
    for (NSView* view in self.subviews) if ([view isKindOfClass:RadiusSettingsSpaceRow.class]) {
      NSInteger index=[ids indexOfObject:((RadiusSettingsSpaceRow*)view).spaceId];
      if (index==NSNotFound) continue;
      NSRect frame=view.frame;frame.origin.y=RadiusSpaceListInset+index*RadiusSpaceRowHeight;
      if (context.duration>0) [[view animator] setFrame:frame]; else view.frame=frame;
    }
  } completionHandler:nil];
}
- (void)resetDrag { self.insertion=-1;[self previewOrder:self.spaceIds];self.needsDisplay=YES; }
- (void)draggingExited:(id<NSDraggingInfo>)sender { [self resetDrag]; }
- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
  NSString* identifier=[sender.draggingPasteboard stringForType:RadiusSpaceDragType];
  NSInteger from=[self.spaceIds indexOfObject:identifier];
  if (from==NSNotFound || self.insertion<0 || ![sender.draggingSource isKindOfClass:RadiusSettingsSpaceRow.class] || [(NSView*)sender.draggingSource superview]!=self) return NO;
  NSInteger to=MIN((NSInteger)self.spaceIds.count-1,self.insertion);
  NSMutableArray* ids=[self.spaceIds mutableCopy];[ids removeObjectAtIndex:from];[ids insertObject:identifier atIndex:to];
  BOOL changed=![ids isEqual:self.spaceIds];
  // The model acknowledgement may arrive after AppKit ends the drag. Keep the
  // accepted destination locally so drag cleanup cannot animate back to origin.
  self.spaceIds=ids;
  self.insertion=-1;[self previewOrder:ids];self.needsDisplay=YES;
  if (changed && self.onReorder) self.onReorder(ids);
  return YES;
}
- (void)drawRect:(NSRect)rect {[super drawRect:rect];if(self.insertion>=0){[NSColor.controlAccentColor setFill];NSRectFill(NSMakeRect(8,RadiusSpaceListInset+self.insertion*RadiusSpaceRowHeight-1,self.bounds.size.width-16,2));}}
@end
@interface RadiusSettingsSpaceSubtitle : NSView
@property(nonatomic,copy) NSString* text;
@property(nonatomic,copy) NSString* shortcut;
@end
@implementation RadiusSettingsSpaceSubtitle
- (void)drawRect:(NSRect)dirtyRect {
  NSDictionary* attrs=@{NSFontAttributeName:[NSFont systemFontOfSize:13],NSForegroundColorAttributeName:NSColor.secondaryLabelColor};
  NSString* text=self.shortcut.length?[self.text stringByAppendingString:@" · "]:self.text;
  NSSize size=[text sizeWithAttributes:attrs];CGFloat width=size.width+RadiusSpaceShortcutKeys(self.shortcut).count*17,x=(self.bounds.size.width-width)/2;
  [text drawAtPoint:NSMakePoint(x,5) withAttributes:attrs];
  RadiusDrawSpaceShortcut(self.shortcut,x+size.width,4);
}
@end
