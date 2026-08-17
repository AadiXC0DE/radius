import { describe, expect, it } from 'vitest'
import {
  SOL_EXTENSION_API_VERSION,
  SOL_EXTENSION_PROTOCOL,
  assertSolExtensionPermission,
  defineSolExtensionManifest,
  getSolExtensionDeclaredPermissions,
  getSolExtensionEffectivePermissions,
  hasSolExtensionPermission,
  hasSolPiExtension,
  type SolExtensionModule,
} from '../index'

describe('Radius extension SDK manifest', () => {
  it('adds protocol defaults and validates required identity fields', () => {
    const manifest = defineSolExtensionManifest({
      id: 'sol.test.extension',
      name: 'Test extension',
    })

    expect(manifest).toMatchObject({
      protocol: SOL_EXTENSION_PROTOCOL,
      apiVersion: SOL_EXTENSION_API_VERSION,
      id: 'sol.test.extension',
      name: 'Test extension',
      permissions: [],
    })
  })

  it('declares Pi runtime contributions without making Pi the whole extension model', () => {
    const manifest = defineSolExtensionManifest({
      id: 'sol.test.agent',
      name: 'Agent extension',
      agent: {
        pi: {
          entry: { path: './pi-extension.ts', exportName: 'activatePi' },
          permissions: ['agent.tools', 'filesystem.read'],
        },
      },
    })

    expect(hasSolPiExtension(manifest)).toBe(true)
    expect(getSolExtensionDeclaredPermissions(manifest)).toEqual([
      'agent.pi-extension',
      'agent.tools',
      'filesystem.read',
    ])
  })

  it('derives explicit UI permissions from renderer, panel, and command contributions', () => {
    const manifest = defineSolExtensionManifest({
      id: 'sol.test.ui',
      name: 'UI extension',
      permissions: ['browser.tabs.read'],
      ui: {
        renderers: [{
          slot: 'tool.kind.terminal',
          entry: { path: './terminal-renderer.tsx' },
        }],
        panels: [{
          id: 'sol.test.sidebar',
          title: 'Sidebar',
          placement: 'right-sidebar',
          entry: { path: './sidebar.tsx' },
          permissions: ['browser.page.read'],
        }],
        commands: [{
          id: 'sol.test.capture',
          title: 'Capture current page',
          source: 'command-palette',
          permissions: ['agent.context'],
        }],
      },
    })

    expect(getSolExtensionDeclaredPermissions(manifest)).toEqual([
      'browser.tabs.read',
      'ui.renderers',
      'ui.panels',
      'browser.page.read',
      'ui.commands',
      'agent.context',
    ])
  })

  it('expands broad permissions into effective host capability checks', () => {
    const manifest = defineSolExtensionManifest({
      id: 'sol.test.permissions',
      name: 'Permission extension',
      permissions: ['shell', 'network'],
    })

    expect(getSolExtensionEffectivePermissions(manifest)).toEqual([
      'shell',
      'shell.run',
      'shell.approve',
      'network',
      'network.request',
    ])
    expect(hasSolExtensionPermission(manifest, 'shell.run')).toBe(true)
    expect(() => assertSolExtensionPermission(manifest, 'secrets')).toThrow(
      'Radius extension sol.test.permissions has not declared permission: secrets',
    )
  })

  it('types extension modules around a granted host capability surface', () => {
    const module: SolExtensionModule = {
      manifest: defineSolExtensionManifest({
        id: 'sol.test.module',
        name: 'Module extension',
        permissions: ['agent.context'],
      }),
      activate: (context) => {
        context.logger.info('activated', { extensionId: context.manifest.id })
        return context.agent.registerContextProvider({
          id: 'sol.test.context',
          title: 'Test context',
          provideContext: () => [{ content: 'hello from Radius' }],
        })
      },
    }

    expect(module.manifest.id).toBe('sol.test.module')
    expect(typeof module.activate).toBe('function')
  })

  it('rejects manifests with unsupported protocol versions', () => {
    expect(() => defineSolExtensionManifest({
      protocol: 'other.protocol' as typeof SOL_EXTENSION_PROTOCOL,
      id: 'sol.test.bad',
      name: 'Bad extension',
    })).toThrow('Unsupported Radius extension protocol')
  })
})
