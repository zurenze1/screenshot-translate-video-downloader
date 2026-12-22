import Cocoa
import UniformTypeIdentifiers

enum ExternalTool: CaseIterable {
    case losslessCut, maccy, localSend
    var name: String { switch self { case .losslessCut: return "LosslessCut"; case .maccy: return "Maccy"; case .localSend: return "LocalSend" } }
    var bundleID: String { switch self { case .losslessCut: return "no.mifi.losslesscut-mac"; case .maccy: return "org.p0deje.Maccy"; case .localSend: return "org.localsend.localsendApp" } }
    var url: URL? {
        let standard = URL(fileURLWithPath: "/Applications/\(name).app")
        if Bundle(url: standard)?.bundleIdentifier == bundleID { return standard }
        return NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID)
    }
    var status: String { url == nil ? "\(name) · 未安装" : "\(name) · 已安装" }
}

@MainActor final class ExternalTools: NSObject {
    static let shared = ExternalTools()
    static func message(_ title: String, _ detail: String) {
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert(); alert.messageText = title; alert.informativeText = detail; alert.runModal()
    }
    func open(_ tool: ExternalTool, files: [URL] = []) {
        guard let app = tool.url else {
            Self.message("未找到 \(tool.name)", "请先安装官方应用，或在访达打开已移动的应用后重试。工具箱负责文件交接，\(tool.name) 负责实际操作。")
            return
        }
        guard files.allSatisfy({ ShelfStore.accepts($0) }) else { Self.message("文件无法打开", "有文件已移动或不是普通文件，请重新选择。"); return }
        if tool == .losslessCut && (files.count != 1 || RelayKind.of(files[0]) != .video) {
            Self.message("请选择一条本地视频", "长视频选段一次交接一条视频；母带可以直接打开，无需先复制到中转站。"); return
        }
        let configuration = NSWorkspace.OpenConfiguration(); configuration.activates = true
        let completed: @Sendable (NSRunningApplication?, Error?) -> Void = { _, error in
            if let error { DispatchQueue.main.async { Self.message("未能打开 \(tool.name)", error.localizedDescription) } }
        }
        if files.isEmpty {
            NSWorkspace.shared.openApplication(at: app, configuration: configuration, completionHandler: completed)
        } else {
            NSWorkspace.shared.open(files, withApplicationAt: app, configuration: configuration, completionHandler: completed)
        }
    }
    func chooseMaster(in window: NSWindow? = nil) {
        guard ExternalTool.losslessCut.url != nil else { open(.losslessCut); return }
        let picker = NSOpenPanel(); picker.title = "直接打开采访母带"; picker.prompt = "交给 LosslessCut"
        picker.allowedContentTypes = [.movie]; picker.canChooseDirectories = false; picker.allowsMultipleSelection = false
        let completion: (NSApplication.ModalResponse) -> Void = { response in
            guard response == .OK, let file = picker.url else { return }
            self.open(.losslessCut, files: [file])
        }
        if let window { picker.beginSheetModal(for: window, completionHandler: completion) } else { NSApp.activate(ignoringOtherApps: true); picker.begin(completionHandler: completion) }
    }
}

@MainActor final class WorkflowController: NSObject {
    static let shared = WorkflowController()
    private var window: NSWindow?
    func show() {
        if window == nil { build() }
        ToolWindowPresenter.show(window!)
    }
    private func build() {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 410), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = "素材交接"; window.isReleasedWhenClosed = false; window.center(); self.window = window
        let stack = NSStackView(); stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 14
        func label(_ text: String) { let view = NSTextField(wrappingLabelWithString: text); view.font = .systemFont(ofSize: 13); stack.addArrangedSubview(view); view.widthAnchor.constraint(equalToConstant: 540).isActive = true }
        func buttons(_ values: [(String, Selector)]) { let row = NSStackView(views: values.map { NSButton(title: $0.0, target: self, action: $0.1) }); row.spacing = 10; stack.addArrangedSubview(row) }
        label("工具箱负责交接与保存副本，外部应用负责选段、收发和文字历史。请先完成操作，再选择文件收回。")
        label("长视频选段 · \(ExternalTool.losslessCut.status)\n母带直接打开，多段命名和导出在 LosslessCut 完成。")
        buttons([("选择母带…", #selector(master)), ("收回已导出片段…", #selector(clips))])
        label("文案历史 · \(ExternalTool.maccy.status)\n用原有 ⇧⌘C 或打开搜索窗；选中后自行粘贴。")
        buttons([("打开 Maccy", #selector(history))])
        label("手机互传 · \(ExternalTool.localSend.status)\n在 LocalSend 选择设备收发；接收完成后，选择本批文件保存副本。")
        buttons([("打开 LocalSend", #selector(phone)), ("选择已接收文件…", #selector(receive))])
        let content = window.contentView!; content.addSubview(stack); stack.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 28), stack.topAnchor.constraint(equalTo: content.topAnchor, constant: 24)])
        ProductTheme.apply(to: window)
    }
    @objc private func master() { ExternalTools.shared.chooseMaster(in: window) }
    @objc private func clips() { MaterialHandoff.shared.choose(.clips, in: window!) }
    @objc private func history() { ExternalTools.shared.open(.maccy) }
    @objc private func phone() { ExternalTools.shared.open(.localSend) }
    @objc private func receive() { MaterialHandoff.shared.choose(.phone, in: window!) }
}
