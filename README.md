# 祖仁泽的工具箱

## Mac 3.5.0：中转站复制历史（审阅分支）

中转站新增“复制历史”：每次启动默认关闭，手动开启后保存新复制的纯文字和完整网页链接，支持全文/域名搜索、复制原文、固定收藏、删除和清除。仅本机保存；退出、暂停和锁屏期间不补采；不收图片、不导入 Maccy、不自动粘贴、不加启动项。默认未收藏1000条/7天（可调低），收藏最多100条，单条64千字节、总正文50兆字节。密码标记和排除应用会跳过，未标记敏感文字请先暂停。

[记录边界、隔离验收与构建方式](docs/clipboard-history.md)。

中转站新增“素材交接…”：选中本地视频交给 LosslessCut 做多段命名选段，也可直接选择外部母带；选中文件交给 LocalSend，由你选择设备发送。导出或接收完成后，明确选择本批文件，预览并确认保存副本。保留来源、保护重名、跳过站内已有的相同内容，继续使用原有 Eagle 归档。复制历史已内置，Maccy外部入口已移除；不自动卸载或修改第三方应用。

这三项是与已安装应用协作，不是内置的剪辑、互传或历史引擎；卸载对应应用后交接入口会说明缺失，原工具仍保留。无目录轮询、自动发送或第二套剪贴板记录，不启用 LosslessCut 实验性本机接口。应用运行时可能显示临时程序坞图标，本版不修改程序坞、登录项或第三方应用配置。

本分支原生 Mac 版本为 3.5.0，Windows 继续 4.0.0；稳定下载入口仍是下方已经发布的版本，3.5.0 尚未发布为稳定版。源码构建目标为 macOS 14，实际本机验证在 macOS 26，较早系统未实测；录屏需要 macOS 15。外部应用的最低系统要求另计。


## 按电脑系统下载

