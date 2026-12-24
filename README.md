# Obenblau

**[Open the app](https://mzbrozek.github.io/obenblau/)** (English and German)

![Obenblau](public/og.jpg)

"Oben blau, unten grau." In winter the Swiss lowlands lie under fog while the mountains are in the sun. Obenblau tells you where you can stand in direct sun, how long it lasts, and when to leave.

## Run it

```bash
npm install
npm run dev
```

`npm run build` writes a static site to `dist/`. It needs no server and no keys, so any static host works. On another host, change the address in the `og:` tags of `index.html`.

## The shared forecast

The free Open-Meteo service has a daily limit, so visitors do not each fetch their own forecast. `.github/workflows/publish.yml` runs `tools/forecast.ts` once an hour and publishes one `data/forecast.json` for everybody. If that file is missing or more than 3 hours old, the browser asks Open-Meteo itself. GitHub switches off scheduled runs after 60 days without a change to the repository; turn them on again under Actions.

## How it decides

1. **Fog:** `src/core/fogtop.ts` reads humidity and temperature profiles from the DWD ICON-D2 forecast (via Open-Meteo) at 70 points and estimates the top of the fog as a range.
2. **Sun:** `src/core/plan.ts` compares the sun's path with the real horizon at each of 78 viewpoints, computed from 30 m elevation data out to 120 km. An hour counts as sun only if the ridgeline is cleared and the forecast gives at least a 55% chance of clear sky, the same limit the accuracy test uses.
3. **Trip:** `src/core/transport.ts` asks the Swiss timetable for connections and counts direct sun only from the moment you arrive.
4. It recommends nothing when less than 30 minutes of sun can be expected.

The address of the page describes what is on screen (home, place, day, start, longest trip), so any view can be shared as a link.

## How good is it

Tested on November 2025 to February 2026, a winter not used for tuning. The numbers in the app are read from `public/data/skill.json`. The method, limits and baselines are in the same file. Rerun with `tools/fog/`.

## Layout

| Path | What |
|---|---|
| `src/core` | Sun, fog, planning and timetable logic. No browser code, tested with `npm test` |
| `src/scene` | WebGL2 terrain, fog and sky |
| `src/ui` | The sentence, the elevation drawing, the share card, the accuracy page |
| `tools` | Scripts that fetch the shared forecast and build the terrain, places, horizons, fog model and poster. The raw downloads they work from (about 2 GB) are not in this repository |

## Data and licences

Open-Meteo and DWD ICON-D2 (CC BY 4.0; the free API is for non-commercial use), MeteoSwiss open data, Copernicus DEM GLO-30 and GLO-90 (© DLR e.V. 2010-2014, © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA), transport.opendata.ch, GeoNames (CC BY 4.0), swisstopo, © OpenStreetMap contributors. Typeface: Geologica (SIL Open Font License). 3D: three.js (MIT). Full texts in `public/licences.txt`.

Snow line and map colours are illustration. Check lift operation and avalanche conditions before you travel.
