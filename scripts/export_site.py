"""Copies the website into its own folder, with the app files it borrows.

    python scripts/export_site.py ../adms-website

Changes files in that folder only. It does not commit or publish anything.
"""

import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB, SITE = ROOT / "web", ROOT / "site"
MOVES = {
    "../web/css/tokens.css": "css/tokens.css", "../web/icons/icon.svg": "img/icon.svg", "../web/fonts/": "fonts/",
    'href="flow.css"': 'href="css/flow.css"', 'href="site.css"': 'href="css/site.css"', 'src="site.js"': 'src="js/site.js"',
}


def main() -> None:
    out = Path(sys.argv[1]).resolve()
    if not (out / ".git").exists():
        raise SystemExit(f"{out} is not a repository, so nothing was written")
    for name in ("css", "js", "img", "fonts"):
        (out / name).mkdir(exist_ok=True)

    def write(path: str, text: str) -> None:
        (out / path).write_text(text, encoding="utf-8", newline="\n")

    page = (SITE / "index.html").read_text(encoding="utf-8")
    for old, new in MOVES.items():
        page = page.replace(old, new)
    write("index.html", page)
    # Only the fonts that the page uses: headings, text, commands and the Hindi example.
    tokens = (WEB / "css/tokens.css").read_text(encoding="utf-8")
    keep = ("inter-latin", "manrope-latin", "plex-mono-latin", "noto-sans-devanagari")
    tokens = re.sub(r"@font-face\s*\{[^}]*\}\n?", lambda m: m[0] if any(k in m[0] for k in keep) else "", tokens)
    write("css/tokens.css", tokens)
    for name in ("site.css", "flow.css"):
        write(f"css/{name}", (SITE / name).read_text(encoding="utf-8"))
    for name in ("site.js", "flow.js", "globe.js", "area.js"):
        write(f"js/{name}", (SITE / name).read_text(encoding="utf-8").replace("../web/js/", "./"))
    for name in ("ui.js", "icons.js", "guidance.js", "scenes.js"):
        write(f"js/{name}", (WEB / "js" / name).read_text(encoding="utf-8"))
    for f in (SITE / "img").iterdir():
        shutil.copy(f, out / "img" / f.name)
    shutil.copy(WEB / "icons/icon.svg", out / "img/icon.svg")
    for name in ("inter-latin.woff2", "inter-OFL.txt", "manrope-latin.woff2", "manrope-OFL.txt", "plex-mono-latin.woff2", "plex-mono-OFL.txt",
                 "noto-sans-devanagari.woff2", "noto-OFL.txt"):
        shutil.copy(WEB / "fonts" / name, out / "fonts" / name)
    shutil.copy(SITE / "snapshot.json", out / "snapshot.json")
    left = [str(p.relative_to(out)) for p in out.rglob("*") if p.suffix in {".html", ".css", ".js"} and ".git" not in p.parts and "/web/" in p.read_text(encoding="utf-8")]
    print("Written to", out, "| still points at the app:", left or "nothing")


if __name__ == "__main__":
    main()
