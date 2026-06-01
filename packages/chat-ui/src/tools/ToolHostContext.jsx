/**
 * Host-injected services for the shared tool view renderer.
 *
 * Each chat host (desktop Electron app, browser shell, future surfaces)
 * provides a `ToolHostContext` value with their own MCP approval flow,
 * "open in editor" affordance, screenshot/navigate adapters, and chat
 * streaming state. Tool views read from `useToolHostContext()` instead
 * of importing from app-specific paths so the same components work in
 * every host.
 *
 * Sane defaults are provided for every field. A view rendered without
 * a provider still renders correctly (just without host-only chrome).
 */
import * as React from 'react';
const defaultValue = {
    isGlobalStreaming: false,
    pendingMcpToolCalls: [],
    approvalMode: 'run_everything',
};
/**
 * Default no-op screenshot extractor. Hosts that don't wire an inspector
 * implementation get plain-text MCP result content with no images.
 */
export function useDefaultInspectorScreenshotData() {
    return { resultText: '', resultImages: [] };
}
const ToolHostContext = React.createContext(defaultValue);
ToolHostContext.displayName = 'ToolHostContext';
export function ToolHostProvider({ value, children }) {
    return <ToolHostContext.Provider value={value}>{children}</ToolHostContext.Provider>;
}
export function useToolHostContext() {
    return React.useContext(ToolHostContext);
}
