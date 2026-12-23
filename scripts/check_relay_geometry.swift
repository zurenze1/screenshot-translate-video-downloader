import Foundation
import CoreGraphics

@main struct RelayGeometryChecks {
    static func main() {
        let standard = NSSize(width: 760, height: 644)
        let screen = NSRect(x: 0, y: 40, width: 1512, height: 870)
        let original = NSRect(x: 100, y: 100, width: 760, height: 644)
        precondition(RelayWindowGeometry.contentSize == NSSize(width: 760, height: 620))
        precondition(RelayWindowGeometry.minimumFrameSize == NSSize(width: 660, height: 500))
        precondition(RelayWindowGeometry.compactFrame(current: original, standardSize: standard, visible: screen) == original)
        let oversized = RelayWindowGeometry.compactFrame(current: screen, standardSize: standard, visible: screen)
        precondition(oversized.size == standard)
        precondition(RelayWindowGeometry.compactFrame(current: oversized, standardSize: standard, visible: screen) == oversized)
        let minimum = RelayWindowGeometry.compactFrame(current: NSRect(x: 0, y: 0, width: 660, height: 500), standardSize: standard, visible: screen)
        precondition(minimum.size == RelayWindowGeometry.minimumFrameSize)
        for visible in [screen, NSRect(x: -1920, y: 0, width: 1920, height: 1080), NSRect(x: 0, y: 0, width: 500, height: 400)] {
            for anchor in [NSRect(x: visible.minX + 10, y: visible.minY, width: 40, height: 40), NSRect(x: visible.maxX - 50, y: visible.maxY - 50, width: 40, height: 40)] {
                let result = RelayWindowGeometry.compactFrame(current: screen, standardSize: standard, visible: visible, anchor: anchor)
                precondition(result.minX >= visible.minX && result.maxX <= visible.maxX)
                precondition(result.minY >= visible.minY && result.maxY <= visible.maxY)
                precondition(result.width <= standard.width && result.height <= standard.height)
            }
        }
        print("PASS original 760x620 content / 660x500 minimum, oversized reopen, idempotence, compact manual size, left/right screen edges, negative-origin display, and small visible area")
    }
}
