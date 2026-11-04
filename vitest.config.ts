// Picked up by vitest runs rooted at the repository (`vitest run --root ..`
// from website/, `--root ../..` from packages/chat-ui). The app bundles with
// @vitejs/plugin-react, i.e. the automatic JSX runtime; without this, esbuild
// compiles .jsx siblings and tsconfig-less packages (brand-icons) with the
// classic runtime and throws "React is not defined" for files that never
// import React. No imports: both vitest installs must be able to load it.
export default {
  esbuild: { jsx: 'automatic' },
}
