"""Everything that touches macOS: windows, the real cursor, and keys that work while another app is in front."""
import threading
import time

import AppKit
import ApplicationServices as AX
import cv2
import numpy as np
import Quartz as Q


def display():
    """Main display -> (width, height) in points, points per cm, height of the notch strip."""
    d = Q.CGMainDisplayID()
    size = Q.CGDisplayBounds(d).size
    cm = Q.CGDisplayScreenSize(d).width / 10
    notch = AppKit.NSScreen.screens()[0].safeAreaInsets().top
    return (int(size.width), int(size.height)), size.width / cm, int(notch)


class _KeyWindow(AppKit.NSWindow):
    def canBecomeKeyWindow(self):  # borderless windows refuse the keyboard by default
        return True


class Window:
    """Borderless window that shows a BGR image. Positions are exact screen points, unlike an OpenCV window."""

    def __init__(self, x, y, w, h, overlay=False):
        self.app = AppKit.NSApplication.sharedApplication()
        self.app.setActivationPolicy_(AppKit.NSApplicationActivationPolicyRegular)
        self.app.finishLaunching()
        screen_h = AppKit.NSScreen.screens()[0].frame().size.height
        self.win = _KeyWindow.alloc().initWithContentRect_styleMask_backing_defer_(
            ((x, screen_h - y - h), (w, h)), AppKit.NSWindowStyleMaskBorderless, AppKit.NSBackingStoreBuffered, False)
        self.win.setReleasedWhenClosed_(False)
        self.win.setLevel_(AppKit.NSMainMenuWindowLevel + 1)  # above the menu bar
        self.win.contentView().setWantsLayer_(True)
        if overlay:  # drawn over other apps: never takes clicks or focus, visible on every Space
            self.win.setIgnoresMouseEvents_(True)
            self.win.setCollectionBehavior_(AppKit.NSWindowCollectionBehaviorCanJoinAllSpaces
                                            | AppKit.NSWindowCollectionBehaviorFullScreenAuxiliary)
        self.overlay = overlay

    def open(self):
        if self.overlay:
            self.win.orderFrontRegardless()
        else:
            self.app.activateIgnoringOtherApps_(True)
            self.win.makeKeyAndOrderFront_(None)

    def hide(self):
        self.win.orderOut_(None)
        if not self.overlay:
            self.app.deactivate()  # give the keyboard back to the app the user wants to control

    def show(self, bgr):
        h, w = bgr.shape[:2]
        data = Q.CGDataProviderCreateWithCFData(cv2.cvtColor(bgr, cv2.COLOR_BGR2BGRA).tobytes())
        image = Q.CGImageCreate(w, h, 8, 32, w * 4, Q.CGColorSpaceCreateDeviceRGB(),
                                Q.kCGImageAlphaNoneSkipFirst | Q.kCGBitmapByteOrder32Little, data,
                                None, False, Q.kCGRenderingIntentDefault)
        Q.CATransaction.begin()
        Q.CATransaction.setDisableActions_(True)  # otherwise each frame cross-fades into the next
        self.win.contentView().layer().setContents_(image)
        Q.CATransaction.commit()

    def key(self):
        """Handle waiting window events; return the last key pressed, or ''."""
        pressed = ""
        while True:
            e = self.app.nextEventMatchingMask_untilDate_inMode_dequeue_(
                AppKit.NSEventMaskAny, None, AppKit.NSDefaultRunLoopMode, True)
            if e is None:
                return pressed
            if e.type() == AppKit.NSEventTypeKeyDown:
                pressed = e.charactersIgnoringModifiers().lower()  # not forwarded: unhandled keys beep
            else:
                self.app.sendEvent_(e)


def ask_to_see_screen():
    """Show the Screen Recording prompt now if it is needed, rather than in the middle of a click."""
    return Q.CGPreflightScreenCaptureAccess() or Q.CGRequestScreenCaptureAccess()


