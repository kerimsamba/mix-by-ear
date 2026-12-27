# Mixing Game

Can you put a song back together by ear? Listen to a reference mix, bring up six silent faders and check how close you got. The instruments stay in time when you switch between versions.

![After hours, a six-channel mixer with waveform, faders and comparison controls](docs/screens/desktop.png)

## Mix a twenty-second loop

Use Node 24 and pnpm 10.27.0. No account, downloads of music or audio hardware are required.

```sh
pnpm install --frozen-lockfile
pnpm dev --port 3108
```

1. Open [Mixing Game](http://localhost:3108) and choose **Mix demo**. The browser synthesises *After hours* from scratch.
2. Press **Play** to hear the target. Switch to **Your mix** and start with drums and bass. The silence at first is intentional.
3. Bring in keys, pluck, pad and percussion. Switch back to **Reference** as often as you like in Ear training.
4. Choose **Check mix**. Try again and the correct fader positions change.

[Phone view](docs/screens/mobile.png) · [Import your own stems](docs/prepared-packages.md) · [Browser tests](e2e/README.md)

## Why matching the faders doesn’t work

If every right answer were 0 dB, you could push all six faders to the top and walk away. Each attempt gives each track a hidden target between −15 and −3 dB. A track targeting −9 dB gets +9 dB of playback gain. Put its fader at −9 dB and you recover the original level. The file stays untouched.

There are two useful questions after a round. Was each instrument at the right level? And was the balance between instruments right? Suppose the bass is 2 dB high and the drums are 2.5 dB high. The chart removes their shared 2.25 dB offset, leaving the bass 0.25 dB below centre and the drums 0.25 dB above. That small difference is the part worth listening for.

[Calibration and scoring](lib/attempt-calibration.ts) · [Audio routing](lib/mixer-audio.ts) · [Demo synthesis](lib/demo-session.ts)

## Limits and checks

The target is the supplied stems at their original levels. A separately mastered reference can sound different even with perfect scores. Output volume changes both sides of the comparison equally. **Free mix** leaves scoring off. **Challenge** gives you three minutes and two reference listens.

Use headphones or speakers at a comfortable volume. Local imports stay in this tab and need selecting again after reload. The optional cloud library needs a separately configured Firebase project. The demo runs without it.

```sh
pnpm lint
pnpm exec tsc --noEmit
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e --reporter=list
```

Stop the development server before running browser tests. The optional `pnpm test:prepare` check needs FFmpeg, ffprobe and zip. The browser suite measures audio output and checks keyboard and touch controls. Phone emulation leaves real device latency and listening quality open.

Built with substantial help from Claude Code and Codex.
