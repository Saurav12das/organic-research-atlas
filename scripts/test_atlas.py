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
        # Opened from another view, not from the menu: a study's graph (its panel on the map, its
        # trial page, its program) and the admin dashboard (the Programs page, for admins).
        from_a_study = {"graph", "admin"}
        # In the top bar only: the phone tab bar keeps six tabs.
        top_bar_only = {"programs"}
        view_sources = "".join(f.read_text(encoding="utf-8") for f in (root / "js" / "views").glob("*.js"))
        for name, module in views:
            self.assertIn(f'id="view-{name}"', shell)
            if name in from_a_study:
                self.assertIn(f'data-nav="{name}"', view_sources, f"some view links to {name}")
            else:
                self.assertIn(f'data-nav="{name}"', shell)
            self.assertTrue((root / "js" / "views" / f"{module}.js").is_file())
        self.assertIn("connections", dict(views))
        # Generated trial pages carry the same navigation.
        for page in sorted(root.glob("trials/*/index.html")):
            markup = page.read_text(encoding="utf-8")
            for name, _ in views:
                if name in ("atlas", "contribute") or name in from_a_study:
                    continue
                expected = 1 if name in top_bar_only else 2
                self.assertGreaterEqual(markup.count(f'href="../../?view={name}"'), expected, f"{page.parent.name}: links to {name}")
            # The trial's own graph is on the page itself.
            self.assertIn('id="kg-root"', markup)

    def test_about_page_names_its_contact_as_recorded(self):
        """The About page shows the contact the steward asked for, and its ORCID iD matches the researcher record."""
        root = build_data.ROOT
        about = (root / "js" / "views" / "about.js").read_text(encoding="utf-8")
        for text in ("saurav.das@rodaleinstitute.org", "Director, Farming Systems Trial", "Rodale Institute",
                     "Kutztown, Pennsylvania", "connection, communication and networking"):
            self.assertIn(text, about)
        # The platform credit sits apart from the trial role and claims authorship, not ownership.
        self.assertIn("Organic Research Atlas created and developed by Saurav Das.", about)
        self.assertIn("Creator and developer, Organic Research Atlas", about)
        for claim in ("owned by", "owner of", "©", "All rights reserved"):
            self.assertNotIn(claim, about)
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

    def test_series_cards_contain_their_tables(self):
        """An open "Show as a table" must stay inside its card at every width.

        The foot of a card is a grid; without a zero minimum its single column grew to the
        table's widest unbreakable line and ran under the neighbouring card (seen with two
        cards side by side at 861-960px and from 1100px). Browser check: scripts/browser/series-layout.js."""
        import re
        styles = (build_data.ROOT / "css" / "atlas.css").read_text(encoding="utf-8")
        self.assertIn(".sr-foot { display: grid; grid-template-columns: minmax(0, 1fr);", styles)
        self.assertIn(".sr > *, .sr-foot > * { min-width: 0; max-width: 100%; }", styles)
        self.assertIn("container-type: inline-size;", styles[styles.index(".sr {"):styles.index(".sr-trial")])
        self.assertRegex(styles, r"\.series-grid \{[^}]*minmax\(min\(100%, 360px\), 1fr\)")
        # The phone rule that holds long tables at 600px must not reach the small series tables.
        self.assertIn(".plain.sr-data { min-width: 0;", styles)
        self.assertIn(".sr-data thead th, .sr-data tbody th { white-space: normal; }", styles)
        script = (build_data.ROOT / "js" / "lib" / "series.js").read_text(encoding="utf-8")
        # A table that is still wider than a phone card scrolls, and the scroller takes keyboard focus.
        self.assertIn('class="table-scroll" tabindex="0" role="region" aria-label="${s.measure}, as a table"', script)
        # Year ranges such as 1981–89 are not split at the dash.
        self.assertIn('<span class="nowrap">${p.text}</span>', script)
        # The dot spacing assumes the plot height set in the stylesheet.
        height = re.search(r"const PLOT_HEIGHT = (\d+);", script).group(1)
        self.assertIn(f"grid-template-rows: {height}px auto", styles)

    def test_fst_location_is_the_plot_block_and_stays_approximate(self):
        """The FST point sits on the trial's plot block west of the Rodale campus.

        Reference: a map click on the striped 72-plot block beside Siegfriedale
        Road (40.551369, -75.729764), checked against Esri World Imagery. The
        old point (40.5, -75.8) was the edge of Kutztown borough, 8.2 km away."""
        import math
        import build_trial_pages
        fst = next(p for p in self.catalog["projects"] if p["id"] == "rodale-fst")
        ref = (40.551369, -75.729764)
        dy = (fst["lat"] - ref[0]) * 111_320
        dx = (fst["lng"] - ref[1]) * 111_320 * math.cos(math.radians(ref[0]))
        self.assertLess(math.hypot(dx, dy), 50, "the stored point must stay on the plot block")
        self.assertEqual(fst["location_type"], "Trial field")
        self.assertIn("not a surveyed", fst["location_note"])
        # Stored to four places (about 10 m); shown to three (about 100 m).
        self.assertEqual(fst["lat"], round(fst["lat"], 4))
        self.assertEqual(fst["lng"], round(fst["lng"], 4))
        html = build_trial_pages.build_trial_pages(self.catalog, build_data.ROOT)["trials/rodale-fst/index.html"]
        self.assertIn("40.551° N, 75.730° W, approximate", html)
        self.assertIn('"latitude":40.5514,"longitude":-75.7298', html.replace(" ", ""))
        # Towns and regions keep two places.
        self.assertEqual(build_trial_pages.format_coords(40.5, -75.8), "40.50° N, 75.80° W")
        # The satellite inset opens close enough to show the plots.
        script = (build_data.ROOT / "js" / "trial-page.js").read_text(encoding="utf-8")
        self.assertIn("map.setView(at, sat ? 16 : 5)", script)


