# Organic Research Atlas

An interactive index of researchers credited on studies of organic agriculture, long-term field trials, soil health and human health. Open the [world map](https://saurav12das.github.io/organic-research-atlas/) or the [United States directory](https://saurav12das.github.io/organic-research-atlas/?country=United%20States). The U.S. directory includes a state selector.

Select a point or a directory entry for the person's affiliation, role, project, research topics and public sources. Numbered points combine nearby projects at the current zoom. The researcher selector inside the popup gives access to everyone at that point. The evidence explorer compares exposures, comparators, outcomes and study limitations. Coverage counts and the evidence explorer follow the map filters.

## Working with the data

- [SQLite database](data/atlas.sqlite) contains the complete index, evidence and relationship tables.
- [Canonical JSON](data/atlas.json) is the editable source for the site and both exports.
- [Directory CSV](data/researchers.csv) contains one row per researcher and project credit. It opens in spreadsheet software.
- The review date describes the indexed source check. A role or affiliation refers to the cited project or publication, and may have changed. A point represents an approximate trial town, region or research institution as indicated in the record. A project's date label distinguishes trial establishment from an analysis or sampling period.

The index is a curated starting set. Inclusion reflects public documentation, and a shared project identifies a documented research connection. Researchers named in sources have not thereby joined a network. To submit a personal network profile, obtain the person's agreement. Use public professional information and town-level locations. Submit additions and corrections through the [review form](https://github.com/Saurav12das/organic-research-atlas/issues/new?template=add-researcher.yml).

### Database structure

| Table or view | Row grain |
|---|---|
| researchers | One named person with a stable ID |
| projects | One project, its study design, representative map location, focus and period |
| contributions | One person–project relationship with the affiliation, role and source recorded for that work |
| sources | One source URL, title and DOI when recorded |
| project_sources | One project–source link |
| project_tags | One topic, crop or practice per project |
| evidence | One published contrast or observation, including exposure, comparator, outcome, interpretation and source |
| shared_projects | One pair of indexed researchers on the same project, with a source for each person's role |
| metadata | Dataset version and review date |

A researcher can have several projects. Each evidence row has a stable ID, and a project can have multiple findings. An absent number, climate context or soil description is unknown or inapplicable. Soil descriptions retain the source wording and may represent different classification systems. Counting rows in the directory CSV counts credits. Use distinct researcher IDs to count people.

For example, list people connected by a documented project.

```sql
SELECT a.name, b.name, p.name AS project, sa.url AS source_a, sb.url AS source_b
FROM shared_projects x
JOIN researchers a ON a.id = x.researcher_a
JOIN researchers b ON b.id = x.researcher_b
JOIN projects p ON p.id = x.project_id
JOIN sources sa ON sa.id = x.source_a
JOIN sources sb ON sb.id = x.source_b
ORDER BY project, a.name, b.name;
```

Retrieve source-linked evidence for a literature search or a research assistant.

```sql
SELECT p.name, p.design, e.exposure, e.comparator, e.outcome,
       e.measure, e.estimate, e.ci95_low, e.ci95_high, e.finding,
       e.limitation, s.url, s.doi
FROM evidence e JOIN projects p ON p.id = e.project_id
JOIN sources s ON s.id = e.source_id
ORDER BY p.name, e.year;
```

Estimates retain the measurement scale named in each row. A hazard ratio, biomarker ratio and percentage change answer different questions. The database contains study-level summaries. Causal estimation or model evaluation requires additional measurements, study-specific assumptions and an independent evaluation set. For retrieval or later training, keep source and project IDs with each example, split related records together to prevent leakage, and review source rights before adding full text. The atlas distributes original summaries and bibliographic metadata.

## Updating and serving

Edit `data/atlas.json`, cite each new relationship and finding, then run `python3 scripts/build_data.py` to validate IDs, foreign keys, coordinates and intervals and regenerate the SQLite and CSV files. Commit the JSON and both exports together. Source pages can document a project even when a finding has yet to be indexed.

Serve the repository with `python3 -m http.server 3000`. GitHub Pages serves `main` from the repository root. The site uses plain HTML, CSS and JavaScript. The world map, typography and research data are bundled. At closer zoom levels, Esri detail tiles appear over the local map as they become available.

## Credits

- Mapping uses [Leaflet](https://leafletjs.com/), public-domain [Natural Earth 1:110m country geometry](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_0_countries.geojson), [Natural Earth U.S. state boundaries](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_1_states_provinces.geojson), the original Natural Earth land outline via world-atlas and Esri World Light Gray Canvas for optional local detail.
- The header photograph shows contour strip-cropping in Allamakee County, Iowa. Tim McCabe, USDA Natural Resources Conservation Service, public domain in the United States. [Original photograph](https://commons.wikimedia.org/wiki/File:NRCSIA99089_-_Iowa_(2879)(NRCS_Photo_Gallery).jpg)
- Headings use Garamond with bundled EB Garamond as the web fallback. Body text uses Century Schoolbook when installed, with bundled TeX Gyre Schola, a Century Schoolbook–based face, on other devices. All site typography is upright. EB Garamond uses the SIL Open Font License and TeX Gyre Schola uses the GUST Font License. The license texts and Schola manifest are in `assets/fonts/`.
