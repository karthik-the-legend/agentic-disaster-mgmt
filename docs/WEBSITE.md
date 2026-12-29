# The website

`site/` is the public page. It shows one dated record and never live data. The app is the thing that
reads the sources. Every part that comes from the record carries a dated stamp.

## One line through ten parts

| Part | What moves | What it says |
|---|---|---|
| Earth | The camera goes to each part of the record as you scroll to it. Markers appear when it arrives | 165 alerts at one moment, 39 in India, 19 areas drawn by agencies, 51 earthquakes with only a point |
| Record | Ribbons are drawn once. A level can be followed | Severity to hazard, with a table |
| Levels | Each level opens | What the sources wrote for exactly these alerts |
| Boundaries | A line sweeps once, then follows your finger, mouse or arrow keys | One real area against the circle ADMS would have drawn, with the difference measured |
| Hazards | Nothing | The advice in the app's safety guide |
| Teams | The frame shows the step you are reading | AI writes, a named person decides |
| Translation | Changed words light up together | A reading back finds some mistakes and proves nothing |
| Limits, download, footer | Nothing that matters | What ADMS cannot do comes before the download |

The page starts over a dark Earth, brightens for reading, and ends dark.

## Rules

- Scrolling is never taken over. A camera flight starts when a chapter reaches the middle of the window.
- Nothing turns by itself, and nothing is drawn while the picture stays the same.
- No text waits for a movement. Less movement (a system setting) turns all of it off.
- Numbers, advice, levels, the table and the boundary drawing are written into `index.html` by a
  script, so the page is complete without JavaScript. Without WebGL a still picture of the Earth
  stays, with its markers.
- The light on the Earth is for depth. It does not show day or night, and the footer says so.
- No national borders are drawn on this Earth.

## Files

| File | What it is |
|---|---|
| `index.html` | The words. Text between `<!--name-->` and `<!--/-->` is written by `scripts/site_build.mjs` |
| `site.js` | Chapters, markers, comparison, frame, translation |
| `globe.js` | The Earth, plain WebGL 2, no library |
| `flow.js`, `area.js` | The alert diagram and the boundary drawing |
| `img/south-asia.webp` | A sharper picture, fetched only when the camera comes close |
| `img/globe-still.webp` | The Earth as `globe.js` draws it, for browsers without WebGL |

After changing the record or the app's advice:

```
python scripts/site_snapshot.py
node scripts/site_build.mjs
python scripts/export_site.py ../adms-website
```

Checks: `npm run check -- http://localhost:8347 site,sitesizes,siteuse`

## Measured on 29 December 2026

Intel Iris Xe, 1366×768, with other programs using the computer.

| | |
|---|---|
| Largest content | 688 to 1508 ms in four runs |
| Layout shift | 0.000 to 0.001 |
| Answer to a click | 48 to 136 ms |
| First load, then with the close picture | 878 KB, 1157 KB |
| Camera flights | 37 to 47 frames a second. The longest pause was 217 ms, when the close picture arrived |
| At rest | Nothing is drawn |

Checked at 320, 390, 820, 844 (on its side), 1024, 1366, 1440 and 1920 pixels wide, in Chrome only.
Not checked: Safari, Firefox, a real phone, a screen reader.
