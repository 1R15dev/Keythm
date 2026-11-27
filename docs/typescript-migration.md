# Keythm TypeScript migration

Approved scope: the user requested Electron + TypeScript and all three proposed
features: explain comparisons, manage learned profiles, and chart score changes.
The existing macOS/Windows app, plum light/dark appearance, explicit collection
consent, transient raw inputs and saved profiles must carry forward.

## Design

- Electron main process owns files, collection lifecycle and validated IPC.
  A sandboxed renderer with context isolation displays only aggregate state.
- TypeScript domain code ports the existing six-second aggregation, robust
  median/MAD training, six-feature selection and coverage-gated scoring.
- Native input uses uiohook-napi in a separate Electron utility process. It is
  loaded/started only after a user accepts the in-app consent dialog. No real
  input monitoring is started by automated checks. macOS access is checked
  without requesting it; users retain control of OS permissions.
- Retain profile.json and settings.json at the existing ~/Keythm location
  (LOCALAPPDATA/Keythm on Windows). Read legacy six-row profiles without rewriting
  them. New profiles add schema version, training time and sample counts.
- Explain each observed feature using its own similarity, measured value,
  baseline, direction and normalized contribution. Missing data stays missing.
  Score similarity is not a probability of identity.
- Show training date, feature count, retraining and explicit delete confirmation.
  Cancelling retraining preserves the previous profile; disk errors do not
  replace it. Profile deletion stops collection and clears session results.
- A time-scaled chart holds at most 300 six-second points in memory. Missing
  comparisons create gaps. Starting a new comparison starts a new chart. Nothing
  from the comparison chart is persisted. Range controls and a text summary make
  it usable without relying on color or a mouse.
- Keep the existing neutral white/charcoal and plum accents, system Korean
  typography, consent dialog and practice area. Add explanations below the score
  and a full-width chart; support a compact always-on-top comparison window.
- The runnable app and installer require no Python/Rust runtime or source.
  Historical Python code remains recoverable from Git. Existing excluded local
  environments and session backups remain untouched.

## Implementation plan

1. Domain and persistence: establish TypeScript tooling; write failing tests for
   numerical compatibility, repeat suppression, insufficient input, corrupted
   files, legacy reads, atomic saves/deletion and theme preference persistence;
   implement src/domain and main storage. Run unit tests and typecheck.
2. Collection/controller: write failing lifecycle tests covering explicit consent,
   denied access, process failure, stopping, retraining cancellation, deletion
   and history gaps/bounds. Implement a typed controller and isolated native
   worker with tests using synthetic aggregate windows only.
3. Desktop UI: implement the existing plum dashboard and consent dialog, feature
   explanations, profile management, accessible chart, themes and compact view.
   Test real Electron UI against a deterministic synthetic input adapter and
   separate temporary data directory, including declining consent, both themes,
   finishing training, comparison, graph, delete/cancel and preference reload.
4. Shipping: replace Python launch/build/CI documentation with npm/Electron
   commands, preserve privacy excludes, package the current Mac app, run a
   packaged smoke test without collection, review the complete change, then
   commit and push to the already-authorized main branch.

## Verification focus

No renderer-controlled paths or arbitrary IPC; no automatic input monitoring;
no raw input identities sent outside the collection process; no corrupted
profile overwritten on startup; no stale asynchronous start after stop/delete;
no misleading graph for missing input; cleanup on close/suspend/worker failure;
no private data, environment, installer or screenshots committed.

## Verified implementation

- Typecheck and 28 unit tests passed, including independently generated Python
  parity fixtures, legacy/corrupt profiles, atomic failures, asynchronous save /
  delete ordering, queued preferences, shutdown and scroll-unit compatibility.
- Six real Electron UI tests passed using temporary files and synthetic input:
  consent, training, explanations, charts, themes, deletion, legacy profiles,
  pending compact-window close, renderer failure/recovery and permission errors.
- The packaged Apple Silicon Mac app passed its renderer / sandbox / native
  binding smoke check without starting input monitoring. DMG and ZIP were built.
- Existing user profile and preference checksums were unchanged after testing.
- Real OS input capture still requires the user to confirm consent in the app.
  Windows runtime and Intel Mac runtime are not verified on this Apple Silicon
  machine; their build / smoke checks are configured in GitHub Actions.
