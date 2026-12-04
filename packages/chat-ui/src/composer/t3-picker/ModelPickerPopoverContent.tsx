'use client'

// Adapted from T3 Code's ModelPickerContent, ModelPickerSidebar, and
// ModelListRow at d2c440312e5f. Copyright (c) 2026 T3 Tools Inc. MIT license: ./LICENSE.
//
// This is the body of the model popover. It is loaded lazily by
// `T3RuntimePicker` so the Combobox/Toolbar primitives and the searchable list
// stay out of the chat page's critical bundle; the popover is closed on load.
import * as React from 'react'
import { Combobox } from '@base-ui/react/combobox'
import { Toolbar } from '@base-ui/react/toolbar'
import { Check, Search, Star } from 'lucide-react'
import type { ComposerKeybindings, ComposerShortcutAction } from '@inspector/chat-core/composer-keybindings'
import type { ChatInputModelGroup, ChatInputModelsFeature } from '../composerTypes'
import type { ModelPickerEntry } from './model-picker-entry'

export type ModelPickerPopoverContentProps = {
  groups: readonly ChatInputModelGroup[]
  entries: readonly ModelPickerEntry[]
  visibleEntries: readonly ModelPickerEntry[]
  visibleKeys: readonly string[]
  jumpEntries: readonly ModelPickerEntry[]
  selected: ModelPickerEntry | undefined
  selectedProvider: string | null | undefined
  browsedGroup: ChatInputModelGroup | undefined
  needsConnection: boolean
  query: string
  setQuery: (query: string) => void
  setProvider: (provider: string | null) => void
  closePicker: () => void
  selectModel: (key: string | null) => void
  toggleFavorite: (entry: ModelPickerEntry) => Promise<void>
  isFavorite: (entry: ModelPickerEntry) => boolean
  hostFavorites?: ChatInputModelsFeature['favorites']
  favoriteError: string | null
  keybindings: ComposerKeybindings
  settingsLabel: string
  onOpenSettings?: () => void
  /** Connect the browsed provider in place; the connect button opens settings without it. */
  onConnectProvider?: (provider: string) => void
  onDefaultModelChange?: (entry: ModelPickerEntry) => void
  searchRef: React.RefObject<HTMLInputElement | null>
  connectRef: React.RefObject<HTMLButtonElement | null>
  highlightedModelKeyRef: React.MutableRefObject<string | null>
}

