# Browser regression checks

Run `pnpm test:e2e` for desktop Chromium and an Android Chrome Pixel 8 viewport (412 × 915 CSS pixels, touch enabled). The runner starts the development server on port 3108 and refuses to reuse another process. Set `PLAYWRIGHT_CHANNEL=chrome` to use installed Chrome.

```sh
pnpm test:e2e
pnpm test:e2e --project=pixel-8
pnpm test:e2e --ui
```

The suite checks random-target bounds and inverse gains, maximum-fader rejection for all input types, exact target recovery, reset/retry/resume lifecycle, shared headroom, silence detection, and audio-only and prepared JSON/ZIP import, hash-validation failures, the reference-listening phase, silence on start/reset/retry, real rendered Web Audio samples, calibrated output/master behavior, mute/solo gain invariants, aligned A/B switching, seeking, unequal-length stem looping, actual Android touch drags, signed dB feedback, anchor/silent exclusion, reference-listen accounting, timer expiry, delayed resume cancellation, corrupt import preservation, historical-score preservation, and requiring fresh audio selection after reload without accessing IndexedDB. Cloud persistence tests use isolated SDK fakes to cover cleanup and prepared-metadata round trips without sending files to a real account.

`e2e/real-prepared.spec.ts` is skipped by default. Set `REAL_PREPARED_PACKAGE` to a real package ZIP to include its decode, reference, seek and calibrated A/B acceptance pass.

Audio observation wraps native nodes to record routing and attaches an analyser at the output. It does not substitute fake audio decoding or synthesis. Pixel emulation verifies browser layout and input behavior; it is not a physical-device audio or performance certification.

Failure screenshots and retry traces are saved by Playwright. Use `pnpm exec playwright show-report` to inspect the report. Install Chromium with `pnpm exec playwright install chromium` when needed.
