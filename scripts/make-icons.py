#!/usr/bin/env python3
"""兼容入口：图标生成已统一到 scripts/make-icons.mjs（Node，零依赖）。

用法：python scripts/make-icons.py   （等价于 npm run icons）
"""

import pathlib
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
NODE = shutil.which("node") or "node"

raise SystemExit(subprocess.call([NODE, str(ROOT / "scripts" / "make-icons.mjs")]))
