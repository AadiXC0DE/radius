// Wuffs uses WASI's C library for PNG decoding. Its linked stdio error paths
// must never acquire host capabilities: all descriptor operations return EBADF.
const deniedDescriptors = ['fd_filestat_get', 'fd_pwrite', 'fd_read', 'fd_seek', 'fd_write'] as const;

export async function instantiateTerminalModule(module: WebAssembly.Module): Promise<WebAssembly.Instance> {
  for (const entry of WebAssembly.Module.imports(module)) {
    if (entry.kind !== 'function' || !(
      (entry.module === 'env' && entry.name === 'log') ||
      (entry.module === 'wasi_snapshot_preview1' && deniedDescriptors.some(name => name === entry.name))
    )) throw new Error(`Unexpected libghostty host import: ${entry.module}.${entry.name}`);
  }
  const instance = await WebAssembly.instantiate(module, {
    env: { log() {} },
    wasi_snapshot_preview1: Object.fromEntries(deniedDescriptors.map(name => [name, () => 8])),
  });
  (instance.exports._initialize as (() => void) | undefined)?.();
  return instance;
}
