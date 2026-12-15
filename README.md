# DJ Danny

A two-deck DJ app for Windows, built for the Pioneer DDJ-FLX4. First version.

## What it does

- Loads tracks from music folders on the PC (mp3, wav, flac, m4a, aac, ogg, aiff).
- Two decks with play, CDJ-style cue, 8 hot cues, loops (in, out, reloop, 1/4 to 32 beat loops), beat jump and sync.
- Tempo fader with 6, 10, 16 and 100% ranges.
- Mixer: trim, 3-band EQ, filter, channel faders, crossfader, master, headphone cue and cue/master mix.
- Scrolling 3-band waveforms with a beat grid, and a whole-track overview you can click to jump.
- BPM detection when a track loads, saved so it only runs once per track.
- DDJ-FLX4 mapping: play, cue, sync, loops, pads (hot cue, beat loop, beat jump), jog wheels (scratch, pitch bend, shift to search), tempo faders, EQ, filters, faders, crossfader, browse knob and load buttons, with button lights and level meters.
- Reconnects by itself if the controller is unplugged and plugged back in.

Not in this version: sampler pads, Beat FX, key lock (pitch changes with tempo), recording.

## Running it on Windows

1. Open the repo's **Releases** page and download the newest `DJ-Danny-<version>-windows-x64.zip`. Unzip it anywhere, for example into Documents.
2. Close Rekordbox, so it isn't holding the controller.
3. Plug the FLX4 straight into the PC (not through a hub).
4. Double-click `DJ Danny.exe`. Windows may say it protected the PC because the app isn't signed: click **More info**, then **Run anyway**.
5. Click **Choose music folder** and pick the folder with your tracks.
6. The top bar should say the FLX4 is connected. Open **Settings** to pick the sound output and the headphone cue mode, and to watch the MIDI monitor while you press buttons.

If the tempo fader works upside down, tick **Reverse the tempo fader** in Settings.

### If the controller keeps dropping out

- Use a USB port on the back of the PC, and a short cable.
- Turn off USB power saving: Control Panel, Power Options, Change plan settings, Change advanced power settings, USB settings, USB selective suspend setting: Disabled.

## Keyboard

Up/down select a track, left/right load it on deck 1 or 2, Z/X cue and play deck 1, N/M cue and play deck 2.

## How it is built

Electron (Chromium and Node). Sound runs through Web Audio with an AudioWorklet per deck, and the controller through Web MIDI, which tells the app when a device is plugged in or out.

The parts are kept separate so they can be swapped or added to:

- `src/core/commands.js`: every action is a named command (`deck.playPause`, `mixer.crossfader` and so on). The screen, the keyboard, the controller and the automation hook all send the same commands.
- `src/sources/`: track sources. Local folders now; a streaming or online library can be added as another source with the same `listTracks()` and `getAudio()` shape.
- `src/controllers/`: controller mappings. `ddj-flx4.js` is the FLX4; another controller is a new file registered in `registry.js`.
- `main/automation.js`: an optional local API so another program (a script or an AI helper) can drive the app. Off by default. When turned on in Settings it listens on this PC only (127.0.0.1) and needs the token shown there:

```
curl -H "X-DJ-Token: <token from Settings>" http://127.0.0.1:7531/commands
curl -H "X-DJ-Token: <token from Settings>" -X POST http://127.0.0.1:7531/command -d "{\"name\":\"deck.playPause\",\"args\":{\"deck\":1}}"
```

The token is made on each PC and kept in the app's settings file. It is never stored in this repo.

The FLX4 message numbers come from public documentation of the controller's MIDI layout. The code is written for this app; no code from other DJ software is used.

## Developing

```
npm install
npm start
npm test
npm run package:win
```

Every push to `main` builds the app on Windows and publishes it as a GitHub release tagged `v<version>` from `package.json`. Raise the version in `package.json` to make a new release; pushing again without changing it replaces the zip on the existing release.

`npm run smoke` loads two test tracks and drives the app with simulated FLX4 messages (needs a display; on Linux use `xvfb-run`).

## Not yet checked on real hardware

Everything was tested with unit tests and simulated MIDI only. Still to confirm with a real FLX4 on Windows: that it connects and stays connected, the tempo fader direction, jog wheel feel, button lights, and whether the headphone cue works through the FLX4's own sound card.
