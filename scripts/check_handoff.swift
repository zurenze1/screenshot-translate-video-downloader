import Foundation

@main struct HandoffChecks {
    static func verify(_ value: @autoclosure () throws -> Bool) throws { let ok = try value(); precondition(ok) }
    static func main() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent("toolbox-handoff-" + UUID().uuidString)
        defer { try? fm.removeItem(at: root) }
        let input = root.appendingPathComponent("输入 文件"), output = root.appendingPathComponent("中转站")
        try fm.createDirectory(at: input, withIntermediateDirectories: true)
        try fm.createDirectory(at: output, withIntermediateDirectories: true)
        let file = input.appendingPathComponent("采访 片段.txt")
        try Data("synthetic only".utf8).write(to: file)
        let ledgerURL = root.appendingPathComponent("records.json")
        let ledger = HandoffLedger(file: ledgerURL)
        let first = try ledger.importFile(file, into: output, kind: .clips)!
        try verify(try Data(contentsOf: first) == Data(contentsOf: file))
        try verify(try HandoffLedger(file: ledgerURL).importFile(file, into: output, kind: .clips) == nil)
        let renamed = input.appendingPathComponent("改名.txt"); try fm.copyItem(at: file, to: renamed)
        try verify(try ledger.importFile(renamed, into: output, kind: .phone) == nil)
        try Data("different content".utf8).write(to: file)
        let second = try ledger.importFile(file, into: output, kind: .phone)!
        precondition(second.lastPathComponent == "采访 片段 (2).txt")
        try verify(try String(contentsOf: first, encoding: .utf8) == "synthetic only")
        try fm.removeItem(at: second)
        try verify(try ledger.importFile(file, into: output, kind: .phone) != nil)
        let empty = input.appendingPathComponent("empty.txt"); fm.createFile(atPath: empty.path, contents: Data())
        do { _ = try ledger.importFile(empty, into: output, kind: .phone); fatalError("empty accepted") } catch { }
        do { _ = try ledger.importFile(input, into: output, kind: .phone); fatalError("directory accepted") } catch { }
        let link = input.appendingPathComponent("link.txt"); try fm.createSymbolicLink(at: link, withDestinationURL: file)
        do { _ = try ledger.importFile(link, into: output, kind: .phone); fatalError("symlink accepted") } catch { }
        let all = try JSONDecoder().decode([HandoffRecord].self, from: Data(contentsOf: ledgerURL))
        precondition(all.count == 3 && all.first?.source == renamed.deletingLastPathComponent().appendingPathComponent("采访 片段.txt").path)
        try Data("broken ledger".utf8).write(to: ledgerURL)
        do { _ = try ledger.importFile(file, into: output, kind: .phone); fatalError("corruption ignored") } catch { }
        try verify(try fm.contentsOfDirectory(atPath: output.path).allSatisfy { !$0.hasPrefix(".handoff-") })
        print("PASS: copy bytes, restart/renamed duplicates, name collisions, deleted copy retry, empty/directory/symlink rejection, source ledger, corrupt ledger and temporary cleanup")
    }
}
