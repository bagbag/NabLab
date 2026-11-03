Retired 2026-11-03. The project board and `.scratch/ui-v2/phase-1/checkpoint.md` own current state; this is
the pre-board session handoff.

# Session handoff

Updated 2026-11-03. This is a resume snapshot; [TODO.md](TODO.md) owns outstanding work and the v2 plan,
[docs/goals.md](../goals.md) owns commitments and [docs/architecture.md](../architecture.md) owns the
foundation. Sections from "Verified slices" down are the earlier handoff, kept as evidence; their worker and
permission notes are superseded by this section.

## Latest direction and authority

- The user resumed work and ratified the Field Explorer v2 direction (see goals.md). Working plan and
  evidence: `.scratch/ui-v2/plan/`.
- Backup commit `19ad84d` holds all earlier work. Later commits still need an explicit ask; nothing is pushed
  and the repo has no remote.
- Workers are allowed, with GPU runs one at a time. The art pipeline stays with the lead until phase 1 is
  proven.
- Preferences: pnpm, Node 26, Vite+, Preact/Signals, vgpu; WebGPU required with no legacy fallback; static
  subpath hosting. New dependencies need approval.

## Where work stands

- **Phase 0 entry switch done, uncommitted:** `pnpm build` publishes only the new app as `dist/index.html`.
  Typecheck and format pass; packaging E2E 4/4 across Chromium and headed Firefox; startup, responsive and
  WebGPU-required browser tests 14/14.
- **Test repair done, uncommitted (user chose: shared typed mock, fix now):** full unit suite 1031/1031
  passed, 82 files, no failures; typecheck and format pass (`.scratch/ui-v2/phase0/unit-7.plain.log`). The
  baseline on `19ad84d` was 45 failed, 986 passed. `source/test/fixtures/webgpu-context-mock.ts` replaced the
  context mocks in six worker test files, and both controller test session fakes gained `resetRecording`.
- **Stale fixtures rewritten:** two `main-controller.test.ts` probe tests expected `pointHistory` to fill from
  manual gathers; `planFieldProbes` is called with `recording: false`, so history comes only from the worker
  stream, and they now assert that (hold 8 below). `native-probe-controller.test.ts` delivered a new stream
  before its queued reset finished; it now waits, which is the worker's real order.
- **Running: independent renderer design review,** writing `.scratch/ui-v2/plan/renderer-design-review.md`.
  Bring findings that change the design to the user before phase 1 code starts.
- **Autopilot (user ratified):** branch `autopilot/ui-v2/phase-1`; return at the phase 1 proof; local
  checkpoint commits, never pushing. `/board-migrate` is in progress; the plan is under
  `.scratch/ui-v2/board-migrate/`.
- The port 4186 preview still serves the retired candidate build. It predates this session, so it was left
  running.

## Verified slices and their limits

| Slice                     | Current evidence                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Responsive layout         | Desktop canvas fits remaining viewport, settings use two columns from 1400 px, compact controls, scrolling aside; mobile page flow. Eight browser cases and independent Firefox screenshots at four viewport sizes, comparison off/on.                                                                                                                                      |
| Viewport/pointer identity | Author: 8/8 actual Chromium/Firefox pointer/comparison cases, 6 CPU measurement/submission identity cases, 31 worker/session cases. Overlays/pointer transforms use per-surface submitted views, not requested camera/raster. Independent source review and 8 CPU cases support the repair; its later browser run crashed before assertions and is not acceptance evidence. |
| Authored policy guard     | Forward document revisions preserve policy state; backward/session/output/lattice mismatches reject. 24 actual GPU cases plus 2 inactive-mode edit/reactivation cases pass. Included in this build.                                                                                                                                                                         |
| Recording                 | Ordered resident ring, captured identity/time, contiguous sequence handling and stop/drain; mounted recording 2-browser gate and 21 producer/controller units pass.                                                                                                                                                                                                         |
| Recording Clear           | Existing mutation-pump `reset-recording` command/result, immediate consumer gate, retired stream floor, discard old unread samples, fresh sequence; point geometry changes use the same reset. Generation/clock and recording preference are preserved. Author and lead independently passed 4 units and 2 actual GPU browser cases. Stop still drains.                     |
| CPU diagnostics           | Actual worker-wall phases plus separate asynchronous readback time. No synthetic GPU durations. Earlier 24 controls/component cases pass.                                                                                                                                                                                                                                   |
| GPU diagnostics           | Optional timestamp-query profiling, off by default; bounded asynchronous staging, no ACK wait. Transport 1 selected unit and 2 actual browser cases; profiler adapters 8 actual browser cases. Consumer independently reviewed with 2 controller units and 6 UI browser cases. The mounted Firefox render-capture gate remains held below.                                  |
| Types                     | App, worker and tooling checks passed after integration. Tooling was rerun successfully after fixing the newly prepared isolated view-profiler fixture to use existing vgpu resource APIs.                                                                                                                                                                                  |

