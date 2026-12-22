# 工具箱（双端版）安装说明

在[正式发布记录](https://github.com/zurenze1/screenshot-translate-video-downloader/releases)中找到标有“双端版”的版本，展开附件。未看到对应附件时，该平台的安装包尚未发布。页面自动生成的 Source code 仅供开发使用。

| 电脑 | 选择的附件 | 安装方法 |
| --- | --- | --- |
| Windows 10 1709 或更新版本、Windows 11，64 位 Intel / AMD | 文件名以 `win32-x64.exe` 结尾 | 双击运行安装程序，按提示选择位置。 |
| macOS 13 或更新版本，苹果芯片 | `darwin-arm64.dmg` | 双击打开，将“工具箱（双端版）”拖进“应用程序”。 |
| macOS 13 或更新版本，Intel 芯片 | `darwin-x64.dmg` | 安装方法同上。 |

Mac 也可解压同架构的 ZIP 安装。点苹果菜单里的“关于本机”查看芯片。双端版可与旧 Mac 版并存，素材、设置和快捷键各自独立。两个版本同时运行时，部分快捷键可能冲突。

安装包随附视频工具和中英识字模型，无需另装 Python、Homebrew 或开发工具。Mac 使用本机临时签名，未经苹果公证。Windows 安装程序未签名。系统可能提示来源无法验证。请先确认仓库、版本，核对发布页 `SHA256SUMS.txt` 中对应文件的校验值。若来源有疑问、校验不同或设备策略不允许，请停止安装。

## 第一次使用

1. 打开“设置与权限”，查看组件与快捷键状态。截图、录屏按提示允许屏幕录制，收录麦克风声音另需麦克风权限。Mac 跨应用取词还需辅助功能权限。权限变更后可能需要退出并重开应用。系统声音取决于系统版本、来源与授权，若无声音可关闭这一选项重试。
2. 图片识字在本机完成。翻译需要联网，输入、选中或识别出的文字会发给 Google 翻译，失败时可能改用 MyMemory。请避免翻译敏感内容。
3. 中转站保存副本。导入 Eagle 前请先安装并启动 Eagle，打开目标素材库，确保本机 41595 端口服务可用。未安装 Eagle 不影响中转站使用。
4. 下载和在线片段处理依赖网络与网站授权。仅处理自己有权使用的素材。登录限制、验证和网站变化都可能影响结果。

## 从源码验证

开发者在相应系统和架构上使用 Node.js 24、系统自带的 curl 和 tar。首次构建需要联网。Windows 运行 PowerShell，Mac 打开终端，在仓库根目录依次执行以下命令。

```sh
cd desktop
npm ci --ignore-scripts
npm run prepare-vendor
npm run check
node --test test/backend.test.cjs
npm run build
npm run smoke
```

输出在 `desktop/dist/`。构建时重新核对组件、程序代码和许可。启动测试使用独立临时目录和合成素材，不会试录真实屏幕和麦克风。开发模式用 `npm start`，首次启动会获取 Electron。

[组件许可与源码](../THIRD_PARTY_NOTICES.md) · [旧版 Mac 3.3.6](https://github.com/zurenze1/screenshot-translate-video-downloader/releases/tag/v3.3.6)
