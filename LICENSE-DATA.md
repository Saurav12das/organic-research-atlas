# Data licence

The dataset of the Organic Research Atlas is licensed under the
[Creative Commons Attribution 4.0 International licence (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).
The full legal text is at <https://creativecommons.org/licenses/by/4.0/legalcode>.

## What this covers

- Everything under `content/` (the curated source records).
- Everything under `data/` (`atlas.json`, `atlas.sqlite`, `researchers.csv`,
  `publications.csv` and `series.csv`), which is built from `content/`.
- The trial pages under `trials/`, which are generated from the same records.

You may copy, share and adapt this material for any purpose, including
commercially, as long as you give appropriate credit, link to the licence and
say whether you changed anything.

## How to give credit

> Organic Research Atlas contributors (2026). Organic Research Atlas, version 1.0.0.
> https://github.com/Saurav12das/organic-research-atlas. Licensed under CC BY 4.0.

`CITATION.cff` holds the same citation in a form that GitHub and reference
managers can read. Replace the version with the one you used; it is recorded in
`content/metadata.json`, in the `metadata` table of `atlas.sqlite` and at the
top of `atlas.json`.

## What this does not cover

- **The cited papers and reports.** The atlas records facts about them (titles,
  authors, years, reported numbers) and short summaries written for the atlas.
  The works themselves stay under their publishers' or authors' terms. For a
  single result, cite the original paper.
- **The code** (`js/`, `css/`, `scripts/`, `index.html`), which is under the
  MIT licence in `LICENSE`.
- **Third-party files** kept under their own licences: Leaflet in
  `vendor/leaflet/` (BSD 2-Clause) and the fonts in `assets/fonts/`
  (SIL Open Font License; the licence texts sit beside the files).
- **Map tiles**, which are loaded from their providers at view time under
  those providers' terms.
