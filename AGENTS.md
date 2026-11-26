# Keythm working agreement

- This folder contains the real Python/PySide6 app. Preserve the user's local
  macOS compatibility fixes, light/dark controls and plum appearance.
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
- Run `QT_QPA_PLATFORM=offscreen ~/.venv312/bin/python -m unittest discover -s tests -v`
  on this Mac, or use an existing environment with requirements.txt installed.
  Tests must not start real keyboard/mouse monitoring or alter saved profiles.
- Never commit learning profiles, input statistics, private settings, logs,
  credentials, virtual environments, screenshots or session backups.
  Respect .gitignore; do not force-add excluded files. The shared
  `.vscode/launch.json` is an upstream launch template, not private settings.
- Figma's redesigned input-collection consent window is design-only. The app
  currently uses its existing consent dialog. Do not describe that design as
  implemented or start collection without explicit consent.
- The current macOS app keeps profile.json and settings.json in `~/Keythm/`
  (unless LOCALAPPDATA is set). Preserve these files and this location during
  routine work; a future migration needs explicit handling of existing data.
