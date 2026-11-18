// Render-only compatibility for old import-result snapshots and replay.
- (void)renderSettingsImportResultScene {
  // Keep the original result in configuration; no fake completion, result
  // acknowledgement, or recursive update event is emitted by rendering.
  if(![self.phase isEqual:@"appearance"] || self.currentSceneContainer.superview != self.sceneView)
    [self renderSettingsAppearanceScene];
}
- (void)chooseNuxImportResult:(NSButton*)sender {
  if(![self.phase isEqual:@"import-result"]||!sender.enabled)return;
  NSString* resultId=NativeString(self.configuration[@"importResult"][@"id"],@"");
  if(!resultId.length||![@[@"continue",@"choose-source"] containsObject:sender.identifier])return;
  sender.enabled=NO;
  EmitNuxActionPayload(@{@"type":@"import-result",@"resultId":resultId,@"decision":sender.identifier});
}
