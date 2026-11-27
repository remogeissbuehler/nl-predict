# Game data is snapshotted at build time, not fetched by the browser

The source for National League results was first the unofficial SIHF data API (`data.sihf.ch`), which sent no CORS headers and returned a single match day per request (~93 requests for a full Season). In November 2026 it started answering 403; the source is now the SIHF Game Center schedule export (`www.sihf.ch/umbraco/GameCenter/League/ExportSchedule?format=Csv`), one CSV listing every Game of a Season, which carries no team ids or acronyms (those come from a table in `src/snapshot/sihfCsv.ts`) and isn't meant for browser use either. A scheduled GitHub Action therefore fetches the Season into a `games.json` snapshot committed to the repo, and the static page reads only that file (plus the small hand-kept Abandoned Game list in `data/abandoned-games.json`, applied as it reads); all projection logic still runs in the browser.

## Considered Options

- **Public CORS proxy from the browser**: rejected — ~93 requests per page load through a third-party service, fragile and impolite to SIHF.
- **Own proxy (e.g. Cloudflare Worker)**: rejected for now — works, but adds a deployed service to a hobby project and the page stops being truly static.

## Consequences

- Data is only as fresh as the last scheduled run (~23:00 and ~07:00 Swiss time, plus manual trigger); the page must show when the snapshot was taken.
- Committing snapshots gives a free history of past states, which a future back-testing feature relies on.
- Each refresh reads the whole Season in one request, and the export is authoritative: a Game it stops listing drops out of the snapshot. (With the data API, refreshes re-fetched only the last ~7 match days and treated older ones as settled.)
- A refresh that finds nothing new leaves the snapshot file untouched, so scheduled runs only commit when Games changed; `snapshotAt` is therefore the time of the last refresh that changed something, not of the last run.
