# Keythm working agreement

- This folder contains the real Electron + TypeScript app. Preserve macOS
  compatibility, light/dark controls, the plum appearance and consent dialog.
  Use `npm start` for development; the app requires no Python or Rust runtime.
- GitHub history is authorized for completed app changes. The destination is
  `https://github.com/1R15dev/Keythm.git`, branch `main`.
  The user requested integrating the preserved `local/macos-plum` changes
  into main. Continue routine completed app changes on main unless the user
  chooses another branch. Do not publish releases or force-push without a
  separate request.
- Before editing, inspect status and fetch origin. Preserve other uncommitted
  work. If the remote branch has advanced, reconcile it without overwriting
  local work; never reset hard or discard files.
- After each completed change, run appropriate checks, inspect the diff and
  staged filenames, commit only the intended source/docs/tests, and push to
  the configured upstream. Report the commit link. If a check or push fails,
  report it clearly; a local commit alone is not a GitHub backup.
- Use Node.js 24 LTS. Run `npm run check` (typecheck, unit tests, Electron E2E).
  Use `npm run pack` / `npm run dist` for local app packaging and
  `npm run smoke -- <packaged executable>` for a native-binding smoke check.
  Tests must not start real keyboard/mouse monitoring or alter saved profiles.
  E2E uses synthetic aggregates and an isolated temporary directory. Its adapter
  is excluded from packaged apps. Native input lives only in a utility process;
  never load or start it in the renderer, or before collection consent.
- Never commit learning profiles, input statistics, private settings, logs,
  credentials, virtual environments, screenshots or session backups.
  Respect .gitignore; do not force-add excluded files. The shared
  `.vscode/launch.json` is an upstream launch template, not private settings.
- The input-collection consent window follows the Figma light and dark
  designs. Keep collection gated on explicit consent.
- The current macOS app keeps profile.json and settings.json in `~/Keythm/`
  (unless LOCALAPPDATA is set). Preserve these files and this location during
  routine work; a future migration needs explicit handling of existing data.
- Legacy six-row Python profiles must load without a startup rewrite. Keep the
  independent synthetic parity fixture; do not regenerate it from the new code.
- Comparison history is session-only, capped at 300 windows. Missing input is a
  gap, not a zero score. Profile deletion needs confirmation and preserves theme.
- The historical Python source is in Git at `8a3860d`; do not restore it as the
  active app or commit the user's excluded virtual environments and old backups.
