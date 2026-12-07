"""Scaffold a new project, source, and researcher record from a DOI or manual flags.

Examples:
  python3 scripts/add_record.py --id long-term-uk --name "Broadbalk Organic Comparison" \
      --country "United Kingdom" --city "Harpenden" --region "Hertfordshire" \
      --lat 51.8 --lng -0.37 --doi 10.1038/s41586-000-00000-0 --dry-run

  python3 scripts/add_record.py --doi 10.1007/s13593-022-00843-y --lookup-only
"""
import argparse
import json
from pathlib import Path
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
CONTENT = ROOT / "content"
USER_AGENT = "OrganicResearchAtlas/2.0 (https://github.com/Saurav12das/organic-research-atlas)"


def slugify(text):
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug or "record"


def fetch_json(url, accept="application/json"):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept})
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def lookup_doi(doi):
    clean = doi.strip().removeprefix("https://doi.org/").removeprefix("http://doi.org/")
    url = f"https://api.crossref.org/works/{urllib.parse.quote(clean, safe='')}"
    data = fetch_json(url)["message"]
    title = (data.get("title") or ["Untitled study"])[0]
    authors = []
    for a in data.get("author", []):
        full = " ".join(part for part in (a.get("given"), a.get("family")) if part).strip()
        if not full:
            continue
        orcid = a.get("ORCID")
        if orcid:
            orcid = orcid.rstrip("/").split("/")[-1]
        affs = [af.get("name") for af in a.get("affiliation", []) if af.get("name")]
        authors.append({"name": full, "orcid": orcid, "institution": affs[0] if affs else "TODO: Institution"})
    year = None
    for field in ("published-print", "published-online", "issued", "created"):
        parts = (data.get(field) or {}).get("date-parts") or []
        if parts and parts[0]:
            year = parts[0][0]
            break
    first_surname = (data.get("author") or [{}])[0].get("family", "Authors")
    suffix = " et al." if len(authors) > 1 else ""
    short_title = f"{first_surname}{suffix} · {title}"
    return {
        "doi": clean,
        "url": f"https://doi.org/{clean}",
        "title": short_title,
        "full_title": title,
        "year": year,
        "authors": authors,
    }


def lookup_orcid(orcid):
    clean = orcid.strip().rstrip("/").split("/")[-1]
    url = f"https://pub.orcid.org/v3.0/{urllib.parse.quote(clean, safe='')}/person"
    data = fetch_json(url, accept="application/vnd.orcid+json")
    name_obj = data.get("name") or {}
    given = (name_obj.get("given-names") or {}).get("value") or ""
    family = (name_obj.get("family-name") or {}).get("value") or ""
    full_name = f"{given} {family}".strip()
    return {
        "orcid": clean,
        "name": full_name,
        "profile_url": f"https://orcid.org/{clean}",
    }


