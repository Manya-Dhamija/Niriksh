# Niriksh

Simulate a decision in software before paying for it on the ground. A static site with three working tools:

- **Site check, Niriksh Sthal** (`sthal.html`): for any plot in India and a warehouse, factory or solar plant, the rules that could stop it, the rupees its floods, heat, roads, ground and grid add over the project's life (1,000 futures), a floor-height trade-off, and cheaper plots nearby.
- **Solar** (`solar.html`): hourly plant simulation, 25-year cash flow, 1,000-run risk analysis and live site checks for any plot in India.
- **Flood, Assam** (`flood.html`): chance of flooding next monsoon for every 70 m square, yearly flooded area since 1998, 15-day river outlook, and exposure for 33 districts, arranged by what each user needs to do.

There is no build step and no server. All live data comes from public APIs called by the browser.

## Run it

```
python -m http.server 8123
```

Open http://localhost:8123. Run the tests with `npm test` (Node 20 or later). `node tests/validate-solar.mjs` repeats the PVGIS comparison and needs a network connection.

## Layout

| Path | What it holds |
|---|---|
| `js/solar-engine.js`, `js/flood-engine.js`, `js/route-engine.js`, `js/sthal-engine.js` | The models. Pure functions, no page code |
| `js/solar-app.js`, `js/flood-app.js`, `js/sthal-app.js`, `js/home.js` | The pages |
| `js/sthal-live.js`, `js/mvt.js` | Live facts for a plot: weather, water history, roads from vector tiles |
| `js/site-checks.js` | Slope, land cover, water, grid and protected-area checks |
| `js/flood-text.js` | Household advice in English, Hindi and Assamese |
| `data/` | Prepared data and published accuracy scores |
| `tools/` | Python scripts that rebuild `data/` |
| `backend/`, `frontend/` | The first prototype. The site no longer uses them |

## Rebuild the flood data

Needs Python with numpy, scipy, rasterio, pandas, pyarrow and pillow, and about 2 GB of downloads. Run in order with the same cache folder: `build_assam_rasters.py`, `build_stations.py`, `build_osm.py`, `build_radar.py`, `build_districts.py`. Then the flood chance model in `tools/flood/`; see its README.

## Rebuild the site check data

`python tools/sthal/build_coast_access.py CACHE_DIR` rebuilds the coast, fallback roads and towns. `build_groundwater.py` rebuilds district groundwater from the CGWB 2025 report, `build_climate2050.py` the CMIP6 2050 change grid, and `tools/sthal/flood_cal/` the radar-calibrated flood table. State figures in `data/sthal.json` are typed in from the sources listed in that file.

## Before charging customers

- Open-Meteo's free API is for non-commercial use. The flood desk, the site check's weather and the solar dust records use it. Buy a plan or run your own copy.
- OpenStreetMap's public tile and search servers are for light use. Move to a paid provider as traffic grows.
- Have a native speaker review the Hindi and Assamese text.

Method, accuracy, limits and data licences: `method.html`.

## Design

Shared styles are in `css/site.css`, and home page styles in `css/home.css`. The typeface is Geist (SIL Open Font License, in `fonts/`). Satellite photographs in `img/` contain modified Copernicus Sentinel-2 data, 2022 to 2024. `img/majuli-years.png` stores one bit per monsoon (2017 to 2024) for each 35 m pixel of the hero view.