class DeploymentAndLinkTests(unittest.TestCase):
    """What a visitor gets after a deploy, and where links land."""

    def test_every_module_is_fetched_under_its_current_hash(self):
        """A changed script always arrives under a new address, so a cached old copy is never run
        with a new page (GitHub Pages lets browsers reuse files for ten minutes)."""
        import hashlib
        import re
        import build_assets
        root = build_data.ROOT
        modules = build_assets.modules(root)
        self.assertIn("js/app.js", modules)
        self.assertIn("js/views/admin.js", modules)
        for page, prefix in [("index.html", ""), ("trials/rodale-fst/index.html", "../../")]:
            html = (root / page).read_text(encoding="utf-8")
            block = html[html.index(build_assets.MAP_START):html.index(build_assets.MAP_END)]
            imports = json.loads(block[block.index("{"):block.rindex("}") + 1])["imports"]
            base = prefix or "./"
            self.assertEqual(sorted(imports), sorted(base + m for m in modules), page)
            for rel in modules:
                digest = hashlib.sha256((root / rel).read_bytes()).hexdigest()[:10]
                self.assertEqual(imports[base + rel], f"{base}{rel}?v={digest}", rel)
            for rel in ("css/atlas.css", "js/config.js"):
                digest = hashlib.sha256((root / rel).read_bytes()).hexdigest()[:10]
                self.assertIn(f'"{prefix}{rel}?v={digest}"', html, f"{page}: {rel}")
            # The map comes before the first module script, or it would not apply to it.
            self.assertLess(html.index('type="importmap"'), html.index('type="module"'), page)
            self.assertIsNone(re.search(r'(?:src|href)="(?:\./|\.\./\.\./)?(?:js|css)/[^"?]+\.(?:js|css)"', html), page)

    def test_download_sizes_are_the_files_as_saved(self):
        """The Data page states each file's size on disk (decimal kB, as the Finder shows), not
        the smaller compressed transfer."""
        root = build_data.ROOT
        sizes = json.loads((root / "data" / "files.json").read_text(encoding="utf-8"))["files"]
        self.assertIn("data/atlas.json", sizes)
        for rel, size in sizes.items():
            self.assertEqual(size, (root / rel).stat().st_size, rel)
        view = (root / "js" / "views" / "data.js").read_text(encoding="utf-8")
        self.assertIn('fetch("data/files.json"', view)
        self.assertIn("compressed", view)

    def test_finding_links_open_the_finding(self):
        """?view=evidence&finding=<id> marks the finding, moves focus to it and keeps the mark
        until the list is filtered again. Browser check: scripts/browser/finding-deeplink.js."""
        root = build_data.ROOT
        view = (root / "js" / "views" / "evidence.js").read_text(encoding="utf-8")
        for text in ("function markFinding", 'setAttribute("aria-current", "true")', "scrollIntoView", "focus({ preventScroll: true })"):
            self.assertIn(text, view)
        styles = (root / "css" / "atlas.css").read_text(encoding="utf-8")
        self.assertIn(".finding.is-selected {", styles)
        self.assertIn(".finding { scroll-margin-top:", styles)

    def test_sign_in_links_return_to_the_live_programs_page(self):
        """Email links come back to the site that sent them (Supabase falls back to its Site URL,
        localhost:3000 by default, when the address asked for is not on its Redirect URLs)."""
        root = build_data.ROOT
        community = (root / "js" / "lib" / "community.js").read_text(encoding="utf-8")
        self.assertIn('const SITE_ROOT = new URL("../../", import.meta.url).href;', community)
        self.assertIn('return SITE_ROOT + "?view=programs" + (invite ? "&invite=" + encodeURIComponent(invite) : "");', community)
        self.assertNotIn("localhost", community)
        guide = (root / "supabase" / "README.md").read_text(encoding="utf-8")
        self.assertIn("Site URL: `https://saurav12das.github.io/organic-research-atlas/`", guide)
        self.assertIn("Redirect URLs: `https://saurav12das.github.io/organic-research-atlas/**`", guide)


