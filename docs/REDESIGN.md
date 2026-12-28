# The Earth redesign, December 2026

A new interface for the ADMS app (`web/`) and website (`site/`). Alert data, severity rules,
place matching, safety advice and the rules for AI drafts were not changed.

[SCREENS.md](SCREENS.md) maps all 79 pictures of the old design to the new screens.
[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) lists licences, assets and outside services.

## What is new

- **3D Earth** in the Disaster Map, Overview and first visit, with standard, dark, satellite, terrain
  and low-data looks. It never turns by itself. A flat map and a searchable list are always there.
- **A simple map** made of plain page elements, for computers that cannot draw 3D.
- **Looking back** through what ADMS recorded, clearly marked as the past.
- **Areas**: an agency's outline is solid. An ADMS estimate is dashed, hatched and labelled.
- **First visit, search (Ctrl+K), places compared, a four-step report, a six-step AI view with real
  times, date groups in Activity, a searchable Safety Guide, exports, data freshness everywhere.**
- **Settings** for text size, contrast, motion, map look and low data.
- **Website** with its own small globe (no library), a dated record of 165 real alerts, a switch
  between the three kinds of area, 12 illustrated hazards and copy buttons.
- **Faster place checks and incidents.** Large files are read at the start, not on the first click.
  Place checks give the same answers as before.

## Design system

`web/css/tokens.css` holds colours, type, spacing, corner sizes and timings for both the app and
the website. Severity has its own colours, always with an icon and a word. Type is Manrope for
headings, Inter for text, IBM Plex Mono for codes and Noto Sans for Indian scripts.

## Test results, 28 December 2026

Windows 11, Intel Iris Xe graphics, Chrome. Other programs were using all of the processor.

| Check | Result |
| --- | --- |
| Python tests | 218 passed |
| ruff | no findings |
| Every page: light, dark, tablet, phone | passed, with axe-core for WCAG 2.2 AA |
| 13 pages at 15 sizes, 320x568 to 2560x1440, and with 200% text | no sideways scrolling, no control under 24 px |
| Offline, map, lost graphics card, no 3D, map provider not answering | passed |
| Report, analyse, edit, approve, reject | passed, nothing was sent |
| AI step fails, no AI key, one source down | passed |
| Location refused, animation off, two places compared | passed |

An automatic accessibility check finds only part of all problems. No screen reader was used.

| Page | Largest content | Layout shift | Answer to a click |
| --- | --- | --- | --- |
| Limit | 2500 ms | 0.1 | 200 ms |
| Overview | 1588 to 2420 ms | 0.033 to 0.097 | 112 to 120 ms |
| Live Alerts | 788 to 792 ms | 0.003 to 0.066 | 96 to 112 ms |
| Disaster Map, simple | 880 to 964 ms | 0.003 to 0.066 | 144 to 176 ms |
| Website | 424 to 664 ms | 0.008 to 0.016 | 48 to 56 ms |

The server ran on the same computer, so these are not figures for a slow network. They come from two
runs of `speed` and use the simple map.

Frame rates of the 3D Earth while it moves, in frames a second:

| Look | Earlier run | Last run, processor full |
| --- | --- | --- |
| Standard | 28 to 43 | 21 to 51 |
| Satellite | 26 to 32 | 3 to 37 |
| Terrain | 4 to 25 | 18 to 31 |

It does not reach a steady 60 on this computer. ADMS lowers the sharpness by itself when drawing is slow,
and draws nothing while the map is still.

## Known limits

- Not tested on a real phone, in Safari or Firefox, with a screen reader, or by installing on a clean computer.
- The Docker image was not rebuilt.
- For about half a minute after ADMS starts it reads large files, and pages answer slowly on a busy computer.
- If the map provider does not answer in 6 seconds, a plain picture of the Earth takes its place. ADMS looks
  for the detailed map again every half minute.
- The online map needs OpenFreeMap, NASA GIBS and Terrain Tiles, which promise no service level.
  The low-data map needs none of them.
- Borders are OpenStreetMap's and not the Government of India's official boundaries.
- The record of past alerts starts when this version first runs. Missing days are shown as missing.
- No reviewed date exists for the safety advice, and the app says so. The avalanche advice "Keep to open
  roads" can conflict with an agency's "Suspend all movement". A qualified person should review it.
- AI drafts can leave out an agency's evacuation instruction, so the app shows that instruction above the draft.
