# Radius Miniatures settings artwork

Original Radius artwork exported from `prototypes/radius-icon-library/icons.js`
with `renderIcon(id, { family: 'miniatures', size: 24 | 56, dark, label: false })`.
This is the approved Airbnb-inspired family, not Airbnb or reference app image assets.

The compact master omits cast shadows and fine details. The large master keeps
its directional depth. SVGs include light/dark variants and transparent bounds.
Run `node radius/scripts/build-settings-icons.mjs` to rebuild the embedded PNGs
used by the AppKit settings library. The prototype is not a build dependency.
