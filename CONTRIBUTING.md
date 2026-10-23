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

## Validation

For application changes, run:

```bash
npm test
```

That runs five browser regression suites in sequence:

| Command | Regression coverage |
| --- | --- |
| `npm run test:browser` | Generated CT import, viewer and annotations, WebGL2 controls and context recovery |
| `npm run test:geometry` | Gantry tilt, irregular slice spacing, and multi-echo separation |
| `npm run test:modality` | Real-fixture decoder parity, color, multiframe, memory preflight, and invalid-input recovery |
| `npm run test:onboarding` | Demo loading, acquired-grid shear indicators, and slice-gap range reporting |
| `npm run test:integrity` | Unsigned pixel range and annotation ownership during asynchronous series switches |

All require Node.js 22 or newer, Python 3, and a `google-chrome` executable;
no npm packages need to be installed. The browser harness uses a clean profile
and SwiftShader software rendering. These checks do not establish hardware-GPU
or cross-browser validation.

The browser, geometry, onboarding, and integrity suites are self-contained.
`test:modality` needs de-identification-reviewed DICOM objects under the
Git-ignored `testdata/` directory (`REF`, `JPLL`, `JLS`, `J2K`, `RLE`, `RGB`,
and `MF`; see the suite header for the fixture contract). It skips explicitly
when fixtures are absent, as on a clean GitHub CI checkout. A successful CI job
with that skip does not establish decoder coverage; run the suite locally with
the study set before claiming it.

Also open a representative de-identified study when the change touches decoding,
geometry, measurements, persistence, or rendering. Never add private test data to
the repository.
