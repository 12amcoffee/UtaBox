from __future__ import annotations

import logging
from logging.handlers import RotatingFileHandler
import multiprocessing
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser

import rumps
import uvicorn


def _log_dir() -> Path:
    if sys.platform == "darwin":
        path = Path.home() / "Library" / "Logs" / "UtaBox"
    else:
        path = Path.home() / ".utabox" / "logs"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _setup_logging() -> Path:
    log_file = _log_dir() / "utabox.log"
    handlers: list[logging.Handler] = [
        RotatingFileHandler(log_file, maxBytes=2 * 1024 * 1024, backupCount=3, encoding="utf-8")
    ]
    if not getattr(sys, "frozen", False):
        handlers.append(logging.StreamHandler(sys.stderr))
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        handlers=handlers,
    )
    return log_file


def _configure_bundled_path() -> None:
    path_parts = os.environ.get("PATH", "").split(os.pathsep) if os.environ.get("PATH") else []
    extra_dirs: list[str] = []

    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        meipass = Path(sys._MEIPASS)
        bundled_bin = meipass / "bin"
        if bundled_bin.is_dir():
            extra_dirs.append(str(bundled_bin))

    # Fallback: common Homebrew / system paths in case GUI launch has a minimal PATH
    for candidate in ("/opt/homebrew/bin", "/usr/local/bin"):
        if Path(candidate).is_dir() and candidate not in path_parts:
            extra_dirs.append(candidate)

    if extra_dirs:
        os.environ["PATH"] = os.pathsep.join(extra_dirs + path_parts)

    # Last resort: if ffmpeg still isn't on PATH, use imageio-ffmpeg if available
    if not shutil.which("ffmpeg"):
        try:
            import imageio_ffmpeg  # type: ignore

            exe = Path(imageio_ffmpeg.get_ffmpeg_exe())
            if exe.is_file():
                shim_dir = _log_dir().parent / "UtaBoxBin"
                if sys.platform == "darwin":
                    shim_dir = Path.home() / "Library" / "Application Support" / "UtaBox" / "bin"
                shim_dir.mkdir(parents=True, exist_ok=True)
                shim_ffmpeg = shim_dir / "ffmpeg"
                if not shim_ffmpeg.exists():
                    shim_ffmpeg.symlink_to(exe)
                os.environ["PATH"] = f"{shim_dir}{os.pathsep}{os.environ.get('PATH', '')}"
        except Exception:
            pass


def _is_utabox_running(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1.0) as resp:
            return resp.status == 200
    except Exception:
        return False


def _is_port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.5)
        return sock.connect_ex(("127.0.0.1", port)) != 0


def _pick_port(preferred: int = 8000) -> int:
    if _is_port_free(preferred):
        return preferred
    for candidate in range(preferred + 1, preferred + 20):
        if _is_port_free(candidate):
            return candidate
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


class UtaBoxMenuBarApp(rumps.App):
    def __init__(self, port: int, log_file: Path) -> None:
        super().__init__("UtaBox", title="🎤 UtaBox", quit_button=None)
        self.port = port
        self.log_file = log_file
        self._server: uvicorn.Server | None = None
        self._server_thread: threading.Thread | None = None

        from app.api.routes_settings import get_lan_ip
        from app.main import create_app

        self.lan_ip = get_lan_ip()
        self.local_url = f"http://127.0.0.1:{self.port}"
        self.lan_remote_url = f"http://{self.lan_ip}:{self.port}/remote"

        self.fastapi_app = create_app()
        self.data_dir = Path(self.fastapi_app.state.settings_manager.config_path).parent
        self.cache_dir = Path(
            self.fastapi_app.state.settings_manager.get_settings().storage.cache_dir
        ).expanduser()

        status_item = rumps.MenuItem(f"Running on port {self.port}")
        status_item.set_callback(None)
        lan_item = rumps.MenuItem(f"Remote: {self.lan_remote_url}")
        lan_item.set_callback(None)

        self.menu = [
            status_item,
            lan_item,
            None,
            rumps.MenuItem("Open UtaBox", callback=self._open_home),
            rumps.MenuItem("Open TV Player", callback=self._open_tv),
            rumps.MenuItem("Open Phone Remote", callback=self._open_remote),
            rumps.MenuItem("Copy Phone Remote URL", callback=self._copy_remote_url),
            None,
            rumps.MenuItem("Open Data Folder", callback=self._open_data_dir),
            rumps.MenuItem("Open Cache Folder", callback=self._open_cache_dir),
            rumps.MenuItem("View Logs", callback=self._open_logs),
            None,
            rumps.MenuItem("Quit UtaBox", callback=self._quit),
        ]

        self._start_server()

    def _start_server(self) -> None:
        config = uvicorn.Config(
            self.fastapi_app,
            host="0.0.0.0",
            port=self.port,
            log_config=None,
            access_log=False,
        )
        self._server = uvicorn.Server(config)

        def _run() -> None:
            assert self._server is not None
            self._server.run()

        self._server_thread = threading.Thread(target=_run, name="utabox-uvicorn", daemon=True)
        self._server_thread.start()

        threading.Thread(target=self._open_when_ready, daemon=True).start()

    def _open_when_ready(self) -> None:
        deadline = time.monotonic() + 20.0
        while time.monotonic() < deadline:
            if _is_utabox_running(self.port):
                webbrowser.open(self.local_url)
                return
            time.sleep(0.2)
        webbrowser.open(self.local_url)

    def _open_home(self, _: rumps.MenuItem) -> None:
        webbrowser.open(self.local_url)

    def _open_tv(self, _: rumps.MenuItem) -> None:
        webbrowser.open(f"{self.local_url}/tv")

    def _open_remote(self, _: rumps.MenuItem) -> None:
        webbrowser.open(self.lan_remote_url)

    def _copy_remote_url(self, _: rumps.MenuItem) -> None:
        subprocess.run(["pbcopy"], input=self.lan_remote_url, text=True, check=False)
        rumps.notification("UtaBox", "Copied Phone Remote URL", self.lan_remote_url)

    def _open_data_dir(self, _: rumps.MenuItem) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        subprocess.run(["open", str(self.data_dir)], check=False)

    def _open_cache_dir(self, _: rumps.MenuItem) -> None:
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        subprocess.run(["open", str(self.cache_dir)], check=False)

    def _open_logs(self, _: rumps.MenuItem) -> None:
        subprocess.run(["open", str(self.log_file)], check=False)

    def _quit(self, _: rumps.MenuItem) -> None:
        if self._server is not None:
            self._server.should_exit = True
        if self._server_thread is not None and self._server_thread.is_alive():
            self._server_thread.join(timeout=3.0)
        rumps.quit_application()


def main() -> None:
    log_file = _setup_logging()
    _configure_bundled_path()

    preferred_port = int(os.environ.get("KARAOKE_PORT") or os.environ.get("PORT") or 8000)
    if _is_utabox_running(preferred_port):
        webbrowser.open(f"http://127.0.0.1:{preferred_port}")
        return

    port = _pick_port(preferred_port)
    os.environ["KARAOKE_PORT"] = str(port)

    app = UtaBoxMenuBarApp(port=port, log_file=log_file)
    app.run()


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
