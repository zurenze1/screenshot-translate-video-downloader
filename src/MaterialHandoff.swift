import Cocoa
import UniformTypeIdentifiers

@MainActor final class MaterialHandoff: NSObject {
    static let shared = MaterialHandoff()
    private var preview: NSWindow?
    private weak var origin: NSWindow?
    private var selected: [URL] = []
    private var selectedKind: HandoffKind = .clips
    func choose(_ kind: HandoffKind, in parent: NSWindow) {
        guard preview == nil else { if let preview { ToolWindowPresenter.show(preview) }; return }
        origin = parent
        let picker = NSOpenPanel(); picker.title = kind == .clips ? "选择已经导出完成的片段" : "选择手机已经接收完成的文件"
        picker.message = "仅选择本批已完成的文件。下一步会预览；原文件保留，不自动发送或扫描目录。"
        picker.prompt = "预览本批文件"; picker.canChooseDirectories = false; picker.allowsMultipleSelection = true
        if kind == .clips { picker.allowedContentTypes = [.movie, .audio] }
        if let last = UserDefaults.standard.string(forKey: "handoffFolder-" + kind.rawValue) { picker.directoryURL = URL(fileURLWithPath: last) }
        picker.beginSheetModal(for: parent) { response in
            guard response == .OK, !picker.urls.isEmpty else { return }
            do {
                for url in picker.urls { _ = try HandoffLedger.validate(url) }
                parent.orderOut(nil)
                self.showPreview(picker.urls, kind: kind)
            } catch { ExternalTools.message("文件还不能收取", error.localizedDescription) }
        }
    }
    private func showPreview(_ files: [URL], kind: HandoffKind) {
        selected = files; selectedKind = kind
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 620, height: 420), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = kind.title + " · 预览"; window.isReleasedWhenClosed = false; window.delegate = self; preview = window
        let root = window.contentView!
        let info = NSTextField(wrappingLabelWithString: "\(files.count) 项 · 请确认收发／导出已完成。保存副本，保留原件；相同内容已在站内时跳过，不覆盖重名文件。")
        let text = NSTextView(); text.isEditable = false; text.isSelectable = true; text.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        text.string = files.map { url in
            let bytes = (try? HandoffLedger.validate(url)) ?? 0
            return url.lastPathComponent + "  ·  " + ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file) + "\n来源：" + url.deletingLastPathComponent().path
        }.joined(separator: "\n\n")
        let scroll = NSScrollView(); scroll.hasVerticalScroller = true; scroll.documentView = text
        let confirm = NSButton(title: "已完成，保存副本", target: self, action: #selector(confirmImport)); confirm.keyEquivalent = "\r"
        let cancel = NSButton(title: "取消", target: self, action: #selector(cancel)); cancel.keyEquivalent = "\u{1b}"
        let row = NSStackView(views: [cancel, confirm]); row.spacing = 12
        for view in [info, scroll, row] { root.addSubview(view); view.translatesAutoresizingMaskIntoConstraints = false }
        NSLayoutConstraint.activate([info.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 22), info.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -22), info.topAnchor.constraint(equalTo: root.topAnchor, constant: 20), scroll.leadingAnchor.constraint(equalTo: info.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: info.trailingAnchor), scroll.topAnchor.constraint(equalTo: info.bottomAnchor, constant: 14), scroll.bottomAnchor.constraint(equalTo: row.topAnchor, constant: -16), row.trailingAnchor.constraint(equalTo: info.trailingAnchor), row.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -20)])
        text.autoresizingMask = [.width]; text.textContainer?.widthTracksTextView = true
        window.center(); ProductTheme.apply(to: window); ToolWindowPresenter.show(window)
    }
    @objc private func cancel() { preview?.close(); preview = nil; selected = [] }
    @objc private func confirmImport() {
        guard !selected.isEmpty else { return }
        let files = selected, kind = selectedKind
        UserDefaults.standard.set(files[0].deletingLastPathComponent().path, forKey: "handoffFolder-" + kind.rawValue)
        cancel()
        Toast.show("正在保存本批文件副本…")
        ShelfStore.shared.importCompleted(files, kind: kind) { added, duplicate, errors in
            let summary = "已保存 \(added) 项，跳过重复 \(duplicate) 项，失败 \(errors.count) 项。"
            ExternalTools.message(kind.title, summary + (errors.isEmpty ? "\n可在中转站继续选择并存入 Eagle。" : "\n" + errors.prefix(8).joined(separator: "\n")))
        }
    }
}
extension MaterialHandoff: NSWindowDelegate {
    func windowWillClose(_ notification: Notification) { preview = nil; selected = []; if let origin { ToolWindowPresenter.show(origin) } }
}
