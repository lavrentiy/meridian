# Contributing to Meridian

Meridian is a local-first DICOM research and education tool. Never commit patient
data, credentials, or identifying screenshots. Changes must preserve the
research-only disclaimer and offline/privacy contract unless the project owner
has explicitly approved a product-level change.

## Changelog entries are mandatory

Every pull request and every direct change must update
[`CHANGELOG.md`](CHANGELOG.md). Add the entry under **Unreleased** in the same
change set; the repository's pull-request check rejects branches that omit it.

- Describe the user, operator, or contributor impact rather than restating a
  filename or commit subject.
- Use `Added`, `Changed`, `Fixed`, `Removed`, `Security`, or `Maintenance`.
- Keep entries concise and present tense.
- Record documentation, dependency, workflow, and internal maintenance changes
  too. Use `Maintenance` when there is no user-facing behavior change.
- Do not edit a dated historical section except to correct a factual error.
- During a release, move Unreleased entries into a versioned section with an ISO
  date, then restore an empty Unreleased section.

## Code layout

Meridian has no build step. `index.html` loads vendored libraries from `lib/`
and then classic scripts from `src/` that share one global scope, so script
order in `index.html` matters. Read [`docs/architecture.md`](docs/architecture.md)
before adding or moving a file, and keep the app opening from `file://`: no ES
modules, bundler, runtime package install, or network request.

## Validation

For changes to ingestion, geometry, rendering, or the application shell, run:

```bash
npm test
```

That runs five headless-Chrome regressions through the real `index.html`:

| Suite | Fixture |
| --- | --- |
| `test:browser` | Generates its own synthetic CT series per run |
| `test:geometry` | Generates gantry-tilt, uneven-spacing, and multi-echo fixtures per run |
| `test:modality` | Needs real DICOM objects (compressed, color, multiframe, invalid) under a Git-ignored `testdata/` directory; skips with an explicit message when absent |
| `test:onboarding` | Uses the in-browser demo study plus a generated uneven-gap fixture |
| `test:import` | Generates DICONDE-style DICOM, TIFF, raw, and MetaImage fixtures per run with its own encoders |

A `test:modality` skip is not a pass; bring the study set locally before claiming
decoder coverage. All suites require Node.js 22 or newer, Python 3, and a
`google-chrome` executable; none installs npm packages.

Also open a representative de-identified study when the change touches decoding,
geometry, measurements, persistence, or rendering. Never add private test data to
the repository.
