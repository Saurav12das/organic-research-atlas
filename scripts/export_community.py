"""Export what program teams have published, for the open data and for training open models.

Reads the public `open_items` view of the Supabase project named in js/config.js (or in the
SUPABASE_URL and SUPABASE_ANON_KEY environment variables) with the public anon key, so it
sees exactly what any visitor sees: published, public items of listed programs. Nothing
private can come out of it.

Writes JSON Lines in the same shape as data/knowledge-graph.jsonl, one line per link from
an item into a study's graph, each with a plain-English sentence, the author's credit, the
item's licence and whether the author agreed to its use for training:

  python3 scripts/export_community.py                     every public item
  python3 scripts/export_community.py --training-only     only items whose authors opted in
  python3 scripts/export_community.py --out path.jsonl

Item node ids are "item:<uuid>"; the uuid is the row's primary key, so a later merge into
another database (OpenAgData) keeps every id and link as it is.
"""
from pathlib import Path
import argparse
import json
import os
import re
import sys
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = "organic-research-atlas/community@1"
VERBS = {
    "about": "is about",
    "supports": "supports",
    "contradicts": "contradicts",
    "extends": "extends",
    "uses-data-from": "uses data from",
    "method-for": "is a method for",
}
KIND_NAMES = {"paper": "paper", "finding": "finding", "dataset": "dataset", "method": "method",
              "update": "update", "event": "event"}


def read_config():
    url = os.environ.get("SUPABASE_URL", "")
    key = os.environ.get("SUPABASE_ANON_KEY", "")
    if url and key:
        return url.rstrip("/"), key
    text = (ROOT / "js" / "config.js").read_text(encoding="utf-8")
    block = re.search(r"supabase\s*:\s*\{(.*?)\}", text, re.S)
    if not block:
        return "", ""
    def field(name):
        m = re.search(name + r'\s*:\s*"([^"]*)"', block.group(1))
        return m.group(1) if m else ""
    return field("url").rstrip("/"), field("anonKey")


def fetch_items(url, key, page=500):
    rows, offset = [], 0
    while True:
        req = urllib.request.Request(
            f"{url}/rest/v1/open_items?select=*&order=published_at.asc,id.asc&limit={page}&offset={offset}",
            headers={"apikey": key, "Authorization": f"Bearer {key}", "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=60) as res:
            batch = json.load(res)
        rows.extend(batch)
        if len(batch) < page:
            return rows
        offset += page


def item_lines(row, site):
    kind = KIND_NAMES.get(row["kind"], row["kind"])
    credit = row.get("author_name") or "the program team"
    if row.get("author_affiliation"):
        credit += f", {row['author_affiliation']}"
    subject = {"id": f"item:{row['id']}", "type": "item", "kind": row["kind"], "label": row["title"]}
    cite = {"url": f"https://doi.org/{row['doi']}" if row.get("doi") else row.get("url") or
            f"{site}/?view=programs&program={row['program_id']}&item={row['id']}"}
    if row.get("doi"):
        cite["doi"] = row["doi"]
    base = {
        "schema": SCHEMA,
        "study": row.get("atlas_project_id") or row["program_id"],
        "program": row["program_id"],
        "subject": subject,
        "summary": row.get("summary"),
        "finding": row.get("finding"),
        "year": row.get("year"),
        "authors": row.get("authors"),
        "shared_by": credit,
        "published_at": row.get("published_at"),
        "license": row["license"],
        "training_consent": bool(row.get("training_consent")),
        "origin": row.get("origin"),
        "cite": cite,
    }
    links = row.get("links") or [{"node": f"study:{row.get('atlas_project_id') or row['program_id']}",
                                  "relation": "about", "label": row.get("program_name")}]
    for link in links:
        verb = VERBS.get(link["relation"], link["relation"])
        target = link.get("label") or link["node"]
        node_type = link["node"].split(":", 1)[0]
        yield {
            **base,
            "predicate": link["relation"],
            "object": {"id": link["node"], "type": node_type, "label": target},
            "text": f"{row['title']} ({kind} shared by {credit}) {verb} {target}.",
        }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", default=str(ROOT / "exports" / "community-items.jsonl"))
    ap.add_argument("--training-only", action="store_true", help="only items whose authors agreed to training use")
    args = ap.parse_args(argv)
    url, key = read_config()
    if not url or not key:
        sys.exit("No Supabase project: fill in supabase.url and supabase.anonKey in js/config.js, "
                 "or set SUPABASE_URL and SUPABASE_ANON_KEY.")
    site = "https://saurav12das.github.io/organic-research-atlas"
    rows = fetch_items(url, key)
    if args.training_only:
        rows = [r for r in rows if r.get("training_consent") and r.get("license") != "all-rights-reserved"]
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    n = 0
    with out.open("w", encoding="utf-8") as fh:
        for row in rows:
            for line in item_lines(row, site):
                fh.write(json.dumps(line, ensure_ascii=False) + "\n")
                n += 1
    print(f"{len(rows)} items, {n} links -> {out}")


if __name__ == "__main__":
    main()
