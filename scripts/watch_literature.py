"""Watch OpenAlex for recent peer-reviewed publications citing indexed trial DOIs.

Usage:
  python3 scripts/watch_literature.py --since-year 2024 --markdown literature-digest.md
"""
import argparse
import datetime
import json
from pathlib import Path
import sys
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
DATA_JSON = ROOT / "data" / "atlas.json"
USER_AGENT = "OrganicResearchAtlasWatcher/3.0 (mailto:maintainers@example.org)"


def fetch_json(url, timeout=15):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def lookup_openalex_id(doi, timeout):
    clean = doi.strip().lower()
    url = f"https://api.openalex.org/works/https://doi.org/{urllib.parse.quote(clean, safe='/')}?select=id,display_name,cited_by_count"
    data = fetch_json(url, timeout=timeout)
    return data.get("id"), data.get("cited_by_count", 0)


def fetch_citing_works(openalex_id, since_year, limit, timeout):
    short_id = openalex_id.rstrip("/").split("/")[-1]
    flt = f"cites:{short_id},from_publication_date:{since_year}-01-01"
    params = urllib.parse.urlencode({
        "filter": flt,
        "sort": "publication_date:desc",
        "per-page": str(limit),
        "select": "doi,display_name,publication_year,authorships,primary_location,cited_by_count",
    })
    url = f"https://api.openalex.org/works?{params}"
    return fetch_json(url, timeout=timeout).get("results", [])


def main():
    default_since = datetime.date.today().year - 1
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--since-year", type=int, default=default_since, help="Earliest publication year to include")
    parser.add_argument("--per-trial", type=int, default=5, help="Max candidate citing works per trial DOI")
    parser.add_argument("--timeout", type=int, default=15, help="HTTP timeout in seconds")
    parser.add_argument("--markdown", help="Optional path to write Markdown digest report")
    args = parser.parse_args()

    atlas = json.loads(DATA_JSON.read_text(encoding="utf-8"))
    sources = {s["id"]: s for s in atlas["sources"]}
    indexed_dois = {(s["doi"] or "").strip().lower() for s in atlas["sources"] if s.get("doi")}

    lines = [
        f"# Organic Research Atlas — Literature Watch ({datetime.date.today().isoformat()})",
        f"Candidate papers published since **{args.since_year}** citing foundational DOIs already indexed in the atlas.",
        "",
    ]

    total_candidates = 0
    errors = 0

    for project in atlas["projects"]:
        proj_dois = []
        for sid in project["sources"]:
            doi = (sources.get(sid) or {}).get("doi")
            if doi:
                proj_dois.append((sid, doi))
        for ev in atlas["evidence"]:
            if ev["project_id"] == project["id"]:
                doi = (sources.get(ev["source_id"]) or {}).get("doi")
                if doi and all(d != doi for _, d in proj_dois):
                    proj_dois.append((ev["source_id"], doi))
        if not proj_dois:
            continue

        candidates = []
        seen_new = set()
        for _, doi in proj_dois[:2]:
            try:
                oa_id, _ = lookup_openalex_id(doi, args.timeout)
                if not oa_id:
                    continue
                works = fetch_citing_works(oa_id, args.since_year, args.per_trial, args.timeout)
                for w in works:
                    w_doi = (w.get("doi") or "").removeprefix("https://doi.org/").strip().lower()
                    if not w_doi or w_doi in indexed_dois or w_doi in seen_new:
                        continue
                    seen_new.add(w_doi)
                    authors = [
                        (a.get("author") or {}).get("display_name", "")
                        for a in (w.get("authorships") or [])[:3]
                    ]
                    author_str = ", ".join(a for a in authors if a) or "Unknown authors"
                    venue = ((w.get("primary_location") or {}).get("source") or {}).get("display_name") or ""
                    candidates.append({
                        "title": w.get("display_name") or "Untitled",
                        "year": w.get("publication_year"),
                        "doi": w_doi,
                        "authors": author_str,
                        "venue": venue,
                    })
            except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
                errors += 1
                print(f"Warning: OpenAlex lookup skipped for {project['id']} ({doi}): {exc}", file=sys.stderr)

        if candidates:
            total_candidates += len(candidates)
            lines.append(f"## {project['name']} (`{project['id']}`)")
            for c in candidates[:args.per_trial]:
                venue_part = f" · *{c['venue']}*" if c["venue"] else ""
                lines.append(
                    f"- **{c['title']}** ({c['year']}){venue_part} — {c['authors']} · "
                    f"[doi:{c['doi']}](https://doi.org/{c['doi']})"
                )
            lines.append("")

    if total_candidates == 0:
        lines.append("_No new citing candidate papers found (or OpenAlex was unreachable in this environment)._")
        lines.append("")

    lines.append(f"Summary: {total_candidates} candidate paper(s) surfaced; {errors} lookup warning(s).")
    report = "\n".join(lines) + "\n"
    print(report)
    if args.markdown:
        Path(args.markdown).write_text(report, encoding="utf-8")


if __name__ == "__main__":
    main()
