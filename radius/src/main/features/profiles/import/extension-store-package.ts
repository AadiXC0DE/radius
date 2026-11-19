import { verifyExtensionPackage } from './extension-package-verifier'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { net } from 'electron'
import type { ChromiumExtensionInstallation } from '@inspector/profile-extractor'
import { readImportZIP } from '@main/features/settings/import-data/zip'

export async function downloadStoreExtension(
  installation: ChromiumExtensionInstallation,
  root: string,
): Promise<string> {
  const manifest = JSON.parse(
    await readFile(join(installation.path, 'manifest.json'), 'utf8'),
  )
  if (
    !installation.fromStore &&
    !/^https:\/\/clients2\.google\.com\/service\/update2\/crx\/?$/.test(
      manifest.update_url ?? '',
    )
  )
    throw new Error('This extension is not from the store')
  const url = new URL('https://clients2.google.com/service/update2/crx')
  url.search = new URLSearchParams({
    response: 'redirect',
    prodversion: process.versions.chrome ?? '140.0.0.0',
    acceptformat: 'crx2,crx3',
    x: `id=${installation.id}&installsource=ondemand&uc`,
  }).toString()
  const response = await net.fetch(url.toString(), {
    signal: AbortSignal.timeout(30000),
    credentials: 'omit',
  })
  if (!response.ok || !response.body)
    throw new Error('The extension store did not return a package')
  const chunks: Buffer[] = []
  let length = 0
  for await (const part of response.body as ReadableStream<Uint8Array> &
    AsyncIterable<Uint8Array>) {
    length += part.length
    if (length > 64 * 1024 * 1024)
      throw new Error('Extension package is too large')
    chunks.push(Buffer.from(part))
  }
  const { zip, key } = verifyExtensionPackage(
    Buffer.concat(chunks),
    installation.id,
  )
  const entries = readImportZIP(zip, 128 * 1024 * 1024)
  const installedManifest = JSON.parse(
    entries.get('manifest.json')?.toString('utf8') ?? 'null',
  )
  if (
    !installedManifest ||
    ![2, 3].includes(installedManifest.manifest_version)
  )
    throw new Error('Invalid extension manifest')
  installedManifest.key = key.toString('base64')
  entries.set('manifest.json', Buffer.from(JSON.stringify(installedManifest)))
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, `${installation.id}-store-`))
  try {
    for (const [name, contents] of entries) {
      const path = join(directory, name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, contents, { mode: 0o600 })
    }
    return directory
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
}