GPU UI rows are **latest captured pass measurements**, potentially from different frames, each retaining its
own stamp. They are not a total frame time or presentation FPS. `view.render.<surface>` combines base shading
and enabled draws/overlays; fused features cannot be given fictitious separate/additive costs. Optional
profiling may drop captures rather than block animation. A prior-toggle capture can arrive after re-enabling
with its original stamp; the consumer review documents this, with no new epoch mechanism recommended.

No full current-worktree test/lint/format suite or full release acceptance has passed in this continuation.
Old full-suite counts in history are not a current green baseline. The authorized formatting cleanup has since
completed: 28 remaining files formatted, full formatting check passes across 284 files, and all three
typecheck targets pass. No held test was executed.

## Open Firefox visual artifact: first priority after handoff

User caught Charge dance, seed **2288764886**, 64 analysis samples, sum, Scene recommended Look, Berlin Color
heatmap, threshold zero, level contours/palette coloring/gradient arrows/classic contour enabled. The image
has a hard horizontal/rectangular shading discontinuity and a complete left contour loop plus a detached extra
fragment. Do not reduce this to missing joins or assume OS/compositor tearing.

Preserved screenshot: `.scratch/explorer/firefox-frame-order/charge-dance-user-glitch.png`. The displayed
observed-policy time near 3.85 s does not establish the image's exact field tick.

Follow-up after the handoff: both earlier capture scripts paused before their “accepted playback” image. Lead
therefore captured eight genuinely live headed-Firefox screenshots, with playing=true before/after each,
bracketing ticks231–255, no page errors. Files and receipt brackets are under
`.scratch/explorer/firefox-frame-order/live-current-charge-dance/`. All eight frames have now been visually
inspected without a decisive reproduction; the defect remains open. Receipts bracket screenshots, not exact
compositor frames. No production change or worker assignment was made. The capture process/browser exited
normally.

- Current source review found no obvious partial dispatch, cross-root bind, omitted contour counter reset or
  draw-to-capacity tail. Shading, contours and GPU arrows share the root and ordered queue. This does not
  prove transient correctness or explain the screenshot.
- Arendt's direct-source contour diagnostic passed 2/2 actual browsers: 16 native submissions from tick 231;
  final tick 246/t=4.1 has indirect `[4,209,0,0]`, exactly matching 209 same-root per-cell MS segments with
  zero bit mismatches. It captures a final healthy texture, not every transient or the app compositor. Setup
  fixture failures and scope limits are retained in `contour-connectivity-review.md`.
- Boyle completed actual headed-Firefox captures of the current static candidate: accepted playback tick233
  and stopped step234 have submitted-view receipts. The current execution worker URL returned HTTP200, with no
  worker/page errors. The equivalent current-source Vite mount captured tick231/t=3.85. Appearance controls
  match the screenshot, with the UI labeling the edited Look Custom. Captures do not establish or dismiss the
  reported transient. Evidence:
  `static-current-charge-dance/{capture.json,accepted-playback.png,stopped-fresh-step.png}` and
  `current-main-charge-dance/` in the same frame-order scratch directory. Preserve both clocks.
