import Cocoa

@main struct RelayLayoutChecks {
    @MainActor static func main() {
        _ = NSApplication.shared
        let controller = ShelfController()
        let panel = controller.panel
        let root = panel.contentView!
        func descendants(_ view: NSView) -> [NSView] { [view] + view.subviews.flatMap(descendants) }
        let filters = descendants(root).compactMap { $0 as? NSSegmentedControl }.first!
        func choose(_ index: Int) {
            filters.selectedSegment = index
            _ = NSApp.sendAction(filters.action!, to: filters.target, from: filters)
            root.layoutSubtreeIfNeeded()
        }
        let standard = panel.frameRect(forContentRect: NSRect(origin: .zero, size: RelayWindowGeometry.contentSize)).size
        precondition(panel.frame.size == standard)
        precondition(panel.minSize == RelayWindowGeometry.minimumFrameSize)
        for requested in [standard, RelayWindowGeometry.minimumFrameSize] {
            panel.setFrame(NSRect(origin: .zero, size: requested), display: false)
            for index in [1, 4, 1, 4] {
                choose(index)
                precondition(panel.frame.size == requested, "layout enlarged the original window")
                if index == 4 {
                    let history = descendants(root).first { $0 is ClipboardHistoryView }!
                    let controls = descendants(history).filter { $0 is NSButton || $0 is NSSearchField }
                    for view in controls where !view.isHiddenOrHasHiddenAncestor {
                        let rect = root.convert(view.bounds, from: view)
                        precondition(rect.minX >= -1 && rect.maxX <= root.bounds.maxX + 1 && rect.minY >= -1 && rect.maxY <= root.bounds.maxY + 1, "history control clipped: \(view)")
                    }
                    precondition(controls.count >= 8)
                }
            }
            print("PASS actual AppKit layout at \(Int(requested.width))x\(Int(requested.height)), image/history switching, visible buttons and search without overflow")
        }
        panel.setFrame(NSRect(x: 0, y: 0, width: 1512, height: 870), display: false)
        let compact = controller.windowWillUseStandardFrame(panel, defaultFrame: panel.frame)
        precondition(compact.width <= standard.width && compact.height <= standard.height)
        print("PASS native zoom delegate stays within original standard window")
        panel.orderOut(nil)
    }
}
