import { defineInternalPage } from '@shared/internal-pages/define'

export const EDITING_EVENTS_PAGE = defineInternalPage({
  scheme: 'browser-shell',
  pattern: '/editing-events',
  outputDir: 'editing-events',
  pageMessages: {},
  hostMessages: {},
})

export type EditingEventsPage = typeof EDITING_EVENTS_PAGE
