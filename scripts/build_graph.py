"""Build a knowledge graph for every study from the curated atlas data.

Writes:
  data/graph/<study>.json    nodes and edges for one study, read by the trial pages and the
                             Graph view; every edge names the source it rests on.
  data/knowledge-graph.jsonl one line per edge across all studies, each with a plain-English
                             sentence, for search, retrieval and training open models.

Node ids are "<type>:<key>" and are stable across releases; community items stored in
Supabase link to them (public.item_links.node_id), so do not rename them lightly.

  study:<project id>            system:<project id>/<system key>   finding:<evidence id>
  measure:<series id>           paper:<publication id>             person:<researcher id>
  person:author.<name slug>     topic:<slug>   crop:<slug>   practice:<slug>   domain:<slug>
"""
from collections import Counter, defaultdict
import json
import re
import unicodedata

GRAPH_SCHEMA = "organic-research-atlas/graph@1"
SITE_BASE_URL = "https://saurav12das.github.io/organic-research-atlas"
# An author not indexed as a researcher becomes a node once they have this many papers in a study's archive.
FREQUENT_AUTHOR_MIN = 3

# Plain-English verbs for each edge type, used in the JSONL sentences and the viewer's legend.
RELATIONS = {
    "compares": "compares",
    "uses-practice": "uses",
    "grows": "grows",
    "studies": "studies",
    "reports": "reports",
    "in-domain": "is about",
    "evidence-for": "is the paper behind",
    "backs": "gives the numbers behind",
    "measured-in": "was measured in",
    "about-topic": "is about",
    "about-crop": "concerns",
    "authored": "co-authored",
    "credited-at": "is credited at",
    "also-at": "also works at",
}


def slug(text):
    text = unicodedata.normalize("NFD", str(text or "")).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


CROP_DROP = re.compile(r"^(multiple|other|weed seeds?)\b", re.I)
# Weeds named in a paper's crop list are not crops.
NOT_CROPS = {"common lambsquarters", "smooth pigweed"}
CROP_ALIASES = {"corn": "maize", "grain rotations": "grain rotation", "oat": "oats"}


def crop_name(raw):
    """One label per crop: "Corn" and "corn" are maize; parentheses and catch-alls dropped."""
    text = re.sub(r"\s*\(.*?\)\s*", " ", str(raw or "")).strip()
    if not text or CROP_DROP.match(text):
        return None
    key = text.lower()
    if key in NOT_CROPS:
        return None
    key = CROP_ALIASES.get(key, key)
    return key[:1].upper() + key[1:]


def author_key(name):
    """"Das, S." and "Saurav Das" both become ("das", "s")."""
    name = str(name or "").strip()
    if "," in name:
        surname, rest = name.split(",", 1)
    else:
        parts = name.split()
        surname, rest = (parts[-1], " ".join(parts[:-1])) if len(parts) > 1 else (name, "")
    initial = re.sub(r"[^a-z]", "", slug(rest))[:1]
    return slug(surname), initial


def short_title(text, limit=72):
    text = str(text or "").strip()
    return text if len(text) <= limit else text[: limit - 1].rsplit(" ", 1)[0] + "…"


def paper_label(pub):
    authors = pub.get("authors") or []
    first = authors[0].split(",")[0].strip() if authors else "Anonymous"
    more = " et al." if len(authors) > 2 else (f" & {authors[1].split(',')[0].strip()}" if len(authors) == 2 else "")
    return f"{first}{more} {pub.get('year') or 'n.d.'}"


def fmt_value(value):
    return f"{value:,.0f}" if abs(value) >= 1000 else f"{value:g}"


