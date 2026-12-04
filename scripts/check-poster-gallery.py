"""Check numbered poster entries, their sources, and the current gallery link."""
from html.parser import HTMLParser
from pathlib import Path
import re

site = Path(__file__).resolve().parents[1] / "rahulio/pages/daveposters"

class Gallery(HTMLParser):
    def __init__(self):
        super().__init__()
        self.entries = {}
        self.current = None
        self.caption = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "a" and "data-version" in attrs:
            self.entry = attrs
            version = attrs["data-version"]
            assert version not in self.entries, f"Duplicate gallery ID {version}"
            self.entries[version] = attrs
        if tag == "figcaption":
            self.caption = ""
        if attrs.get("id") == "current-poster":
            self.current = attrs["href"]

    def handle_data(self, data):
        if self.caption is not None:
            self.caption += data

    def handle_endtag(self, tag):
        if tag == "figcaption":
            self.entry["title"] = self.caption
            self.caption = None

gallery = Gallery()
gallery.feed((site / "index.html").read_text())
current = "v218"  # Starting revision for recorded parent history.
latest_edition = {}
ids = list(gallery.entries)
assert ids == [f"v{i}" for i in range(len(ids), 0, -1)], "Archive order or IDs changed"
for version in reversed(ids[:ids.index(current)]):
    entry = gallery.entries[version]
    title = entry["title"]
    assert re.match(r"Set [1-9]\d* - .+ · Poster [1-9]\d*\b", title), f"Missing set or poster number: {title}"
    parent = entry.get("data-parent")
    kind = entry.get("data-kind")
    assert parent in gallery.entries and int(parent[1:]) < int(version[1:]), f"Missing or invalid source for {version}"
    if kind == "study":
        assert title.startswith(gallery.entries[parent]["title"] + " · ") and title.endswith(" study"), f"Label {version} with its actual source and model"
    elif kind == "edition":
        engine = entry.get("data-engine")
        previous = gallery.entries.get(latest_edition.get(engine), {})
        same_set = entry.get("data-comparison-set")
        sibling = (same_set and same_set == previous.get("data-comparison-set")
                   and parent == previous.get("data-parent")
                   and title.split(" · ")[0] == previous["title"].split(" · ")[0])
        selected = gallery.entries[parent]
        selected_sibling = (previous.get("data-comparison-set")
                            and selected.get("data-comparison-set") == previous["data-comparison-set"]
                            and selected.get("data-engine") == engine
                            and selected.get("data-parent") == previous.get("data-parent"))
        assert engine and (parent in (current, latest_edition.get(engine)) or sibling or selected_sibling), f"Missing current source or engine for {version}"
        latest_edition[engine] = version
        assert title.endswith(" · " + entry["data-engine"]), f"Missing engine in {version} caption"
    else:
        assert kind == "revision" and parent == current, f"{version} must start from the latest revision {current}"
        current = version
        latest_edition.clear()
assert gallery.current == "?poster=" + current, f"Current poster link must open {current}"
comparison = (site / "full-poster-comparison.html").read_text()
assert 'http-equiv="refresh"' in comparison and "<script" not in comparison and "<dialog" not in comparison
print(f"Verified {len(ids)} archive entries. Current poster is {current}.")