| 电脑 | 获取安装包 | 使用方法 |
| --- | --- | --- |
| Windows 64 位 Intel / AMD | [下载 Windows 4.0.0 安装程序](https://github.com/zurenze1/screenshot-translate-video-downloader/releases/download/v4.0.0/Toolbox-4.0.0-win32-x64.exe) | 下载后双击安装。 |
| 苹果芯片 Mac | [下载 Mac 3.3.6 原包](https://github.com/zurenze1/screenshot-translate-video-downloader/releases/download/v4.0.0/Toolbox-3.3.6-mac-arm64.zip) | 解压后将“工具箱”拖入“应用程序”。已有 3.3.6 无需更新。 |

Mac 需 macOS 14 或更新版本，录屏需 macOS 15。Windows 自带视频工具，Mac 版的视频组件需另装。Windows 未签名，Mac 使用本地签名，未经苹果公证。

[安装与权限](docs/desktop.md) · [两个安装包与校验值](https://github.com/zurenze1/screenshot-translate-video-downloader/releases/tag/v4.0.0) · [Windows 组件与许可](THIRD_PARTY_NOTICES.md)

下方保留 Mac 原版的更新、安装与源码编译说明。

## 3.3.6：修复录屏按钮白底白字

- 修复录完后“开始录制”和录制中的“停止录制”标题配色丢失，保持浅底深字。
- 准备与保存期间分别显示“正在准备…”和“正在保存…”，区分暂时不可点击与可以继续录制。

## 3.3.5：修复截图自动入站与录屏恢复

- 系统截图自动收集改为直接检查截图保存目录，不依赖 Spotlight 索引；等图片完整写入后再保存副本，失败自动重试，同一截图不重复收取。
- 打开中转站时重新读取文件；从其他应用返回时可正常唤起中转站。
- 录屏暂存已被移走时自动回到录制窗口；不可播放的录屏保留原文件并提示重新录制。
- 录屏预览增加“保留暂存，录下一段”，保留未保存片段后也可继续录制。

## 3.3.4：移除旧自媒体工作台入口

首页卡片、菜单、悬浮入口右键菜单和使用提示中的旧“自媒体工作台”入口已移除。其创作流程由现有IP工作台承接；IP工作台及其数据不属于工具箱安装包。其他工具与自定义入口保持原有功能。

## 3.3.3：修复部分抖音作品下载失败

抖音旧播放域名连接失败时，优先通过当前官方播放入口取得视频；保留原接口作为备用。仅迁移已知播放接口，CDN直链和签名参数保持原样。下载仍失败时显示实际连接或服务器错误，不再统一提示“地址失效”。

离线回归检查：`python3 scripts/check_douyin_playback.py`（无需联网）。

## 3.3.2：北京时间

首页欢迎卡片增加北京时间、日期和星期，按 `Asia/Shanghai` 自动刷新，保留系统时区与原有卡片布局。

## 3.3.1：视频素材采集

工具入口、悬浮菜单和窗口标题统一使用“视频素材采集”。快捷键仍为⌥V，链接解析、画质选择、片段截取以及原有保存位置、历史记录保持。

## 3.3.0 更新（2026-10-26）

新增区域 / 全屏录屏：电脑声音与麦克风独立选择。普通模式停止后可预览、命名并保存到中转站；快速模式停止后自动保存。录屏采用 Apple ScreenCaptureKit，需要 macOS 15 或更新版本，不依赖 ffmpeg。

中转站选中素材后，点击“存入 Eagle…”可读取本机 Eagle 文件夹，逐项命名并填写共同备注。导入后查询目标文件夹核对新增素材，保留中转站原件。请保持 Eagle 开启并载入素材库；这项功能不需要 API 密钥。

## 3.2.2 更新（2026-10-25）

修复翻译框、视频下载和片段截取在切换到其他应用后难以重新唤起、点击时消失或无法输入的问题。重新打开会恢复最小化的窗口并取得输入焦点；翻译框不再因失去焦点而自动关闭，已有文字与译文会保留。翻译框“固定”仍可切换置顶。

工具箱入口在集合窗口持有焦点时再次点击会收起；被其他应用遮挡时再次点击会恢复显示。

## 每个工具

| 工具 | 用途与入口 | 主要源码 |
|---|---|---|
| 翻译框 | 中英互译、选中文字翻译、截图识字；⌥A / ⌥D / ⌥S | [Translator.swift](src/Translator.swift)、[main.swift](src/main.swift) |
| 中转站 | 截图、图片、视频和文件副本；分类、搜索、批量复制、可恢复删除；⌥Z | [Shelf.swift](src/Shelf.swift)、[RelayStore.swift](src/RelayStore.swift) |
| 录屏 | 区域 / 全屏、电脑声音与麦克风、预览命名、快速存入中转站 | [ScreenRecorder.swift](src/ScreenRecorder.swift) |
| 存入 Eagle | 选中中转站素材 → 选文件夹 → 命名与备注 → 导入并核对 | [EagleExport.swift](src/EagleExport.swift) |
| 视频下载 | 粘贴链接、选择清晰度与保存位置、保存本机下载记录；⌥V | [Downloader.swift](src/Downloader.swift) |
| 片段截取 | 本地或在线片段截取、字幕处理、画面区域处理；⌥C | [ClipEditor.swift](src/ClipEditor.swift)、[Watermark.swift](src/Watermark.swift) |

这些工具共用同一个安装包，可从工具箱单独打开。

独立工具：**[人生档案](https://github.com/zurenze1/life-archive)**（[Mac 下载](https://github.com/zurenze1/life-archive/releases/latest)）。

本公开版按作者要求排除拾片与屏幕中文，其源码、资源和安装包均未加入。首页采用系统图标，未分发本机 Eagle 插画。

## Mac 安装

适用 Apple Silicon（M 系列）Mac。构建最低目标为 macOS 14，当前仅在本机 macOS 26 上验证。解压下载包，把“工具箱.app”拖到“应用程序”，再打开。

应用采用本机 ad hoc 签名，未做 Apple Developer ID 公证；首次打开可能需要在系统“隐私与安全性”中确认。截图、录屏和读取其他应用选中文字时，按需授予屏幕录制或辅助功能权限。只有开启麦克风时才会申请麦克风权限。录屏文件保存在本机，Eagle 仅使用 127.0.0.1 本机接口。

翻译框可使用 Apple 本机翻译；本机语言包可用性取决于系统版本。选择或回退到必应、谷歌、MyMemory 时，待翻译文本会发给相应服务。

视频下载需要 `yt-dlp`，合并、音频转换、片段截取需要 `ffmpeg`；这些组件未捆绑到安装包。使用 Homebrew 可执行：

```sh
brew install yt-dlp ffmpeg
```

不同网站可能要求登录或验证；不保证每个平台、每个链接均可下载。只处理你有权使用的内容。

## 录屏与 Eagle 使用

1. 打开“录屏”，选择屏幕和区域，分别设置电脑声音、麦克风。默认不录麦克风。
2. 点击“开始录制”，结束时点击“停止录制”，等待 MP4 写入完成。
3. 普通模式会打开预览，填写名称后“保存到中转站”。快速模式直接使用时间戳命名保存。
4. 关闭未保存的预览不会删除文件；本次运行重新打开录屏可继续保存。重启后可从“打开录屏暂存”找回。
5. 在中转站选择一个或多个素材，点击“存入 Eagle…”，选文件夹、命名、填写备注后导入。
6. 若提示未确认，请先在 Eagle 核对，再选择未入库项重试，避免重复导入。

本轮不含多个时间区间批量截取。录屏输出最高 3840 × 2160 范围内的 H.264 MP4、最高 30 帧；按区域比例等比缩放。

## Mac 从源码构建

需要 Python 3 与 Apple 命令行开发工具。双击 `安装.command` 会先编译、验签、保留旧应用备份再安装。仅构建而不安装：

```sh
python3 scripts/install_toolbox.py --build-only
```

构建结果及旧应用备份位于 `.work/install-backups/`，不进入源码仓库。截图、中转文件、下载记录、交接来源和去重清单、个人头像和自定义工具列表保存在本机；发布包不含作者的个人数据、Cookie或配置。

## 许可与来源

本仓库自有代码沿用 [MIT License](LICENSE)。录屏使用 Apple 官方 ScreenCaptureKit，开发时参考 [Nonstrict MIT 示例](https://github.com/nonstrict-hq/ScreenCaptureKit-Recording-example) 的坐标与 Retina 处理方式；没有复制未声明许可证的刘老大源码。Eagle 依据[官方本机 API 文档](https://api.eagle.cool/)独立接入。未捆绑的外部组件按各自许可使用。`docs/` 中的旧版演示保留作历史资料；当前功能与平台要求以本页和对应 Release 为准。


### Mac 工作流开发验证

```sh
xcrun swiftc -swift-version 5 src/HandoffStore.swift scripts/check_handoff.swift -o /tmp/check-handoff
/tmp/check-handoff
python3 scripts/install_toolbox.py --preview --output-dir .work/preview
python3 scripts/package_macos.py --output-dir .work/mac-package
```

预览版使用独立应用标识和独立素材目录，不启用截图收集、全局快捷键、欢迎授权或登录启动。安装器遇到仍运行的工具箱会保留新构建并停止，不再强制结束作业。工作流试用步骤见 [素材交接](docs/workflow-handoff.md)。
