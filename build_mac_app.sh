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

echo "==> 4. Generating UtaBox.icns app icon..."
SRC_ICON="$ROOT_DIR/web/public/logo.png"
if [[ -f "$SRC_ICON" ]]; then
  sips -s format icns "$SRC_ICON" --out "$BUILD_DIR/UtaBox.icns" >/dev/null
fi

echo "==> 5. Compiling UtaBox.app with PyInstaller..."
export PYINSTALLER_CONFIG_DIR="$BUILD_DIR/pyinstaller_cache"
mkdir -p "$PYINSTALLER_CONFIG_DIR"
rm -rf "$DIST_DIR/UtaBox" "$DIST_DIR/UtaBox.app" "$DIST_DIR/UtaBox.dmg"
(cd "$ROOT_DIR" && "$ROOT_DIR/server/.venv/bin/pyinstaller" --noconfirm --clean "$ROOT_DIR/utabox.spec")

echo "==> 6. Ad-hoc signing UtaBox.app..."
codesign --force --deep --sign - "$DIST_DIR/UtaBox.app"

echo "==> 7. Creating UtaBox.dmg installer..."
DMG_STAGE="$BUILD_DIR/dmg_stage"
rm -rf "$DMG_STAGE"
mkdir -p "$DMG_STAGE"
cp -R "$DIST_DIR/UtaBox.app" "$DMG_STAGE/UtaBox.app"
ln -s /Applications "$DMG_STAGE/Applications"
hdiutil create -volname "UtaBox" -srcfolder "$DMG_STAGE" -ov -format UDZO "$DIST_DIR/UtaBox.dmg"

echo ""
echo "Build complete!"
echo "  App: $DIST_DIR/UtaBox.app"
echo "  DMG: $DIST_DIR/UtaBox.dmg"