def main():
    meta = json.loads((CONTENT / "metadata.json").read_text(encoding="utf-8"))
    vocab = meta["vocabularies"]

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--doi", help="DOI to fetch bibliographic metadata from Crossref")
    parser.add_argument("--orcid", help="ORCID iD to fetch researcher metadata")
    parser.add_argument("--lookup-only", action="store_true", help="Print fetched metadata and exit")
    parser.add_argument("--id", help="Project slug ID (e.g. rothamsted-organic)")
    parser.add_argument("--name", help="Project display name")
    parser.add_argument("--design", default="Long-term field trial", choices=list(vocab["design_categories"].keys()))
    parser.add_argument("--period", default="Established YYYY")
    parser.add_argument("--start-year", type=int, default=None)
    parser.add_argument("--city", default="TODO: City")
    parser.add_argument("--region", default=None)
    parser.add_argument("--country", default="TODO: Country")
    parser.add_argument("--lat", type=float, default=0.0)
    parser.add_argument("--lng", type=float, default=0.0)
    parser.add_argument("--location-type", default="Trial town", choices=vocab["location_types"])
    parser.add_argument("--climate-zone", default=None, choices=vocab["climate_zones"])
    parser.add_argument("--soil-group", default=None, choices=vocab["soil_groups"])
    parser.add_argument("--outcome-domain", default="Soil carbon & quality", choices=vocab["outcome_domains"])
    parser.add_argument("--dry-run", action="store_true", help="Print generated JSON without writing files")
    args = parser.parse_args()

    doi_meta = None
    orcid_meta = None
    if args.doi:
        try:
            doi_meta = lookup_doi(args.doi)
        except urllib.error.URLError as exc:
            print(f"Crossref lookup failed: {exc}", file=sys.stderr)
            sys.exit(1)
    if args.orcid:
        try:
            orcid_meta = lookup_orcid(args.orcid)
        except urllib.error.URLError as exc:
            print(f"ORCID lookup failed: {exc}", file=sys.stderr)
            sys.exit(1)

    if args.lookup_only:
        print(json.dumps({"doi": doi_meta, "orcid": orcid_meta}, indent=2, ensure_ascii=False))
        return

    if not args.id or not args.name:
        parser.error("--id and --name are required unless --lookup-only is set")

    pid = slugify(args.id)
    project_path = CONTENT / "projects" / f"{pid}.json"
    if project_path.exists() and not args.dry_run:
        print(f"Error: {project_path} already exists.", file=sys.stderr)
        sys.exit(1)

    source_id = f"{pid}-source"
    new_source = {
        "id": source_id,
        "title": doi_meta["title"] if doi_meta else f"{args.name} · Primary source",
        "url": doi_meta["url"] if doi_meta else "https://example.org/TODO-replace-with-real-source",
        "doi": doi_meta["doi"] if doi_meta else None,
    }

    candidates = []
    if orcid_meta and orcid_meta["name"]:
        candidates.append({
            "name": orcid_meta["name"],
            "orcid": orcid_meta["orcid"],
            "profile_url": orcid_meta["profile_url"],
            "institution": "TODO: Institution",
        })
    elif doi_meta and doi_meta["authors"]:
        for a in doi_meta["authors"][:2]:
            candidates.append({
                "name": a["name"],
                "orcid": a["orcid"],
                "profile_url": f"https://orcid.org/{a['orcid']}" if a["orcid"] else None,
                "institution": a["institution"],
            })
    else:
        candidates.append({"name": "TODO: Researcher Name", "orcid": None, "profile_url": None, "institution": "TODO: Institution"})

    new_researchers = []
    contributions = []
    for idx, c in enumerate(candidates):
        rid = slugify(c["name"])
        new_researchers.append({
            "id": rid,
            "name": c["name"],
            "orcid": c["orcid"],
            "profile_url": c["profile_url"],
            "collaboration_signals": [],
        })
        contributions.append({
            "researcher_id": rid,
            "institution": c["institution"],
            "role": "Lead author" if idx == 0 else "Co-author",
            "source_id": source_id,
        })

    project_obj = {
        "id": pid,
        "name": args.name,
        "design": args.design,
        "period": args.period,
        "start_year": args.start_year,
        "city": args.city,
        "region": args.region,
        "country": args.country,
        "lat": args.lat,
        "lng": args.lng,
        "location_type": args.location_type,
        "focus": "TODO: Summarize the project design and research focus in 1-2 sentences.",
        "topics": ["Organic agriculture"],
        "practices": [],
        "crops": [],
        "soil": None,
        "soil_group": args.soil_group,
        "climate": None,
        "climate_zone": args.climate_zone,
        "nutrient_source": "TODO: Primary organic nutrient source (e.g., compost, manure, legumes)",
        "control_arm": "TODO: Comparator / control arm definition",
        "sources": [source_id],
        "contributions": contributions,
        "evidence": [
            {
                "id": f"{pid}-e1",
                "source_id": source_id,
                "year": doi_meta["year"] if doi_meta else args.start_year,
                "outcome_domain": args.outcome_domain,
                "exposure": "TODO: Exposure or organic treatment",
                "comparator": "TODO: Comparator or conventional control",
                "outcome": "TODO: Primary measured outcome",
                "finding": "TODO: Concise summary of published finding.",
                "limitation": "TODO: Key study limitations and generalizability bounds.",
                "measure": None,
                "estimate": None,
                "unit": None,
                "ci95_low": None,
                "ci95_high": None,
                "sampling_depth_cm": None,
                "esm_standardized": None,
                "transition_status": "Not applicable",
            }
        ],
    }

    if args.dry_run:
        print(json.dumps({
            "source": new_source,
            "researchers": new_researchers,
            "project": project_obj,
        }, indent=2, ensure_ascii=False))
        return

    sources = json.loads((CONTENT / "sources.json").read_text(encoding="utf-8"))
    existing_source_ids = {s["id"] for s in sources}
    if source_id not in existing_source_ids:
        sources.append(new_source)
        (CONTENT / "sources.json").write_text(json.dumps(sources, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    researchers = json.loads((CONTENT / "researchers.json").read_text(encoding="utf-8"))
    existing_res_ids = {r["id"] for r in researchers}
    added_r = 0
    for r in new_researchers:
        if r["id"] not in existing_res_ids:
            researchers.append(r)
            existing_res_ids.add(r["id"])
            added_r += 1
    if added_r:
        (CONTENT / "researchers.json").write_text(json.dumps(researchers, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    project_path.write_text(json.dumps(project_obj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Scaffolded {project_path.relative_to(ROOT)} (added {added_r} new researcher stub(s)).")
    print("Fill in TODO fields, then run: python3 scripts/build_data.py")


if __name__ == "__main__":
    main()
