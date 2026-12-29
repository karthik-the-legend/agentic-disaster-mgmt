# Quality audit, 29 December 2026

A check of the redesigned app and website that assumed earlier reports were wrong. One was: "all Python tests pass" had
been claimed from a run that stopped after 15 of 25 files. The full run had one failure, now fixed.

This is a record of what was checked. It is not a statement that ADMS is ready for official use.

## Faults found and fixed

**Could have misled someone**

| Fault | Now |
| --- | --- |
| With no source ever read, screens showed 0 alerts and places read as unmatched | "Not known" on Overview, Alerts, Map, Analytics and My Places |
| Charts drew hours when India's source was not read as 0 | Hatched, "Not known" |
| A warning raised by its agency kept the lower level of an older AI analysis | The agency's change wins, and the draft is marked outdated |
| A place could read "none found" on old data, or when its match was not in the list yet | "Coverage cannot be determined" |
| Expired warnings stayed active on an open screen until new data came | Checked every minute |
| A rejected field report stayed in the active count and on the map | Counts as ended. Unconfirmed reports are named as such |
| CAP export did not say that an estimated area is an estimate | Said in the area description |
| Two people could decide one draft, or approve text that had just changed | Refused, with the reason |
| Drafts that failed to load were shown as "not analysed" | Says they could not be loaded |
| Without the hospital list, a new copy said "none found nearby" | Says the list is not installed, and how to add it |
| Lists were cut at 200 (SACHET) and 150 (NWS) alerts without saying so | No cut |

**Other faults**

- New installs lost the comparison with past incidents, because `tokenizers` 1.x broke ChromaDB. The version is capped.
- Towns looked up before the place list had loaded kept "no country" until a restart.
- "See all" for a place showed every alert. "In force now" in Analytics included warnings that had not started.
- The simple map counted only the first 120 alerts. Its "more" number was wrong.
- "2 days ago" stood under the heading "Yesterday".
- The count or % switch of the level ring had been lost in the redesign.
- On a phone, the source availability chart hid its newest hours at the right, and lines ran off the nine-step diagram.
- Overview had a large empty gap beside the map. It now lists the two nearest alerts.
- Four Python packages that ADMS does not run were being installed.

## The ten safety scenarios

| Scenario | How it was checked |
| --- | --- |
| Never told safe when nothing matches | `blank`, `truth`, `earth fail`; the words are searched for on every screen |
| Estimated area never looks official | `earth show`, `map`; CAP export test |
| Demonstration data never looks live | `earth show`: stamped the whole time; the website is stamped "Not live" |
| AI draft never looks like a warning | `response`, `fails`; safety gate tests |
| Missing data is not zero | `blank`, `down`, regression tests |
| A person must decide | Review tests: named person, no second decision, no changed draft |
| Nothing is broadcast | The code was searched: ADMS has no code that sends SMS, email or posts |
| Failed 3D map leaves the text readable | `earth fail`: no graphics, no tiles, no fonts, no map service |
| Original warning stays exact | 12 SACHET messages and 9 USGS quakes compared with the agencies' own files: no difference |
| No keys in the browser | A test plants marked keys and searches every answer and file |

## Regression tests

`tests/test_audit_regressions.py` (12), and the browser jobs `truth`, `blank` and
`leak.mjs`. See `scripts/ui_check`.

## Results

**Python:** 26 files, 230 tests, all passed. The last run was in a new copy with a fresh install and the newest
versions of every package. `ruff` found nothing.

**Browser** (Chrome, last run of each):

| Job | Steps passed | Job | Steps passed |
| --- | --- | --- | --- |
| light | 8 of 8 | blank | 7 of 7 |
| dark | 8 of 8 | choices | 4 of 4 |
| tablet | 10 of 10 | site | 3 of 3 |
| phone | 10 of 10 | sitesizes | 4 of 4 |
| sizes (every page, 14 screens, 200% text) | 1 of 1 | siteuse | 18 of 18 |
| offline | 4 of 4 | speed | 4 of 4 |
| map | 8 of 8 | earth fail | 13 of 13 |
| response | 12 of 12 | earth show | 15 of 15 |
| fails | 3 of 3 | earth place | 4 of 4 |
| nokey | 2 of 2 | earth line | 3 of 3 |
| down | 2 of 2 | leak | level |
| truth | 11 of 11 | | |

Failures on the way: `truth` (rejected reports counted as active: fixed), `speed` (a layout change made during this audit
moved the Overview while loading, 0.177 against a limit of 0.1: undone, now 0.035), and two tests that expected the wrong
thing (old-data warning, number of map markers: tests corrected).

**Speed**, on the test computer (Intel Iris Xe, busy with other programs):

| Page | Largest content | Movement while loading | Answer to a click |
| --- | --- | --- | --- |
| Overview | 1.2 s | 0.036 | 96 ms |
| Live Alerts | 0.9 s | 0.003 | 80 ms |
| Disaster Map, simple | 0.7 s | 0.003 | 136 ms |
| Website | 0.5 s | 0.000 | 56 ms |

**Memory:** seven rounds through all 12 pages. Page elements (7,289) and listeners (2,434) were the same in round 2 and
round 7. Memory went from 12.0 to 13.5 MB.

**New install:** worked without an AI key, and all five sources answered. It took 45 minutes on a computer short of
memory; it was not timed on an idle one.

## Limits that remain

- Not tested on a real phone, in Safari or Firefox, or with a screen reader. Accessibility was checked with axe-core,
  the keyboard, text at 200% and small screens in Chrome.
- AI drafts use ADMS's estimated area, even where the agency drew an outline.
- Reading is not protected by `ADMS_API_KEY`. With `--lan`, others on the network can read reports and reviewer names.
- The avalanche advice "Keep to open roads" can disagree with an agency's "Suspend all movement". The agency's words
  come first on the screen. A qualified person should review the guide.
- India's outline is not the government's. It needs a legal check before official use.
- Notifications arrive only while ADMS is open.
- The Docker image was not rebuilt.
- The new code was not tested with a real AI analysis. The browser jobs use saved or made-up AI answers.

## Start and check

```
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe run_app.py
```

There is no build step for the app. `node scripts/site_build.mjs` writes the website's text from its record, and
`python scripts/export_site.py ../adms-website` makes the copy that is published.

```
.venv\Scripts\python.exe -m pytest -q
.venv\Scripts\python.exe scripts/ui_check/practice.py --port 8347
node scripts/ui_check/check.mjs http://localhost:8347 truth
```
