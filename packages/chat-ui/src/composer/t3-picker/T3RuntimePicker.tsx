'use client'

// Adapted from T3 Code's ProviderModelPicker, ModelPickerContent,
// ModelPickerSidebar, ModelListRow, and TraitsPicker at d2c440312e5f.
// Copyright (c) 2026 T3 Tools Inc. MIT license: ./LICENSE.
// Radius supplies its own provider catalog, selections, and default persistence.
import * as React from 'react'
import { Popover } from '@base-ui/react/popover'
import { Combobox } from '@base-ui/react/combobox'
import { Menu } from '@base-ui/react/menu'
import { Toolbar } from '@base-ui/react/toolbar'
import { Brain, Check, Search, Star } from 'lucide-react'
import { resolveModelPicker } from '@inspector/chat-core/model-picker'
import { defaultComposerKeybindings, type ComposerKeybindings, type ComposerShortcutAction } from '@inspector/chat-core/composer-keybindings'
import type { ChatInputIntelligenceFeature, ChatInputModelGroup, ChatInputModelOption, ChatInputModelSelection, ChatInputModelsFeature } from '../composerTypes'
import { ComposerControl, ControlChevron, PickerMenu, PickerPopover } from './primitives'
import { setLocalModelFavorite, useLocalModelFavorites } from './local-model-favorites'

type Props = {
  value: string
  groups: readonly ChatInputModelGroup[]
  effort?: ChatInputIntelligenceFeature
  defaultModel?: string
  keybindings?: ComposerKeybindings
  onToggleSpeed?: () => boolean
  favorites?: ChatInputModelsFeature['favorites']
  disabled?: boolean
  enableShortcut?: boolean
  openDirection?: 'up' | 'down'
  onActivate?: () => void
  onChange?: (model: string, selection: ChatInputModelSelection) => void
  onDefaultModelChange?: (model: string, selection: ChatInputModelSelection) => void
  onOpenSettings?: () => void
  settingsLabel?: string
  onModelSelected?: () => void
}

type Entry = { key: string; favoriteKeys: string[]; option: ChatInputModelOption; group: ChatInputModelGroup; selected: boolean; isDefault: boolean }
function entryKey(group: ChatInputModelGroup, option: ChatInputModelOption) {
  return JSON.stringify([group.id, option.id, option.credentialSource])
}
function selectionFor(entry: Entry): ChatInputModelSelection {
  return { model: entry.option.id, provider: entry.option.provider ?? entry.group.id,
    groupId: entry.group.id, credentialSource: entry.option.credentialSource }
}
function modelLabel(label: string) { return label.replace(/^GPT[-\s]*/i, '') }

