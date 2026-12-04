"""Validate the atlas source and rebuild its downloadable SQLite and CSV indexes."""
import csv
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from urllib.parse import urlparse

DATA = Path(__file__).resolve().parents[1] / "data"
SCHEMA = """
PRAGMA foreign_keys = ON;
CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE sources(id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL UNIQUE, doi TEXT);
CREATE TABLE researchers(id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE projects(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, design TEXT NOT NULL, period TEXT NOT NULL,
    start_year INTEGER, city TEXT NOT NULL, country TEXT NOT NULL,
    lat REAL NOT NULL CHECK(lat BETWEEN -90 AND 90), lng REAL NOT NULL CHECK(lng BETWEEN -180 AND 180),
    region TEXT, location_type TEXT NOT NULL, focus TEXT NOT NULL, soil TEXT, climate TEXT);
CREATE TABLE project_sources(project_id TEXT REFERENCES projects, source_id TEXT REFERENCES sources,
    PRIMARY KEY(project_id, source_id));
CREATE TABLE project_tags(project_id TEXT REFERENCES projects, kind TEXT NOT NULL, tag TEXT NOT NULL,
    PRIMARY KEY(project_id, kind, tag));
CREATE TABLE contributions(researcher_id TEXT REFERENCES researchers, project_id TEXT REFERENCES projects,
    institution TEXT NOT NULL, role TEXT NOT NULL, source_id TEXT NOT NULL REFERENCES sources,
    PRIMARY KEY(researcher_id, project_id));
CREATE TABLE evidence(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects,
    source_id TEXT NOT NULL REFERENCES sources, year INTEGER, exposure TEXT NOT NULL, comparator TEXT NOT NULL,
    outcome TEXT NOT NULL, finding TEXT NOT NULL, limitation TEXT NOT NULL, measure TEXT, estimate REAL,
    ci95_low REAL, ci95_high REAL, CHECK ((ci95_low IS NULL) = (ci95_high IS NULL)),
    CHECK (ci95_low IS NULL OR (estimate IS NOT NULL AND ci95_low <= estimate AND estimate <= ci95_high)));
CREATE VIEW shared_projects AS
    SELECT a.researcher_id AS researcher_a, b.researcher_id AS researcher_b, a.project_id,
           a.source_id AS source_a, b.source_id AS source_b
    FROM contributions a JOIN contributions b ON a.project_id=b.project_id
    AND a.researcher_id < b.researcher_id;
"""

def populate(db, atlas):
    db.executescript(SCHEMA)
    db.executemany("INSERT INTO metadata VALUES (?,?)", [
        ("schema_version", str(atlas["schema_version"])), ("reviewed_on", atlas["reviewed_on"])])
    for source in atlas["sources"]:
        url = urlparse(source["url"])
        if url.scheme != "https" or not url.hostname:
            raise ValueError(f"Invalid source URL for {source['id']}")
    for table in ("sources", "researchers", "projects", "contributions", "evidence"):
        # Column names come from our schema, so nested JSON fields are excluded.
        columns = [col[1] for col in db.execute(f"PRAGMA table_info({table})")]
        db.executemany(f"INSERT INTO {table} VALUES ({','.join(':' + c for c in columns)})", atlas[table])
    for project in atlas["projects"]:
        pid = project["id"]
        if not project["sources"] or not project["topics"]:
            raise ValueError(f"Missing project sources or topics for {pid}")
        db.executemany("INSERT INTO project_sources VALUES (?,?)", [(pid, s) for s in project["sources"]])
        for group in ("topics", "practices", "crops"):
            db.executemany("INSERT INTO project_tags VALUES (?,?,?)", [(pid, group, t) for t in project[group]])
    for table, key in [("researchers", "researcher_id"), ("projects", "project_id")]:
        orphan = db.execute(f"SELECT id FROM {table} EXCEPT SELECT {key} FROM contributions").fetchone()
        if orphan:
            raise ValueError(f"{orphan[0]} has no credited project relationship")
    db.commit()
    if db.execute("PRAGMA foreign_key_check").fetchall() or db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
        raise ValueError("Database integrity check failed")

def export_csv(path, atlas):
    people = {r["id"]: r for r in atlas["researchers"]}
    projects = {p["id"]: p for p in atlas["projects"]}
    sources = {s["id"]: s for s in atlas["sources"]}
    columns = ["id","name","role","institution","city","region","country","lat","lng","project_id","project",
               "study_design","period","topics","practices","crops","soil","climate","focus",
               "credit_source","project_sources","location_type","reviewed_on","start_year","website",
               "key_findings","study_limitations","publications"]
    with path.open("w", newline="", encoding="utf-8") as out:
        writer = csv.DictWriter(out, fieldnames=columns, lineterminator="\n")
        writer.writeheader()
        for c in atlas["contributions"]:
            p = projects[c["project_id"]]
            findings = [e for e in atlas["evidence"] if e["project_id"] == p["id"]]
            writer.writerow({
                "start_year": p["start_year"], "website": sources[c["source_id"]]["url"],
                "key_findings": " ".join(e["finding"] for e in findings),
                "study_limitations": " ".join(e["limitation"] for e in findings),
                "publications": "; ".join(sources[e["source_id"]]["title"] + "|" + sources[e["source_id"]]["url"] for e in findings),
                **{k:p[k] for k in ("city","region","country","lat","lng","period","soil","climate","focus","location_type")},
                **{k:"; ".join(p[k]) for k in ("topics","practices","crops")},
                **{k:c[k] for k in ("role","institution","project_id")},
                **people[c["researcher_id"]], "project": p["name"], "study_design": p["design"],
                "credit_source": sources[c["source_id"]]["url"],
                "project_sources": "; ".join(sources[s]["url"] for s in p["sources"]),
                "reviewed_on": atlas["reviewed_on"]})

if __name__ == "__main__":
    catalog = json.loads((DATA / "atlas.json").read_text(encoding="utf-8"))
    # Build from scratch and validate before replacing either published export.
    with TemporaryDirectory(dir=DATA) as folder:
        tmp = Path(folder)
        db = sqlite3.connect(tmp / "atlas.sqlite")
        try:
            populate(db, catalog)
        finally:
            db.close()
        export_csv(tmp / "researchers.csv", catalog)
        for name in ("atlas.sqlite", "researchers.csv"):
            (tmp / name).replace(DATA / name)
