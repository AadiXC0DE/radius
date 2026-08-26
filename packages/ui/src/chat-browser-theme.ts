export type ChatBrowserThemeMode = 'light' | 'dark'

type ThemeVariableName = `--${string}`
type ThemeVariableMap = Record<ThemeVariableName, string>

export interface ChatBrowserThemeConfig {
  shared: ThemeVariableMap
  light: ThemeVariableMap
  dark: ThemeVariableMap
}

export const chatBrowserThemeConfig = {
  shared: {
    '--chat-browser-theme-tint': '#7c8cff',
    '--chat-browser-accent': '#5b7cff',
    '--chat-browser-accent-strong': '#4365f5',
    '--chat-browser-accent-foreground': '#ffffff',
    '--chat-browser-accent-soft': 'color-mix(in srgb, var(--chat-browser-accent) 10%, transparent)',
    '--chat-browser-accent-border': 'color-mix(in srgb, var(--chat-browser-accent) 20%, transparent)',
    '--chat-browser-link': 'var(--chat-browser-accent-strong)',
    '--chat-browser-status-info': 'var(--chat-browser-accent)',
    '--chat-browser-status-info-strong': 'var(--chat-browser-accent-strong)',
    '--chat-browser-status-info-ring': 'color-mix(in srgb, var(--chat-browser-status-info) 14%, transparent)',
    '--chat-browser-status-warning': '#d97706',
    '--chat-browser-status-warning-ring': 'color-mix(in srgb, var(--chat-browser-status-warning) 14%, transparent)',
    '--chat-browser-status-success': '#16a34a',
    '--chat-browser-status-success-ring': 'color-mix(in srgb, var(--chat-browser-status-success) 14%, transparent)',
    '--chat-browser-status-danger': '#dc2626',
    '--chat-browser-status-danger-ring': 'color-mix(in srgb, var(--chat-browser-status-danger) 14%, transparent)',
    '--browser-profile-trigger-fg': 'var(--browser-chrome-icon-hover)',
    '--browser-profile-trigger-icon': 'color-mix(in srgb, var(--browser-profile-trigger-fg) 60%, transparent)',
    '--browser-profile-trigger-chevron': 'color-mix(in srgb, var(--browser-profile-trigger-fg) 50%, transparent)',
    '--browser-profile-menu-heading': 'var(--browser-chrome-icon)',
    '--browser-profile-menu-item-fg': 'var(--theme-fg-primary)',
    '--browser-profile-menu-item-muted-fg': 'var(--theme-fg-muted)',
    '--browser-profile-menu-item-active-bg': 'var(--chat-browser-accent)',
    '--browser-profile-menu-item-active-fg': 'var(--chat-browser-accent-foreground)',
    '--browser-profile-divider': 'var(--chat-surface-border)',
    '--browser-profile-avatar-bg': 'var(--chat-surface-muted)',
    '--browser-profile-avatar-fg': 'var(--browser-chrome-icon-hover)',
  },
  light: {
    '--browser-chrome-icon': 'rgb(115 115 115)',
    '--browser-chrome-icon-hover': 'rgb(38 38 38)',
    '--browser-chrome-icon-disabled': 'rgb(212 212 212)',
    '--browser-chrome-hover-bg': 'rgba(255, 255, 255, 0.72)',
    '--browser-chrome-active-bg': 'rgba(255, 255, 255, 0.82)',
    '--browser-chrome-focus-ring': 'color-mix(in srgb, var(--chat-browser-accent) 26%, transparent)',
    '--browser-profile-trigger-bg':
      'color-mix(in srgb, #DED6E0 88%, white)',
    '--browser-profile-trigger-bg-hover':
      'color-mix(in srgb, #DED6E0 94%, #d4c8d8)',
    '--browser-profile-trigger-bg-active':
      'color-mix(in srgb, #DED6E0 96%, #d4c8d8)',
    '--browser-profile-trigger-shadow':
      'inset 0 1px 0 color-mix(in srgb, currentColor 8%, transparent), 0 1px 2px rgba(0, 0, 0, 0.035)',
    '--browser-profile-trigger-shadow-active':
      'inset 0 1px 0 color-mix(in srgb, currentColor 10%, transparent), 0 1px 2px rgba(0, 0, 0, 0.045)',
    '--browser-profile-menu-bg':
      'rgba(226, 227, 234, 0.78)',
    '--browser-profile-menu-border': '#CBCCD3',
    '--browser-profile-menu-shadow':
      '0 12px 30px rgba(15, 23, 42, 0.12), 0 2px 8px rgba(15, 23, 42, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.52), inset 0 -0.5px 0 rgba(255, 255, 255, 0.14)',
    '--browser-profile-menu-overlay':
      'linear-gradient(180deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0.10) 22%, rgba(255,255,255,0.03) 100%), radial-gradient(120% 78% at 0% 0%, rgba(255,255,255,0.22) 0%, transparent 56%), radial-gradient(100% 90% at 100% 100%, rgba(255,255,255,0.08) 0%, transparent 62%)',
    '--browser-profile-menu-inner-border': 'rgba(255, 255, 255, 0.42)',
    '--browser-profile-menu-inner-highlight':
      'linear-gradient(180deg, rgba(255, 255, 255, 0.08) 0%, rgba(255, 255, 255, 0.02) 42%, transparent 100%)',
    '--chat-canvas': 'var(--pane-bg-solid)',
    '--chat-canvas-scrim': 'color-mix(in srgb, var(--pane-bg-solid) 88%, transparent)',
    '--chat-surface-elevated': 'rgba(255, 255, 255, 0.94)',
    '--chat-surface-muted': 'rgba(229, 229, 229, 0.78)',
    '--chat-attachment-card-bg': '#f0f1f1',
    '--chat-attachment-icon-bg': '#ffffff',
    '--chat-surface-border': 'rgba(15, 23, 42, 0.08)',
    '--chat-surface-shadow': '0 8px 30px rgba(15, 23, 42, 0.12)',
    '--chat-input-bg': 'color-mix(in srgb, var(--address-bar-bg) 96%, white)',
    '--chat-input-border': '#DEDEDE',
    '--chat-input-shadow': '0 1px 2px rgba(15, 23, 42, 0.05), 0 4px 10px -7px rgba(15, 23, 42, 0.16), 0 8px 18px -16px rgba(15, 23, 42, 0.12)',
    '--chat-input-send-bg': 'var(--theme-chat-cta)',
    '--chat-input-send-bg-hover': 'var(--theme-chat-cta-hover)',
    '--chat-input-send-fg': 'var(--theme-chat-cta-foreground)',
    '--chat-input-send-trace': 'color-mix(in srgb, var(--chat-input-send-bg) 56%, white)',
    '--chat-toolbar-icon': 'rgb(115 115 115)',
    '--chat-toolbar-icon-hover': 'rgb(64 64 64)',
    '--chat-toolbar-icon-disabled': 'rgb(212 212 212)',
    '--chat-toolbar-icon-active-bg': 'color-mix(in srgb, var(--chat-browser-accent) 10%, white)',
    '--chat-toolbar-icon-active-fg': 'var(--chat-browser-accent-strong)',
    '--chat-message-bg': '#fbfbfb',
    '--chat-message-border': '#e1e1e1',
    '--chat-message-text': 'rgb(12 12 12)',
    '--chat-inline-bubble-bg': 'rgba(255, 255, 255, 0.98)',
    '--chat-inline-bubble-border': 'rgba(15, 23, 42, 0.1)',
    '--chat-inline-bubble-text': 'rgb(12 12 12)',
    '--chat-inline-bubble-shadow': '0 12px 30px rgba(15, 23, 42, 0.1)',
    '--chat-user-bubble-bg': 'color-mix(in srgb, var(--chat-input-send-bg) 24%, var(--chat-canvas))',
    '--chat-user-bubble-text': 'var(--chat-message-text)',
    '--chat-inline-bubble-read-bg': 'var(--chat-user-bubble-bg)',
    '--chat-inline-bubble-read-text': 'var(--chat-user-bubble-text)',
    '--chat-tab-pill-active-bg': 'rgba(255, 255, 255, 0.96)',
    '--chat-tab-pill-active-border': 'rgba(15, 23, 42, 0.1)',
    '--chat-tab-pill-active-text': 'rgb(23 23 23)',
    '--chat-tab-pill-inactive-text': 'rgb(115 115 115)',
    '--chat-tab-pill-hover-bg': 'rgba(255, 255, 255, 0.8)',
    '--chat-tab-pill-shadow': '0 10px 24px rgba(15, 23, 42, 0.08)',
    '--chat-tab-fade-bg': 'var(--pane-bg-solid)',
    '--chat-empty-card-bg': 'rgba(255, 255, 255, 0.94)',
    '--chat-empty-card-shadow': '0 8px 30px rgba(0, 0, 0, 0.12)',
    '--chat-banner-bg': 'rgba(255, 255, 255, 0.96)',
    '--chat-banner-border': 'rgba(15, 23, 42, 0.08)',
    '--chat-banner-shadow': '0 10px 28px rgba(15, 23, 42, 0.12)',
    '--chat-banner-button-shadow': '0 -2px 0 0 color-mix(in srgb, var(--chat-browser-status-info-strong) 58%, transparent), 0 1px 3px 0 color-mix(in srgb, var(--chat-browser-status-info) 22%, transparent)',
  },
  dark: {
    '--browser-chrome-icon': 'rgb(163 163 163)',
    '--browser-chrome-icon-hover': 'rgb(245 245 245)',
    '--browser-chrome-icon-disabled': 'rgb(82 82 82)',
    '--browser-chrome-hover-bg': 'rgba(255, 255, 255, 0.08)',
    '--browser-chrome-active-bg': 'rgba(255, 255, 255, 0.1)',
    '--browser-chrome-focus-ring': 'color-mix(in srgb, var(--chat-browser-accent) 34%, transparent)',
    '--browser-profile-trigger-bg':
      'color-mix(in srgb, var(--chat-browser-theme-tint) 18%, rgba(255, 255, 255, 0.08))',
    '--browser-profile-trigger-bg-hover':
      'color-mix(in srgb, var(--chat-browser-theme-tint) 20%, rgba(255, 255, 255, 0.1))',
    '--browser-profile-trigger-bg-active':
      'color-mix(in srgb, var(--chat-browser-theme-tint) 22%, rgba(255, 255, 255, 0.12))',
    '--browser-profile-trigger-shadow':
      'inset 0 1px 0 color-mix(in srgb, white 10%, transparent), 0 1px 2px rgba(0, 0, 0, 0.2)',
    '--browser-profile-trigger-shadow-active':
      'inset 0 1px 0 color-mix(in srgb, white 14%, transparent), 0 4px 12px rgba(0, 0, 0, 0.28)',
    '--browser-profile-menu-bg':
      'color-mix(in srgb, var(--chat-browser-theme-tint) 12%, rgba(24, 24, 27, 0.94))',
    '--browser-profile-menu-border':
      'color-mix(in srgb, var(--chat-browser-theme-tint) 18%, rgba(255, 255, 255, 0.12))',
    '--browser-profile-menu-shadow':
      '0 18px 40px rgba(0, 0, 0, 0.4), 0 4px 14px rgba(0, 0, 0, 0.26)',
    '--browser-profile-menu-overlay':
      'linear-gradient(180deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.04) 28%, rgba(255,255,255,0.02) 100%), radial-gradient(120% 78% at 0% 0%, rgba(255,255,255,0.12) 0%, transparent 56%), radial-gradient(100% 90% at 100% 100%, rgba(255,255,255,0.05) 0%, transparent 62%)',
    '--browser-profile-menu-inner-border': 'rgba(255, 255, 255, 0.16)',
    '--browser-profile-menu-inner-highlight':
      'linear-gradient(180deg, rgba(255, 255, 255, 0.05) 0%, rgba(255, 255, 255, 0.02) 42%, transparent 100%)',
    '--chat-canvas': 'var(--pane-bg-solid)',
    '--chat-canvas-scrim': 'color-mix(in srgb, var(--pane-bg-solid) 84%, transparent)',
    '--chat-surface-elevated': 'rgba(24, 24, 27, 0.94)',
    '--chat-surface-muted': 'rgba(38, 38, 38, 0.72)',
    '--chat-attachment-card-bg': '#222222',
    '--chat-attachment-icon-bg': '#000000',
    '--chat-surface-border': 'rgba(255, 255, 255, 0.08)',
    '--chat-surface-shadow': '0 8px 30px rgba(0, 0, 0, 0.38)',
    '--chat-input-bg': 'color-mix(in srgb, var(--address-bar-bg) 96%, rgba(255, 255, 255, 0.04))',
    '--chat-input-border': 'rgba(255, 255, 255, 0.08)',
    '--chat-input-shadow': '0 1px 2px rgba(0, 0, 0, 0.22), 0 4px 10px -7px rgba(0, 0, 0, 0.3), 0 8px 18px -16px rgba(0, 0, 0, 0.28)',
    '--chat-input-send-bg': 'var(--theme-chat-cta)',
    '--chat-input-send-bg-hover': 'var(--theme-chat-cta-hover)',
    '--chat-input-send-fg': 'var(--theme-chat-cta-foreground)',
    '--chat-input-send-trace': 'color-mix(in srgb, var(--chat-input-send-bg) 56%, white)',
    '--chat-toolbar-icon': 'rgb(115 115 115)',
    '--chat-toolbar-icon-hover': 'rgb(229 229 229)',
    '--chat-toolbar-icon-disabled': 'rgb(82 82 82)',
    '--chat-toolbar-icon-active-bg': 'color-mix(in srgb, var(--chat-browser-accent) 12%, rgba(255, 255, 255, 0.06))',
    '--chat-toolbar-icon-active-fg': 'color-mix(in srgb, var(--chat-browser-accent) 68%, white)',
    '--chat-message-bg': 'rgb(38 38 38)',
    '--chat-message-border': 'rgb(64 64 64)',
    '--chat-message-text': 'rgb(245 245 245)',
    '--chat-inline-bubble-bg': 'rgba(32, 32, 34, 0.96)',
    '--chat-inline-bubble-border': 'rgba(255, 255, 255, 0.1)',
    '--chat-inline-bubble-text': 'rgb(245 245 245)',
    '--chat-inline-bubble-shadow': '0 12px 30px rgba(0, 0, 0, 0.32)',
    '--chat-user-bubble-bg': 'color-mix(in srgb, var(--chat-input-send-bg) 24%, var(--chat-canvas))',
    '--chat-user-bubble-text': 'var(--chat-message-text)',
    '--chat-inline-bubble-read-bg': 'var(--chat-user-bubble-bg)',
    '--chat-inline-bubble-read-text': 'var(--chat-user-bubble-text)',
    '--chat-tab-pill-active-bg': 'rgba(32, 32, 34, 0.96)',
    '--chat-tab-pill-active-border': 'rgba(255, 255, 255, 0.1)',
    '--chat-tab-pill-active-text': 'rgb(245 245 245)',
    '--chat-tab-pill-inactive-text': 'rgb(163 163 163)',
    '--chat-tab-pill-hover-bg': 'rgba(255, 255, 255, 0.06)',
    '--chat-tab-pill-shadow': '0 10px 24px rgba(0, 0, 0, 0.28)',
    '--chat-tab-fade-bg': 'var(--pane-bg-solid)',
    '--chat-empty-card-bg': 'rgba(24, 24, 27, 0.94)',
    '--chat-empty-card-shadow': '0 8px 30px rgba(0, 0, 0, 0.4)',
    '--chat-banner-bg': 'rgba(24, 24, 27, 0.96)',
    '--chat-banner-border': 'color-mix(in srgb, var(--chat-browser-status-info) 20%, rgba(255, 255, 255, 0.08))',
    '--chat-banner-shadow': '0 10px 28px rgba(0, 0, 0, 0.4)',
    '--chat-banner-button-shadow': '0 -2px 0 0 color-mix(in srgb, var(--chat-browser-status-info-strong) 42%, transparent), 0 1px 3px 0 rgba(0, 0, 0, 0.24)',
  },
} satisfies ChatBrowserThemeConfig

export const CHAT_BROWSER_THEME_VAR_NAMES = Array.from(
  new Set([
    ...Object.keys(chatBrowserThemeConfig.shared),
    ...Object.keys(chatBrowserThemeConfig.light),
    ...Object.keys(chatBrowserThemeConfig.dark),
  ]),
) as ThemeVariableName[]

export function getChatBrowserThemeVariables(
  mode: ChatBrowserThemeMode,
  options?: { tintColor?: string },
): ThemeVariableMap {
  return {
    ...chatBrowserThemeConfig.shared,
    '--chat-browser-theme-tint':
      options?.tintColor ?? chatBrowserThemeConfig.shared['--chat-browser-theme-tint'],
    ...(mode === 'dark' ? chatBrowserThemeConfig.dark : chatBrowserThemeConfig.light),
  }
}
