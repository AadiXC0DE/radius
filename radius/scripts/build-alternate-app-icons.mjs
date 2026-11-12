import { readdir, readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

// Committed masters are independent of the exploration prototype at runtime.
const root = new URL('../assets/app-icons/', import.meta.url)
for (const file of (await readdir(new URL('masters/', root))).filter(file => file.endsWith('.svg')).sort()) {
  const png = await sharp(await readFile(new URL(`masters/${file}`, root)))
    .resize(1024, 1024).png().toBuffer()
  await writeFile(new URL(file.replace(/\.svg$/, '.png'), root), png)
}
console.log('Rendered alternate app icons at 1024 × 1024.')
