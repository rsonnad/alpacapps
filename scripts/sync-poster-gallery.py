"""Build the offline archive from the public HTML, substituting only asset URLs."""
import html
import json
import re
import shutil
import sys
from pathlib import Path
from urllib.parse import quote

root = Path(sys.argv[1]).resolve()
site = Path(__file__).resolve().parents[1] / "rahulio/pages/daveposters"
archive = root / "All poster versions.html"
details = root / "Poster print and detail gallery.html"
if not details.exists() and "const versions=" in archive.read_text():
    shutil.copy2(archive, details)
rows, _ = json.JSONDecoder().raw_decode(details.read_text().split("const versions=", 1)[1])
assets = {row["title"]: row for row in rows}

def local_card(match):
    card = match.group()
    title = html.unescape(re.search(r"<figcaption>(.*?)</figcaption>", card)[1])
    row = assets.get(title)
    if row is None and 'data-kind="study"' in card and title.endswith(" study"):
        name = title.rsplit(" · ", 1)[-1].removesuffix(" study")
        row = {"Poster": f"Full poster model comparison/{name}.png"}
    if row is None and 'data-kind="edition"' in card:
        folder, poster, engine = title.split(" · ")
        row = {"Poster": f"{folder}/{poster}.png", "thumb": f"{folder}/Thumbnail {poster.split()[-1]}.webp"}
    if row is None:
        return card
    poster = root / row["Poster"]
    if not poster.is_file():
        return card
    url = quote(row["Poster"])
    card = re.sub(r' href="[^"]+"', f' href="{url}"', card)
    thumb = "data:image/jpeg;base64," + row["img"] if row.get("img") else quote(row.get("thumb", row["Poster"]))
    card = re.sub(r' src="[^"]+"', f' src="{thumb}"', card)
    if row.get("Scan") and (root / row["Scan"]).is_file():
        card = re.sub(r' data-scan="[^"]+"', f' data-scan="{quote(row["Scan"])}"', card)
    return card

source = (site / "index.html").read_text()
local = re.sub(r"<figure>.*?</figure>", local_card, source)
for name in ("song-imagery.html", "poster.pdf", "studies.html"):
    local = local.replace(f'href="{name}"', f'href="https://alpacaplayhouse.com/rahulio/pages/daveposters/{name}"')
local = local.replace('<div class="tools">', '<div class="tools"><a href="Poster%20print%20and%20detail%20gallery.html">Local print and detail files</a>')
archive.write_text(local)
redirect = (site / "full-poster-comparison.html").read_text()
(root / "Full poster model comparison/Comparison.html").write_text(
    redirect.replace("./?poster=", "../All%20poster%20versions.html?poster="))
