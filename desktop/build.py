"""用 PyInstaller 打包桌面版：python desktop/build.py
Windows → dist/HabitTracker.exe（單一檔案）
macOS   → dist/HabitTracker.app
"""
import os
import sys
from pathlib import Path

import PyInstaller.__main__

here = Path(__file__).resolve().parent
root = here.parent
args = [
    "--noconfirm",
    "--clean",
    "--windowed",
    "--name", "HabitTracker",
    "--add-data", f"{root / 'web'}{os.pathsep}web",
    "--icon", str(here / "build" / "icon.png"),
    "--distpath", str(here / "dist"),
    "--workpath", str(here / "build-tmp"),
    "--specpath", str(here / "build-tmp"),
]
if sys.platform == "win32":
    args.append("--onefile")
if sys.platform == "darwin":
    args += ["--osx-bundle-identifier", "com.selfdiscipline.habittracker"]
args.append(str(here / "habit_tracker.py"))
PyInstaller.__main__.run(args)
