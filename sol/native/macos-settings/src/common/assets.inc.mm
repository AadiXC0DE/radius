static NSColor* HexColor(unsigned int hex);

static NSString* AgentLogoSvg(NSString* agentId) {
  if ([agentId isEqualToString:@"pi"]) {
    return @"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 25\" fill=\"none\"><path d=\"M9.7627 0.366211C14.9523 0.366211 19.1592 4.5731 19.1592 9.7627C19.1592 14.9523 14.9523 19.1592 9.7627 19.1592C4.5731 19.1592 0.366211 14.9523 0.366211 9.7627C0.36622 4.5731 4.5731 0.36622 9.7627 0.366211Z\" fill=\"black\" stroke=\"black\" stroke-width=\"0.732203\"/><path d=\"M9.56836 12.0935C8.93629 10.5392 10.4882 8.99103 12.041 9.62674L20.5361 13.1062C22.0298 13.718 22.1231 15.7977 20.6904 16.5408L18.2998 17.7801C18.0127 17.9289 17.7795 18.1641 17.6318 18.4519L16.4609 20.7332C15.7214 22.1746 13.6308 22.0825 13.0205 20.5818L9.56836 12.0935Z\" fill=\"white\" stroke=\"black\" stroke-width=\"0.732203\"/></svg>";
  }
  if ([agentId isEqualToString:@"inspector"]) {
    return @"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 25\" fill=\"none\"><path d=\"M9.7627 0.366211C14.9523 0.366211 19.1592 4.5731 19.1592 9.7627C19.1592 14.9523 14.9523 19.1592 9.7627 19.1592C4.5731 19.1592 0.366211 14.9523 0.366211 9.7627C0.36622 4.5731 4.5731 0.36622 9.7627 0.366211Z\" fill=\"black\" stroke=\"black\" stroke-width=\"0.732203\"/><path d=\"M9.56836 12.0935C8.93629 10.5392 10.4882 8.99103 12.041 9.62674L20.5361 13.1062C22.0298 13.718 22.1231 15.7977 20.6904 16.5408L18.2998 17.7801C18.0127 17.9289 17.7795 18.1641 17.6318 18.4519L16.4609 20.7332C15.7214 22.1746 13.6308 22.0825 13.0205 20.5818L9.56836 12.0935Z\" fill=\"white\" stroke=\"black\" stroke-width=\"0.732203\"/></svg>";
  }
  if ([agentId isEqualToString:@"cursor"]) {
    return @"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#111111\" fill-rule=\"evenodd\" d=\"M22.106 5.68L12.5.135a.998.998 0 00-.998 0L1.893 5.68a.84.84 0 00-.419.726v11.186c0 .3.16.577.42.727l9.607 5.547a.999.999 0 00.998 0l9.608-5.547a.84.84 0 00.42-.727V6.407a.84.84 0 00-.42-.726zm-.603 1.176L12.228 22.92c-.063.108-.228.064-.228-.061V12.34a.59.59 0 00-.295-.51l-9.11-5.26c-.107-.062-.063-.228.062-.228h18.55c.264 0 .428.286.296.514z\"/></svg>";
  }
  if ([agentId isEqualToString:@"codex"]) {
    return @"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#111111\" fill-rule=\"evenodd\" d=\"M21.55 10.004a5.416 5.416 0 00-.478-4.501c-1.217-2.09-3.662-3.166-6.05-2.66A5.59 5.59 0 0010.831 1C8.39.995 6.224 2.546 5.473 4.838A5.553 5.553 0 001.76 7.496a5.487 5.487 0 00.691 6.5 5.416 5.416 0 00.477 4.502c1.217 2.09 3.662 3.165 6.05 2.66A5.586 5.586 0 0013.168 23c2.443.006 4.61-1.546 5.361-3.84a5.553 5.553 0 003.715-2.66 5.488 5.488 0 00-.693-6.497v.001zm-8.381 11.558a4.199 4.199 0 01-2.675-.954c.034-.018.093-.05.132-.074l4.44-2.53a.71.71 0 00.364-.623v-6.176l1.877 1.069c.02.01.033.029.036.05v5.115c-.003 2.274-1.87 4.118-4.174 4.123zM4.192 17.78a4.059 4.059 0 01-.498-2.763c.032.02.09.055.131.078l4.44 2.53c.225.13.504.13.73 0l5.42-3.088v2.138a.068.068 0 01-.027.057L9.9 19.288c-1.999 1.136-4.552.46-5.707-1.51h-.001zM3.023 8.216A4.15 4.15 0 015.198 6.41l-.002.151v5.06a.711.711 0 00.364.624l5.42 3.087-1.876 1.07a.067.067 0 01-.063.005l-4.489-2.559c-1.995-1.14-2.679-3.658-1.53-5.63h.001zm15.417 3.54l-5.42-3.088L14.896 7.6a.067.067 0 01.063-.006l4.489 2.557c1.998 1.14 2.683 3.662 1.529 5.633a4.163 4.163 0 01-2.174 1.807V12.38a.71.71 0 00-.363-.623zm1.867-2.773a6.04 6.04 0 00-.132-.078l-4.44-2.53a.731.731 0 00-.729 0l-5.42 3.088V7.325a.068.068 0 01.027-.057L14.1 4.713c2-1.137 4.555-.46 5.707 1.513.487.833.664 1.809.499 2.757h.001zm-11.741 3.81l-1.877-1.068a.065.065 0 01-.036-.051V6.559c.001-2.277 1.873-4.122 4.181-4.12.976 0 1.92.338 2.671.954-.034.018-.092.05-.131.073l-4.44 2.53a.71.71 0 00-.365.623l-.003 6.173v.002zm1.02-2.168L12 9.25l2.414 1.375v2.75L12 14.75l-2.415-1.375v-2.75z\"/></svg>";
  }
  if ([agentId isEqualToString:@"github-copilot"]) {
    return @"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#111111\" fill-rule=\"evenodd\" d=\"M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.1.79-.25.79-.56v-2.14c-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.75 2.69 1.25 3.35.95.1-.74.4-1.25.73-1.54-2.55-.29-5.23-1.27-5.23-5.66 0-1.25.45-2.27 1.18-3.07-.12-.29-.51-1.46.11-3.03 0 0 .96-.31 3.15 1.17A10.9 10.9 0 0112 6.18c.97 0 1.94.13 2.85.39 2.18-1.48 3.14-1.17 3.14-1.17.63 1.57.24 2.74.12 3.03.74.8 1.18 1.82 1.18 3.07 0 4.4-2.69 5.36-5.25 5.65.41.36.78 1.06.78 2.13v3.07c0 .31.21.67.8.56A11.51 11.51 0 0023.5 12C23.5 5.65 18.35.5 12 .5z\"/></svg>";
  }
  return @"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#CC785C\" fill-rule=\"evenodd\" d=\"M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z\"/></svg>";
}

