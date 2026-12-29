# Third-party notices and asset inventory

ADMS itself is under the [MIT licence](LICENSE). This page lists everything in the app and
the website that comes from somewhere else, where it was checked, and what it asks for.
Licences were read at their source on 28 December 2026.

## Kept in this repository

| What | Where | Version | Licence | Source |
| --- | --- | --- | --- | --- |
| MapLibre GL JS | `web/vendor/` | 6.23.1 | BSD-3-Clause, text in `web/vendor/` | https://github.com/maplibre/maplibre-gl-js |
| Manrope | `web/fonts/manrope-latin.woff2` | 6.0.0 (Fontsource) | SIL OFL 1.1, `web/fonts/manrope-OFL.txt` | https://fontsource.org/fonts/manrope |
| Inter | `web/fonts/inter-latin.woff2` | see `web/fonts/` | SIL OFL 1.1, text in `web/fonts/` | https://rsms.me/inter |
| IBM Plex Mono | `web/fonts/plex-mono-latin.woff2` | 6.0.1 (Fontsource) | SIL OFL 1.1, `web/fonts/plex-mono-OFL.txt` | https://fontsource.org/fonts/ibm-plex-mono |
| Noto Sans, 10 Indian scripts | `web/fonts/noto-sans-*.woff2` | Fontsource | SIL OFL 1.1, `web/fonts/noto-OFL.txt` | https://fontsource.org |
| Lucide icons | `web/js/icons.js` | 1.96.0 | ISC | https://lucide.dev |
| Blue Marble picture tiles | `web/earth/` (85 tiles) | zoom 0 to 3 | NASA imagery, see below | https://earthdata.nasa.gov/gibs |
| Blue Marble picture | `site/img/earth.webp`, `earth-small.webp`, `globe-still.webp` | made from the same tiles | NASA imagery, see below | same |
| Blue Marble picture of South Asia | `site/img/south-asia.webp` | fetched 29 December 2026 from the GIBS map service, layer BlueMarble_ShadedRelief_Bathymetry | NASA imagery, see below | same |
| India outline, state boxes | `web/india.json` | 5.1, 1:10m and 1:50m | Public domain | https://www.naturalearthdata.com, made by `scripts/india_outline.py` |
| Testing sample | `scripts/ui_check/practice-data.json.gz`, `site/snapshot.json`, `web/demo.json` | 28 December 2026 | public alerts from the five sources below | see `scripts/site_snapshot.py` |

Python packages are listed in `requirements.txt`. The two testing packages (puppeteer-core,
Apache-2.0, and axe-core, MPL-2.0) are used only by `scripts/ui_check` and are not shipped.

## Made for ADMS (MIT)

Hazard symbols (`web/js/ui.js`), the 12 hazard illustrations (`web/js/scenes.js`), the simple
map (`web/js/flat.js`), the light on the globe (`web/js/light.js`), the charts (`web/js/charts.js`), the website globe (`site/globe.js`),
the alert diagram (`site/flow.js`) and the logo (`web/icons/`).

## Fetched while the app runs

| Service | Used for | What it asks for | Sent to it |
| --- | --- | --- | --- |
| [OpenFreeMap](https://openfreemap.org) | Borders, towns, roads | Credit: OpenFreeMap © OpenMapTiles Data from OpenStreetMap. No key, no service promise | The map area on screen |
| [NASA GIBS](https://earthdata.nasa.gov/gibs) | The Earth seen from far away, and the satellite background | The acknowledgement below | The map area on screen |
| [Terrain Tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) | Terrain background | The credits below | The map area on screen |
| [RainViewer](https://www.rainviewer.com) | Rain radar, if turned on | Credit with a link | The map area on screen |
| [Open-Meteo](https://open-meteo.com) | Weather at an alert | CC BY 4.0 | The alert's position |
| [OpenStreetMap Nominatim](https://nominatim.org) | Towns that are not in the built-in list | Credit, at most one request a second | The words typed |
| [GeoNames](https://www.geonames.org) | Built-in town list | CC BY 4.0 | Nothing |
| [Groq](https://groq.com) | AI steps, only when a person starts them | Your own key and its terms | The alert or report text |

Alerts come from [NDMA SACHET](https://sachet.ndma.gov.in), [USGS](https://earthquake.usgs.gov),
[GDACS](https://www.gdacs.org), the [US National Weather Service](https://www.weather.gov) and
[NASA EONET](https://eonet.gsfc.nasa.gov). None of these organisations runs, checks or endorses ADMS.

The low-data map (Settings, Map) uses only the tiles kept in the repository. The website fetches
nothing from any other server. Neither has analytics or tracking.

## Acknowledgements

**NASA.** We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse
Services (GIBS), part of NASA's Earth Science Data and Information System (ESDIS). Blue Marble is a
composite of many days and is not a current photograph. Its use here does not suggest that NASA
endorses ADMS, and no NASA logo is used.

**Terrain Tiles** by Mapzen, with data from: ArcticDEM (DigitalGlobe, Inc., National Science
Foundation awards 1043681, 1559691 and 1542736); Australia © Commonwealth of Australia (Geoscience
Australia) 2017; Austria © offene Daten Österreichs, Digitales Geländemodell (DGM) Österreich;
Canada, Open Government Licence, Canada; Europe, produced using Copernicus data and information
funded by the European Union, EU-DEM layers; global ETOPO1, US National Oceanic and Atmospheric
Administration; Mexico, INEGI, Continental relief, 2016; New Zealand, Copyright 2011 Crown copyright
(c) Land Information New Zealand and the New Zealand Government; Norway © Kartverket; United Kingdom
© Environment Agency copyright and/or database right 2015; United States 3DEP, and global GMTED2010
and SRTM, courtesy of the U.S. Geological Survey.

**Borders** are drawn from OpenStreetMap data. They are not the Government of India's official boundaries.

## Not confirmed

NASA's own GIBS API page refused automated reading, so its terms were taken from NASA's media
guidelines and the wording published with the service.
