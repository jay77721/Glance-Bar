import AppKit

guard NSScreen.screens.count == 1, let screen = NSScreen.screens.first else { exit(1) }
let visible = screen.visibleFrame
print(visible.minX, screen.frame.maxY - visible.maxY, visible.width, visible.height, screen.backingScaleFactor)
