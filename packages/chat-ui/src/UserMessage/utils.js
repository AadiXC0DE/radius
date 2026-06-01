export const mapExistingAttachments = (source) => (source ?? []).map((attachment, index) => ({
    ...attachment,
    id: attachment.id ??
        `${attachment.absolutePath ?? attachment.originalName}-${index}`,
}));