export function T3RuntimePicker({ value, groups, effort, defaultModel, keybindings: suppliedKeybindings, favorites: hostFavorites, disabled, enableShortcut = true,
  openDirection = 'up', onActivate, onChange, onDefaultModelChange, onOpenSettings,
  settingsLabel = 'Harnesses', onModelSelected, onToggleSpeed }: Props) {
  const [open, setOpen] = React.useState<'model' | 'effort' | null>(null)
  const [query, setQuery] = React.useState('')
  const [provider, setProvider] = React.useState<string | null>(null)
  const localFavorites = useLocalModelFavorites()
  const favorites = hostFavorites?.keys ?? localFavorites
  const [favoriteError, setFavoriteError] = React.useState<string | null>(null)
  const favoriteKeys = React.useMemo(() => new Set(favorites), [favorites])
  const highlightedModelKeyRef = React.useRef<string | null>(null)
  const searchRef = React.useRef<HTMLInputElement>(null)
  const connectRef = React.useRef<HTMLButtonElement>(null)
  const modelTriggerRef = React.useRef<HTMLButtonElement>(null)
  const modelPopupRef = React.useRef<HTMLDivElement>(null)
  const effortPopupRef = React.useRef<HTMLDivElement>(null)
  const effortTriggerRef = React.useRef<HTMLButtonElement>(null)
  const keybindings = suppliedKeybindings ?? defaultComposerKeybindings()
  const entries: Entry[] = React.useMemo(() => groups.flatMap(group => {
    const resolved = resolveModelPicker({ models: group.options, presentationPolicy: group.presentationPolicy,
      selectedModelId: value, defaultModelId: defaultModel ?? group.defaultModelId })
    const hasSelection = group.options.some(option => option.id === value)
    const hasDefault = group.options.some(option => option.id === defaultModel)
    return [...resolved.primaryModels, ...resolved.overflowModels].map(option => ({
      key: entryKey(group, option), option, group,
      selected: hasSelection && option.id === resolved.selectedModelId,
      isDefault: hasDefault && option.id === resolved.defaultModelId,
      // Preserve stars saved against an alias when the resolver collapses it.
      favoriteKeys: group.options.filter(candidate => candidate.id === option.id || (
        candidate.alias && candidate.canonicalModelId && candidate.canonicalModelId === option.canonicalModelId
        && candidate.credentialSource === option.credentialSource
      )).map(candidate => entryKey(group, candidate)),
    }))
  }), [groups, value, defaultModel])
  const selected = entries.find(entry => entry.selected)
  const selectedProvider = provider === 'favorites' || groups.some(group => group.id === provider)
    ? provider : selected?.group.id ?? groups[0]?.id
  const browsedGroup = groups.find(group => group.id === selectedProvider)
  const needsConnection = browsedGroup?.connected === false
  const isFavorite = (entry: Entry) => entry.favoriteKeys.some(key => favoriteKeys.has(key))
  const selectedEffort = effort?.options.find(option => option.id === effort.value && !option.disabled)
  const visibleEntries = entries.filter(entry => {
    if (needsConnection || entry.group.connected === false) return false
    if (query.trim()) return `${entry.option.label} ${entry.group.label} ${entry.option.description ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())
    return selectedProvider === 'favorites' ? isFavorite(entry) : entry.group.id === selectedProvider
  })
  const visibleKeys = visibleEntries.map(entry => entry.key)
  const jumpEntries = visibleEntries.filter(entry => !entry.group.disabled && !entry.option.disabled).slice(0, 9)
  const side = openDirection === 'up' ? 'top' : 'bottom'
  const showEffort = effort && effort.options.filter(option => !option.disabled).length > 1
  if (open && (disabled || (open === 'effort' && !showEffort))) setOpen(null)

  React.useLayoutEffect(() => {
    if (open === 'model') (needsConnection ? connectRef.current : searchRef.current)?.focus({ preventScroll: true })
  }, [open, selectedProvider, needsConnection])

  function openModel() {
    if (disabled) return
    onActivate?.()
    setProvider(selected?.group.id ?? groups[0]?.id ?? null)
    setQuery('')
    setOpen('model')
  }
  const handleShortcut = React.useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.repeat || disabled) return
    const active = document.activeElement
    const ownsFocus = active instanceof Node && [modelPopupRef.current, effortPopupRef.current, modelTriggerRef.current, effortTriggerRef.current].some(element => element?.contains(active))
    if (!ownsFocus && !enableShortcut) return
    const consume = () => { event.preventDefault(); event.stopPropagation() }
    if (open && ownsFocus && event.key === 'Escape') {
      consume()
      setOpen(null)
      onModelSelected?.()
      return
    }
    if (keybindings.matches(event, 'model-picker')) {
      consume()
      if (open === 'model') { setOpen(null); onModelSelected?.() }
      else openModel()
      return
    }
    if (showEffort && keybindings.matches(event, 'effort-picker')) {
      consume()
      setOpen(open === 'effort' ? null : 'effort')
      if (open === 'effort') onModelSelected?.()
      return
    }
    if (ownsFocus && keybindings.matches(event, 'speed-toggle')) {
      if (onToggleSpeed?.()) { consume(); setOpen(null) }
      return
    }
    if (open !== 'model' || !ownsFocus) return
    const direction = keybindings.matches(event, 'provider-next') ? 1 : keybindings.matches(event, 'provider-previous') ? -1 : 0
    if (direction) {
      consume()
      const providers = ['favorites', ...groups.map(group => group.id)]
      const current = Math.max(0, providers.indexOf(selectedProvider ?? 'favorites'))
      setProvider(providers[(current + direction + providers.length) % providers.length])
      setQuery('')
      searchRef.current?.focus({ preventScroll: true })
      return
    }
    const jumpIndex = Array.from({ length: 9 }, (_, index) => index).find(index => keybindings.matches(event, `model-select-${index + 1}` as ComposerShortcutAction))
    if (jumpIndex !== undefined) {
      event.preventDefault()
      event.stopPropagation()
      if (jumpEntries[jumpIndex]) selectModel(jumpEntries[jumpIndex].key)
    }
  })
  React.useEffect(() => {
    const handler = (event: KeyboardEvent) => handleShortcut(event)
    document.addEventListener('keydown', handler, true)
    return () => document.removeEventListener('keydown', handler, true)
  }, [])

  function selectModel(key: string | null) {
    const entry = entries.find(item => item.key === key)
    if (!entry || disabled || entry.group.disabled || entry.group.connected === false || entry.option.disabled) return
    onChange?.(entry.option.id, selectionFor(entry))
    setOpen(null)
    onModelSelected?.()
  }
  async function toggleFavorite(entry: Entry) {
    const favorite = !isFavorite(entry)
    const keys = favorite ? [entry.key] : entry.favoriteKeys.filter(key => favoriteKeys.has(key))
    setFavoriteError(null)
    try {
      await Promise.all(keys.map(async key => {
        if (hostFavorites) await hostFavorites.onChange(key, favorite)
        else setLocalModelFavorite(key, favorite)
      }))
    } catch { setFavoriteError('Could not save favorites. Try again.') }
  }

  const restoreComposerFocus = () => {
    const active = document.activeElement
    if (active !== document.body && !active?.closest('[data-t3-floating]')) return false
    onModelSelected?.()
    return false
  }

  return <>
    <Popover.Root open={!disabled && open === 'model'} onOpenChange={next => next ? openModel() : setOpen(current => current === 'model' ? null : current)}>
      <Popover.Trigger ref={modelTriggerRef} render={<ComposerControl className="t3-model-trigger" />} disabled={disabled}
        aria-label="Select model" title={['Select model', keybindings.label('model-picker')].filter(Boolean).join(' · ')} onFocus={onActivate}>
        {selected?.group.icon ? <span className="t3-control-icon">{selected.group.icon}</span> : null}
        <span className="t3-control-label">{modelLabel(selected?.option.label ?? value)}</span>
        <ControlChevron />
      </Popover.Trigger>
      <PickerPopover ref={modelPopupRef} side={side} initialFocus={needsConnection ? connectRef : searchRef} finalFocus={restoreComposerFocus} data-t3-floating="" aria-label="Select model" id="model-selector-dropdown">
        <div className="t3-model-picker" data-model-picker-content="">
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
          {needsConnection ? <div className="t3-model-main">
            <div className="t3-provider-connect">
              <span className="t3-provider-connect-icon" aria-hidden="true">{browsedGroup.icon}</span>
              <span>Connect {browsedGroup.label} to choose a model.</span>
              <button ref={connectRef} type="button" disabled={!onOpenSettings} onClick={() => { setOpen(null); onOpenSettings?.() }}>Connect {browsedGroup.label}</button>
            </div>
            <div className="t3-keyboard-help">Providers: {[keybindings.label('provider-previous'), keybindings.label('provider-next')].filter(Boolean).join(' / ') || 'Tab to sidebar'} · Esc Close</div>
          </div> : <Combobox.Root<string> inline open autoHighlight items={entries.map(entry => entry.key)} filteredItems={visibleKeys}
            filter={null} value={selected?.key ?? null} onValueChange={selectModel}
            onItemHighlighted={key => { highlightedModelKeyRef.current = key ?? null }}>
            <div className="t3-model-main">
              <div className="t3-model-search"><Search aria-hidden="true" />
                <Combobox.Input ref={searchRef} aria-label="Search models" placeholder="Search models..." value={query}
                  onChange={event => setQuery(event.target.value)}
                  onKeyDown={event => {
                    if (event.nativeEvent.isComposing) return
                    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(null) }
                    if (event.key === 'Enter' && highlightedModelKeyRef.current) {
                      (event as typeof event & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.()
                      event.preventDefault()
                      event.stopPropagation()
                      selectModel(highlightedModelKeyRef.current)
                    }
                  }} />
              </div>
              <Combobox.List className="t3-model-list" aria-label="Models">
                {visibleEntries.map((entry, index) => <Combobox.Item key={entry.key} value={entry.key} index={index}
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
              <div className="t3-keyboard-help">↑↓ Navigate · Enter Select · Esc Close<br />Providers: {[keybindings.label('provider-previous'), keybindings.label('provider-next')].filter(Boolean).join(' / ') || 'Tab to sidebar'}</div>
              {favoriteError && <div role="alert" className="t3-model-empty">{favoriteError}</div>}
              {(onOpenSettings || onDefaultModelChange) && <div className="t3-model-footer">
                {onDefaultModelChange && selected && <button type="button" disabled={selected.isDefault || selected.group.disabled || selected.option.disabled}
                  onClick={() => onDefaultModelChange(selected.option.id, selectionFor(selected))}>
                  {selected.isDefault ? 'Default model' : 'Set as default model'}
                </button>}
                {onOpenSettings && <button type="button" onClick={() => { setOpen(null); onOpenSettings() }}>{settingsLabel}</button>}
              </div>}
            </div>
          </Combobox.Root>}
        </div>
      </PickerPopover>
    </Popover.Root>
    {showEffort && <Menu.Root open={!disabled && open === 'effort'} onOpenChange={next => setOpen(current => next ? 'effort' : current === 'effort' ? null : current)}>
      <Menu.Trigger ref={effortTriggerRef} render={<ComposerControl className="t3-effort-trigger" />} disabled={disabled} aria-label="Reasoning effort" title={[`Reasoning effort: ${selectedEffort?.label ?? effort.value}`, keybindings.label('effort-picker')].filter(Boolean).join(' · ')}>
        <Brain aria-hidden="true" className="t3-control-icon" /><span className="t3-control-label">{selectedEffort?.label ?? effort.value}</span><ControlChevron />
      </Menu.Trigger>
      <PickerMenu ref={effortPopupRef} side={side} finalFocus={restoreComposerFocus} data-t3-floating="" aria-label="Reasoning effort">
        <Menu.Group><Menu.GroupLabel className="t3-menu-label">Reasoning effort</Menu.GroupLabel>
          <Menu.RadioGroup value={effort.value} onValueChange={next => { if (!disabled) effort.onChange?.(next) }}>
            {effort.options.map(option => <Menu.RadioItem key={option.id} value={option.id} disabled={option.disabled} closeOnClick className="t3-menu-radio">
              <span>{option.label}</span>{option.id === effort.defaultValue && <span className="t3-default-badge">Default</span>}
            </Menu.RadioItem>)}
          </Menu.RadioGroup>
        </Menu.Group>
      </PickerMenu>
    </Menu.Root>}
  </>
}
