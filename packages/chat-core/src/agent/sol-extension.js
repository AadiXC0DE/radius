export const SOL_EXTENSION_PROTOCOL = 'sol.extension';
export const SOL_EXTENSION_API_VERSION = 1;
export const SOL_PERMISSION_IMPLICATIONS = {
    shell: ['shell.run', 'shell.approve'],
    network: ['network.request'],
    'browser.page.write': ['browser.page.inject', 'browser.navigation'],
};
export function defineSolExtensionManifest(extension) {
    const manifest = {
        ...extension,
        protocol: extension.protocol ?? SOL_EXTENSION_PROTOCOL,
        apiVersion: extension.apiVersion ?? SOL_EXTENSION_API_VERSION,
        permissions: extension.permissions ?? [],
    };
    assertSolExtensionManifest(manifest);
    return manifest;
}
export function assertSolExtensionManifest(manifest) {
    if (manifest.protocol !== SOL_EXTENSION_PROTOCOL) {
        throw new Error(`Unsupported Radius extension protocol: ${String(manifest.protocol)}`);
    }
    if (manifest.apiVersion !== SOL_EXTENSION_API_VERSION) {
        throw new Error(`Unsupported Radius extension apiVersion: ${String(manifest.apiVersion)}`);
    }
    if (!manifest.id.trim()) {
        throw new Error('Radius extension id is required');
    }
    if (!manifest.name.trim()) {
        throw new Error('Radius extension name is required');
    }
}
export function hasSolPiExtension(manifest) {
    return Boolean(manifest.agent?.pi?.entry.path);
}
export function getSolExtensionDeclaredPermissions(manifest) {
    const permissions = new Set(manifest.permissions);
    if (manifest.agent?.pi) {
        permissions.add('agent.pi-extension');
        for (const permission of manifest.agent.pi.permissions ?? []) {
            permissions.add(permission);
        }
    }
    for (const renderer of manifest.ui?.renderers ?? []) {
        permissions.add('ui.renderers');
        for (const permission of renderer.permissions ?? []) {
            permissions.add(permission);
        }
    }
    for (const panel of manifest.ui?.panels ?? []) {
        permissions.add('ui.panels');
        for (const permission of panel.permissions ?? []) {
            permissions.add(permission);
        }
    }
    for (const command of manifest.ui?.commands ?? []) {
        permissions.add('ui.commands');
        for (const permission of command.permissions ?? []) {
            permissions.add(permission);
        }
    }
    return Array.from(permissions);
}
export function getSolExtensionEffectivePermissions(manifest) {
    const permissions = new Set();
    const visit = (permission) => {
        if (permissions.has(permission))
            return;
        permissions.add(permission);
        for (const implied of SOL_PERMISSION_IMPLICATIONS[permission] ?? []) {
            visit(implied);
        }
    };
    for (const permission of getSolExtensionDeclaredPermissions(manifest)) {
        visit(permission);
    }
    return Array.from(permissions);
}
export function hasSolExtensionPermission(manifest, permission) {
    return getSolExtensionEffectivePermissions(manifest).includes(permission);
}
export function assertSolExtensionPermission(manifest, permission) {
    if (hasSolExtensionPermission(manifest, permission))
        return;
    throw new Error(`Radius extension ${manifest.id} has not declared permission: ${permission}`);
}
