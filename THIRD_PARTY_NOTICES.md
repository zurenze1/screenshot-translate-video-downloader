# 工具箱 Windows 版第三方组件

应用自有代码采用 [MIT 许可](LICENSE)。以下组件保留各自许可，安装包内附许可正文。视频工具作为独立命令运行。Windows 安装目录中的 `resources` 包含本文件和 `vendor`。Mac 直接沿用[原版 3.3.6](https://github.com/zurenze1/screenshot-translate-video-downloader/releases/tag/v3.3.6)，未加入下列组件。

| 组件与版本 | 许可、对应源码和构建资料 |
| --- | --- |
| [Electron 45.8.2](https://github.com/electron/electron/tree/v45.8.2) | MIT，Chromium 等组件分别适用其许可。参见随包的 Electron 及 Chromium 许可。 |
| [yt-dlp 2026.12.12](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.12) | [源码与构建脚本](https://github.com/yt-dlp/yt-dlp/tree/2026.12.12)为 Unlicense，官方独立可执行文件整体为 GPL-3.0-or-later，含 yt-dlp-ejs 等依赖。见 `licenses/yt-dlp-*` 和同目录 GPL 第三版全文。 |
| [Deno 2.9.9](https://github.com/denoland/deno/tree/v2.9.9) | MIT，[官方可执行文件](https://github.com/denoland/deno/releases/tag/v2.9.9)。见 `licenses/Deno-MIT.md`。 |
| FFmpeg 和 ffprobe 9.0.2 | GPL-3.0-or-later。[对应源码](https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz)、[构建来源和封装流程](https://github.com/seansongx/ffmpeg-npm)。使用 @seankit 分发的 [Windows 构建](https://www.gyan.dev/ffmpeg/builds/)。原始地址、配置和摘要见 `licenses/ff*-build.json`，许可见 `licenses/ff*-GPL.txt`。 |
| [Tesseract.js 7.0.0](https://github.com/naptha/tesseract.js/tree/v7.0.0) 和 [Tesseract.js Core 7.0.0](https://github.com/naptha/tesseract.js-core) | Apache-2.0。工作线程、本地 WebAssembly 核心与生产依赖的许可位于 `vendor/ocr/node_modules` 各组件目录。 |
| [简体中文](https://registry.npmjs.org/@tesseract.js-data%2fchi_sim/1.0.0) 与 [英文](https://registry.npmjs.org/@tesseract.js-data%2feng/1.0.0) | @tesseract.js-data 1.0.0 封装包标注 MIT，使用 4.0.0_best_int 语言数据。[Tesseract 语言数据](https://github.com/tesseract-ocr/tessdata_fast)采用 Apache-2.0，许可全文同 Tesseract.js。 |

上述 `licenses` 位于 `vendor/<系统-架构>/`。独立程序未经修改，下载地址及 SHA-256 固定在 `desktop/scripts/vendor-lock.json`。识字依赖的版本和完整性摘要固定在 `desktop/package-lock.json`。开发时使用的 [electron-builder 26.18.0](https://github.com/electron-userland/electron-builder) 采用 MIT 许可，不作为应用运行时分发。

## tr46 0.0.3

The MIT License (MIT)

Copyright (c) Sebastian Mayr

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.


## Mac 外部协作应用（3.4.0）

以下应用由使用者另行安装，本安装包不捆绑它们的二进制或复制它们的实现源码。新增交接层通过 macOS 官方应用／文件打开接口连接独立应用，自有代码沿用 MIT。保留既有 Windows 随包组件声明，不能将本节当作改变其许可。

| 应用与验收版本 | 主项目许可与版权 | 官方源码与许可 |
| --- | --- | --- |
| LocalSend 1.19.1 | Apache-2.0，Tien Do Nam | [源码与许可](https://github.com/localsend/localsend/tree/v1.19.1) |
| LosslessCut 3.70.2 | GPL-2.0-only，Mikael Finstad；其随附 FFmpeg 与图标另有许可 | [源码与许可](https://github.com/mifi/lossless-cut/tree/v3.70.2) |
| Maccy 2.8.0 | MIT，Alex Rodionov | [源码与许可](https://github.com/p0deje/Maccy/tree/2.8.0) |

本轮修改为独立文件交接、手选完成文件的预览和副本导入、来源与内容去重记录及入口说明；未修改、重签名或重新分发上述三个应用。若后续复制源码或分发整包，应按实际采用的版本保留版权、完整许可证、适用的 NOTICE、修改说明及对应源码义务，并另核依赖和组合许可。
