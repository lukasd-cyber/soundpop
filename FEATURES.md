# Feature status

## Working and covered by automated tests

- Three default tracks, up to 60, folders, reorder, duplicate, colours, icons, mute, solo, volume, pan
- Timeline: zoom, magnet and grid sizes, move, trim, split, fades, copy, paste, duplicate, reverse, pitch, speed from 0.1x to 10x, clip volume, undo and redo
- Import: WAV, MP3, FLAC, M4A/AAC, OGG, AIFF, and audio from MP4, added as it is. Tempo and key detection when you ask for it, with confidence and correction
- Recording: count-in, punch-in, loop takes, comping, delay measurement, recovery after a crash
- AutoTune live, in playback and in export. Nine presets, advanced controls, manual note editor, pitch view
- AutoPitch, which finds the key from the music, the singing and written notes
- Turn a preset into a link and import it from the same place as BandLab links, with no account needed
- Heavy effects are prepared in the background, so big songs play without cutting out
- Select several tracks and change them together
- AI harmonies in your key, and AI vocal and instrumental separation, both on your own device
- Type exact values for knobs, sliders, track volume and pan
- Lyrics panel that saves with the project and stays open while recording
- 72 effects, including a full formant shifter (size and note pad, throat, mouth, breath, movement, snap and robot notes, stereo double, drive), 22 voice styles, volume and pan lines on every track, singing turned into notes, BandLab preset links imported with their name and effects, 23 vocal chains that match your recording's level, saved chains, chain copy, hints
- Clean-up, silence muting, alignment, timing, doubles, AutoMix, mastering, freeze, bounce. Each smart tool has before/after, cancel and undo
- 42 instruments, 8 drum kits, piano roll, step sequencer, sampler, 46 loops
- Export: WAV (16, 24, 32-bit), MP3, separate tracks, any section, project backup
- Saving, version history, offline use, updating without losing work
- Accounts with Google and a username (email and password is built too, but switched off), sync between devices, invitations, conflict handling, listening links, public presets. Tested against a local stand-in; signing in, saving and uploading have also worked on the live database

## Works, with limits you should know

- **Splitting vocals from a song** uses a published AI model (UVR MDX-Net Voc FT) that runs on the visitor's device after one download of about 55 MB. It needs WebGPU to be quick. Without it, it runs on the processor and is several times slower than the song itself. Quick split keeps the old stereo method.
- **AI harmonies** come from SoundPop's own small network (about 44,000 numbers), trained on 368 public-domain Bach chorales. On chorales it had not seen, 77% of its harmony notes fit the real chord, against 63% for always singing a third below. It picks the notes, and the voices are your recording shifted in pitch. It leans towards simple, traditional chords.
- **Hearing yourself with effects** uses quick versions of AutoTune, pitch and limiting that add about 5 ms, plus your device's own delay. SoundPop shows both. Noise reduction is skipped while you listen live. Recordings and exports use the full versions.
- **BandLab imports** keep the same effects, order and settings. The processing is SoundPop's own, so the sound is close rather than identical. Amps and cabinets are the loosest match.
- **Working together** is not live co-editing. Saves appear for others within seconds. If two people edit at once, SoundPop asks which version to keep, and keeps both if you want.
- **The help assistant and hints** use written answers and measurements, not an AI service.
- **Uploaded samples** in My samples stay on one device. Samples used in a project sync with it.
- **One tempo and time signature** per project.
- **AutoTune and note editing** need a single voice, not chords or full songs.
- **Large projects** hold decoded audio in memory. Sixty full-length stereo files will exceed many devices.

## Not tested yet

- Firefox, Safari, iPhone and iPad. The code avoids Chrome-only features, but only desktop Chromium and an emulated Android screen were tested
- A real microphone, sound card or MIDI keyboard. Recording was tested with simulated input
- Your own singing. AutoTune and the presets were tuned on three short recordings of real voices, plus synthetic ones
- Two real people sharing one project on the live database, and password reset emails
- The real-time fallback for videos the browser cannot decode directly

## Not included

- A public feed and volume automation, as the brief asked for or allowed
- FLAC export
