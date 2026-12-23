#!/usr/bin/env python3
"""Build and install Toolbox locally while retaining the previous application."""
from datetime import datetime
from pathlib import Path
import os
import plistlib
import shutil
import subprocess
import argparse

repo = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--build-only', action='store_true')
parser.add_argument('--preview', action='store_true')
parser.add_argument('--clipboard-test', action='store_true', help='Use an isolated named clipboard; requires --preview')
parser.add_argument('--output-dir', type=Path)
parser.add_argument('--preview-data-dir', type=Path, help='Isolated preview data directory; requires --preview')
args = parser.parse_args()
if args.clipboard_test and not args.preview: parser.error('--clipboard-test requires --preview')
if args.preview_data_dir and (not args.preview or not args.preview_data_dir.is_absolute()): parser.error('--preview-data-dir requires --preview and an absolute path')
stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
work = (args.output_dir or repo / '.work' / 'install-backups' / stamp).resolve()
app = work / ('工具箱预览.app' if args.preview else '工具箱.app')
if (app / "Contents/MacOS/JietuFanyi").exists():
    raise SystemExit('输出目录已有应用，请选择新目录：' + str(app))
contents = app / 'Contents'
(contents / 'MacOS').mkdir(parents=True, exist_ok=True)
(contents / 'Resources').mkdir(exist_ok=True)
compiler = subprocess.check_output(['xcrun', '--find', 'swiftc'], text=True).strip()
sdk = Path('/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk')
command = [compiler]
if sdk.exists():
    command.extend(['-sdk', str(sdk)])
command.extend(['-O', '-swift-version', '5', '-target', 'arm64-apple-macos14.0'])
command.extend(str(path) for path in sorted((repo / 'src').glob('*.swift')))
command.extend(['-o', str(contents / 'MacOS/JietuFanyi')])
print('正在编译工具箱…', flush=True)
subprocess.run(command, check=True)
info = plistlib.loads((repo / 'src/Info.plist').read_bytes())
if args.preview:
    info.update(CFBundleIdentifier='com.zurenze.toolbox.preview', CFBundleName='工具箱预览', CFBundleDisplayName='工具箱预览', ToolboxPreview=True, ToolboxDataDirectory=str(args.preview_data_dir or work / 'PreviewData'))
if args.clipboard_test:
    info.update(CFBundleIdentifier='com.zurenze.toolbox.clipboard-size-review', CFBundleDisplayName='中转站尺寸复测', ToolboxClipboardTest=True)
(contents / 'Info.plist').write_bytes(plistlib.dumps(info))
shutil.copy2(repo / 'src/AppIcon.icns', contents / 'Resources/AppIcon.icns')
for notice in ['LICENSE', 'THIRD_PARTY_NOTICES.md']:
    shutil.copy2(repo / notice, contents / 'Resources' / notice)
identifier = info['CFBundleIdentifier']
subprocess.run(['codesign', '--force', '--sign', '-', '--identifier', identifier, '-r=designated => identifier "' + identifier + '"', str(app)], check=True)
subprocess.run(['codesign', '--verify', '--deep', '--strict', str(app)], check=True)
if args.build_only or args.preview:
    print('构建已完成：' + str(app), flush=True)
    raise SystemExit(0)
target = Path('/Applications/工具箱.app')
legacy = Path('/Applications/截图翻译视频下载.app')
for path in [target, legacy]:
    if path.exists() and not path.is_symlink():
        info = plistlib.loads((path / 'Contents/Info.plist').read_bytes())
        if info.get('CFBundleIdentifier') != 'com.zurenze.desktop-translator':
            raise RuntimeError('安装位置已有其他应用，请先更换目标位置：' + str(path))
# Never interrupt another instance or its recording/download/copy jobs.
if subprocess.run(['pgrep', '-x', 'JietuFanyi'], stdout=subprocess.DEVNULL).returncode == 0:
    raise SystemExit('工具箱仍在运行。确认没有活动作业后正常退出再安装；新构建已保留。')
stage = target.with_name('工具箱.installing.app')
if stage.exists():
    raise SystemExit('安装暂存位置已存在，先核查：' + str(stage))
subprocess.run(['ditto', str(app), str(stage)], check=True)
subprocess.run(['codesign', '--verify', '--deep', '--strict', str(stage)], check=True)
backup = work / 'previous-工具箱.app'
if target.exists() and not target.is_symlink():
    subprocess.run(['cp', '-cR', str(target), str(backup)], check=True)
    shutil.rmtree(target)
try:
    stage.rename(target)
except Exception:
    if backup.exists() and not target.exists():
        subprocess.run(['ditto', str(backup), str(target)], check=True)
    raise
if legacy.exists() and not legacy.is_symlink():
    shutil.move(str(legacy), str(work / 'previous-截图翻译视频下载.app'))
if not os.path.lexists(legacy):
    legacy.symlink_to(target)
if legacy.is_symlink():
    subprocess.run(['chflags', '-h', 'hidden', str(legacy)], check=True)
subprocess.run(['open', str(target)], check=True)
print('工具箱已安装并启动。原应用备份保存在：' + str(work), flush=True)
