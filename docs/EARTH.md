# The 3D Earth

How the map is drawn, what each mark means, and what was measured. Pictures are in `screenshots/earth/`.

## What is drawn

- **Far away** it is the real Earth: NASA's Blue Marble. Zoom 0 to 3 is kept inside ADMS, and sharper tiles come
  from NASA GIBS. **Between zoom 5.2 and 6.2** it gives way to a flat map, where warning areas are easier to read.
- **Light** (`web/js/light.js`) is one shape. Each point of the screen is traced to the globe, so the shade, the
  haze and the blue air stay on it at every tilt. It is for depth only and does not show day or night.
- **India** gets a bright outline, and the land around it is shaded, while the region is India.
- **Names and borders** are ADMS's own set, the same in every look. Disputed borders are dotted. The provider's
  dark style drew them as settled ones.

## What the marks mean

| Mark | Meaning |
| --- | --- |
| Solid area | Drawn by the agency that issued the warning |
| Hatched, dashed area with "Estimated by ADMS" | Worked out by ADMS from a size the source stated |
| Round marker | The source gave a point only. No area is drawn |
| Square marker | The centre of a stated area |
| Circle with a number | Several alerts, in the colour of the worst one |
| Blue ring | The open alert. It is never hidden in a group |

An alert without a position is counted in words and is in the list. Alerts at one spot open a short list to choose from.

## Demonstration

"Open the demonstration" shows 165 real alerts that ADMS held on 28 December 2026 at 4:25 pm IST. They are never
mixed with live ones, each is marked "Recorded, not live", and leaving the page ends it. One entry shows how an
estimate would look for an area the agency did draw, and says so. The file is made by `scripts/site_snapshot.py`.

## Checked

`scripts/ui_check/earth.mjs`, on the practice copy:

- `place`: 110 warning areas lie around their own alert. One district stays in place at six zooms, tilted and turned, in 3D and 2D.
- `line`: an area across the 180° line stays in one piece. The groups add up to every alert that has a position.
- `show`: flood, avalanche, estimate, point only, crowded warnings, two alerts at one spot, no position, looking back.
- `fail`: lost tiles, lost map service, no graphics, old data on a phone, no alerts.

The saved copy without a connection is checked by `check.mjs` (`offline`).

## Measured

On 29 December 2026, Intel Iris Xe, Chrome, 1280 × 760, with other programs keeping the processor full in most runs:

| | Result |
| --- | --- |
| Frames a second: turning, flying to India, flying to a state | 55 to 61 after the first flight |
| First flight to a state | 30 to 43, with one pause of about half a second |
| Cost of the light | Too small to measure |
| Alerts on the globe | 1.5 to 3.1 s after opening |
| Last name in place | 8 to 11 s, the same as before this work |
| Memory of the page | 250 to 440 MB, and 290 to 355 MB for the graphics process |
| Script memory after three more flights | Unchanged to 1 MB more (14 to 17 MB) |

## Limits

- Borders are OpenStreetMap's, and India's outline is Natural Earth's Indian version. Neither is the Government
  of India's official boundary. This needs a legal check before public use in India.
- Blue Marble is put together from many days. It is not a current photograph, and it has no detail below about 500 m.
- Hills are shaded, not raised. Real 3D ground ran at about one frame a second here.
- The standard view now asks NASA GIBS for pictures of the area on screen. The low-data map asks for nothing.
- Not tested on a real phone, or in Safari or Firefox.

## Found while taking the pictures

- An alert's instruction from its agency waited for the slower lookup of towns and hospitals. It is
  now shown as soon as it arrives.
- On a busy computer without graphics help, the marker of an opened alert took 14 to 19 seconds. Until markers are
  drawn, the map now says so, because an empty map could be read as a place with no warnings.
- The simple map pushed crowded markers over each other and under its buttons. It now keeps each
  marker near its place, shows the worst levels first and says how many did not fit.