- The independent viewport browser run failed 8/8 before assertions with a generic worker crash. Its claim
  that an old `dist/assets/field-worker-*` bundle caused this was corrected: that is a legacy worker; the new
  session imports `field-execution-worker.ts?worker`. Actual requested URL/error/network evidence was not
  retained, so the crash cause is unknown. Do not repeat the stale-bundle attribution.

Reports: `.scratch/explorer/firefox-frame-order/{charge-dance-glitch-review,contour-connectivity-review}.md`
and `.scratch/explorer/main-integration/viewport-independent-review.md`.

## Retry holds: do not silently rerun or weaken assertions

The user-supplied AGENTS retry limit counts failures across workers. Temporary 429 retry permission does not
waive it. Prepare a changed approach, independent challenge and renewed user approval where required.

1. **GPU render-timing capture:** two failures of requiring every render capture in Firefox (transport then
   mounted UI). The later OR/cumulative-drop fallback in `source/test/browser/main-gpu-diagnostics.test.ts`
   was prepared but **not run and rejected by independent review**: unrelated loss is not evidence for the
   stepped render. Correlate raw sample sequence/stamp/pass loss with the accepted target before assigning
   cause or accepting a new oracle. No profiler-capacity or deadline increase is justified.
2. **Profiler held-map worker gate:** unverified. Its blanket “no timing messages” assertion rejects valid
   immediate drop notifications; the hold notification itself needs meaningful correlation. Automatic approval
   review rejected the proposed rerun before launch because related retries needed independent challenge and
   renewed approval. Do not bypass that rejection. `gpu-timing-integration.md` records the command/reason;
   `gpu-timing-held-tests-challenge.md` records the independent changed-approach requirements.
3. **Isolated view timestamp fixture:** `source/test/browser/field-webgpu-view-profiler.test.ts` is prepared,
   formatted and tooling-typechecked, **not executed**. Keep it under the related profiler approval boundary.
4. **Orbit stroke test:** two failed attempts using a fixed SVG/Canvas alpha sum. Independent challenge found
   an antialias oracle mismatch, not a confirmed product defect. Prepared same-engine aligned one-CSS-pixel
   reference comparison preserves exact assertions; no run authorized yet.
5. **Pointer cancel test:** two failures on a one-ULP expected coordinate difference. Prepared exact
   expectation from actual client-coordinate conversion retains prefix/cancel/clock/Undo checks, with no
   epsilon. Not run. Both viewport proposals: `viewport-held-tests-challenge.md` and
   `viewport-held-tests-retry.md`.
6. **Main orbital exact capture:** prior async approval request remains unanswered. Prepared replacement uses
   stopped-frame effective-control capture rather than missing native `output.summary`; see
   `orbital-native-test-retry.md`. Do not rerun without approval.
7. **Source marker selection:** causal review confirms a no-hit spatial-handle branch consumes the click
   before marker selection. `main-marker-cause.md` has the source diagnosis/proposal. Fix and retry remain
   held.
8. **Two older controller recording fixtures: resolved 2026-11-03** under the user's "fix now" ruling; see
   "Where work stands". The old worker fixture's unexpected second ring before Clear did not recur: all worker
   suites pass with the shared mock.

All above named reports without a directory prefix are under `.scratch/explorer/main-integration/`.

## Worker handles at handoff

No new workers or assignments should be started under the latest instruction. Poll existing handles to collect
unfinished results; terminal completed responses may be returned repeatedly by `wait_agent`.

