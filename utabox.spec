# -*- mode: python ; coding: utf-8 -*-

from pathlib import Path
from PyInstaller.utils.hooks import collect_data_files, collect_submodules

ROOT = Path(SPECPATH).resolve()

datas = [
    (str(ROOT / "web" / "dist"), "web/dist"),
]

for pkg in (
    "unidic_lite",
    "pykakasi",
    "pypinyin",
    "faster_whisper",
    "demucs",
    "certifi",
    "yt_dlp_ejs",
    "ytmusicapi",
):
    datas += collect_data_files(pkg)

binaries = []
ffmpeg_bin = ROOT / "build" / "bin" / "ffmpeg"
if ffmpeg_bin.is_file():
    binaries.append((str(ffmpeg_bin), "bin"))

hiddenimports = [
    "app.main",
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "aiosqlite",
    "fugashi",
    "unidic_lite",
    "pykakasi",
    "pypinyin",
    "yt_dlp",
    "yt_dlp_ejs",
    "ytmusicapi",
    "soundfile",
    "faster_whisper",
    "demucs",
    "rumps",
]
hiddenimports += collect_submodules("zeroconf")

icon_path = ROOT / "build" / "UtaBox.icns"

a = Analysis(
    [str(ROOT / "server" / "desktop_app.py")],
    pathex=[str(ROOT / "server")],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["tkinter", "matplotlib", "IPython", "jupyter"],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="UtaBox",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="UtaBox",
)

app = BUNDLE(
    coll,
    name="UtaBox.app",
    icon=str(icon_path) if icon_path.is_file() else None,
    bundle_identifier="com.utabox.app",
    info_plist={
        "CFBundleName": "UtaBox",
        "CFBundleDisplayName": "UtaBox",
        "CFBundleShortVersionString": "0.1.0",
        "CFBundleVersion": "0.1.0",
        "LSUIElement": True,
        "NSHighResolutionCapable": True,
        "NSLocalNetworkUsageDescription": (
            "UtaBox uses the local network so phones and tablets can connect to the karaoke remote."
        ),
    },
)
