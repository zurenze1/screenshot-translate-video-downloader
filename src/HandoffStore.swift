import Foundation
import CryptoKit

enum ToolboxEnvironment {
    static let isPreview = Bundle.main.object(forInfoDictionaryKey: "ToolboxPreview") as? Bool == true
    static var dataRoot: URL {
        if let path = Bundle.main.object(forInfoDictionaryKey: "ToolboxDataDirectory") as? String {
            return URL(fileURLWithPath: path, isDirectory: true)
        }
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("桌面翻译器", isDirectory: true)
    }
}

enum HandoffKind: String, Codable {
    case clips, phone
    var title: String { self == .clips ? "收回片段" : "收取手机文件" }
}

struct HandoffRecord: Codable {
    let source: String
    let destination: String
    let sha256: String
    let bytes: Int64
    let importedAt: Date
    let kind: HandoffKind
}

/// Only explicit selections enter this ledger. No directory watcher or clipboard access.
final class HandoffLedger {
    let file: URL
    init(file: URL) { self.file = file }
    private func records() throws -> [HandoffRecord] {
        guard FileManager.default.fileExists(atPath: file.path) else { return [] }
        return try JSONDecoder().decode([HandoffRecord].self, from: Data(contentsOf: file))
    }
    static func validate(_ url: URL) throws -> Int64 {
        let values = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard url.isFileURL, values.isRegularFile == true, values.isSymbolicLink != true,
              let size = values.fileSize, size > 0 else {
            throw NSError(domain: "ToolboxHandoff", code: 1, userInfo: [NSLocalizedDescriptionKey: "请选择已完成、非空的普通文件；文件夹和替身不能直接收取。"])
        }
        return Int64(size)
    }
    static func digest(_ url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url); defer { try? handle.close() }
        var hash = SHA256()
        while let data = try handle.read(upToCount: 1024 * 1024), !data.isEmpty { hash.update(data: data) }
        return hash.finalize().map { String(format: "%02x", $0) }.joined()
    }
    /// Called on ShelfStore's serial importer. nil means a verified existing copy.
    func importFile(_ source: URL, into directory: URL, kind: HandoffKind) throws -> URL? {
        let fm = FileManager.default
        let size = try Self.validate(source)
        let before = try source.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
        let hash = try Self.digest(source)
        var entries = try records() // A damaged ledger must not silently disable deduplication.
        for record in entries where record.sha256 == hash {
            guard record.destination == URL(fileURLWithPath: record.destination).lastPathComponent else { continue }
            let existing = directory.appendingPathComponent(record.destination)
            if (try? Self.validate(existing)) == size, (try? Self.digest(existing)) == hash { return nil }
        }
        guard source.deletingLastPathComponent().resolvingSymlinksInPath() != directory.resolvingSymlinksInPath() else { return nil }
        let temporary = directory.appendingPathComponent(".handoff-" + UUID().uuidString)
        defer { try? fm.removeItem(at: temporary) }
        try fm.copyItem(at: source, to: temporary)
        let after = try source.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
        guard before.fileSize == after.fileSize, before.contentModificationDate == after.contentModificationDate,
              try Self.digest(temporary) == hash else {
            throw NSError(domain: "ToolboxHandoff", code: 2, userInfo: [NSLocalizedDescriptionKey: "文件仍在变化，请在收发或导出完成后重新选择。"])
        }
        let name = source.lastPathComponent
        var destination = directory.appendingPathComponent(name), index = 2
        while fm.fileExists(atPath: destination.path) {
            let ext = source.pathExtension
            destination = directory.appendingPathComponent(source.deletingPathExtension().lastPathComponent + " (\(index))" + (ext.isEmpty ? "" : "." + ext)); index += 1
        }
        try fm.moveItem(at: temporary, to: destination)
        do {
            entries.append(HandoffRecord(source: source.path, destination: destination.lastPathComponent, sha256: hash, bytes: size, importedAt: Date(), kind: kind))
            try fm.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(entries).write(to: file, options: .atomic)
        } catch {
            try? fm.removeItem(at: destination) // Only our just-created copy; original is untouched.
            throw error
        }
        return destination
    }
}
