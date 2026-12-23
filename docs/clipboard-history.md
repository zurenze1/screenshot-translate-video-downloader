# Mac 复制历史

Mac 3.5.0（构建22）在原中转站中增加“复制历史”。首次每次启动默认关闭，点击“开启记录”后，只保存之后新复制的纯文字和完整网页链接。菜单栏也有“复制历史（内置）”入口，原 Maccy 外部入口已移除；Maccy本体、历史和启动项不由本功能修改。

支持全文/域名搜索、复制原文后自行粘贴、固定/取消固定、单条删除、清除未收藏和清除全部。默认未收藏最多1000条、7天，设置可调低；收藏最多100条；单条64千字节、总正文50兆字节。原文的空格、换行和链接参数保留，同文去重。

仅保存在现有应用数据根目录的 `clipboard-history.json`，不混入图片/视频/文件素材目录。暂停、锁屏、屏幕休眠、休眠和退出不记录，也不补采期间旧内容。检测间隔约0.5秒，快于间隔的复制可能遗漏。密码/临时标记、排除应用、来源不明、图片和文件负载会跳过；应用来源推断和标记不能保证识别所有敏感内容，请在复制未标记敏感文字前暂停。

不上传、不读取 Maccy 数据库、不迁移历史、不自动粘贴、不新增全局快捷键或启动项。清除文字不清除素材、系统剪贴板或 Maccy；系统备份或其他应用的副本另行管理。历史损坏时停止记录并保留原文件，不自动覆盖空库。

## 构建和隔离验证

系统 Swift 编译器与 SDK 应匹配。以下检查仅使用合成数据及专用命名剪贴板，不读取既有系统剪贴板：

```sh
xcrun swiftc -swift-version 5 src/ClipboardHistoryStore.swift src/ClipboardHistoryWatcher.swift scripts/check_clipboard_history.swift -o /tmp/check-clipboard
/tmp/check-clipboard "$TMPDIR/toolbox-clipboard-check"
python3 scripts/install_toolbox.py --preview --clipboard-test --preview-data-dir "$TMPDIR/toolbox-clipboard-review" --output-dir .work/clipboard-preview
```

如果本机默认 SDK 比编译器更新，为编译命令指定已安装且匹配的 SDK，不修改全局工具链。预览版和正式版使用同一组记录、监测与界面源文件；预览关闭截图监测和全局快捷键，`--clipboard-test` 仅将剪贴板替换为专用命名剪贴板。`--preview-data-dir` 只允许预览版和绝对路径，可用独立临时目录避免接触正式数据。

打开生成的“工具箱预览.app”，先点击“开启记录”，再逐条运行并等待窗口显示：

```sh
/tmp/check-clipboard --sample 1
/tmp/check-clipboard --sample 2
/tmp/check-clipboard --sample 3
/tmp/check-clipboard --sample 4
```

这四条分别写入三段合成脚本和 `example.com` 合成链接，仅写命名测试剪贴板。`--verify-sample 4` 可在窗口选中第四条并点击“复制原文”后核对原文。结束点击“暂停记录”，退出预览；正式应用每次启动默认关闭，不受测试开关影响。

`--system-roundtrip` 是明确选择的系统剪贴板合成闭环检查：先建立变化基线，不读旧内容，仅写入自己生成的测试文字后读取、再次复制并核对，结束停止采集。它会覆盖当前系统剪贴板，不能在未获测试授权时运行，不会尝试读取或恢复原内容。

单元检查覆盖开启基线、原文与链接、去重、自身复制、暂停/恢复、锁屏/休眠状态门、会话通知、敏感类型、数量/时长/大小、收藏、删除、原子存储及损坏保护。实际物理锁屏、较旧系统、Windows 原生界面需分别报告，不能用模拟通知或本机 Mac 编译替代。

Windows 源码和4.0.0发行路径保留，本轮未增加 Windows 剪贴板历史。完整本机版与公开裁剪版分开构建，禁止用公开裁剪包直接覆盖保留私有功能的本机安装。

## 中转站窗口尺寸

沿用3.4.0的760×620点内容区和660×500点最小外框，原有标题字体、素材布局与工具箱主页不变。每次打开时收回超出原尺寸的窗口，绿色缩放也使用原尺寸，靠屏幕边缘打开时保持在可用区域内。复制历史只压紧内部间距和正文预览，列表继续滚动。

`check_relay_geometry.swift`核原尺寸、超大框回收及屏幕边界，`python3 scripts/check_relay_layout.py`在隔离数据中直接构造真实中转站视图，核默认和最小尺寸的分类切换及按钮/搜索无裁切。