class Graph:
    def __init__(self, study_id):
        self.study_id = study_id
        self.nodes = {}
        self.edges = {}

    def node(self, nid, ntype, label, **props):
        if nid not in self.nodes:
            self.nodes[nid] = {"id": nid, "type": ntype, "label": label, **{k: v for k, v in props.items() if v not in (None, "", [])}}
        return nid

    def edge(self, source, target, etype, **props):
        key = (source, target, etype)
        if key in self.edges or source == target:
            return
        self.edges[key] = {"source": source, "target": target, "type": etype, **{k: v for k, v in props.items() if v not in (None, "", [])}}

    def export(self):
        degree = Counter()
        for e in self.edges.values():
            degree[e["source"]] += 1
            degree[e["target"]] += 1
        nodes = sorted(self.nodes.values(), key=lambda n: n["id"])
        for n in nodes:
            n["degree"] = degree[n["id"]]
        return nodes, sorted(self.edges.values(), key=lambda e: (e["source"], e["target"], e["type"]))


def source_ref(sources, sid):
    s = sources.get(sid) or {}
    return {k: v for k, v in (("url", s.get("url")), ("doi", s.get("doi")), ("title", s.get("title"))) if v} or None


def study_graph(project, catalog, idx):
    pid = project["id"]
    g = Graph(pid)
    sources, people, projects = idx["sources"], idx["people"], idx["projects"]
    study = g.node(f"study:{pid}", "study", project["name"], url=project.get("page_url") or f"?trial={pid}",
                   detail=f"{project['design']} · {project['city']}, {project['country']} · {project['period']}",
                   year=project.get("start_year"))
    project_ref = source_ref(sources, project["sources"][0])

    # Management systems: the trial's treatments, then any other system a result series names.
    profile = project.get("profile") or {}
    systems = {}
    for order, tr in enumerate(profile.get("treatments") or [], start=1):
        # `order` marks the trial's own treatments, coloured as in its results charts.
        systems[tr["code"]] = g.node(f"system:{pid}/{tr['code']}", "system", f"{tr['name']} ({tr['code']})",
                                     tone=tr.get("tone"), order=order, detail=tr.get("fertility"))
        g.edge(study, systems[tr["code"]], "compares", cite=project_ref)
    for s in idx["series_by_project"][pid]:
        for sy in s["systems"]:
            if sy["key"] not in systems:
                systems[sy["key"]] = g.node(f"system:{pid}/{sy['key']}", "system", f"{sy['label']} ({sy['key']})", tone=sy.get("tone"))
                g.edge(study, systems[sy["key"]], "compares", cite=s.get("ref"))

    for practice in project.get("practices") or []:
        g.edge(study, g.node(f"practice:{slug(practice)}", "practice", practice), "uses-practice", cite=project_ref)
    for raw in project.get("crops") or []:
        name = crop_name(raw)
        if name:
            g.edge(study, g.node(f"crop:{slug(name)}", "crop", name), "grows", cite=project_ref)
    for topic in project.get("topics") or []:
        g.edge(study, g.node(f"topic:{slug(topic)}", "topic", topic), "studies", cite=project_ref)

    # Findings and the domains they speak to.
    for ev in idx["evidence_by_project"][pid]:
        ref = source_ref(sources, ev["source_id"])
        fid = g.node(f"finding:{ev['id']}", "finding", short_title(ev["outcome"], 60), year=ev.get("year"),
                     domain=ev["outcome_domain"], direction=idx["direction"](ev), detail=ev["finding"],
                     caveat=ev.get("limitation"), url=f"?view=evidence&finding={ev['id']}")
        g.edge(study, fid, "reports", cite=ref)
        dom = g.node(f"domain:{slug(ev['outcome_domain'])}", "domain", ev["outcome_domain"])
        g.edge(fid, dom, "in-domain", cite=ref)

    # Results by system: each series measures systems and may back a finding.
    for s in idx["series_by_project"][pid]:
        mid = g.node(f"measure:{s['id']}", "measure", s["measure"], unit=s["unit"], domain=s["outcome_domain"],
                     detail=s.get("note"), url=f"{project.get('page_url') or ''}#series-{s['id']}" if project.get("page_url") else None)
        ref = s.get("ref")
        g.edge(mid, g.node(f"domain:{slug(s['outcome_domain'])}", "domain", s["outcome_domain"]), "in-domain", cite=ref)
        for sy in s["systems"]:
            pts = [p for p in s["points"] if p["system"] == sy["key"]]
            values = "; ".join(
                f"{fmt_value(p['value'])}{'%' if s['kind'] == 'relative' else ''} in "
                f"{p['year_start'] if p['year_start'] == p['year_end'] else str(p['year_start']) + '–' + str(p['year_end'])}"
                for p in pts
            )
            g.edge(mid, systems[sy["key"]], "measured-in", cite=ref,
                   values=values or ("reference system" if sy["key"] == s["reference"] else None))
        if s.get("evidence_id"):
            g.edge(mid, f"finding:{s['evidence_id']}", "backs", cite=ref)

    # The publication archive: papers, their topics and crops, and the people who wrote them.
    pubs = idx["pubs_by_project"][pid]
    surname_hits = Counter()
    resolved = {}  # author string -> researcher id
    for pub in pubs:
        for rid in pub.get("researcher_ids") or []:
            person = people.get(rid)
            if not person:
                continue
            want = author_key(person["name"])
            for a in pub.get("authors") or []:
                if author_key(a) == want:
                    resolved[a] = rid
    for pub in pubs:
        for a in pub.get("authors") or []:
            if a not in resolved:
                surname_hits[a] += 1
    frequent = {a for a, n in surname_hits.items() if n >= FREQUENT_AUTHOR_MIN and "," in a}

    for pub in pubs:
        link = f"https://doi.org/{pub['doi']}" if pub.get("doi") else pub.get("url")
        ref = {k: v for k, v in (("url", link), ("doi", pub.get("doi")), ("title", pub["title"])) if v}
        paper = g.node(f"paper:{pub['id']}", "paper", paper_label(pub), title=pub["title"], year=pub.get("year"),
                       status=pub["status"], venue=pub.get("venue"), doi=pub.get("doi"), detail=pub.get("finding"),
                       url=(f"{project['page_url']}?pub={pub['id']}#publications" if project.get("page_url") else link))
        g.edge(study, paper, "reports", cite=ref)
        if pub.get("evidence_id"):
            g.edge(paper, f"finding:{pub['evidence_id']}", "evidence-for", cite=ref)
        for topic in pub.get("topics") or []:
            g.edge(paper, g.node(f"topic:{slug(topic)}", "topic", topic), "about-topic", cite=ref)
        for raw in pub.get("crops") or []:
            name = crop_name(raw)
            if name:
                g.edge(paper, g.node(f"crop:{slug(name)}", "crop", name), "about-crop", cite=ref)
        for a in pub.get("authors") or []:
            if a in resolved:
                rid = resolved[a]
                pnode = g.node(f"person:{rid}", "person", people[rid]["name"], url=f"?view=network&person={rid}", indexed=True)
            elif a in frequent:
                surname, initial = author_key(a)
                pnode = g.node(f"person:author.{surname}-{initial}", "person", a, indexed=False)
            else:
                continue
            g.edge(pnode, paper, "authored", cite=ref)

    # People credited at the study, and other studies they are credited at.
    for c in idx["contributions"]:
        rid = c["researcher_id"]
        if c["project_id"] != pid and f"person:{rid}" not in g.nodes:
            continue
        person = people[rid]
        pnode = g.node(f"person:{rid}", "person", person["name"], url=f"?view=network&person={rid}", indexed=True)
        other = projects[c["project_id"]]
        target = study if c["project_id"] == pid else g.node(
            f"study:{other['id']}", "study", other["name"], external=True,
            url=other.get("page_url") or f"?trial={other['id']}", detail=f"{other['design']} · {other['country']}")
        g.edge(pnode, target, "credited-at" if c["project_id"] == pid else "also-at",
               role=c["role"], institution=c["institution"], cite=source_ref(sources, c["source_id"]))
    return g


