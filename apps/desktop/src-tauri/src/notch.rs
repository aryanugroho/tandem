//! The notch: a panel over the menu bar that never takes the keyboard or brings Tandem forward.
//! What it says is decided in TypeScript, in the `notch` window's page, which is moved into this panel.

use std::cell::RefCell;
use std::ptr::NonNull;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::{MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSAutoresizingMaskOptions, NSBackingStoreType, NSColor, NSEvent, NSEventMask, NSPanel, NSScreen, NSStatusWindowLevel, NSView,
    NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask,
};
use objc2_foundation::{NSPoint, NSRect, NSSize};
use tauri::{AppHandle, Emitter, Manager};

const ID: &str = "notch";
/// Between the menu bar and the pill, on a screen without a notch.
const GAP: f64 = 8.0;

thread_local!(static PANEL: RefCell<Option<Retained<NSPanel>>> = const { RefCell::new(None) });

/// Where the panel goes, in AppKit's coordinates (y grows upward). `inset` is the height the camera takes.
fn place(screen: NSRect, visible: NSRect, inset: f64, width: f64, height: f64) -> NSRect {
    let (height, y) = if inset > 0.0 {
        (height + inset, screen.origin.y + screen.size.height - height - inset)
    } else {
        (height, visible.origin.y + visible.size.height - GAP - height)
    };
    let x = (screen.origin.x + (screen.size.width - width) / 2.0).round();
    NSRect::new(NSPoint::new(x, y), NSSize::new(width, height))
}

pub fn setup(app: &tauri::App) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(ID) else { return Ok(()) };
    let handle = app.handle().clone();
    window.with_webview(move |webview| {
        let Some(mtm) = MainThreadMarker::new() else { return };
        // SAFETY: on macOS this is the window's WKWebView, an NSView that lives as long as the window.
        let view = unsafe { &*webview.inner().cast::<NSView>() };
        let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(420.0, 200.0));
        // Only a panel made this way takes a click without bringing its app forward. Without a title bar
        // it can never take the keyboard, so Return cannot approve anything.
        let panel = NSPanel::initWithContentRect_styleMask_backing_defer(
            NSPanel::alloc(mtm),
            frame,
            NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel,
            NSBackingStoreType::Buffered,
            false,
        );
        // SAFETY: the thread-local below is its owner, so closing must not release it again.
        unsafe { panel.setReleasedWhenClosed(false) };
        panel.setHidesOnDeactivate(false);
        panel.setOpaque(false);
        panel.setBackgroundColor(Some(&NSColor::clearColor()));
        panel.setHasShadow(false);
        panel.setLevel(NSStatusWindowLevel + 1);
        let Some(content) = panel.contentView() else { return };
        content.addSubview(view);
        view.setFrame(content.bounds());
        view.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
        PANEL.set(Some(panel));
        watch_clicks(handle);
    })
}

/// A click anywhere else puts the notch away. It has no focus to lose, so the clicks are watched.
fn watch_clicks(app: AppHandle) {
    let mask = NSEventMask::LeftMouseDown | NSEventMask::RightMouseDown;
    let elsewhere = app.clone();
    // Clicks in other apps.
    let global = RcBlock::new(move |_: NonNull<NSEvent>| tuck(&elsewhere, None));
    // Clicks in Tandem's own windows.
    let local = RcBlock::new(move |event: NonNull<NSEvent>| {
        // SAFETY: AppKit hands the monitor a live event.
        let clicked = MainThreadMarker::new().and_then(|mtm| unsafe { event.as_ref() }.window(mtm));
        tuck(&app, clicked.as_deref());
        event.as_ptr()
    });
    // Both monitors stay as long as the app does.
    std::mem::forget(NSEvent::addGlobalMonitorForEventsMatchingMask_handler(mask, &global));
    // SAFETY: the block returns the event it was given.
    std::mem::forget(unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &local) });
}

fn tuck(app: &AppHandle, clicked: Option<&NSWindow>) {
    let outside = PANEL.with_borrow(|panel| {
        panel.as_ref().is_some_and(|panel| {
            let own: &NSWindow = panel;
            panel.isVisible() && !clicked.is_some_and(|clicked| std::ptr::eq(clicked, own))
        })
    });
    if outside {
        let _ = app.emit_to(ID, "notch-tuck", ());
    }
}

/// Puts the panel at the top of the screen in use, as big as what it shows. `None` when it cannot be seen there,
/// as over another app's full screen; otherwise the height the camera takes, which the page leaves empty.
// Not async: AppKit is only spoken to from the main thread.
#[tauri::command]
pub fn notch_show(width: f64, height: f64) -> Option<f64> {
    let screen = NSScreen::mainScreen(MainThreadMarker::new()?)?;
    let inset = screen.safeAreaInsets().top;
    PANEL.with_borrow(|panel| {
        let panel = panel.as_ref()?;
        let behaviour = NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::Stationary
            | NSWindowCollectionBehavior::IgnoresCycle;
        // Without a notch a full-screen app keeps the screen, and Tandem says it with a banner instead.
        panel.setCollectionBehavior(if inset > 0.0 { behaviour | NSWindowCollectionBehavior::FullScreenAuxiliary } else { behaviour });
        let frame = place(screen.frame(), screen.visibleFrame(), inset, width.clamp(200.0, 480.0), height.clamp(32.0, 560.0));
        panel.setFrame_display(frame, true);
        panel.orderFrontRegardless();
        if !panel.isOnActiveSpace() {
            panel.orderOut(None);
            return None;
        }
        Some(inset)
    })
}

#[tauri::command]
pub fn notch_hide() {
    PANEL.with_borrow(|panel| {
        if let Some(panel) = panel {
            panel.orderOut(None);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: f64, y: f64, width: f64, height: f64) -> NSRect {
        NSRect::new(NSPoint::new(x, y), NSSize::new(width, height))
    }

    #[test]
    fn hangs_from_the_top_over_a_notch_and_floats_under_the_menu_bar_without_one() {
        let screen = rect(0.0, 0.0, 1512.0, 982.0);
        let notched = place(screen, rect(0.0, 0.0, 1512.0, 944.0), 38.0, 420.0, 160.0);
        assert_eq!(notched, rect(546.0, 784.0, 420.0, 198.0));
        // A second screen to the right, with a 24 point menu bar.
        let other = place(rect(1512.0, 100.0, 1920.0, 1080.0), rect(1512.0, 100.0, 1920.0, 1056.0), 0.0, 320.0, 48.0);
        assert_eq!(other, rect(2312.0, 1100.0, 320.0, 48.0));
    }
}
