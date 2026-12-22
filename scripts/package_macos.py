#!/usr/bin/env python3
"""Package the native app built from this checkout, never an old Release asset."""
import argparse
import hashlib
import plistlib
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('--output-dir', required=True, type=Path)
args = parser.parse_args()
repo = Path(__file__).resolve().parent.parent
out = args.output_dir.resolve()
subprocess.run(['python3', str(repo / 'scripts/install_toolbox.py'), '--build-only', '--output-dir', str(out / 'build')], check=True)
app = out / 'build/工具箱.app'
info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
assert info['CFBundleIdentifier'] == 'com.zurenze.desktop-translator' and not info.get('ToolboxPreview')
version = info['CFBundleShortVersionString']
archive = out / f'Toolbox-{version}-mac-arm64.zip'
subprocess.run(['ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', str(app), str(archive)], check=True)
digest = hashlib.sha256(archive.read_bytes()).hexdigest()
(out / f'Toolbox-{version}-mac-arm64.sha256').write_text(f'{digest}  {archive.name}\n')
print(f'{digest}  {archive.name}')
