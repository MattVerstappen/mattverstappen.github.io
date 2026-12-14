"""Generate lightweight WebP images used by the project cards on work.html / index.html.

For every project in projects/*/project.json:
  - each photoFiles entry gets a "<name>-thumb.webp" (160px tall, for the 80px card strip at 2x),
    and the project gets "photoThumbs": true so projects.js uses them;
  - a coverImage without a coverWebp gets a "<name>-700.webp" (700px wide) and "coverWebp" is set.

Existing files are skipped, so it is safe to re-run after adding a project.
Requires Pillow:  python -m pip install pillow
Usage:            python scripts/make-thumbs.py
"""
import json
import re
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PROJECTS = ROOT / "projects"
THUMB_H = 160
COVER_W = 700
QUALITY = 80


def save_webp(src: Path, dst: Path, *, height=None, width=None) -> bool:
    if dst.exists():
        return False
    with Image.open(src) as im:
        im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
        w, h = im.size
        if height and h > height:
            im = im.resize((round(w * height / h), height), Image.LANCZOS)
        elif width and w > width:
            im = im.resize((width, round(h * width / w)), Image.LANCZOS)
        im.save(dst, "WEBP", quality=QUALITY, method=6)
    return True


def set_key(text: str, key: str, value, after_key: str) -> str:
    """Insert or replace a top-level key, keeping the file's existing formatting."""
    literal = json.dumps(value)
    pat = re.compile(r'^(\s*)"' + re.escape(key) + r'"\s*:\s*[^\n]*?(,?)$', re.M)
    if pat.search(text):
        return pat.sub(lambda m: f'{m.group(1)}"{key}": {literal}{m.group(2)}', text, count=1)
    anchor = re.compile(r'^(\s*)"' + re.escape(after_key) + r'"\s*:\s*[^\n]*,$', re.M)
    m = anchor.search(text)
    if not m:
        raise ValueError(f'cannot find "{after_key}" to insert "{key}" after')
    return text[: m.end()] + f'\n{m.group(1)}"{key}": {literal},' + text[m.end():]


def main() -> int:
    made = 0
    for pj in sorted(PROJECTS.glob("*/project.json")):
        folder = pj.parent
        text = pj.read_text(encoding="utf-8")
        data = json.loads(text)
        changed = False

        photos = data.get("photoFiles") or []
        if photos:
            for f in photos:
                src = folder / f
                made += save_webp(src, folder / (src.stem + "-thumb.webp"), height=THUMB_H)
            if data.get("photoThumbs") is not True:
                text = set_key(text, "photoThumbs", True, "photoFiles")
                changed = True

        cover = data.get("coverImage")
        if cover and not data.get("coverWebp"):
            src = folder / cover
            name = src.stem + f"-{COVER_W}.webp"
            made += save_webp(src, folder / name, width=COVER_W)
            text = set_key(text, "coverWebp", name, "coverImage")
            changed = True

        if changed:
            json.loads(text)  # sanity check before writing
            pj.write_text(text, encoding="utf-8")
            print("updated", pj.relative_to(ROOT))
    print(f"{made} image(s) written")
    return 0


if __name__ == "__main__":
    sys.exit(main())
