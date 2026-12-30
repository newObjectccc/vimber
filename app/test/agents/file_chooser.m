// Answers the file choosers of file_chooser.py without showing them. openPanel
// stays real, because that is the call macOS refuses after an update.
#import <AppKit/AppKit.h>
#import <objc/runtime.h>

static void replace(SEL name, id block) {
  method_setImplementation(class_getInstanceMethod(NSOpenPanel.class, name), imp_implementationWithBlock(block));
}

__attribute__((constructor)) static void answer(void) {
  unsetenv("DYLD_INSERT_LIBRARIES"); // tmux and its agents must not load this
  NSMutableArray<NSString *> *answers = [[@(getenv("VC_CHOOSER_ANSWERS")) componentsSeparatedByString:@"\n"] mutableCopy];
  __block NSString *path;
  replace(@selector(runModal), ^NSModalResponse(NSOpenPanel *panel) {
    path = answers.firstObject ?: @"";
    if (answers.count) [answers removeObjectAtIndex:0];
    return path.length ? NSModalResponseOK : NSModalResponseCancel;
  });
  replace(@selector(URL), ^NSURL *(NSOpenPanel *panel) { return [NSURL fileURLWithPath:path]; });
}
