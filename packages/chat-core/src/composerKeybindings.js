export const COMPOSER_SHORTCUTS = [
    { action: 'model-picker', label: 'Choose Chat Model', accelerator: 'CommandOrControl+P' },
    { action: 'effort-picker', label: 'Choose Reasoning Effort', accelerator: 'Alt+T' },
    { action: 'speed-toggle', label: 'Toggle Fast Mode', accelerator: 'Alt+F' },
    { action: 'provider-previous', label: 'Previous Model Provider', accelerator: 'CommandOrControl+Shift+Up' },
    { action: 'provider-next', label: 'Next Model Provider', accelerator: 'CommandOrControl+Shift+Down' },
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(number => ({
        action: `model-select-${number}`, label: `Select Model ${number}`, accelerator: `Alt+${number}`,
    })),
];
export function isMacKeyboard() {
    return typeof navigator === 'undefined' || /Mac|iPhone|iPad/.test(navigator.platform);
}
/** Match physical letters/digits so Option-produced characters and non-US layouts work. */
export function matchesComposerAccelerator(event, accelerator, isMac) {
    if (!accelerator || event.defaultPrevented || event.isComposing || event.repeat)
        return false;
    const tokens = accelerator.toLowerCase().split('+');
    const normalizeKey = (key) => key.toLowerCase().replace(/^arrow/, '').replace(/^escape$/, 'esc').replace(/^return$/, 'enter').replace(/^plus$/, '+').replace(/^space$/, ' ');
    const key = normalizeKey(tokens.pop());
    const mod = tokens.includes('commandorcontrol') || tokens.includes('cmdorctrl');
    const command = tokens.some(token => ['command', 'cmd', 'meta', 'super'].includes(token)) || mod && isMac;
    const control = tokens.some(token => ['control', 'ctrl'].includes(token)) || mod && !isMac;
    const alt = tokens.includes('alt') || tokens.includes('option');
    if (event.metaKey !== command || event.ctrlKey !== control || event.altKey !== alt || event.shiftKey !== tokens.includes('shift'))
        return false;
    const physicalKey = /^(Key[A-Z]|Digit[0-9])$/.test(event.code) ? event.code.replace(/^(Key|Digit)/, '').toLowerCase() : '';
    const eventKey = normalizeKey(event.key);
    return key === eventKey || key === physicalKey;
}
export function defaultComposerKeybindings(isMac = isMacKeyboard()) {
    return {
        isMac,
        matches: (event, action) => matchesComposerAccelerator(event, COMPOSER_SHORTCUTS.find(item => item.action === action)?.accelerator ?? null, isMac),
        label: action => {
            const accelerator = COMPOSER_SHORTCUTS.find(item => item.action === action)?.accelerator;
            if (!accelerator)
                return null;
            return isMac ? accelerator.replace('CommandOrControl+', '⌘').replace('Alt+', '⌥').replace('Shift+', '⇧').replace('Up', '↑').replace('Down', '↓')
                : accelerator.replace('CommandOrControl', 'Ctrl');
        },
    };
}
export default { COMPOSER_SHORTCUTS, defaultComposerKeybindings, matchesComposerAccelerator };
