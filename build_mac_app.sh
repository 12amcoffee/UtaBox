#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
BUILD_DIR="$ROOT_DIR/build"
DIST_DIR="$ROOT_DIR/dist"

echo "==> 1. Building frontend (web/dist)..."
(cd "$ROOT_DIR/web" && npm run build)

echo "==> 2. Syncing Python dependencies (including desktop group)..."
(cd "$ROOT_DIR/server" && uv sync --dev --group desktop)

echo "==> 3. Preparing bundled static ffmpeg..."
mkdir -p "$BUILD_DIR/bin"
FFMPEG_SRC="$(cd "$ROOT_DIR/server" && uv run python -c "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())")"
cp -f "$FFMPEG_SRC" "$BUILD_DIR/bin/ffmpeg"
chmod +x "$BUILD_DIR/bin/ffmpeg"

echo "==> 4. Generating macOS squircle UtaBox.icns app icon..."
SRC_ICON="$ROOT_DIR/web/public/logo.png"
if [[ -f "$SRC_ICON" ]]; then
  ICONSET_DIR="$BUILD_DIR/UtaBox.iconset"
  swift "$ROOT_DIR/scripts/generate_mac_icon.swift" "$SRC_ICON" "$ICONSET_DIR"
  iconutil -c icns "$ICONSET_DIR" -o "$BUILD_DIR/UtaBox.icns"
fi

echo "==> 5. Compiling UtaBox.app with PyInstaller..."
export PYINSTALLER_CONFIG_DIR="$BUILD_DIR/pyinstaller_cache"
mkdir -p "$PYINSTALLER_CONFIG_DIR"
rm -rf "$DIST_DIR/UtaBox" "$DIST_DIR/UtaBox.app" "$DIST_DIR/UtaBox.dmg"
(cd "$ROOT_DIR" && "$ROOT_DIR/server/.venv/bin/pyinstaller" --noconfirm --clean "$ROOT_DIR/utabox.spec")

echo "==> 6. Ad-hoc signing UtaBox.app..."
codesign --force --deep --sign - "$DIST_DIR/UtaBox.app"

echo "==> 7. Creating branded UtaBox.dmg installer..."
DMG_STAGE="$BUILD_DIR/dmg_stage"
DMG_TEMP="$BUILD_DIR/UtaBox_temp.dmg"
rm -rf "$DMG_STAGE" "$DMG_TEMP"
mkdir -p "$DMG_STAGE/.background"
cp -R "$DIST_DIR/UtaBox.app" "$DMG_STAGE/UtaBox.app"
ln -s /Applications "$DMG_STAGE/Applications"

swift "$ROOT_DIR/scripts/generate_dmg_bg.swift" "$BUILD_DIR/dmg_bg_1x.png" "$BUILD_DIR/dmg_bg_2x.png"
tiffutil -cathidpicheck "$BUILD_DIR/dmg_bg_1x.png" "$BUILD_DIR/dmg_bg_2x.png" -out "$DMG_STAGE/.background/background.tiff"

hdiutil create -volname "UtaBox" -srcfolder "$DMG_STAGE" -ov -format UDRW "$DMG_TEMP" >/dev/null
MOUNT_DIR="/Volumes/UtaBox"
if [[ -d "$MOUNT_DIR" ]]; then
  hdiutil detach "$MOUNT_DIR" -force >/dev/null || true
fi
hdiutil attach -readwrite -noverify -noautoopen "$DMG_TEMP" >/dev/null

osascript <<'EOF'
tell application "Finder"
  tell disk "UtaBox"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set the bounds of container window to {100, 100, 760, 568}
    set viewOptions to the icon view options of container window
    set arrangement of viewOptions to not arranged
    set icon size of viewOptions to 104
    set background picture of viewOptions to file ".background:background.tiff"
    set position of item "UtaBox.app" of container window to {185, 224}
    set position of item "Applications" of container window to {475, 224}
    close
    open
    update without registering applications
    delay 1
    close
  end tell
end tell
EOF

sync
hdiutil detach "$MOUNT_DIR" >/dev/null
hdiutil convert "$DMG_TEMP" -format UDZO -imagekey zlib-level=9 -ov -o "$DIST_DIR/UtaBox.dmg" >/dev/null
rm -f "$DMG_TEMP"

echo ""
echo "Build complete!"
echo "  App: $DIST_DIR/UtaBox.app"
echo "  DMG: $DIST_DIR/UtaBox.dmg"