class KnowledgeGraphTests(unittest.TestCase):
    """The graph files the trial pages and Programs read, and the links community items make to them."""

    @classmethod
    def setUpClass(cls):
        import build_graph
        cls.catalog = build_data.load_content()
        cls.files = build_graph.build_graph_files(cls.catalog)
        cls.lines = cls.files["data/knowledge-graph.jsonl"].splitlines()

    def test_every_study_has_a_graph_whose_edges_resolve(self):
        studies = {p["id"] for p in self.catalog["projects"]}
        graphs = {k.split("/")[-1][:-5]: json.loads(v) for k, v in self.files.items() if k.startswith("data/graph/")}
        self.assertEqual(set(graphs), studies)
        for sid, g in graphs.items():
            ids = [n["id"] for n in g["nodes"]]
            self.assertEqual(len(ids), len(set(ids)), f"{sid}: duplicate node ids")
            self.assertIn(f"study:{sid}", ids)
            for e in g["edges"]:
                self.assertIn(e["source"], ids, f"{sid}: dangling {e['source']}")
                self.assertIn(e["target"], ids, f"{sid}: dangling {e['target']}")
                self.assertIn(e["type"], g["relations"])
                if e.get("cite"):
                    self.assertIn(e["cite"], g["cites"])

    def test_node_ids_match_the_pattern_the_database_accepts(self):
        """public.item_links.node_id is checked by a regular expression; every node must pass it."""
        import re
        migration = next((build_data.ROOT / "supabase" / "migrations").glob("*.sql")).read_text(encoding="utf-8")
        pattern = re.search(r"node_id ~ '([^']+)'", migration)
        self.assertIsNotNone(pattern, "node_id check found in the migration")
        rx = re.compile(pattern.group(1))
        for name, text in self.files.items():
            if name.startswith("data/graph/"):
                for n in json.loads(text)["nodes"]:
                    self.assertRegex(n["id"], rx)
                    self.assertLessEqual(len(n["id"]), 200)

    def test_fst_graph_keeps_its_systems_in_design_order(self):
        g = json.loads(self.files["data/graph/rodale-fst.json"])
        systems = sorted((n for n in g["nodes"] if n["type"] == "system" and "order" in n), key=lambda n: n["order"])
        self.assertGreaterEqual(len(systems), 3)
        self.assertTrue(all(n["id"].startswith("system:rodale-fst/") for n in systems))

    def test_jsonl_lines_are_sentences_with_sources_and_licence(self):
        self.assertGreater(len(self.lines), 500)
        for raw_line in self.lines:
            line = json.loads(raw_line)
            self.assertTrue(line["text"].endswith("."))
            self.assertEqual(line["license"], "CC-BY-4.0")
            self.assertIn("id", line["subject"])

    def test_community_export_writes_one_line_per_link(self):
        import export_community
        row = {
            "id": "f8189e3c-5c52-489c-9a25-7649934baa19", "program_id": "rodale-fst", "program_name": "FST",
            "atlas_project_id": "rodale-fst", "kind": "paper", "title": "Soil carbon after 40 years", "summary": "s",
            "doi": "10.1000/x1", "url": None, "year": 2026, "authors": ["Postdoc, S."], "venue": "J",
            "finding": None, "author_name": "Sam Postdoc", "author_affiliation": "Rodale Institute",
            "license": "CC-BY-4.0", "training_consent": True, "origin": "organic-research-atlas",
            "published_at": "2026-12-17T00:00:00Z",
            "links": [{"node": "system:rodale-fst/MNR", "relation": "about", "label": "Organic Manure (MNR)"},
                      {"node": "finding:rodale-fst-e1", "relation": "supports", "label": "SOC"}],
        }
        out = list(export_community.item_lines(row, "https://example.org"))
        self.assertEqual(len(out), 2)
        self.assertEqual(out[0]["subject"]["id"], "item:" + row["id"])
        self.assertEqual(out[0]["cite"], {"url": "https://doi.org/10.1000/x1", "doi": "10.1000/x1"})
        self.assertEqual(out[1]["text"], "Soil carbon after 40 years (paper shared by Sam Postdoc, Rodale Institute) supports SOC.")
        # With no links, the item hangs off its study.
        bare = dict(row, links=[])
        self.assertEqual([l["object"]["id"] for l in export_community.item_lines(bare, "https://example.org")], ["study:rodale-fst"])

    def test_setup_sql_is_the_migrations_plus_the_seed(self):
        root = build_data.ROOT
        setup = (root / "supabase" / "setup.sql").read_text(encoding="utf-8")
        for migration in sorted((root / "supabase" / "migrations").glob("*.sql")):
            self.assertIn(migration.read_text(encoding="utf-8").strip()[:2000], setup)
        self.assertIn((root / "supabase" / "seed.sql").read_text(encoding="utf-8").strip()[:2000], setup)
        self.assertNotIn("@", "".join(l for l in setup.splitlines() if "admin_emails" in l and "insert" in l),
                         "no admin email is committed")


