import '@renderer/shared/styles/browser-shell.css'
import { registerInternalPageThemeBootstrap } from '@renderer/lib/internal-pages/theme'
import { internalPageLoadingMarkup } from '../shared/loading-placeholder'

registerInternalPageThemeBootstrap()
const root = document.getElementById('app')
if (!root) throw new Error('Missing files app root')
// React replaces this at its first commit, where FileViewerPanel keeps the
// same skeleton until the file response (or an error) is available.
root.innerHTML = `<section class="h-full bg-white dark:bg-neutral-950">${internalPageLoadingMarkup('file')}</section>`

void import('./main').catch((error: unknown) => {
  console.error('[radius-files-boot] failed to load the files app module', error)
  const message = document.createElement('p')
  message.setAttribute('role', 'alert')
  message.className = 'p-6 text-sm text-neutral-500 dark:text-neutral-400'
  message.textContent = 'Unable to load Files. Reload this tab to try again.'
  root.replaceChildren(message)
})
