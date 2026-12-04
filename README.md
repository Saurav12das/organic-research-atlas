# Organic Research Atlas

A map of organic agriculture researchers — who is working where, on what, and what they are finding — across soils and climates.

Plain HTML, CSS and JavaScript. No build step. Hosted free on GitHub Pages.

## Publish on GitHub Pages

1. Create a new repository on GitHub and upload the contents of this folder (or push it with git).
2. Go to **Settings → Pages**. Under *Build and deployment*, choose **Deploy from a branch**, branch `main`, folder `/ (root)`.
3. After a minute the site is live at `https://<your-org>.github.io/<repo-name>/`.
4. Edit `js/config.js` to set your submission form link and repository name. Set `showSampleNotice` to `false` once you have real data.

## Adding or editing researchers

All data lives in **`data/researchers.csv`** — open it in Excel or Google Sheets, edit, and save as CSV.

| Column | Notes |
|---|---|
| `id` | Short unique ID, e.g. `pa-02` |
| `name`, `role`, `institution`, `city`, `country` | Free text |
| `lat`, `lng` | Approximate decimal coordinates (institution or nearest town) |
| `climate_zone` | Köppen code, e.g. `Dfa`, `Csa`, `Aw`. The first letter sets the marker colour. |
| `soil_order` | USDA soil order, e.g. `Mollisols` |
| `practices`, `crops` | Several values separated by `;` |
| `focus` | One-line research focus |
| `key_findings` | 1–3 plain-language sentences |
| `status`, `start_year` | e.g. `Ongoing`, `2015` |
| `publications` | `Title|https://link ; Title 2|https://link2` |
| `website` | Full URL starting with `https://` |

Use consistent spelling for practices, crops and soil orders — the filters and the coverage table group by exact text.

The entries shipped with this prototype are **sample data** and should be replaced.

## Submissions

- **Form**: create a Google Form with the same fields, link it in `js/config.js`, and copy approved responses into the CSV.
- **GitHub**: contributors use *Issues → New issue → Add a researcher*. A maintainer copies approved entries into the CSV.

## Preview locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Privacy

Use institution-level or rounded coordinates, never exact field locations. Only publish people who have agreed to be listed.

## Credits

Map: [Leaflet](https://leafletjs.com) · tiles © OpenStreetMap contributors © CARTO · land outline from Natural Earth via world-atlas.
