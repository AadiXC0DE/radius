export function modelPickerEntryKey(group, option) {
    return JSON.stringify([group.id, option.id, option.credentialSource]);
}
export function modelPickerSelectionFor(entry) {
    return { model: entry.option.id, provider: entry.option.provider ?? entry.group.id,
        groupId: entry.group.id, credentialSource: entry.option.credentialSource };
}
