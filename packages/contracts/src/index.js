/** No-op implementation. Safe default for hosts that don't need telemetry. */
export const noopChatTelemetry = {};
/** No-op implementation that never generates titles. */
export const noopTitleGenerator = {
    getTitle: () => null,
    isGenerating: () => false,
    generateTitle: async () => ({ title: null }),
};
export * from './tcc-metadata.js';
