// Synchronous import acknowledgements use the same Settings components and
// existing NUX window. Closing the host or pressing Escape always cancels.
- (NSInteger)showNuxConfirmation:(NSDictionary*)data {
  if (!NSThread.isMainThread || !self.panel.isVisible || NSApp.modalWindow || self.nuxConfirmationOverlay) return -1;
  NSWindow* window=self.panel;
  NSView* parent=self.currentSceneContainer ?: window.contentView;
  NSResponder* previous=window.firstResponder;
  ModalScrimView* overlay=[[ModalScrimView alloc] initWithFrame:parent.bounds];
  overlay.autoresizingMask=NSViewWidthSizable|NSViewHeightSizable;
  overlay.wantsLayer=YES;overlay.layer.backgroundColor=RadiusOnboardingScrimColor().CGColor;
  self.nuxConfirmationOverlay=overlay; [parent addSubview:overlay];
  CGFloat width=MIN(520,NSWidth(parent.bounds)-48),height=MIN(280,NSHeight(parent.bounds)-48);
  RadiusSettingsGroupView* modal=RadiusSettingsGroup(NSMakeRect((NSWidth(parent.bounds)-width)/2,(NSHeight(parent.bounds)-height)/2,width,height),YES);
  modal.autoresizingMask=NSViewMinXMargin|NSViewMaxXMargin|NSViewMinYMargin|NSViewMaxYMargin;
  [overlay addSubview:modal];
  NSString* title=NativeString(data[@"title"],@""); if(!title.length)title=@"Import complete";
  NSTextField* heading=RadiusOnboardingLabel(title,NSMakeRect(24,24,width-48,32),YES);
  heading.font=[NSFont systemFontOfSize:17 weight:NSFontWeightSemibold]; [modal addSubview:heading];
  NSString* detail=NativeString(data[@"detail"],@""); if(detail.length>6000)detail=[detail substringToIndex:6000];
  NSScrollView* scroll=[[NSScrollView alloc] initWithFrame:NSMakeRect(24,70,width-48,height-154)];
  scroll.drawsBackground=NO;scroll.hasVerticalScroller=YES;scroll.borderType=NSNoBorder;
  NSTextField* label=RadiusOnboardingLabel(detail,NSMakeRect(0,0,width-64,1),NO);
  NSSize fitting=[label.cell cellSizeForBounds:NSMakeRect(0,0,width-64,CGFLOAT_MAX)];
  label.frame=NSMakeRect(0,0,width-64,MAX(NSHeight(scroll.bounds),fitting.height));
  scroll.documentView=label;[modal addSubview:scroll];
  NSString* primary=NativeString(data[@"primaryLabel"],@"");if(!primary.length)primary=@"Continue";
  RadiusSettingsActionButton* accept=RadiusOnboardingAction(primary,self,@selector(chooseNuxConfirmation:),YES);accept.tag=0;
  CGFloat primaryWidth=MIN(width-48,MAX(112,accept.preferredActionWidth));
  accept.frame=NSMakeRect(width-24-primaryWidth,height-62,primaryWidth,38);[modal addSubview:accept];self.nuxConfirmationPrimaryButton=accept;
  NSString* secondary=NativeString(data[@"secondaryLabel"],@"");
  if(secondary.length){
    RadiusSettingsActionButton* other=RadiusOnboardingAction(secondary,self,@selector(chooseNuxConfirmation:),NO);other.tag=1;
    CGFloat available=MAX(60,NSMinX(accept.frame)-36),otherWidth=MIN(available,MAX(100,other.preferredActionWidth));
    other.frame=NSMakeRect(NSMinX(accept.frame)-12-otherWidth,height-62,otherWidth,38);[modal addSubview:other];self.nuxConfirmationSecondaryButton=other;
    other.nextKeyView=accept;accept.nextKeyView=other;
  }else accept.nextKeyView=accept;
  [window makeFirstResponder:accept];
  id closeObserver=[NSNotificationCenter.defaultCenter addObserverForName:NSWindowWillCloseNotification object:window queue:nil usingBlock:^(NSNotification* note){[NSApp stopModalWithCode:NSModalResponseCancel];}];
  NSInteger response=[NSApp runModalForWindow:window];
  [NSNotificationCenter.defaultCenter removeObserver:closeObserver];
  [overlay removeFromSuperview];self.nuxConfirmationOverlay=nil;self.nuxConfirmationPrimaryButton=nil;self.nuxConfirmationSecondaryButton=nil;
  if(window.visible && [previous isKindOfClass:NSView.class] && ((NSView*)previous).window==window)[window makeFirstResponder:previous];
  return response==1000?0:(response==1001?1:-1);
}
- (void)chooseNuxConfirmation:(NSButton*)sender {
  if(!self.nuxConfirmationOverlay || ![sender isDescendantOf:self.nuxConfirmationOverlay])return;
  [NSApp stopModalWithCode:1000+sender.tag];
}