def sentence(edge, nodes, measure_units):
    s, t = nodes[edge["source"]], nodes[edge["target"]]
    sl, tl = s.get("title") or s["label"], t.get("title") or t["label"]
    kind = edge["type"]
    if kind == "reports" and t["type"] == "finding":
        caveat = f" Caveat: {t['caveat']}" if t.get("caveat") else ""
        return f"{sl} reported ({t.get('year') or 'n.d.'}): {t.get('detail', tl)}{caveat}"
    if kind == "reports":
        return f"{tl} ({t.get('year') or 'n.d.'}) is a publication from {sl}."
    if kind == "measured-in":
        unit = measure_units.get(edge["source"], "")
        values = edge.get("values") or ""
        if values == "reference system":
            return f"{sl}: {tl} is the reference system the other values are compared with."
        return f"{sl} ({unit}) in the {tl} system: {values}."
    if kind in ("credited-at", "also-at"):
        return f"{sl} is credited at {tl} as {edge.get('role', 'researcher')}, {edge.get('institution', '')}.".replace(", .", ".")
    if kind == "authored":
        return f"{sl} co-authored \u201c{tl}\u201d ({t.get('year') or 'n.d.'})."
    return f"{sl} {RELATIONS.get(kind, kind)} {tl}."


def build_graph_files(catalog, direction_fn=None):
    from build_trial_pages import direction  # same rule the pages use

    def dir_key(ev):
        way = direction(ev)
        return way[0] if way else "none"

    idx = {
        "sources": {s["id"]: s for s in catalog["sources"]},
        "people": {r["id"]: r for r in catalog["researchers"]},
        "projects": {p["id"]: p for p in catalog["projects"]},
        "contributions": catalog["contributions"],
        "direction": direction_fn or dir_key,
        "evidence_by_project": defaultdict(list),
        "series_by_project": defaultdict(list),
        "pubs_by_project": defaultdict(list),
    }
    for e in catalog["evidence"]:
        idx["evidence_by_project"][e["project_id"]].append(e)
    for s in catalog.get("series", []):
        idx["series_by_project"][s["project_id"]].append(s)
    for p in catalog.get("publications", []):
        idx["pubs_by_project"][p["project_id"]].append(p)

    license_info = (catalog.get("license") or {}).get("data") or {}
    files = {}
    lines = []
    seen = set()
    for project in sorted(catalog["projects"], key=lambda p: p["id"]):
        g = study_graph(project, catalog, idx)
        nodes, edges = g.export()
        counts = Counter(n["type"] for n in nodes)
        # Each citation is stored once; an edge names it by key.
        cites, cite_keys = {}, {}
        for e in edges:
            c = e.get("cite")
            if not c:
                continue
            sig = json.dumps(c, sort_keys=True)
            if sig not in cite_keys:
                cite_keys[sig] = f"c{len(cite_keys) + 1}"
                cites[cite_keys[sig]] = c
            e["cite_full"] = c
            e["cite"] = cite_keys[sig]
        files[f"data/graph/{project['id']}.json"] = json.dumps({
            "schema": GRAPH_SCHEMA,
            "version": catalog.get("version"),
            "reviewed_on": catalog.get("reviewed_on"),
            "license": license_info.get("id"),
            "study": project["id"],
            "counts": dict(sorted(counts.items())),
            "relations": RELATIONS,
            "cites": cites,
            "nodes": nodes,
            "edges": [{k: v for k, v in e.items() if k != "cite_full"} for e in edges],
        }, ensure_ascii=False, separators=(",", ":")) + "\n"

        by_id = {n["id"]: n for n in nodes}
        units = {n["id"]: n.get("unit", "") for n in nodes if n["type"] == "measure"}
        for e in edges:
            key = (e["source"], e["target"], e["type"])
            if key in seen:
                continue
            seen.add(key)
            s, t = by_id[e["source"]], by_id[e["target"]]
            lines.append(json.dumps({
                "study": project["id"],
                "subject": {"id": s["id"], "type": s["type"], "label": s["label"]},
                "predicate": e["type"],
                "object": {"id": t["id"], "type": t["type"], "label": t["label"]},
                "text": sentence(e, by_id, units),
                "cite": e.get("cite_full"),
                "license": license_info.get("id"),
                "dataset_version": catalog.get("version"),
            }, ensure_ascii=False, separators=(",", ":")))
    files["data/knowledge-graph.jsonl"] = "\n".join(lines) + "\n"
    return files