def capture(region):
    """Picture of part of the screen, or None without Screen Recording permission. Stays in memory."""
    if not Q.CGPreflightScreenCaptureAccess():
        return None
    x, y, w, h = region
    image = Q.CGWindowListCreateImage(((x, y), (w, h)), Q.kCGWindowListOptionOnScreenOnly, Q.kCGNullWindowID,
                                      Q.kCGWindowImageDefault)
    if image is None:
        return None
    w, h, stride = Q.CGImageGetWidth(image), Q.CGImageGetHeight(image), Q.CGImageGetBytesPerRow(image)
    data = np.frombuffer(Q.CGDataProviderCopyData(Q.CGImageGetDataProvider(image)), np.uint8)
    return data[:h * stride].reshape(h, stride)[:, :w * 4].reshape(h, w, 4)[:, :, :3].copy()


CLICKABLE = {"AXButton", "AXLink", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXMenuButton", "AXMenuItem",
             "AXMenuBarItem", "AXTextField", "AXTextArea", "AXComboBox", "AXDockItem", "AXDisclosureTriangle"}


def buttons(region, step=24, budget=.3):
    """Boxes of clickable things in a region, from macOS Accessibility. Apps that expose nothing give []."""
    def read(element, name):
        return AX.AXUIElementCopyAttributeValue(element, name, None)[1]

    x0, y0, w, h = region
    system, found, stop_at = AX.AXUIElementCreateSystemWide(), {}, time.perf_counter() + budget
    AX.AXUIElementSetMessagingTimeout(system, .05)  # a hung app must not freeze the cursor
    # probe from the middle outwards, where the target most likely is, until time runs out
    xs, ys = np.arange(x0 + step / 2, x0 + w, step), np.arange(y0 + step / 2, y0 + h, step)
    grid = sorted(((x, y) for x in xs for y in ys), key=lambda p: np.hypot(p[0] - x0 - w / 2, p[1] - y0 - h / 2))
    for x, y in grid:
        if time.perf_counter() > stop_at:
            break
        if any(a <= x <= a + c and b <= y <= b + d for a, b, c, d in found):
            continue
        _, element = AX.AXUIElementCopyElementAtPosition(system, x, y, None)
        for _ in range(3):  # the text inside a link is a child of the link
            if element is None:
                break
            if read(element, "AXRole") in CLICKABLE:
                position, size = read(element, "AXPosition"), read(element, "AXSize")
                if position and size:
                    p = AX.AXValueGetValue(position, AX.kAXValueCGPointType, None)[1]
                    s = AX.AXValueGetValue(size, AX.kAXValueCGSizeType, None)[1]
                    found[p.x, p.y, s.width, s.height] = True
                break
            element = read(element, "AXParent")
    return list(found)


class Mouse:
    def allowed(self):
        """False also makes macOS show its Accessibility prompt."""
        return Q.CGPreflightPostEventAccess() or Q.CGRequestPostEventAccess()

    def position(self):
        p = Q.CGEventGetLocation(Q.CGEventCreate(None))
        return p.x, p.y

    def _post(self, kind, p):
        Q.CGEventPost(Q.kCGHIDEventTap, Q.CGEventCreateMouseEvent(None, kind, p, Q.kCGMouseButtonLeft))

    def move(self, p):
        self._post(Q.kCGEventMouseMoved, p)

    def click(self, p):
        self._post(Q.kCGEventLeftMouseDown, p)
        self._post(Q.kCGEventLeftMouseUp, p)


class GlobalKeys(threading.Thread):
    """Reads the physical keyboard 200 times a second, so it works whichever app has focus and even if the
    camera loop stalls. Control can only be switched ON through here, so a keyboard this thread cannot
    read can never leave the cursor running without a working Esc."""
    ESC = 53
    COMBOS = {5: "toggle", 11: "clicks", 46: "menu"}  # key codes G, B, M, held with Control + Option

    def __init__(self, on_key):
        super().__init__(daemon=True)
        self.on_key, self.stopped = on_key, False

    def run(self):
        hid, held = Q.kCGEventSourceStateHIDSystemState, set()
        both = Q.kCGEventFlagMaskControl | Q.kCGEventFlagMaskAlternate
        while not self.stopped:
            combo = Q.CGEventSourceFlagsState(hid) & both == both
            for code, name in ((self.ESC, "kill"), *self.COMBOS.items()):
                down = Q.CGEventSourceKeyState(hid, code) and (combo or code == self.ESC)
                if down and code not in held:
                    self.on_key(name)
                (held.add if down else held.discard)(code)
            time.sleep(.005)
