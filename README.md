# SoundPop

A free vocal studio and music maker that runs in the browser. TypeScript, React and the Web Audio API, with all audio processed on the user's device.

- [DEPLOY.md](DEPLOY.md): put it online for free, turn on accounts, limits, backups
- [FEATURES.md](FEATURES.md): what works, what has limits, what is untested
- [LICENSES.md](LICENSES.md): libraries and sounds

## Run it

    npm install
    npm run dev            # http://localhost:5173
    npm run build          # checks types, writes dist/

It works without accounts. To enable them, copy `.env.example` to `.env.local` and follow DEPLOY.md.

## Test it

    npm test                                   # audio processing and database permissions
    npx tsx tests/make-audio.ts /tmp/au        # generate test singing and a test song
    npm run build && npm run preview -- --port 4173
    node tests/e2e.mjs /tmp/au                 # 31 browser tests (needs: npx playwright install chromium)
    tests/run-cloud.sh                         # accounts, sync, sharing, against a local stand-in for Supabase
    node tests/update.mjs                      # releases an update while a project is open

The import tests also need `song.mp3`, `.flac`, `.m4a`, `.ogg`, `.aiff` and `.mp4` made from `song.wav`, and a `broken.mp3` of random bytes, in the same folder.

## How it fits together

| Folder | Contents |
| --- | --- |
| `src/dsp` | AutoTune (YIN pitch detection and PSOLA), time stretch, effects kernels, tempo, key, loudness, alignment. Plain code with no browser dependencies |
| `src/worklet`, `src/worker` | Runs the kernels in real time, and the slow analysis in the background |
| `src/audio` | Mixer graph, transport, recording, effects catalogue, instruments, offline export |
| `src/core` | Project format, undo, editing commands |
| `src/data` | Device storage, cloud sync, presets, loops, help |
| `src/ui` | Pages and studio |
| `supabase` | Database tables, access rules, storage rules |

Playback and export build the same mixer graph (`src/audio/graph.ts`), so an export matches what you hear. The order on each track is clip volume and fades, AutoTune, effects, volume, pan, folder, then master effects, mastering and master volume. Clips start early by the exact delay of their track's effects, which keeps everything in time.

## Releasing changes safely

Projects live in each visitor's browser, and in their account if they have one, never in the published files. To keep it that way:

- Never delete a store in `src/data/db.ts`, and never change the site address without telling people to download backups first. Browser storage belongs to the address.
- If the project format changes, raise `SCHEMA` and convert old projects in `migrate()` in `src/core/project.ts`.
- New effect settings need a default in `src/audio/fx.ts`. Old projects pick it up automatically.
- Add database changes as a new file in `supabase/migrations`.
- Run `node tests/update.mjs` before a release.