class StudySubmissionTests(unittest.TestCase):
    """Add a study sends to the program database and an atlas admin publishes it
    (supabase/migrations/20261219000000_study_submissions.sql). The rules themselves are tested
    against Postgres in supabase/tests/study_submissions_test.sql."""

    @classmethod
    def setUpClass(cls):
        root = build_data.ROOT
        cls.migration = (root / "supabase" / "migrations" / "20261219000000_study_submissions.sql").read_text(encoding="utf-8")
        cls.contribute = (root / "js" / "views" / "contribute.js").read_text(encoding="utf-8")

    def test_add_a_study_sends_to_the_database_not_a_github_issue(self):
        self.assertIn("community.saveStudy(row, editing)", self.contribute)
        # The old flow built a pre-filled issue; GitHub dropped its "Request" choice.
        for gone in ("&title=", "kind=", "Atlas record —", "submissionFormUrl"):
            self.assertNotIn(gone, self.contribute)
        alt = self.contribute[self.contribute.index('<div class="submit-alt">'):]
        alt = alt[:alt.index("</div>")]
        self.assertEqual(self.contribute.count("/issues/new"), alt.count("/issues/new"),
                         "GitHub links stay under Something else? only (corrections, stewardship)")

    def test_visitors_read_published_studies_only(self):
        m = self.migration
        self.assertIn("alter table public.study_submissions enable row level security;", m)
        self.assertIn("revoke all on public.study_submissions from anon;", m)
        self.assertIn("grant execute on function public.published_studies(text) to anon, authenticated;", m)
        self.assertIn("where s.status = 'published'", m)
        signature = m[m.index("create or replace function public.published_studies"):]
        columns = signature[signature.index("returns table (") + 15:signature.index(")\nlanguage sql")]
        names = {column.split()[0] for column in columns.split(",")}
        self.assertEqual(len(names), 34)
        for private_column in ("submitted_by", "email", "review_note", "collaboration_note", "reviewed_by", "reviewed_at", "status"):
            self.assertNotIn(private_column, names)
        self.assertIn("submitter_name", names)
        # The admin views are not for visitors.
        self.assertIn("public.submission_counts() from public, anon;", m)

    def test_add_a_study_does_not_ask_about_ai_training(self):
        # No checkbox, so no answer is sent: a new study keeps the database default (not
        # consented), and an edit leaves an earlier answer as it was.
        for gone in ("c-consent", "OpenAgData", "train open", "training_consent_default"):
            self.assertNotIn(gone, self.contribute)
        code = "\n".join(line for line in self.contribute.splitlines() if not line.strip().startswith("//"))
        self.assertNotIn("training_consent", code)
        self.assertIn('<select class="select" id="c-license">', self.contribute)
        self.assertIn("training_consent boolean not null default false,", self.migration)
        # Answers already recorded stay visible to admins and in the published record.
        admin = (build_data.ROOT / "js" / "views" / "admin.js").read_text(encoding="utf-8")
        self.assertIn('s.training_consent ? "may" : "may not"', admin)
        self.assertIn("training_consent: Boolean(row.training_consent)",
                      (build_data.ROOT / "js" / "lib" / "submissions.js").read_text(encoding="utf-8"))

    def test_every_policy_is_for_signed_in_people(self):
        policies = [line for line in self.migration.splitlines() if line.startswith("create policy")]
        self.assertEqual(len(policies), 4)
        for line in policies:
            self.assertIn("to authenticated", line)

    def test_publishing_waits_for_an_approved_account(self):
        self.assertIn("private.user_approved(old.submitted_by)", self.migration)
        admin = (build_data.ROOT / "js" / "views" / "admin.js").read_text(encoding="utf-8")
        self.assertIn('approved ? "" : raw(`disabled aria-describedby="${why}"`)', admin)

    def test_the_page_explains_the_database_checks_it_names(self):
        import re
        names = set(re.findall(r"\[/([a-z_|]+)/,", self.contribute))
        checks = {n for group in names for n in group.split("|") if n.endswith("_check") and n != "_check"}
        self.assertTrue(checks)
        declared = set(re.findall(r"constraint study_submissions_([a-z_]+_check)", self.migration))
        # Column checks get their names from Postgres: <table>_<column>_check.
        columns = {f"{c}_check" for c in re.findall(r"^  ([a-z0-9_]+) [^\n]*\bcheck \(", self.migration, re.M)}
        self.assertEqual(checks - declared - columns, set(), "every check the page explains exists")

    def test_ci_runs_the_study_submission_checks(self):
        workflow = (build_data.ROOT / ".github" / "workflows" / "validate.yml").read_text(encoding="utf-8")
        self.assertIn("supabase/tests/study_submissions_test.sql", workflow)
        self.assertIn('grep -q "All study submission checks passed." submissions.log', workflow)

    def test_community_submissions_stay_out_of_the_curated_exports(self):
        root = build_data.ROOT
        for script in ("build_data.py", "build_trial_pages.py"):
            self.assertNotIn("study_submissions", (root / "scripts" / script).read_text(encoding="utf-8"))
        present = (root / "js" / "lib" / "present.js").read_text(encoding="utf-8")
        self.assertIn('<span class="badge badge-community">Community submission</span>', present)
        guide = (root / "supabase" / "README.md").read_text(encoding="utf-8")
        self.assertIn("20261219000000_study_submissions.sql", guide)


