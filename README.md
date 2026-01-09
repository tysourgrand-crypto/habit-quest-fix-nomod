# Habit Quest (Offline Habit Tracker)

Production-ready **static** web app: HTML/CSS/JS, no server, free to host (Vercel/Netlify/GitHub Pages).
Data is stored in **localStorage** with:
- single packed state key
- checksum validation
- automatic restore from backup
- export/import JSON

## Run locally
Just open `index.html` in a modern browser (Chrome/Edge/Firefox).

If you want a local server (optional):
- VSCode Live Server, or
- Python: `python -m http.server 5173`

Then open `http://localhost:5173`

## Deploy to Vercel (Step-5)
- Create a new project from this folder
- Framework preset: **Other**
- Build command: **none**
- Output directory: **.** (root)

## Storage / Compression
If the browser supports `CompressionStream` / `DecompressionStream`, state is gzip-compressed.
Otherwise it falls back to plain JSON.

## Game logic (Unlock)
- **Active day** = any day where you completed >= 1 habit
- **Streak** = consecutive active days ending today
- **Locked habit** auto-unlocks after **7 active days**
- Milestones (default: 7/14/21 completions of a habit) award bonus points once per milestone
- Category "slots" unlock cosmetically at 7/14/21 category active days

## Files
- `index.html` — UI shell
- `styles.css` — UI styles
- `app.js` — app runtime (routing, events)
- `core.js` — game core (state, unlock, derived metrics)
- `storage.js` — persistence layer
- `ui.js` — render layer + SVG progress
- `utils.js` — helpers

