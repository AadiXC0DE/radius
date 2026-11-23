// electron-vite 5 locates imports with a regex that also matches UI strings
// such as "Last import". Supplying its shim as a Rollup banner makes its
// existing-shim check skip that insertion, while Rollup preserves source maps.
// Radius's Electron 44 runtime supports import.meta.filename/dirname.
//
// The leading `;` is load-bearing. When SENTRY_AUTH_TOKEN is set (release
// builds), @sentry/vite-plugin injects its debug-ID snippet after any leading
// whitespace, comments and directive. Without a statement first, it lands
// between the "// -- CommonJS Shims --" line and the declarations, so the
// electron-vite check no longer finds its shim and adds a second copy. The
// duplicate declarations then fail the build. The `;` makes Sentry insert at
// offset 0 and leaves the shim text contiguous.
export const RADIUS_MAIN_ESM_SHIM = `;
// -- CommonJS Shims --
import __cjs_mod__ from 'node:module';
const __filename = import.meta.filename;
const __dirname = import.meta.dirname;
const require = __cjs_mod__.createRequire(import.meta.url);
`
