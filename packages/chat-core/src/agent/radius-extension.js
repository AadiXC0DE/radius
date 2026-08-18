export const RADIUS_EXTENSION_PROTOCOL = 'radius.extension';
export const RADIUS_EXTENSION_API_VERSION = 1;
export const RADIUS_PERMISSION_IMPLICATIONS = {
    shell: ['shell.run', 'shell.approve'],
    network: ['network.request'],
    'browser.page.write': ['browser.page.inject', 'browser.navigation'],
};
export function defineRadiusExtensionManifest(extension) {
    const manifest = {
        ...extension,
        protocol: extension.protocol ?? RADIUS_EXTENSION_PROTOCOL,
        apiVersion: extension.apiVersion ?? RADIUS_EXTENSION_API_VERSION,
        permissions: extension.permissions ?? [],
    };
    assertRadiusExtensionManifest(manifest);
    return manifest;
}
export function assertRadiusExtensionManifest(manifest) {
    if (manifest.protocol !== RADIUS_EXTENSION_PROTOCOL) {
        throw new Error(`Unsupported Radius extension protocol: ${String(manifest.protocol)}`);
    }
    if (manifest.apiVersion !== RADIUS_EXTENSION_API_VERSION) {
        throw new Error(`Unsupported Radius extension apiVersion: ${String(manifest.apiVersion)}`);
    }
    if (!manifest.id.trim()) {
        throw new Error('Radius extension id is required');
    }
    if (!manifest.name.trim()) {
        throw new Error('Radius extension name is required');
    }
}
export function hasRadiusPiExtension(manifest) {
    return Boolean(manifest.agent?.pi?.entry.path);
}
export function getRadiusExtensionDeclaredPermissions(manifest) {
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
export function getRadiusExtensionEffectivePermissions(manifest) {
    const permissions = new Set();
    const visit = (permission) => {
        if (permissions.has(permission))
            return;
        permissions.add(permission);
        for (const implied of RADIUS_PERMISSION_IMPLICATIONS[permission] ?? []) {
            visit(implied);
        }
    };
    for (const permission of getRadiusExtensionDeclaredPermissions(manifest)) {
        visit(permission);
    }
    return Array.from(permissions);
}
export function hasRadiusExtensionPermission(manifest, permission) {
    return getRadiusExtensionEffectivePermissions(manifest).includes(permission);
}
export function assertRadiusExtensionPermission(manifest, permission) {
    if (hasRadiusExtensionPermission(manifest, permission))
        return;
    throw new Error(`Radius extension ${manifest.id} has not declared permission: ${permission}`);
}
