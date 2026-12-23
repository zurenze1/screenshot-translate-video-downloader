#!/usr/bin/env python3
"""Check the real relay view graph with isolated data, without running the app delegate."""
from pathlib import Path
import plistlib
import subprocess
import tempfile

repo = Path(__file__).resolve().parent.parent
with tempfile.TemporaryDirectory(prefix="toolbox-relay-layout-") as temporary:
    work = Path(temporary)
    main = (repo / "src/main.swift").read_text()
    parts = main.rsplit("\nMainActor.assumeIsolated {", 1)
    assert len(parts) == 2
    (work / "AppTypes.swift").write_text(parts[0])
    (work / "Info.plist").write_bytes(plistlib.dumps({
        "CFBundleIdentifier": "com.zurenze.toolbox.relay-layout-check",
        "ToolboxPreview": True, "ToolboxClipboardTest": True,
        "ToolboxDataDirectory": str(work / "data"),
    }))
    command = ["xcrun", "swiftc", "-swift-version", "5"]
    sdk = Path("/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk")
    if sdk.exists():
        command += ["-sdk", str(sdk)]
    command += [str(path) for path in sorted((repo / "src").glob("*.swift")) if path.name != "main.swift"]
    command += [str(work / "AppTypes.swift"), str(repo / "scripts/check_relay_layout.swift"),
                "-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", str(work / "Info.plist"),
                "-o", str(work / "check-layout")]
    subprocess.run(command, check=True)
    subprocess.run([str(work / "check-layout")], check=True)