export default function ModelPickerPopoverContent({ groups, entries, visibleEntries, visibleKeys, jumpEntries, selected, selectedProvider,
  browsedGroup, needsConnection, query, setQuery, setProvider, closePicker, selectModel, toggleFavorite, isFavorite, hostFavorites,
  favoriteError, keybindings, settingsLabel, onOpenSettings, onConnectProvider, onDefaultModelChange, searchRef, connectRef, highlightedModelKeyRef }: ModelPickerPopoverContentProps) {
  // Cold open: this body arrives from a lazy chunk after the popover (and the
  // parent's focus effect, which only watches open/provider/connection) has
  // already run against null refs. Focus the search/connect control once the
  // real controls exist; on a warm open this repeats the parent's focus.
  React.useLayoutEffect(() => {
    const focusTarget = () => (needsConnection ? connectRef.current : searchRef.current)?.focus({ preventScroll: true })
    focusTarget()
    // The popover's focus manager queues its own fallback focus (the floating
    // element) on a frame when the refs were null; land after it.
    const frame = window.requestAnimationFrame(focusTarget)
    return () => window.cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount only: later provider changes are handled by the parent
  }, [])
  const providerHelp = [keybindings.label('provider-previous'), keybindings.label('provider-next')].filter(Boolean).join(' / ') || 'Tab to sidebar'
  return <div className="t3-model-picker" data-model-picker-content="">
    <Toolbar.Root className="t3-model-sidebar" aria-label="Providers" orientation="vertical"
      onKeyDown={event => { if (event.key === 'ArrowRight') { event.preventDefault(); (needsConnection ? connectRef.current : searchRef.current)?.focus() } }}>
      <Toolbar.Button className="t3-provider-button" aria-label="Favorites" title="Favorites" aria-pressed={selectedProvider === 'favorites'}
        onClick={() => { setProvider('favorites'); setQuery('') }}><Star aria-hidden="true" /></Toolbar.Button>
      <div className="t3-picker-divider" />
      {groups.map(group => <Toolbar.Button key={group.id} className="t3-provider-button"
        aria-label={group.label} title={group.label} aria-pressed={selectedProvider === group.id}
        onClick={() => { setProvider(group.id); setQuery('') }}>
        {group.icon ?? <span>{group.label.slice(0, 1)}</span>}
      </Toolbar.Button>)}
    </Toolbar.Root>
    {needsConnection && browsedGroup ? <div className="t3-model-main">
      <div className="t3-provider-connect">
        <span className="t3-provider-connect-icon" aria-hidden="true">{browsedGroup.icon}</span>
        <span>Connect {browsedGroup.label} to choose a model.</span>
        <button ref={connectRef} type="button" disabled={!onConnectProvider && !onOpenSettings}
          onClick={() => { closePicker(); if (onConnectProvider) onConnectProvider(browsedGroup.id); else onOpenSettings?.() }}>Connect {browsedGroup.label}</button>
      </div>
      <div className="t3-keyboard-help">Providers: {providerHelp} · Esc Close</div>
    </div> : <Combobox.Root<string> inline open autoHighlight items={entries.map(entry => entry.key)} filteredItems={[...visibleKeys]}
      filter={null} value={selected?.key ?? null} onValueChange={selectModel}
      onItemHighlighted={key => { highlightedModelKeyRef.current = key ?? null }}>
      <div className="t3-model-main">
        <div className="t3-model-search"><Search aria-hidden="true" />
          <Combobox.Input ref={searchRef} aria-label="Search models" placeholder="Search models..." value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePicker() }
              if (event.key === 'Enter' && highlightedModelKeyRef.current) {
                (event as typeof event & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.()
                event.preventDefault()
                event.stopPropagation()
                selectModel(highlightedModelKeyRef.current)
              }
            }} />
        </div>
        <Combobox.List className="t3-model-list" aria-label="Models">
          {/* Let Base UI register DOM rows: its 1.5.0 explicit-index optimization loses scroll targets here. */}
          {visibleEntries.map(entry => <Combobox.Item key={entry.key} value={entry.key}
            disabled={entry.group.disabled || entry.option.disabled} className="t3-model-row">
            <span className="t3-model-row-text"><span>{entry.option.label}</span>
              {(query || selectedProvider === 'favorites') && <small>{entry.group.label}</small>}
              {(entry.group.disabled || entry.option.disabled) && <small className="t3-model-description">{entry.option.description ?? `Unavailable. Check ${entry.group.label} in ${settingsLabel}.`}</small>}
            </span>
            <button type="button" className="t3-favorite-button" aria-label={`${isFavorite(entry) ? 'Remove' : 'Add'} ${entry.option.label} ${isFavorite(entry) ? 'from' : 'to'} favorites`}
              onClick={event => { event.stopPropagation(); void toggleFavorite(entry) }}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation() }} disabled={entry.group.disabled || entry.option.disabled || (hostFavorites && !hostFavorites.ready)}>
              <Star aria-hidden="true" fill={isFavorite(entry) ? 'currentColor' : 'none'} />
            </button>
            {jumpEntries.includes(entry) && keybindings.label(`model-select-${jumpEntries.indexOf(entry) + 1}` as ComposerShortcutAction) && <kbd className="t3-jump-key">{keybindings.label(`model-select-${jumpEntries.indexOf(entry) + 1}` as ComposerShortcutAction)}</kbd>}
            <Check aria-hidden="true" className="t3-model-check" style={{ visibility: selected?.key === entry.key ? undefined : 'hidden' }} />
          </Combobox.Item>)}
          {visibleEntries.length === 0 && <div className="t3-model-empty">{selectedProvider === 'favorites' && !query ? 'Star models to add favorites.' : 'No models found.'}</div>}
        </Combobox.List>
        <div className="t3-keyboard-help">↑↓ Navigate · Enter Select · Esc Close<br />Providers: {providerHelp}</div>
        {favoriteError && <div role="alert" className="t3-model-empty">{favoriteError}</div>}
        {(onOpenSettings || onDefaultModelChange) && <div className="t3-model-footer">
          {onDefaultModelChange && selected && <button type="button" disabled={selected.isDefault || selected.group.disabled || selected.option.disabled}
            onClick={() => onDefaultModelChange(selected)}>
            {selected.isDefault ? 'Default model' : 'Set as default model'}
          </button>}
          {onOpenSettings && <button type="button" onClick={() => { closePicker(); onOpenSettings() }}>{settingsLabel}</button>}
        </div>}
      </div>
    </Combobox.Root>}
  </div>
}
