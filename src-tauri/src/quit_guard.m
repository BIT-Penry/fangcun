#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>
#import <objc/runtime.h>

// AppKit's Quit menu and Dock call terminate: directly. The Tauri event loop
// only gets a window-close request for the red close button and Cmd-W.
static bool (*mayQuit)(void);

static NSApplicationTerminateReply shouldTerminate(id delegate, SEL selector, NSApplication *app) {
    (void)delegate;
    (void)selector;
    (void)app;
    return mayQuit() ? NSTerminateNow : NSTerminateCancel;
}

bool fangcun_install_quit_guard(bool (*check)(void)) {
    id<NSApplicationDelegate> delegate = NSApp.delegate;
    SEL selector = @selector(applicationShouldTerminate:);
    if (!delegate || !NSThread.isMainThread) return false;
    // The bundled Tao delegate omits this optional callback. Never replace
    // an existing handler if a future runtime starts implementing it.
    if ([delegate respondsToSelector:selector]) return false;
    struct objc_method_description method =
        protocol_getMethodDescription(@protocol(NSApplicationDelegate), selector, NO, YES);
    if (!method.types) return false;
    mayQuit = check;
    return class_addMethod([delegate class], selector, (IMP)shouldTerminate, method.types);
}

bool fangcun_confirm_close(bool saving, bool quit) {
    if (!NSThread.isMainThread) return false;
    NSAlert *alert = [NSAlert new];
    alert.alertStyle = NSAlertStyleWarning;
    alert.messageText = saving ? @"请先确认保存结果" : @"保留正在编辑的内容？";
    alert.informativeText = saving ? @"请返回编辑器，确认保存成功后再退出方寸。"
                                   : @"仍有内容尚未保存。放弃后，本次更改将丢失。";
    NSButton *keep = [alert addButtonWithTitle:saving ? @"返回编辑器" : @"继续编辑"];
    if (!saving) {
        NSButton *discard = [alert addButtonWithTitle:quit ? @"放弃并退出" : @"放弃并关闭"];
        if (@available(macOS 11.0, *)) discard.hasDestructiveAction = YES;
        discard.keyEquivalent = @"";
    }
    // NSAlert gives its default button Return. Giving the same button Escape
    // as its key equivalent does not reliably handle both shortcuts.
    keep.keyEquivalent = @"\r";
    keep.keyEquivalentModifierMask = 0;
    NSWindow *panel = alert.window;
    panel.defaultButtonCell = (NSButtonCell *)keep.cell;
    id monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown
        handler:^NSEvent *(NSEvent *event) {
            if (NSApp.modalWindow != panel || (event.window ?: NSApp.keyWindow) != panel) {
                return event;
            }
            NSEventModifierFlags modifiers = event.modifierFlags &
                (NSEventModifierFlagCommand | NSEventModifierFlagOption |
                 NSEventModifierFlagControl | NSEventModifierFlagShift);
            if ((modifiers == 0 && event.keyCode == kVK_Escape) ||
                (modifiers == NSEventModifierFlagCommand &&
                 [event.charactersIgnoringModifiers isEqualToString:@"."])) {
                [NSApp stopModalWithCode:NSAlertFirstButtonReturn];
                return nil;
            }
            return event;
        }];
    @try {
        NSModalResponse result = [alert runModal];
        return !saving && result == NSAlertSecondButtonReturn;
    } @finally {
        if (monitor) [NSEvent removeMonitor:monitor];
    }
}