class LiveUpgradeTests(unittest.TestCase):
    """supabase/live-upgrade/: the steps that bring the live project from the first migration to
    account approval and study submissions. They are rehearsed against Postgres by hand (see its
    README); these tests keep the files consistent with the migrations and with each other."""

    @classmethod
    def setUpClass(cls):
        import build_supabase_seed
        root = build_data.ROOT
        cls.seed_module = build_supabase_seed
        cls.migrations = root / "supabase" / "migrations"
        cls.dir = root / "supabase" / "live-upgrade"
        cls.files = {p.name: p.read_text(encoding="utf-8") for p in sorted(cls.dir.iterdir())}

    def test_the_folder_holds_the_runbook_and_its_steps(self):
        self.assertEqual(set(self.files), {"README.md", "1a-preflight.sql", "1b-accounts-preview.sql", "1c-rls-auto-enable.sql",
                                           "3-admin.sql", "4-apply.sql", "5-verify.sql", "rollback.sql"})
        runbook = self.files["README.md"]
        for name in self.files:
            if name != "README.md":
                self.assertIn(name, runbook)

    def test_generated_files_are_current(self):
        for name, text in self.seed_module.build_live_upgrade(self.migrations).items():
            self.assertEqual(self.files[name], text, f"{name}: run python3 scripts/build_data.py")

    def test_apply_holds_the_migrations_verbatim_in_order_and_not_the_seed(self):
        import hashlib
        apply = self.files["4-apply.sql"]
        at = 0
        for name in ("20261217000000_program_workspaces.sql", "20261218000000_account_approval.sql",
                     "20261219000000_study_submissions.sql"):
            text = (self.migrations / name).read_text(encoding="utf-8")
            self.assertIn(f"--   {hashlib.sha256(text.encode('utf-8')).hexdigest()}  {name}", apply)
            found = apply.find(text, at)
            self.assertGreater(found, at, f"{name} appears whole, after the one before it")
            at = found + len(text)
        self.assertNotIn("insert into public.programs", apply, "the seed would overwrite edits leads made to programs")

    def test_apply_is_one_transaction_that_checks_before_and_after(self):
        apply = self.files["4-apply.sql"]
        lines = apply.splitlines()
        self.assertEqual(lines.count("begin;"), 1)
        self.assertEqual(lines.count("commit;"), 1)
        self.assertEqual(lines[-1], "commit;")
        self.assertNotIn("rollback;", lines)
        first = apply.index("-- ======== 20261217000000")
        self.assertLess(apply.index("set local lock_timeout"), first)
        self.assertLess(apply.index("No atlas admin yet. Run 3-admin.sql first"), first)
        checks = apply[apply.index("-- ======== Checks before committing"):]
        for check in ("account_status is null", "is_admin and account_status = 'approved'",
                      "public.study_submissions", "on_auth_user_created"):
            self.assertIn(check, checks)

    def test_rerunning_the_first_migration_needs_no_owner_rights_on_auth_users(self):
        first = (self.migrations / "20261217000000_program_workspaces.sql").read_text(encoding="utf-8")
        drops = [line for line in first.splitlines() if "drop trigger if exists on_auth_user_created" in line]
        self.assertEqual(len(drops), 1)
        self.assertTrue(drops[0].startswith("    "), "only inside the block that runs when the trigger is missing")
        # A re-run ends with the same grants as a first run: revoke after the trigger functions.
        revoke = "revoke all on all functions in schema private from public;"
        self.assertEqual(first.count(revoke), 2)
        self.assertGreater(first.rindex(revoke), first.rindex("create or replace function private."))

    def test_rollback_refuses_to_discard_by_default(self):
        rollback = self.files["rollback.sql"]
        self.assertIn("select set_config('atlas.rollback_discards', 'off', true);", rollback)
        self.assertLess(rollback.index("Rolling back would discard"), rollback.index("drop table if exists public.study_submissions"))
        self.assertEqual(rollback.splitlines().count("begin;"), 1)
        self.assertEqual(rollback.splitlines()[-1], "commit;")

    def test_checks_are_read_only(self):
        import re
        for name in ("1a-preflight.sql", "1b-accounts-preview.sql", "1c-rls-auto-enable.sql", "5-verify.sql"):
            code = "\n".join(line.split("--")[0] for line in self.files[name].splitlines())
            code = re.sub(r"'[^']*'", "''", code)  # string literals hold words like 'insert'
            statements = [s.strip() for s in code.split(";") if s.strip()]
            for statement in statements:
                self.assertRegex(statement, r"^(select|with)\b|^set timezone = ''$", name)
            self.assertIsNone(re.search(r"\b(insert|update|delete|drop|alter|create|grant|revoke|truncate)\b", code, re.I), name)

    def test_preflight_and_verify_fingerprint_the_same_way(self):
        def block(text):
            start = text.index("fingerprints as (")
            return text[start:text.index(") f),", start)]
        self.assertEqual(block(self.files["1a-preflight.sql"]), block(self.files["5-verify.sql"]))
        for name in ("1a-preflight.sql", "5-verify.sql"):
            self.assertIn("\nset timezone = 'UTC';\nwith\n", self.files[name], "dates are part of the fingerprint")

    def test_verify_compares_with_the_preflight_rows_it_names(self):
        import re
        def rows(text):
            body = text[text.index("rows(n, check_name, value, expect, status) as ("):]
            parsed = {}
            for chunk in re.split(r"\bunion all\b", body):
                n, name = re.search(r"select (\d+), '([^']+)'", chunk).groups()
                parsed[int(n)] = (name, chunk)
            return parsed
        pre, ver = rows(self.files["1a-preflight.sql"]), rows(self.files["5-verify.sql"])
        self.assertEqual(sorted(pre), list(range(1, 29)))
        self.assertEqual(sorted(ver), list(range(1, 22)))
        named = [(v, int(m.group(1))) for v, (_, chunk) in ver.items() for m in [re.search(r"row (\d+) of the preflight", chunk)] if m]
        self.assertEqual([v for v, _ in named], [4, 16, 17, 18, 19])
        for v, p in named:
            if v == 4:
                self.assertEqual(pre[p][0], "after the upgrade: approved / waiting")
            else:
                self.assertEqual(ver[v][0], pre[p][0])
        self.assertIn("row 19 of 5-verify.sql", pre[24][1])

    def test_the_site_sends_admins_to_the_runbook(self):
        root = build_data.ROOT
        pages = {name: (root / "js" / "views" / name).read_text(encoding="utf-8") for name in ("admin.js", "contribute.js")}
        for name, text in pages.items():
            self.assertNotIn("Run supabase/migrations/", text, f"{name}: one migration alone skips the backup and checks")
            self.assertIn("supabase/live-upgrade/README.md", text, name)

    def test_no_real_address_or_secret_in_the_folder(self):
        import re
        allowed = {"you@your-institute.org"}
        for name, text in self.files.items():
            for address in re.findall(r"[\w.+-]+@[\w-]+\.[\w.-]+", text):
                self.assertTrue(address in allowed or address.endswith(("@example.org", "@example.com")), f"{name}: {address}")
            self.assertNotRegex(text, r"eyJ[\w-]{20,}\.", f"{name}: no API keys")
            self.assertNotRegex(text, r"postgres(ql)?://[^\s'\"]*:[^\s'\"@<\[]+@", f"{name}: no password in a connection string")
        self.assertIn("addr text := lower(trim('you@your-institute.org'));", self.files["3-admin.sql"])


if __name__ == "__main__":
    unittest.main()
