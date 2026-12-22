# 工具箱安装说明

| 电脑 | 获取安装包 | 安装方法 |
| --- | --- | --- |
| Windows 10 1709 或更新版本、Windows 11，64 位 Intel / AMD | [下载 Windows 4.0.0 安装程序](https://github.com/zurenze1/screenshot-translate-video-downloader/releases/download/v4.0.0/Toolbox-4.0.0-win32-x64.exe) | 下载后双击并按提示安装。 |
| macOS 14 或更新版本，苹果芯片 | [下载 Mac 3.3.6 原包](https://github.com/zurenze1/screenshot-translate-video-downloader/releases/download/v4.0.0/Toolbox-3.3.6-mac-arm64.zip) | 解压后将“工具箱”拖进“应用程序”。 |

可在[同一发布页](https://github.com/zurenze1/screenshot-translate-video-downloader/releases/tag/v4.0.0)核对安装包和校验值。Source code 是源码。Mac 用户可从苹果菜单里的“关于本机”查看芯片。已安装 Mac 3.3.6 无需更新，录屏需要 macOS 15 或更新版本。Mac 原包未附视频工具，使用视频功能请参照 [Mac 安装说明](../README.md#mac-安装)。

Windows 安装包随附视频工具和中英文识字模型，无需另装 Python 或开发工具。Windows 安装程序未签名，Mac 使用本地签名，未经苹果公证。系统可能提示来源无法验证。请先核对仓库、版本和发布页 `SHA256SUMS.txt` 中的校验值。若来源有疑问、校验不同或设备策略不允许，请停止安装。

## 第一次使用

单击桌面小悬浮入口展开工具卡，选择中转站、翻译框或录屏等工具。拖动入口可以调整位置。

1. Mac 首次使用会打开欢迎翻译框和工具卡，并尝试启用登录时打开。跨应用取词或改写需要辅助功能权限。可从菜单栏调整登录选项。Windows 在“更多”里的“设置与权限”查看快捷键和组件状态。
2. 截图或录屏时，按系统提示授予屏幕录制权限。开启麦克风收音另需麦克风权限。权限变更后可能要退出并重开应用。系统声音支持情况取决于系统、来源和授权。
3. 中转站保存副本。Mac 运行时自动收集系统新截图。Windows 默认关闭自动收集，可在“设置与权限”里开启。要归档到 Eagle，先启动 Eagle 并打开目标素材库，确保本机 41595 端口服务可用，再从中转站选择素材并点“存入 Eagle”。
4. 识字在本机完成。在线翻译会将待译文字发送给必应、谷歌或 MyMemory，服务不可用时可能切换引擎。macOS 26 及以上安装对应语言包后还可使用苹果本机翻译。避免用在线服务翻译敏感内容。
5. 下载和在线片段处理依赖网络与网站授权。只处理有权使用的素材。登录限制、验证和网站变化均可能影响结果。

## 从源码验证 Windows 版本

开发者使用 Node.js 24、Windows 自带的 curl 和 tar，执行以下命令。首次构建需要联网，输出在 `desktop/dist/`。

Windows 在 PowerShell 中运行下列命令。本机测试使用独立数据目录和合成素材。托管 Windows 构建另会实际安装生成的程序，使用专用测试窗口检查原生画面采集，用合成音检查混音。

```powershell
cd desktop
npm ci --ignore-scripts
npm run prepare-vendor
npm run check
node --test test/backend.test.cjs
node test/backend-windows.cjs
npm run build
npm run smoke
```

[组件许可与源码](../THIRD_PARTY_NOTICES.md) · [Mac 3.3.6 原包](https://github.com/zurenze1/screenshot-translate-video-downloader/releases/tag/v3.3.6)
