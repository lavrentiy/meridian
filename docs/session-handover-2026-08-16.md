# Session handover — 2026-08-16

> **Historical snapshot.** This handover predates or partly predates the split of the
> `index.html` inline script into `src/`; function locations given as `index.html`
> may now live in a `src/` file. See [`architecture.md`](architecture.md) for the
> current layout.

Continues [`docs/sprint-reference-geometry-handover.md`](sprint-reference-geometry-handover.md).
That document still owns the sprint's geometry contract; this one covers the
release-gate work done on top of it and the state a successor inherits.

## 1. State of the world

As of 2026-08-16, branch `agent/advanced-volume`, **3 commits ahead of
`origin/agent/advanced-volume` and deliberately not pushed** (the user asked to
hold). Working tree clean.

```
2ff99fe Extract annotations and make their storage fail closed
b010797 Stop test-profile cleanup from failing a passing run
de594c5 Add a modality-breadth browser regression
```

LIVE and verified:

- Reference geometry. Closed on 2026-07-30; unchanged this session.
- Modality breadth. `npm run test:modality` drives real DICOM objects through
  the real file input. Four lossless transfer syntaxes decode bit-identically to
  the uncompressed reference, RGB and YBR_FULL_422 keep chroma in an opaque RGBA
  volume, a multiframe object expands to its frames, five invalid inputs are
  refused with the active study intact, and whole-study preflight runs against
  real series geometry. Results in
  [`docs/golden-path-checklist.md`](golden-path-checklist.md).
- Annotation storage. Extracted to [`src/annotations.js`](../src/annotations.js)
  and made fail-closed. `npm test` passes; ran 6 consecutive clean full-suite
  runs after the last fix.

BUILT BUT NOT WIRED:

