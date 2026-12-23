import Foundation

struct ClipboardRecord: Codable, Equatable {
    let id: UUID
    let text: String
    let kind: String
    let createdAt: Date
    var copiedAt: Date
    var usedAt: Date?
    let source: String
    var pinned = false
}

struct ClipboardHistoryState: Codable {
    var version = 1
    var enabled = false
    var limit = 1000
    var days = 7
    var excludedApps = ["com.1password.1password", "com.agilebits.onepassword7", "com.apple.Passwords", "com.bitwarden.desktop", "com.dashlane.Dashlane", "com.keepassium.KeePassium"]
    var records: [ClipboardRecord] = []
}

/// Separate from the material directory. All calls are serialized on the app's main thread.
final class ClipboardHistoryStore {
    let file: URL
    private(set) var state = ClipboardHistoryState()
    private(set) var error: String?
    var onChange: (() -> Void)?
    static let maxBytes = 64 * 1024
    static let totalBytes = 50 * 1024 * 1024
    init(file: URL) {
        self.file = file
        do {
            if FileManager.default.fileExists(atPath: file.path) {
                guard try file.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true else { throw CocoaError(.fileReadInvalidFileName) }
                let data = try Data(contentsOf: file, options: .mappedIfSafe)
                guard data.count <= Self.totalBytes + 2 * 1024 * 1024 else { throw CocoaError(.fileReadCorruptFile) }
                let decoded = try JSONDecoder().decode(ClipboardHistoryState.self, from: data)
                guard decoded.version == 1, (1...1000).contains(decoded.limit), (1...7).contains(decoded.days),
                      decoded.records.count <= 1100, Set(decoded.records.map(\.id)).count == decoded.records.count,
                      decoded.records.filter(\.pinned).count <= 100,
                      decoded.records.allSatisfy({ $0.text.utf8.count <= Self.maxBytes }),
                      decoded.records.reduce(0, { $0 + $1.text.utf8.count }) <= Self.totalBytes else { throw CocoaError(.fileReadCorruptFile) }
                state = decoded
                state.enabled = false // Recording requires an explicit action in each app session.
            }
        } catch { self.error = "历史文件无法读取，已停止记录；原文件保留，请勿覆盖。" }
    }
    func records(query: String = "", pinnedOnly: Bool = false, now: Date = Date()) -> [ClipboardRecord] {
        state.records.filter { ($0.pinned || now.timeIntervalSince($0.copiedAt) < Double(state.days) * 86400) && (!pinnedOnly || $0.pinned) && (query.isEmpty || $0.text.localizedCaseInsensitiveContains(query)) }
            .sorted { $0.pinned != $1.pinned ? $0.pinned : $0.copiedAt > $1.copiedAt }
    }
    @discardableResult private func save(_ next: ClipboardHistoryState) -> Bool {
        guard error == nil else { return false }
        do {
            let fm = FileManager.default
            let dir = file.deletingLastPathComponent()
            if !fm.fileExists(atPath: dir.path) { try fm.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700]) }
            if fm.fileExists(atPath: file.path), try file.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink == true { throw CocoaError(.fileWriteInvalidFileName) }
            try JSONEncoder().encode(next).write(to: file, options: .atomic)
            try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
            state = next; onChange?(); return true
        } catch { self.error = "历史保存失败，已停止记录；请检查本机数据目录。"; onChange?(); return false }
    }
    private func prune(_ state: inout ClipboardHistoryState, now: Date) {
        state.records.removeAll { !$0.pinned && now.timeIntervalSince($0.copiedAt) >= Double(state.days) * 86400 }
        let keep = Set(state.records.filter { !$0.pinned }.sorted { $0.copiedAt > $1.copiedAt }.prefix(state.limit).map(\.id))
        state.records.removeAll { !$0.pinned && !keep.contains($0.id) }
    }
    func expire(now: Date = Date()) { var next = state; prune(&next, now: now); if next.records != state.records { _ = save(next) } }
    @discardableResult func configure(enabled: Bool, limit: Int, days: Int, excludedApps: [String], now: Date = Date()) -> Bool {
        guard (1...1000).contains(limit), (1...7).contains(days) else { return false }
        var next = state; next.enabled = enabled; next.limit = limit; next.days = days; next.excludedApps = excludedApps
        prune(&next, now: now); return save(next)
    }
    @discardableResult func insert(_ text: String, source: String, now: Date = Date()) -> String? {
        guard error == nil else { return error }
        guard !source.isEmpty, !state.excludedApps.contains(source) else { return nil }
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        guard text.utf8.count <= Self.maxBytes else { return "超过64千字节，未保存；没有截断原文。" }
        var next = state; prune(&next, now: now)
        if let index = next.records.firstIndex(where: { $0.text == text }) { next.records[index].copiedAt = now }
        else {
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            let url = URL(string: trimmed)
            let isLink = !trimmed.contains(where: \.isWhitespace) && ["http", "https"].contains(url?.scheme?.lowercased() ?? "") && url?.host != nil
            next.records.append(ClipboardRecord(id: UUID(), text: text, kind: isLink ? "链接" : "文字", createdAt: now, copiedAt: now, source: source))
        }
        prune(&next, now: now)
        guard next.records.reduce(0, { $0 + $1.text.utf8.count }) <= Self.totalBytes else { return "历史已达50兆字节上限，未保存新内容。" }
        return save(next) ? nil : error
    }
    @discardableResult func togglePin(_ id: UUID) -> String? {
        var next = state
        guard let i = next.records.firstIndex(where: { $0.id == id }) else { return nil }
        if !next.records[i].pinned && next.records.filter(\.pinned).count >= 100 { return "收藏最多100条，请先取消一条固定。" }
        next.records[i].pinned.toggle(); return save(next) ? nil : error
    }
    func used(_ id: UUID) { var next = state; if let i = next.records.firstIndex(where: { $0.id == id }) { next.records[i].usedAt = Date(); _ = save(next) } }
    func remove(_ id: UUID) { var next = state; next.records.removeAll { $0.id == id }; _ = save(next) }
    func clear(includingPins: Bool) { var next = state; next.records.removeAll { includingPins || !$0.pinned }; _ = save(next) }
}
