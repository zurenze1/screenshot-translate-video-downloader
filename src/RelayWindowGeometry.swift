import Foundation
import CoreGraphics

/// Original 3.4.0 relay dimensions, in window points, not Retina pixels.
enum RelayWindowGeometry {
    static let contentSize = NSSize(width: 760, height: 620)
    static let minimumFrameSize = NSSize(width: 660, height: 500)

    static func compactFrame(current: NSRect, standardSize: NSSize, visible: NSRect, anchor: NSRect? = nil, center: Bool = false) -> NSRect {
        let margin: CGFloat = 8
        let available = NSSize(width: max(1, visible.width - 2 * margin), height: max(1, visible.height - 2 * margin))
        let size = NSSize(width: min(max(current.width, minimumFrameSize.width), standardSize.width, available.width),
                          height: min(max(current.height, minimumFrameSize.height), standardSize.height, available.height))
        var origin = current.origin
        if let anchor {
            origin.x = anchor.minX - size.width - 10
            if origin.x < visible.minX { origin.x = anchor.maxX + 10 }
            origin.y = anchor.midY - size.height / 2
        } else if center {
            origin = NSPoint(x: visible.midX - size.width / 2, y: visible.midY - size.height / 2)
        }
        origin.x = min(max(origin.x, visible.minX + margin), visible.maxX - size.width - margin)
        origin.y = min(max(origin.y, visible.minY + margin), visible.maxY - size.height - margin)
        return NSRect(origin: origin, size: size)
    }
}
