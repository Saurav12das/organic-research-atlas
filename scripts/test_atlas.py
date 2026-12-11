"""Automated tests for content compilation, schema validation, and database integrity."""
import copy
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest

import build_data


class AtlasBuildTests(unittest.TestCase):
    def setUp(self):
        self.catalog = build_data.load_content()

    def test_compiled_counts_and_categories(self):
        self.assertGreaterEqual(len(self.catalog["projects"]), 20)
        self.assertGreaterEqual(len(self.catalog["researchers"]), 33)
        self.assertGreaterEqual(len(self.catalog["evidence"]), 20)
        self.assertEqual(self.catalog["schema_version"], 4)
        for p in self.catalog["projects"]:
            self.assertIn(p["category"], {"field", "diet", "cohort"})
            self.assertTrue(p["sources"])
            self.assertTrue(p["topics"])
            self.assertTrue(p["nutrient_source"])
            self.assertTrue(p["control_arm"])
        orcids = [r["orcid"] for r in self.catalog["researchers"] if r.get("orcid")]
        self.assertGreaterEqual(len(orcids), 5)

    def test_sqlite_constraints_and_views(self):
        with TemporaryDirectory() as tmp:
            db = sqlite3.connect(Path(tmp) / "test.sqlite")
            try:
                build_data.populate(db, self.catalog)
                shared = db.execute("SELECT COUNT(*) FROM shared_projects").fetchone()[0]
                self.assertGreater(shared, 0)
            finally:
                db.close()

    def test_rejects_estimate_without_measure(self):
        bad = copy.deepcopy(self.catalog)
        bad["evidence"][0]["estimate"] = 10.5
        bad["evidence"][0]["measure"] = None
        with TemporaryDirectory() as tmp:
            db = sqlite3.connect(Path(tmp) / "bad.sqlite")
            try:
                with self.assertRaises(sqlite3.IntegrityError):
                    build_data.populate(db, bad)
            finally:
                db.close()

    def test_rejects_inverted_confidence_interval(self):
        bad = copy.deepcopy(self.catalog)
        bad["evidence"][0]["measure"] = "Ratio"
        bad["evidence"][0]["estimate"] = 0.5
        bad["evidence"][0]["ci95_low"] = 0.6
        bad["evidence"][0]["ci95_high"] = 0.9
        with TemporaryDirectory() as tmp:
            db = sqlite3.connect(Path(tmp) / "bad.sqlite")
            try:
                with self.assertRaises(sqlite3.IntegrityError):
                    build_data.populate(db, bad)
            finally:
                db.close()

    def test_rejects_orphan_source(self):
        with TemporaryDirectory() as tmp:
            tmp_content = Path(tmp) / "content"
            (tmp_content / "projects").mkdir(parents=True)
            for name in ("metadata.json", "researchers.json", "sources.json"):
                (tmp_content / name).write_text((build_data.CONTENT / name).read_text(encoding="utf-8"), encoding="utf-8")
            for pf in (build_data.CONTENT / "projects").glob("*.json"):
                (tmp_content / "projects" / pf.name).write_text(pf.read_text(encoding="utf-8"), encoding="utf-8")
            sources = json.loads((tmp_content / "sources.json").read_text(encoding="utf-8"))
            sources.append({"id": "orphan-src", "title": "Unused", "url": "https://example.org/unused", "doi": None})
            (tmp_content / "sources.json").write_text(json.dumps(sources), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Unused orphan sources"):
                build_data.load_content(tmp_content)

    def test_rejects_invalid_doi(self):
        with TemporaryDirectory() as tmp:
            tmp_content = Path(tmp) / "content"
            (tmp_content / "projects").mkdir(parents=True)
            for name in ("metadata.json", "researchers.json", "sources.json"):
                (tmp_content / name).write_text((build_data.CONTENT / name).read_text(encoding="utf-8"), encoding="utf-8")
            for pf in (build_data.CONTENT / "projects").glob("*.json"):
                (tmp_content / "projects" / pf.name).write_text(pf.read_text(encoding="utf-8"), encoding="utf-8")
            sources = json.loads((tmp_content / "sources.json").read_text(encoding="utf-8"))
            sources[0]["doi"] = "not-a-doi"
            (tmp_content / "sources.json").write_text(json.dumps(sources), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Invalid DOI"):
                build_data.load_content(tmp_content)

    def test_publications_archive_and_cross_trial_bridges(self):
        pubs = self.catalog["publications"]
        self.assertGreaterEqual(len(pubs), 69)
        rodale_pubs = [p for p in pubs if p["project_id"] == "rodale-fst"]
        self.assertEqual(len(rodale_pubs), 71)
        bridged = {rid for p in rodale_pubs for rid in p["researcher_ids"]}
        for expected in ("saurav-das", "andrew-smith", "laurie-drinkwater", "matthew-ryan", "michel-cavigelli"):
            self.assertIn(expected, bridged)

        with TemporaryDirectory() as tmp:
            db = sqlite3.connect(Path(tmp) / "pubtest.sqlite")
            try:
                build_data.populate(db, self.catalog)
                pub_count = db.execute("SELECT COUNT(*) FROM publications").fetchone()[0]
                self.assertEqual(pub_count, len(pubs))
                link_count = db.execute("SELECT COUNT(*) FROM publication_researchers").fetchone()[0]
                self.assertGreaterEqual(link_count, 20)
                tag_count = db.execute("SELECT COUNT(*) FROM publication_tags").fetchone()[0]
                self.assertGreater(tag_count, 100)
            finally:
                db.close()

    def test_rejects_invalid_publication_evidence_link(self):
        with TemporaryDirectory() as tmp:
            tmp_content = Path(tmp) / "content"
            (tmp_content / "projects").mkdir(parents=True)
            for name in ("metadata.json", "researchers.json", "sources.json"):
                (tmp_content / name).write_text((build_data.CONTENT / name).read_text(encoding="utf-8"), encoding="utf-8")
            for pf in (build_data.CONTENT / "projects").glob("*.json"):
                (tmp_content / "projects" / pf.name).write_text(pf.read_text(encoding="utf-8"), encoding="utf-8")
            rodale = json.loads((tmp_content / "projects" / "rodale-fst.json").read_text(encoding="utf-8"))
            rodale["publications"][0]["evidence_id"] = "nonexistent-e99"
            (tmp_content / "projects" / "rodale-fst.json").write_text(json.dumps(rodale), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "unknown evidence_id"):
                build_data.load_content(tmp_content)

    def test_trial_page_generation_and_stewardship(self):
        import build_trial_pages

        rodale = next(p for p in self.catalog["projects"] if p["id"] == "rodale-fst")
        self.assertEqual(rodale.get("page_url"), "trials/rodale-fst/")
        self.assertEqual(rodale["stewardship"]["status"], "atlas_indexed")
        self.assertEqual(rodale["soil_group"], "Alfisol")

        pages = build_trial_pages.build_trial_pages(self.catalog, build_data.ROOT)
        self.assertIn("trials/rodale-fst/index.html", pages)
        html = pages["trials/rodale-fst/index.html"]
        self.assertIn("application/ld+json", html)
        self.assertIn("Rodale Institute Farming Systems Trial", html)
        self.assertIn("Organic Manure", html)
        self.assertIn("Claim institutional stewardship", html)
        self.assertIn("Laurie Drinkwater", html)
        # The page is complete without JavaScript: every archived paper is in the markup.
        rodale_pubs = [p for p in self.catalog["publications"] if p["project_id"] == "rodale-fst"]
        self.assertEqual(html.count('<article class="pub"'), len(rodale_pubs))
        for marker in ('id="trial-map"', 'id="pub-years"', 'id="pub-q"', 'id="pub-list"', 'id="trial-data"', 'id="pub-heat"'):
            self.assertIn(marker, html)
        # Results by system are readable without JavaScript too: one table per series, with its values.
        rodale_series = [s for s in self.catalog["series"] if s["project_id"] == "rodale-fst"]
        self.assertGreaterEqual(len(rodale_series), 1)
        self.assertEqual(html.count('<figure class="sr"'), len(rodale_series))
        for marker in ('id="results"', 'id="series-grid"', "$27,614", "108.9", "−62%", "reference"):
            self.assertIn(marker, html)
        # The page says which release and licence it belongs to.
        self.assertIn(f'version {self.catalog["version"]}', html)
        self.assertIn("CC BY 4.0", html)
        self.assertIn("../../css/atlas.css", html)
        self.assertIn("../../js/trial-page.js", html)

        with TemporaryDirectory() as tmp:
            tmp_content = Path(tmp) / "content"
            (tmp_content / "projects").mkdir(parents=True)
            for name in ("metadata.json", "researchers.json", "sources.json"):
                (tmp_content / name).write_text((build_data.CONTENT / name).read_text(encoding="utf-8"), encoding="utf-8")
            for pf in (build_data.CONTENT / "projects").glob("*.json"):
                (tmp_content / "projects" / pf.name).write_text(pf.read_text(encoding="utf-8"), encoding="utf-8")
            bad_rodale = json.loads((tmp_content / "projects" / "rodale-fst.json").read_text(encoding="utf-8"))
            bad_rodale["stewardship"]["status"] = "invalid_status"
            (tmp_content / "projects" / "rodale-fst.json").write_text(json.dumps(bad_rodale), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Unknown stewardship status"):
                build_data.load_content(tmp_content)

    def test_trial_design_states_its_replication_and_names_its_source(self):
        """Rodale FST has four replications since 2008 (eight before); the design text cites the paper it was checked against."""
        import re

        import build_trial_pages

        rodale = next(p for p in self.catalog["projects"] if p["id"] == "rodale-fst")
        profile = rodale["profile"]
        self.assertEqual(profile["replications"], "4 replications (8 until 2008)")
        design = profile["experimental_design"]
        self.assertIn("Split-split plot", design)
        self.assertIn("four replications", design)
        self.assertIn("eight replications", design)
        # Tillage x systems x entry points x replications gives the stated plot count.
        factors = [int(n) for n in re.search(r"(\d+) × (\d+) × (\d+) × (\d+) = (\d+) plots", design).groups()]
        self.assertEqual(factors[0] * factors[1] * factors[2] * factors[3], factors[4])
        self.assertEqual(factors[1], len(profile["treatments"]))
        self.assertEqual(f"{factors[4]} plots", profile["plot_count"])
        # No part of the record still describes the current trial as eight replications per system.
        record = (build_data.CONTENT / "projects" / "rodale-fst.json").read_text(encoding="utf-8")
        self.assertNotIn("8 replications per system", record)
        self.assertNotIn("Split since 2008", record)

        # The cited design source is one of the trial's sources and a verified paper in its archive.
        source_id = profile["design_source"]["source_id"]
        self.assertIn(source_id, rodale["sources"])
        source = next(s for s in self.catalog["sources"] if s["id"] == source_id)
        paper = next(
            p for p in self.catalog["publications"]
            if p["project_id"] == "rodale-fst" and (p.get("doi") or "").lower() == source["doi"].lower()
        )
        self.assertEqual(paper["status"], "verified")
        self.assertEqual(paper["doc_type"], "Journal article")

        html = build_trial_pages.build_trial_pages(self.catalog, build_data.ROOT)["trials/rodale-fst/index.html"]
        self.assertIn("72 plots, 4 replications (8 until 2008)", html)
        self.assertRegex(html, r'class="design-source">Design as described in <a [^>]*href="https://doi\.org/' + re.escape(source["doi"]))

        with TemporaryDirectory() as tmp:
            tmp_content = self._content_copy(tmp)
            path = tmp_content / "projects" / "rodale-fst.json"
            bad = json.loads(path.read_text(encoding="utf-8"))
            bad["profile"]["design_source"]["source_id"] = "nl-meta"
            path.write_text(json.dumps(bad), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "must cite one of the project's sources"):
                build_data.load_content(tmp_content)

    def _content_copy(self, tmp):
        tmp_content = Path(tmp) / "content"
        (tmp_content / "projects").mkdir(parents=True)
        for name in ("metadata.json", "researchers.json", "sources.json"):
            (tmp_content / name).write_text((build_data.CONTENT / name).read_text(encoding="utf-8"), encoding="utf-8")
        for pf in (build_data.CONTENT / "projects").glob("*.json"):
            (tmp_content / "projects" / pf.name).write_text(pf.read_text(encoding="utf-8"), encoding="utf-8")
        return tmp_content

    def test_series_are_exported_with_their_systems_and_points(self):
        series = self.catalog["series"]
        self.assertGreaterEqual(len(series), 8)
        project_ids = {p["id"] for p in self.catalog["projects"]}
        pub_ids = {p["id"] for p in self.catalog["publications"]}
        source_ids = {s["id"] for s in self.catalog["sources"]}
        for item in series:
            self.assertIn(item["project_id"], project_ids)
            keys = {s["key"] for s in item["systems"]}
            self.assertIn(item["reference"], keys)
            self.assertTrue(all(p["system"] in keys for p in item["points"]))
            # Every series can be traced to exactly one record that was read.
            self.assertNotEqual(item["source_id"] is None, item["publication_id"] is None)
            if item["publication_id"]:
                self.assertIn(item["publication_id"], pub_ids)
            else:
                self.assertIn(item["source_id"], source_ids)

        with TemporaryDirectory() as tmp:
            db = sqlite3.connect(Path(tmp) / "series.sqlite")
            try:
                build_data.populate(db, self.catalog)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM series").fetchone()[0], len(series))
                points = db.execute("SELECT COUNT(*) FROM series_points").fetchone()[0]
                self.assertEqual(points, sum(len(item["points"]) for item in series))
                # The difference from the reference system can be computed in SQL alone.
                row = db.execute(
                    """SELECT ROUND(100.0 * (p.value - r.value) / r.value, 1)
                       FROM series s
                       JOIN series_points p ON p.series_id = s.id AND p.system_key = 'MNR'
                       JOIN series_points r ON r.series_id = s.id AND r.system_key = s.reference_system
                            AND r.year_start = p.year_start AND r.year_end = p.year_end
                       WHERE s.id = 'rodale-fst-s6'"""
                ).fetchone()
                self.assertEqual(row[0], 28.1)
            finally:
                db.close()
            build_data.export_series_csv(Path(tmp) / "series.csv", self.catalog)
            lines = (Path(tmp) / "series.csv").read_text(encoding="utf-8").splitlines()
            self.assertEqual(len(lines) - 1, sum(len(item["points"]) for item in series))

    def test_series_agree_with_the_findings_they_back(self):
        """Values copied from a paper's tables must reproduce the gap its finding states."""
        series = {item["id"]: item for item in self.catalog["series"]}
        findings = {item["id"]: item for item in self.catalog["evidence"]}

        def mean(item, systems, start):
            values = [p["value"] for p in item["points"] if p["system"] in systems and p["year_start"] == start]
            self.assertEqual(len(values), len(systems))
            return sum(values) / len(values)

        # SysCom India: four systems over two measured crop cycles, so the series draws as lines.
        cotton = series["syscom-india-s1"]
        periods = sorted({(p["year_start"], p["year_end"]) for p in cotton["points"]})
        self.assertEqual(periods, [(2007, 2008), (2009, 2010)])
        self.assertEqual(len(cotton["points"]), 8)
        self.assertTrue(all(p["time_basis"] == "measured" for p in cotton["points"]))
        organic, conventional = ("BIODYN", "BIOORG"), ("CON", "CONBTC")
        gap = 100 * (mean(cotton, organic, 2007) / mean(cotton, conventional, 2007) - 1)
        self.assertEqual(round(gap), findings[cotton["evidence_id"]]["estimate"])
        # The paper's abstract also states the wheat gap (-27%) and both gross margin swings (+29%, +25%).
        wheat = series["syscom-india-s3"]
        self.assertEqual(round(100 * (mean(wheat, organic, 2007) / mean(wheat, conventional, 2007) - 1)), -27)
        margin = series["syscom-india-s4"]
        self.assertEqual(round(100 * (mean(margin, conventional, 2007) / mean(margin, organic, 2007) - 1)), 29)
        self.assertEqual(round(100 * (mean(margin, organic, 2009) / mean(margin, conventional, 2009) - 1)), 25)

        berries = series["watsonville-s1"]
        gap = 100 * (mean(berries, ("ORG",), 2004) / mean(berries, ("CON",), 2004) - 1)
        self.assertEqual(round(gap, 1), findings[berries["evidence_id"]]["estimate"])

        # Rodale FST: the whole-farm profit gap, and the two drought-year maize yields the finding quotes.
        profit = series["rodale-fst-s1"]
        gap = 100 * (mean(profit, ("LOW",), 1981) / mean(profit, ("CNV",), 1981) - 1)
        self.assertEqual(round(gap, 1), findings[profit["evidence_id"]]["estimate"])
        drought = series["rodale-fst-s4"]
        text = findings[drought["evidence_id"]]["finding"]
        for system in ("MNR", "LEG"):
            self.assertIn(f"{100 + mean(drought, (system,), 1999):.0f}%", text)
        # The soybean results from the same drought year, and the range that spans all four.
        soybean = series["rodale-fst-s8"]
        self.assertEqual(soybean["evidence_id"], drought["evidence_id"])
        for system in ("MNR", "LEG"):
            self.assertIn(f"{100 + mean(soybean, (system,), 1999):.0f}%", text)
        values = [p["value"] for s in (drought, soybean) for p in s["points"]]
        finding = findings[drought["evidence_id"]]
        self.assertEqual((finding["estimate_low"], finding["estimate_high"]), (min(values), max(values)))

    def test_numbers_are_shown_whichever_way_they_point(self):
        """A finding that quotes a percentage carries a number, links the values behind it, or says why not.

        Before this rule, only results that were lower for the organic system had a number box:
        positive results such as +16 to +132% soil carbon were reported as ranges, which the
        schema could not hold, and stayed in the text.
        """
        import re

        import build_trial_pages

        linked = {s["evidence_id"] for s in self.catalog["series"] if s.get("evidence_id")}
        quotes = re.compile(r"\d\s?%|percentage points|\d+ points")
        for e in self.catalog["evidence"]:
            if not quotes.search(e["finding"]):
                continue
            numbered = e.get("estimate") is not None or e.get("estimate_low") is not None
            with self.subTest(finding=e["id"]):
                self.assertTrue(numbered or e["id"] in linked or e.get("estimate_note"),
                                "quotes a percentage but has no number box, no linked values and no note")

        # Every number names what it measures, and a number the atlas computed says so.
        for e in self.catalog["evidence"]:
            if e.get("estimate") is not None or e.get("estimate_low") is not None:
                self.assertTrue(e.get("estimate_label"), e["id"])

        # On the FST page, the positive ranges are shown as prominently as the negative values.
        html = build_trial_pages.build_trial_pages(self.catalog, build_data.ROOT)["trials/rodale-fst/index.html"]
        for value in ("+16 to +132%", "−62 to +96%", "more than +40%", "more than 4–6×", "−25%", "−7.6%"):
            self.assertIn(f"<strong>{value}</strong>", html)

    def test_direction_follows_the_interval_and_the_range(self):
        import build_trial_pages

        rr = {"measure": "Adjusted relative risk", "unit": "RR", "estimate": 1.03, "ci95_low": 0.99, "ci95_high": 1.07}
        self.assertEqual(build_trial_pages.direction(rr)[0], "zero")
        self.assertEqual(build_trial_pages.direction({**rr, "ci95_low": 1.02, "ci95_high": 1.15})[0], "pos")
        pct = {"measure": "Percent difference", "unit": "%"}
        self.assertEqual(build_trial_pages.direction({**pct, "estimate_low": 16, "estimate_high": 132})[0], "pos")
        self.assertEqual(build_trial_pages.direction({**pct, "estimate_low": -41, "estimate_high": -19})[0], "neg")
        self.assertEqual(build_trial_pages.direction({**pct, "estimate_low": -62, "estimate_high": 96})[0], "mixed")
        points = {"measure": "Risk difference, percentage points", "unit": "pp", "estimate": -30, "ci95_low": -37, "ci95_high": -23}
        self.assertEqual(build_trial_pages.direction(points)[0], "neg")
        self.assertEqual(build_trial_pages.estimate_parts(points)["value"], "−30 points")

    def test_rejects_malformed_numbers(self):
        good = {"id": "x", "measure": "Percent difference", "unit": "%", "estimate_low": 16, "estimate_high": 132,
                "estimate_label": "Soil carbon"}
        build_data.check_estimate(good)
        cases = {
            "go together": {**good, "estimate_high": None},
            "replaces a single estimate": {**good, "estimate": 20},
            "must be below": {**good, "estimate_low": 132, "estimate_high": 16},
            "needs its measure": {**good, "measure": None},
            "needs an estimate_label": {**good, "estimate_label": " "},
            "describe a number": {"id": "x", "estimate_label": "Soil carbon"},
            "Unknown estimate_qualifier": {**good, "estimate_qualifier": "roughly"},
        }
        for message, bad in cases.items():
            with self.subTest(message), self.assertRaisesRegex(ValueError, message):
                build_data.check_estimate(bad)

    def test_findings_linked_from_the_archive_cite_the_same_paper(self):
        """A paper in a study's archive that backs a finding must be the paper the finding cites."""
        sources = {item["id"]: item for item in self.catalog["sources"]}
        findings = {item["id"]: item for item in self.catalog["evidence"]}
        linked = [pub for pub in self.catalog["publications"] if pub.get("evidence_id")]
        self.assertGreaterEqual(len(linked), 18)
        for pub in linked:
            finding = findings[pub["evidence_id"]]
            source = sources[finding["source_id"]]
            self.assertEqual(pub["status"], "verified", pub["id"])
            self.assertEqual(finding["year"], pub["year"], pub["id"])
            if pub.get("doi"):
                self.assertEqual((source.get("doi") or "").lower(), pub["doi"].lower(), pub["id"])
        # One finding per archived paper, so a single paper cannot be counted twice.
        self.assertEqual(len({pub["evidence_id"] for pub in linked}), len(linked))
        cited = [finding["source_id"] for finding in findings.values() if finding["project_id"] == "rodale-fst"]
        self.assertEqual(len(cited), len(set(cited)))

    def test_rejects_malformed_series(self):
        def broken(change, message):
            with TemporaryDirectory() as tmp:
                tmp_content = self._content_copy(tmp)
                path = tmp_content / "projects" / "rodale-fst.json"
                project = json.loads(path.read_text(encoding="utf-8"))
                change(project["series"])
                path.write_text(json.dumps(project), encoding="utf-8")
                with self.assertRaisesRegex(ValueError, message):
                    build_data.load_content(tmp_content)

        broken(lambda s: s[0]["points"][0].update(system="NOPE"), "unknown system")
        broken(lambda s: s[0].update(reference="NOPE"), "is not one of its systems")
        broken(lambda s: s[0].update(publication_id="rodale-fst-p999"), "unknown publication_id")
        broken(lambda s: s[0].update(source_id="pa-carbon"), "exactly one of source_id or publication_id")
        broken(lambda s: s[0]["points"][0].update(value="27,614"), "must be a number")
        broken(lambda s: s[0]["points"][0].update(year_start=1995), "Out-of-range period")
        broken(lambda s: s[0]["points"].pop(), "missing points")
        broken(lambda s: s[0]["points"].append(dict(s[0]["points"][0])), "repeats the point")
        # A relative series is measured against its reference, which therefore has no value of its own.
        broken(lambda s: s[3]["points"].append({"system": "CNV", "year_start": 1999, "year_end": 1999, "time_basis": "measured", "value": 0}),
               "cannot have points")

    def test_release_files_agree_on_version_and_licence(self):
        root = build_data.ROOT
        version = self.catalog["version"]
        self.assertRegex(version, r"^\d+\.\d+\.\d+$")
        self.assertEqual(self.catalog["license"]["data"]["id"], "CC-BY-4.0")
        self.assertEqual(self.catalog["license"]["code"]["id"], "MIT")
        self.assertIn("MIT License", (root / "LICENSE").read_text(encoding="utf-8"))
        self.assertIn("creativecommons.org/licenses/by/4.0", (root / "LICENSE-DATA.md").read_text(encoding="utf-8"))
        citation = (root / "CITATION.cff").read_text(encoding="utf-8")
        self.assertIn(f'version: "{version}"', citation)
        self.assertIn(f'date-released: "{self.catalog["released_on"]}"', citation)
        self.assertIn(f"## {version} ", (root / "CHANGELOG.md").read_text(encoding="utf-8"))
        zenodo = json.loads((root / ".zenodo.json").read_text(encoding="utf-8"))
        self.assertEqual(zenodo["version"], version)

    def test_frontend_files_referenced_by_pages_exist(self):
        """The site has no bundler, so a renamed file would only fail in the browser."""
        import re

        root = build_data.ROOT
        pages = [root / "index.html"] + sorted(root.glob("trials/*/index.html"))
        self.assertGreater(len(pages), 1)
        for page in pages:
            markup = page.read_text(encoding="utf-8")
            for ref in re.findall(r'(?:href|src)="([^"#?]+\.(?:css|js|svg|woff2))"', markup):
                if ref.startswith(("http://", "https://")):
                    continue
                self.assertTrue((page.parent / ref).resolve().is_file(), f"{page.relative_to(root)} references missing {ref}")
        modules = sorted((root / "js").rglob("*.js"))
        self.assertGreater(len(modules), 5)
        for module in modules:
            source = module.read_text(encoding="utf-8")
            for ref in re.findall(r'(?:from|import\()\s*"(\.{1,2}/[^"]+)"', source):
                self.assertTrue((module.parent / ref).resolve().is_file(), f"{module.relative_to(root)} imports missing {ref}")
        styles = (root / "css" / "atlas.css").read_text(encoding="utf-8")
        for ref in re.findall(r'url\("(\.\./[^"]+)"\)', styles):
            self.assertTrue((root / "css" / ref).resolve().is_file(), f"atlas.css references missing {ref}")

    def test_every_view_has_a_container_and_a_way_in(self):
        """A view registered in the router needs its section in the shell and a link on every page."""
        import re

        root = build_data.ROOT
        router = (root / "js" / "app.js").read_text(encoding="utf-8")
        views = re.findall(r'^\s{2}(\w+): \{ title: "[^"]*", load: \(\) => import\("\./views/(\w+)\.js"\) \},', router, re.M)
        self.assertGreaterEqual(len(views), 7)
        shell = (root / "index.html").read_text(encoding="utf-8")
        for name, module in views:
            self.assertIn(f'id="view-{name}"', shell)
            self.assertIn(f'data-nav="{name}"', shell)
            self.assertTrue((root / "js" / "views" / f"{module}.js").is_file())
        self.assertIn("connections", dict(views))
        # Generated trial pages carry the same navigation.
        for page in sorted(root.glob("trials/*/index.html")):
            markup = page.read_text(encoding="utf-8")
            for name, _ in views:
                if name in ("atlas", "contribute"):
                    continue
                self.assertGreaterEqual(markup.count(f'href="../../?view={name}"'), 2, f"{page.parent.name}: top bar and tab bar link to {name}")

    def test_about_page_names_its_contact_as_recorded(self):
        """The About page shows the contact the steward asked for, and its ORCID iD matches the researcher record."""
        root = build_data.ROOT
        about = (root / "js" / "views" / "about.js").read_text(encoding="utf-8")
        for text in ("saurav.das@rodaleinstitute.org", "Director, Farming Systems Trial", "Rodale Institute",
                     "Kutztown, Pennsylvania", "connection, communication and networking"):
            self.assertIn(text, about)
        person = next(r for r in self.catalog["researchers"] if r["id"] == "saurav-das")
        self.assertIn(f'orcid: "{person["orcid"]}"', about)
        # Reachable from every page: the footer of each view and the generated trial pages.
        present = (root / "js" / "lib" / "present.js").read_text(encoding="utf-8")
        self.assertIn('?view=about" data-nav="about"', present)

    def test_design_keeps_a_white_ground_and_square_corners(self):
        """Boxes, buttons and inputs are square; only point marks (dots, map markers) are round."""
        import re

        root = build_data.ROOT
        styles = (root / "css" / "atlas.css").read_text(encoding="utf-8")
        tokens = dict(re.findall(r"^\s*(--[\w-]+):\s*([^;]+);", styles, re.M))
        self.assertEqual(tokens["--paper"].lower(), "#ffffff")
        for name in ("--radius", "--radius-sm", "--radius-lg"):
            self.assertEqual(tokens[name], "0")
        allowed = {"0", "50%", "var(--radius)", "var(--radius-sm)", "var(--radius-lg)"}
        radii = [value.replace("!important", "").strip() for value in re.findall(r"border-radius:([^;]+);", styles)]
        self.assertGreater(len(radii), 40)
        self.assertEqual(sorted(set(radii) - allowed), [])
        # No rounded rectangles drawn in markup either.
        for path in [root / "index.html", root / "assets" / "favicon.svg"] + sorted(root.glob("trials/*/index.html")):
            self.assertIsNone(re.search(r'<rect[^>]*\srx="', path.read_text(encoding="utf-8")), path.name)


if __name__ == "__main__":
    unittest.main()