static NSColor* AgentLogoPlateColor(NSString* agentId) {
  return NSColor.whiteColor;
}

static NSImage* AgentLogoImage(NSString* agentId) {
  NSString* svg = AgentLogoSvg(agentId);
  NSData* data = [svg dataUsingEncoding:NSUTF8StringEncoding];
  return [[NSImage alloc] initWithData:data];
}

static NSRect AgentLogoFrame(NSString* agentId) {
  if ([agentId isEqualToString:@"inspector"]) {
    return NSMakeRect(6.0, 5.0, 18.0, 18.0);
  }

  return NSMakeRect(6.0, 6.0, 16.0, 16.0);
}

static NSString* AccountHeroAssetPath(NSString* fileName) {
  NSArray<NSString*>* roots = @[
    [[[NSFileManager defaultManager] currentDirectoryPath] stringByAppendingPathComponent:@"assets/settings/account-card"],
    [[NSBundle.mainBundle resourcePath] stringByAppendingPathComponent:@"assets/settings/account-card"],
  ];

  for (NSString* root in roots) {
    NSString* path = [root stringByAppendingPathComponent:fileName];
    if ([[NSFileManager defaultManager] fileExistsAtPath:path]) return path;
  }

  return nil;
}

static NSString* SettingsAssetPath(NSString* relativePath) {
  NSArray<NSString*>* roots = @[
    [[[NSFileManager defaultManager] currentDirectoryPath] stringByAppendingPathComponent:@"assets"],
    [[NSBundle.mainBundle resourcePath] stringByAppendingPathComponent:@"assets"],
  ];

  for (NSString* root in roots) {
    NSString* path = [root stringByAppendingPathComponent:relativePath];
    if ([[NSFileManager defaultManager] fileExistsAtPath:path]) return path;
  }

  return nil;
}

static NSImage* AccountHeroAssetImage(NSString* fileName) {
  NSString* path = AccountHeroAssetPath(fileName);
  return path ? [[NSImage alloc] initWithContentsOfFile:path] : nil;
}

static NSImage* SettingsAssetImage(NSString* relativePath) {
  NSString* path = SettingsAssetPath(relativePath);
  return path ? [[NSImage alloc] initWithContentsOfFile:path] : nil;
}