- Work package 6 overlay tuning. Four candidate styles were rendered over real
  anatomy and sent to the user on 2026-08-16 for judgement. **No answer yet, and
  nothing was changed** — [`src/viewport.js:11`](../src/viewport.js#L11)
  `CROSS_STYLE` still holds the shipped values. The comparison harness lives in
  the session scratchpad, not the repo (see Traps).

DESIGNED ONLY / BLOCKED:

- CT and near-limit large study rows of the golden-path study set. Blocked on
  source data, not effort — the user stated on 2026-08-16 they have no raw CT
  data and do not want to work on it. Recorded in
  [`ROADMAP.md`](../ROADMAP.md).
- Per-GPU compatibility rows. Every run so far used SwiftShader software WebGL2.

## 2. The gap, precisely

Three items stand between here and the "reproducible release baseline" gate:

1. **Work package 6.** Target: `CROSS_STYLE` carries values a human judged
   legible on a real display, and the pinned expectations in
   `tests/volume-renderer.browser-test.js` (`retainedOverlay`, `snapshotStyle`)
   move with them. Currently: shipped values are unjudged; the assertions pin
   1.35 line width, 3.25 marker radius, and snapshot arcs `[4.6, 3.25, 0.9]`.
2. **Modality rows CT + large.** Target: the study-set table in the checklist is
   satisfied by real objects. Currently: blocked on data.
3. **Per-GPU rows.** Target: clean-checkout results recorded per
   browser/OS/GPU. Currently: software WebGL2 only.

## 3. Tried and rejected

- **Relabelling a DICOM object to an unsupported syntax by patching the UID in
  place** — rejected: the replacement UID (`…1.2.4.51`, 22 chars) does not fit
  the original element (20 bytes), and a value-only patch leaves an unparseable
  file meta group that proves nothing about the transfer-syntax refusal. The
  test rebuilds the group and recomputes `(0002,0000)` instead:
  `relabelTransferSyntax()` in
  [`tests/modality-breadth.browser-test.js`](../tests/modality-breadth.browser-test.js).
- **Detecting import completion by diffing `$("status").textContent`** —
  rejected: two refused imports legitimately produce the same message, so the
  poll hangs forever. Now keys off the `loadJobId` counter plus
  `activeLoadJob === null`. This cost a full debugging cycle; do not "simplify"
  it back.
- **Splitting the annotations work into two commits** (rewrite, then fixes) —
  rejected: `index.html` loads `src/annotations.js`, so the intermediate commit
  would not run. Landed as one commit with both described.
- **A/B-ing overlay styles by mutating `CROSS_STYLE` in the live app** —
  rejected: it is `Object.freeze`d and is the single source of truth shared by
  the live SVG and the snapshot renderer; adding override knobs for a one-off
  tuning pass is worse than the problem. Instead the app was driven headless,
  the overlay hidden, the clean image captured, and the exact endpoints replayed
  under candidate styles.
- **Judging overlay styles over a synthetic volume** — rejected: line weight and
  contrast are judged against noisy real anatomy or not at all.
- **Publishing the comparison as an Artifact** — rejected: it embeds real
  patient anatomy. Delivered as a local self-contained file instead.

## 4. Recommended path

In order, assuming the user answers on work package 6:

1. Apply the chosen style to `CROSS_STYLE`,
   [`src/viewport.js:11`](../src/viewport.js#L11).
2. Update the pinned assertions — `retainedOverlay` (line width, marker radius)
   and `snapshotStyle` (arc radii, stroke widths) in
   [`tests/volume-renderer.browser-test.js`](../tests/volume-renderer.browser-test.js).
   They are deliberately exact; that is what proves live and snapshot share one
   contract. Do not loosen them to tolerances.
3. Record the judgement in the checklist's "Human visual judgement" limitation,
   which currently reads as open.
4. Then the release-baseline gate has only data- and hardware-blocked rows left,
   and the next real move is roadmap gate 2 (mobile-browser behavior) — which
   needs devices, so confirm scope with the user before starting.

Judgement call, flagged as such: I would *not* start gate 3 (memory and
performance) next despite it being unblocked, because its measurements are only
meaningful against the CT and large studies that gate 1 is waiting on.

## 5. Verification

Smoke check that the world still matches this document:

```bash
git log --oneline -3 && git status --short --branch
```

Expect `2ff99fe` at HEAD, `ahead 3`, clean tree.

```bash
npm test
```

Expect two `PASS` lines. The modality suite prints a six-line summary including
`lossless parity … all bit-identical`. If it prints `SKIP`, the local study set
under `testdata/` is missing — **a skip is not a pass** for decoder coverage.

Work package 6 is done when `npm test` passes with the new pinned values and the
checklist no longer lists human visual judgement as an open limitation.

## 6. Traps

- `testdata/` and `PAT1/` are real patient data, Git-ignored, and must never be
  committed or screenshotted into the repo. The modality suite prints only
  dimensions, checksums, and counts for this reason.
- The overlay comparison harness (`capture-overlay.js`, `build-compare.js`, the
  captured PNGs) lives in the session scratchpad and **will not survive**. It
  embeds real anatomy, so it was kept out of the repo on purpose. Rebuilding it
  is ~1 hour; the method is described in section 3.
- `CROSS_STYLE` is shared by the live SVG overlay and `drawSnapshotCross`. Change
  one number and two test blocks fail — that coupling is intentional.
- `.gitignore` was briefly ignoring `ROADMAP.md` and `docs/*handover*.md` while
  both were tracked. Fixed in `2ff99fe`; if planning docs ever start vanishing
  from `git add`, look there first. **This file matches nothing now, but check
  `git check-ignore -v --no-index <path>` before assuming a doc is staged.**
- Chrome occasionally leaves a temp profile behind on teardown (`ENOTEMPTY`).
  The harness warns rather than failing — that is deliberate, not a bug to fix.
- Hunch, unconfirmed: `restoreAnnotations` is awaited inside `activateSeries`
  with no load-job assertion afterwards, so a rapid series switch could apply the
  previous series' annotations over the new one. Narrow, pre-existing, and not
  reproduced — worth a targeted test before trusting it either way.
