# App Icons

Production app icon source assets for Radius Browser.

- `radius/assets/app-icons/masters/cobalt.svg` (from the repository root): the production Cobalt Enamel master, shared with the runtime icon picker.
- `app-icon.png`: 1024px PNG rendered from the Cobalt Enamel master, including its optical inset and shadow.
- `radius-app-icon.icon/`: retained Icon Composer source for the previous glass artwork; historical reference only.

Regenerate all production and development PNG/ICNS copies with `pnpm -C radius generate:app-icons`. The SVG already includes its spacing; do not add another inset. The exporter updates the bundled icon, runtime Cobalt and legacy default PNGs together so the icon is consistent before and after launch.

Generated product copies currently include Electron build resources under `radius/resources/build/icons/`, the Radius renderer app icon at `radius/src/renderer/assets/brand/app-icon.png`, and the website metadata icon at `website/src/app/(marketing)/icon.png`.

Use the app icon for operating-system surfaces, app stores, release notes, launchers, Dock/taskbar contexts, installer previews, and high-level product identity.

Do not use the app icon as a normal in-product logo replacement, page ornament, button icon, loading state, or general marketing lockup. Use the logo suite for normal brand marks, and use the plain logomark for Radius-owned internal page favicons.