| Worker / handle                                   | Last known state                                                                                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Galileo2 — `01a19ea7-0b4b-7e00-ade8-c2f976f1212f` | Completed profiler transport and isolated view fixture preparation; no active GPU run.                                                           |
| Arendt2 — `01a1a0d8-0239-7d62-8420-11478d4de3c4`  | Completed viewport handoff and contour diagnostic/report; screenshot root open.                                                                  |
| Hooke2 — `01a1a115-8c43-7281-9c5a-a679a50ac7c8`   | Completed held-test challenge/preparation and independent GPU consumer review.                                                                   |
| Sartre2 — `01a1a13d-db38-7d63-b07d-f3dd8bb8a52f`  | Completed Clear repair and independent profiler held-test challenge.                                                                             |
| Hegel2 — `01a1a214-adb6-79e0-b894-6b6cf1c656bd`   | Completed TODO/README/goals reconciliation; docs handed back to lead.                                                                            |
| Boyle2 — `01a1a1f5-2876-7471-89a1-ec20f7afedd8`   | Completed actual-source/static Charge dance captures and corrected worker-URL evidence; all owned capture processes and Firefox sessions closed. |

Existing processes/resources must not be indiscriminately killed. No external Claude CLI session or exclusive
GPU benchmark window is active. No needed worker was closed in this continuation.

## Next authorized boundary

The documentation handoff and all six existing assignments are complete. Keep the good intermediate available.
Before further implementation, honor the user's no-new-workers instruction and pending retry decisions. The
next substantive priorities remain reproducing/root-fixing the Firefox artifact and finishing truthful GPU
timing verification, then the standard-main entry and remaining committed feature acceptance.

Q2 structural validation is parked: production currently repeats the walk, but exported WGSL preparation also
rejects hand-built invalid IR. Removing checks changes that guarantee; no source change was made. Measured
preparation is about 0.15 ms, not an established FPS bottleneck. Q3/Q6 lifecycle extraction, shared foundation
retirement and measured P3–P7 performance work remain in TODO. Broader distance/warp/hillshade, Flow/tracers,
evolving simulations, orbital/wave objects, dynamic comparisons, scenes/interactions and output quality/HDR
remain approved backlog in their current sequence. SDF unit/blend semantics remain parked.

Recovery bookkeeping: `.scratch/explorer/living/checkpoint.md` mirrors this point. `board mine` and
`board position` both reported no beads database; TODO is the current tracker. Do not initialize a new board
or treat old scratch state as newer than this handoff and subsequent user messages.

Pending user reply: renewed approval was requested for one Chromium/Firefox run of the two prepared
orbit-stroke and pointer-cancel test corrections. No held test has run. No new workers or assignments started.

Cleanup audit follow-up: current tsconfig.app.json already roots only vite-env and main-explorer; the old
entry map’s larger-root claim is stale and now corrected. Its new consumer inventory records why field.ts,
visuals.ts, scenes/looks and composition cannot be deleted wholesale: active motion, custom JS, formula
catalog, formatting and scene consumers remain. No production code was changed.

Delivered cleanup follow-up: the current77ms candidate includes formatting of28 files,39 resolved
main-controller/screen lint errors, required recipe/history braces and two removed resident-resource disposal
array copies. Full formattercheck passes across284 files; all3typechecks and31focused resource/history units
pass. Main scoped lint has0errors/15warnings; whole-project lint remains red elsewhere. The intentional
history signal reads remain explicit via `void`.

The earlier formatting verification used a separate4188 server, now closed; its four static cases passed6.5s.
The current4186 refresh subsequently passed4/4 in5.6s, and its source matches the latest cleanup. Evidence:
handoff-format-final.log, main-lint-cleanup.log, lifecycle-cleanup-unit.log, lifecycle-*-types.log,
main-cleanup-refresh-build.log and main-cleanup-refresh-static.log. No held tests, new workers, dependencies
or Git mutations. Painted preallocation lint findings remain intentional, validated full-assignment usage, not
established defects.

Firefox visual investigation update: the current77ms build also completed eight live captures at2560×1325 CSS
(field1038.5²), tick brackets231–265, no page errors; all eight visually inspected without a decisive
reproduction. Across both capture sizes16 live frames are reviewed. Defect remains open; current-build user
confirmation requested and pending. Evidence `.scratch/explorer/firefox-frame-order/live-large-charge-dance/`.
No production change or new worker. Further identical capture runs need new evidence, not blind repetition.
