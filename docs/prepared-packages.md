# Importing stems

A set of separate audio files is enough to start. Choose **Open audio** and select them together. With no separate reference recording, the game uses their untouched sum. Use files you have permission to use.

## Optional prepared packages

Prepared packages bundle the unchanged reference, unchanged LocalMoises stems,
and `mixing-game-song.v1.json`. Their identities, names, silence flags and default
anchor remain useful, and ZIP/JSON imports are still strictly validated.
Prepared metadata is optional for gameplay. Legacy target levels and playback
calibration in a valid package are superseded by the runtime model below.

The preparation command below still copies lossless stems and records its v1
measurements/calibration fields for compatibility. If creating a prepared MP3
package, generate identities for the actual MP3 files; never reuse WAV hashes
or sizes after conversion.

## Prepare and publish to Drive

Google Drive for desktop must expose the chosen destination as a normal local folder. The command does not browse Drive or authenticate to it.

```sh
export MIXING_GAME_DRIVE_DESTINATION="/path/to/Google Drive/Mixing Game"
pnpm prepare:mix -- "/path/to/song.wav"
```

You can instead pass `--destination`, `--title`, or `--localmoises`. The optional preparation script looks for `localmoises` on PATH. You can also set `LOCALMOISES_CLI` to the executable path. It works with a plain local destination too. The script performs six steps.

1. asks LocalMoises for its six-stem model;
2. verifies every result with `ffprobe`;
3. measures each full decoded stem with FFmpeg `volumedetect` (`mean_volume`, dBFS);
4. copies the unchanged reference and stems into a staging package;
5. writes and rechecks SHA-256 identities and versioned metadata;
6. atomically publishes the song folder to the destination and creates a `.mixing-game.zip` beside it.

Existing destinations are never overwritten. A failed separation or verification publishes no package. `--no-zip` keeps only the folder.

## Runtime calibration model

Each audible stem gets an independent, uniformly random target between −15 and
−3 dB, in 0.1 dB increments. A target of −9 dB gets a +9 dB playback gain.
At the target their combined gain is unity, reproducing the untouched stem.
The same behaviour applies to plain imports, packages and the demo.

The bottom is digital silence. Above it, the shared fader scale is −30…0 dB.
Submission and hints compare the audible effective gain to unity:

```text
effectiveGain = playbackGain * faderGain
errorDb = 20 * log10(effectiveGain)
```

Zero gain is reported as `Silent`. Other results round to 0.1 dB; a rounded zero
is `On target`. Mute and solo affect the effective gain. Anchors stay at unity
and are excluded, as are prepared-silent or decoded stems with full-buffer RMS
at or below −80 dBFS. A lone audible stem cannot be anchored; all-silent imports
cannot start a scored attempt.

At import, decoded per-channel peaks establish a conservative sum-of-peaks bound
for the largest possible +15 dB boost. A shared output gain keeps that bound and
the supplied reference below −1 dBFS, with at least 12 dB attenuation. It stays
fixed for the song across retries and applies equally to both buses. Master
output and this shared attenuation are excluded from scoring.

New loads, Try again and scored mode changes generate fresh targets. Reset,
transport, loop edits, hints, anchor selection and resume retain targets.
Random targets are in-memory attempt state and never enter files or cloud saves.

## Import

Choose either:

- one `.mixing-game.zip`; or
- `mixing-game-song.v1.json`, the reference, and all stems together in the file picker.

The app validates the schema, file sizes, and SHA-256 hashes before decoding. Corrupt or mismatched supplied metadata produces an actionable error and never silently falls back to a plain import. Audio-only selections need no metadata. Firebase cloud-library saves preserve the metadata file and validate it again on load.

Scored songs open paused in reference listening. With no supplied reference, the untouched stems are summed for reference playback. Press **Play** to start the attempt on Reference and lock your pin choices. A reference listen is consumed only when playback actually starts. Switch to **Your mix** when ready. Challenge mode permits two starts of reference playback, including the initial listen. The three-minute challenge timer begins only when the player mix starts.

Direct Drive browsing, durable offline browser storage, and deployment are intentionally outside this change.
