// Non-macOS / missing-addon fallback. Match the native page-dialog tokens.
export const DIALOG_WINDOW_STYLE = `<style>
  :root { font-family: system-ui; color: #1f2328; background: #fcfcfd; color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 36px 26px 32px; min-height: 100vh; display: flex; flex-direction: column; gap: 22px; }
  h1 { margin: 0 0 22px; font-size: 16px; font-weight: 600; }
  p { color: rgb(31 35 40 / 72%); font-size: 14px; line-height: 1.45; overflow-wrap: anywhere; }
  label { font-size: 14px; font-weight: 400; }
  input { height: 36px; padding: 8px 10px; border: 0; border-radius: 10px; background: #ebf0f1; color: #1f2328; font: inherit; }
  .actions { gap: 12px; margin-top: auto; }
  button { height: 34px; min-width: 96px; padding: 0 18px; border: 0; border-radius: 10px; background: #1d1d20; color: white; font-size: 14px; font-weight: 600; }
  button.secondary { background: #f5f5f6; color: #1f2328; }
  button:focus-visible, input:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
  @media (prefers-color-scheme: dark) {
    :root { background: #232428; color: #f1f3f5; }
    p { color: rgb(241 243 245 / 72%); }
    input { background: #303135; color: #f1f3f5; }
    button { background: #f1f3f5; color: #1d1d20; }
    button.secondary { background: rgb(255 255 255 / 8%); color: #f1f3f5; }
  }
</style>`
