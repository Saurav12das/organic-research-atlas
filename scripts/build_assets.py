"""Versioned script and style URLs, and the sizes of the downloadable files.

GitHub Pages serves every file with ``Cache-Control: max-age=600``. After a deploy, a normal
reload fetches the new page but may take its JavaScript from the browser cache for up to ten
minutes, so a new page can run with old modules (the Programs page needed a hard refresh for
this reason). Every page therefore loads its stylesheet, configuration and entry script with a
short hash of their contents (``?v=...``), and an import map gives every ES module the same
versioned URL whichever module imports it. A changed file gets a new URL and is fetched fresh;
an unchanged one stays cached.

``data/files.json`` records the size of each file the Data page offers, in bytes as saved. A
server that compresses text reports the smaller transfer size instead, which is not the size
of the file people download.
"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

# Files that change with the site, not third-party libraries (vendor/ keeps its own names).
MODULE_DIRS = ("js",)
STYLES = ("css/atlas.css",)
CLASSIC_SCRIPTS = ("js/config.js",)  # loaded with <script src>, not imported

DOWNLOADS = (
    "data/atlas.sqlite",
    "data/atlas.json",
    "data/series.csv",
    "data/researchers.csv",
    "data/publications.csv",
    "data/knowledge-graph.jsonl",
)

MAP_START = "<!-- versioned modules: written by scripts/build_data.py -->"
MAP_END = "<!-- /versioned modules -->"


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:10]


def modules(root: Path) -> list[str]:
    """Every ES module of the site, as a path from the site root."""
    found = []
    for folder in MODULE_DIRS:
        for path in sorted((root / folder).rglob("*.js")):
            rel = path.relative_to(root).as_posix()
            if rel not in CLASSIC_SCRIPTS:
                found.append(rel)
    return found


def versions(root: Path) -> dict[str, str]:
    """Content hash of every versioned file, by path from the site root."""
    names = modules(root) + list(STYLES) + list(CLASSIC_SCRIPTS)
    return {rel: digest(root / rel) for rel in names}


def import_map(root: Path, prefix: str) -> str:
    """The <script type="importmap"> block for a page whose path to the site root is `prefix`."""
    v = versions(root)
    imports = {f"{prefix or './'}{rel}": f"{prefix or './'}{rel}?v={v[rel]}" for rel in modules(root)}
    body = json.dumps({"imports": imports}, indent=2, ensure_ascii=False)
    return f'{MAP_START}\n  <script type="importmap">\n{body}\n  </script>\n  {MAP_END}'


def version_page(text: str, root: Path, prefix: str = "") -> str:
    """Point a page's stylesheet, configuration and entry module at their current versions and
    put the import map in its head. Idempotent: running it again changes nothing."""
    v = versions(root)
    for rel in list(STYLES) + list(CLASSIC_SCRIPTS) + modules(root):
        pattern = re.compile(r'((?:href|src)=")' + re.escape(prefix + rel) + r'(?:\?v=[0-9a-f]+)?(")')
        text = pattern.sub(lambda m, rel=rel: f"{m.group(1)}{prefix}{rel}?v={v[rel]}{m.group(2)}", text)
    block = import_map(root, prefix)
    if MAP_START in text:
        start = text.index(MAP_START)
        end = text.index(MAP_END, start) + len(MAP_END)
        text = text[:start] + block + text[end:]
    else:
        # Before the first script, so it is in place before any module loads.
        first = text.index("<script")
        line_start = text.rfind("\n", 0, first) + 1
        indent = text[line_start:first]
        text = text[:line_start] + indent + block + "\n" + text[line_start:]
    return text


def file_sizes(root: Path) -> str:
    """data/files.json: the size of each download, in bytes as saved."""
    sizes = {rel: (root / rel).stat().st_size for rel in DOWNLOADS if (root / rel).exists()}
    return json.dumps({
        "note": "Size of each download in bytes, as saved. A server that compresses text may send fewer bytes.",
        "files": sizes,
    }, indent=2) + "\n"
