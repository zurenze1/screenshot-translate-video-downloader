import Cocoa

final class ClipboardHistoryView: NSView, NSTableViewDataSource, NSTableViewDelegate, NSSearchFieldDelegate {
    private let watcher = ClipboardHistoryWatcher.shared
    private let status = NSTextField(wrappingLabelWithString: "")
    private let toggle = NSButton(title: "开启记录", target: nil, action: nil)
    private let search = NSSearchField()
    private let pins = NSButton(checkboxWithTitle: "仅看收藏", target: nil, action: nil)
    private let table = NSTableView()
    private let detail = NSTextView()
    private var items: [ClipboardRecord] = []
    private var selected: ClipboardRecord? { table.selectedRow >= 0 && table.selectedRow < items.count ? items[table.selectedRow] : nil }
    override init(frame: NSRect) {
        super.init(frame: frame)
        toggle.target = self; toggle.action = #selector(toggled)
        pins.target = self; pins.action = #selector(filtered)
        search.placeholderString = "搜索文字或链接域名"; search.delegate = self
        search.target = self; search.action = #selector(filtered); search.sendsSearchStringImmediately = true; search.sendsWholeSearchString = false
        search.widthAnchor.constraint(greaterThanOrEqualToConstant: 160).isActive = true
        status.font = .systemFont(ofSize: 12); status.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let top = NSStackView(views: [status, toggle, makeButton("记录设置", #selector(settings))]); top.spacing = 12
        let bar = NSStackView(views: [search, pins]); bar.spacing = 12
        let column = NSTableColumn(identifier: .init("text")); column.title = "复制历史"; table.addTableColumn(column)
        table.headerView = nil; table.rowHeight = 72; table.delegate = self; table.dataSource = self
        table.setAccessibilityLabel("复制历史记录")
        let scroll = NSScrollView(); scroll.hasVerticalScroller = true; scroll.documentView = table
        detail.isEditable = false; detail.isSelectable = true; detail.font = .systemFont(ofSize: 13); detail.textContainerInset = NSSize(width: 8, height: 6)
        let preview = NSScrollView(); preview.hasVerticalScroller = true; preview.documentView = detail
        preview.heightAnchor.constraint(equalToConstant: 72).isActive = true
        let bottom = NSStackView(views: [makeButton("复制原文", #selector(copyRecord)), makeButton("固定 / 取消固定", #selector(pin)), makeButton("删除记录", #selector(delete)), makeButton("清除未收藏", #selector(clear)), makeButton("清除全部含收藏", #selector(clearAll))]); bottom.spacing = 8
        let note = NSTextField(wrappingLabelWithString: ClipboardHistoryWatcher.testPasteboard == nil ? "仅本机文字和链接；图片仍用图片中转。工具箱退出后不记录。密码标记会跳过，未标记敏感文字请先暂停。" : "隔离测试：只监听专用合成剪贴板，不读取系统剪贴板。")
        note.font = .systemFont(ofSize: 11); note.textColor = .secondaryLabelColor
        let stack = NSStackView(views: [top, bar, scroll, preview, bottom, note]); stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false; addSubview(stack)
        NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16), stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -16), stack.topAnchor.constraint(equalTo: topAnchor, constant: 8), stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8)])
        for view in [top, bar, scroll, preview, note] as [NSView] { view.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true }
        scroll.heightAnchor.constraint(greaterThanOrEqualToConstant: 72).isActive = true
        bottom.widthAnchor.constraint(lessThanOrEqualTo: stack.widthAnchor).isActive = true
        watcher.store.onChange = { [weak self] in self?.reload() }
        watcher.onStatus = { [weak self] in self?.refreshStatus() }
        reload()
    }
    required init?(coder: NSCoder) { fatalError() }
    private func makeButton(_ name: String, _ action: Selector) -> NSButton { let b = NSButton(title: name, target: self, action: action); b.controlSize = .small; return b }
    private func refreshStatus() {
        status.stringValue = watcher.status + " · \(items.count) 条" + (watcher.message.map { " · " + $0 } ?? "")
        toggle.title = watcher.store.state.enabled ? "暂停记录" : "开启记录"; toggle.isEnabled = watcher.store.error == nil
        ProductTheme.styleButton(toggle)
    }
    private func reload() {
        let id = selected?.id
        items = watcher.store.records(query: search.stringValue, pinnedOnly: pins.state == .on)
        table.reloadData()
        if let id, let index = items.firstIndex(where: { $0.id == id }) { table.selectRowIndexes(IndexSet(integer: index), byExtendingSelection: false) }
        detail.string = selected?.text ?? (items.isEmpty ? (search.stringValue.isEmpty ? "还没有记录。开启后新复制的文字会出现在这里。" : "没有匹配的记录，换个关键词试试。") : "选中一条，查看完整原文。")
        refreshStatus()
    }
    func numberOfRows(in tableView: NSTableView) -> Int { items.count }
    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        let item = items[row]
        let formatter = DateFormatter(); formatter.dateFormat = "MM-dd HH:mm"
        let text = NSTextField(wrappingLabelWithString: "\(item.pinned ? "已固定 · " : "")\(item.kind) · \(formatter.string(from: item.copiedAt))\n" + String(item.text.prefix(240)))
        text.maximumNumberOfLines = 3; text.font = .systemFont(ofSize: 13); text.setAccessibilityLabel(text.stringValue)
        return text
    }
    func tableViewSelectionDidChange(_ notification: Notification) { detail.string = selected?.text ?? "" }
    func controlTextDidChange(_ obj: Notification) { reload() }
    @objc private func filtered() { reload() }
    @objc private func toggled() { watcher.setEnabled(!watcher.store.state.enabled); refreshStatus() }
    @objc private func copyRecord() { guard let item = selected else { return }; watcher.copy(item); watcher.message = "已复制原文，请自行粘贴。"; refreshStatus() }
    @objc private func pin() { guard let item = selected else { return }; if let error = watcher.store.togglePin(item.id) { alert(error) } }
    @objc private func delete() { if let item = selected { watcher.store.remove(item.id) } }
    private func confirm(_ text: String, action: @escaping () -> Void) {
        guard let window else { return }
        let dialog = NSAlert(); dialog.messageText = text; dialog.informativeText = "只清除此工具箱的文字记录，不影响素材或系统剪贴板。"; dialog.addButton(withTitle: "取消"); dialog.addButton(withTitle: "清除")
        dialog.beginSheetModal(for: window) { result in if result == .alertSecondButtonReturn { action() } }
    }
    @objc private func clear() { confirm("清除所有未收藏记录？收藏会保留。") { self.watcher.store.clear(includingPins: false) } }
    @objc private func clearAll() { confirm("清除全部文字记录，包括收藏？") { self.watcher.store.clear(includingPins: true) } }
    private func alert(_ message: String) { let alert = NSAlert(); alert.messageText = message; if let window { alert.beginSheetModal(for: window) } }
    @objc private func settings() {
        guard let window else { return }
        let state = watcher.store.state
        let count = NSTextField(string: String(state.limit)), days = NSTextField(string: String(state.days))
        let excluded = NSTextField(string: state.excludedApps.joined(separator: ", "))
        let label = NSTextField(wrappingLabelWithString: "未收藏最多1—1000条，保留1—7天，先到即清理。收藏最多100条；单条64千字节，总正文50兆字节。\n排除应用标识用英文逗号分隔，来源不明跳过。")
        let box = NSStackView(views: [label, NSTextField(labelWithString: "未收藏条数"), count, NSTextField(labelWithString: "保留天数"), days, NSTextField(labelWithString: "排除应用标识"), excluded]); box.orientation = .vertical; box.alignment = .leading; box.spacing = 8
        box.frame = NSRect(x: 0, y: 0, width: 440, height: 240)
        for view in [label, count, days, excluded] as [NSView] { view.widthAnchor.constraint(equalToConstant: 440).isActive = true }
        let dialog = NSAlert(); dialog.messageText = "复制历史记录设置"; dialog.accessoryView = box; dialog.addButton(withTitle: "保存"); dialog.addButton(withTitle: "取消")
        dialog.beginSheetModal(for: window) { result in
            if result == .alertFirstButtonReturn {
                guard let n = Int(count.stringValue), let d = Int(days.stringValue), (1...1000).contains(n), (1...7).contains(d) else { self.alert("条数请输入1—1000，天数请输入1—7。未修改原设置。"); return }
                let apps = excluded.stringValue.split(separator: ",").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
                _ = self.watcher.store.configure(enabled: state.enabled, limit: n, days: d, excludedApps: apps); self.reload()
            }
        }
    }
}
