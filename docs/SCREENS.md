# Screen coverage

All 79 pictures of the old design (ADMS-screens.zip), and where each screen now lives. App files are in `web/js/`,
website files in `site/`. `scripts/ui_check` opens every app page and the website.

## App

| No. | Picture | Address | Files | State shown | Phone, dark | Computer, light |
| --- | --- | --- | --- | --- | --- | --- |
| 01 | Overview, first visit | `#/welcome` | `views/welcome.js`, `places.js` | First visit | screen, full length | screen, full length |
| 02 | Overview | `#/overview` | `views/overview.js`, `history.js`, `flat.js` | Place saved | screen, full length | screen, full length |
| 03 | Alerts | `#/alerts` | `views/alerts.js`, `alerts.js` | Active alerts | screen, full length | screen, full length |
| 04 | Map | `#/map` | `views/map.js`, `map.js`, `basemap.js`, `flat.js` | 3D, 2D and simple map | screen | screen |
| 05 | My Places | `#/places` | `views/places.js`, `places.js` | Place saved | screen, full length | screen |
| 06 | Analytics | `#/analytics` | `views/analytics.js`, `charts.js`, `history.js` | 7 days | screen, full length | screen |
| 07 | Safety Guide | `#/safety` | `views/safety.js`, `scenes.js`, `guidance.js` | Library | screen, full length | screen, full length |
| 08 | Safety Guide, avalanche | `#/safety?hazard=avalanche` | `views/safety.js`, `scenes.js`, `guidance.js` | One hazard | screen, full length | screen, full length |
| 09 | Response | `#/response` | `views/response.js`, `plan.js` | Drafts awaiting review | screen, full length | screen, full length |
| 10 | Assistant | `#/assistant` | `views/assistant.js` | Six-step pipeline | screen, full length | screen, full length |
| 11 | Activity | `#/activity` | `views/activity.js` | Record of decisions | screen | screen |
| 12 | Sources | `#/sources` | `views/sources.js` | Five sources | screen, full length | screen, full length |
| 13 | Settings | `#/settings` | `views/settings.js`, `store.js` | All settings | screen, full length | screen, full length |
| 14 | About | `#/about` | `views/about.js` | Diagram and credits | screen, full length | screen, full length |
| 15 | More, all pages | `menu` | `nav.js`, `app.js` | Menu open | screen | screen |
| 16 | Incident report form | `dialog` | `report.js` | Step 1 of 4 | screen | screen |
| 17 | Alert details | `#/...?a=<alert id>` | `drawer.js`, `alerts.js` | Drawer open | screen, full length | screen, full length |

## Website

| No. | Picture | Part of the page | Files | Phone | Computer |
| --- | --- | --- | --- | --- | --- |
| 00 | Whole page | `all` | `index.html`, `site.css` | yes | yes |
| 01 | Top of the page | `.hero` | `globe.js`, `site.js` | yes | yes |
| 02 | One day of alerts | `#demo` | `flow.js`, `snapshot.json` | yes | yes |
| 03 | Alert levels | `#levels` | `site.js` | yes | yes |
| 04 | Official and estimated areas | `#areas` | `site.js`, `snapshot.json` | yes | yes |
| 05 | Hazard advice | `#hazards` | `site.js`, `scenes.js`, `guidance.js` | yes | yes |
| 06 | Response teams | `#teams` | `index.html` | yes | yes |
| 07 | Translation check | `#translation` | `index.html` | yes | yes |
| 08 | What ADMS cannot do | `#limits` | `index.html` | yes | yes |
| 09 | Download | `#get` | `index.html`, `site.js` | yes | yes |
| 10 | Footer | `footer` | `index.html` | yes | not in the old set |

Total: 58 pictures of the app and 21 of the website, 79 in all. None was skipped.
