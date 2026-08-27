export const DEFAULT_PRIMARY_MODEL_COUNT = 3;
function normalizedIdentity(value) {
    const normalized = value?.trim().toLowerCase();
    return normalized || undefined;
}
function runtimeModelSuffix(value) {
    const slashIndex = value.indexOf('/');
    return slashIndex >= 0 ? value.slice(slashIndex + 1) : value;
}
function modelIdentityScore(model, canonicalModelId) {
    const canonical = normalizedIdentity(canonicalModelId);
    if (!canonical)
        return Number.MAX_SAFE_INTEGER;
    if (normalizedIdentity(model.canonicalModelId) !== canonical) {
        if (normalizedIdentity(model.resolvedModelId) === canonical)
            return 2;
        if (normalizedIdentity(model.runtimeModelId) === canonical)
            return 3;
        if (normalizedIdentity(runtimeModelSuffix(model.id)) === canonical)
            return 4;
        return Number.MAX_SAFE_INTEGER;
    }
    if (normalizedIdentity(model.runtimeModelId) === canonical)
        return 0;
    if (normalizedIdentity(model.resolvedModelId) === canonical)
        return 1;
    return 2;
}
function validModelId(models, candidate) {
    return candidate && models.some((model) => model.id === candidate)
        ? candidate
        : undefined;
}
function collapseProviderAliases(models) {
    const groups = new Map();
    for (const model of models) {
        const canonicalModelId = normalizedIdentity(model.canonicalModelId);
        if (!canonicalModelId)
            continue;
        const group = groups.get(canonicalModelId) ?? [];
        group.push(model);
        groups.set(canonicalModelId, group);
    }
    const suppressedIds = new Set();
    for (const [canonicalModelId, group] of groups) {
        if (group.length < 2 || !group.some((model) => model.alias === true))
            continue;
        const concreteModels = group.filter((model) => model.alias !== true);
        if (concreteModels.length > 0) {
            for (const model of group) {
                if (model.alias === true)
                    suppressedIds.add(model.id);
            }
            continue;
        }
        const winner = [...group].sort((a, b) => (Number(a.alias === true) - Number(b.alias === true)
            || modelIdentityScore(a, canonicalModelId) - modelIdentityScore(b, canonicalModelId)
            || models.indexOf(a) - models.indexOf(b)))[0];
        for (const model of group) {
            if (winner && model.id !== winner.id)
                suppressedIds.add(model.id);
        }
    }
    return models.filter((model) => !suppressedIds.has(model.id));
}
function resolvedSelectionId(sourceModels, visibleModels, candidate) {
    const direct = validModelId(visibleModels, candidate);
    if (direct)
        return direct;
    const source = candidate ? sourceModels.find((model) => model.id === candidate) : undefined;
    const canonicalModelId = normalizedIdentity(source?.canonicalModelId);
    return canonicalModelId
        ? visibleModels.find((model) => normalizedIdentity(model.canonicalModelId) === canonicalModelId)?.id
        : undefined;
}
export function resolveModelPicker(input) {
    const availableModels = input.models.filter((model) => model.hidden !== true && model.available !== false);
    const visibleModels = collapseProviderAliases(availableModels);
    const requestedCount = input.presentationPolicy?.maxPrimaryModels ?? DEFAULT_PRIMARY_MODEL_COUNT;
    const maxPrimaryModels = Number.isFinite(requestedCount)
        ? Math.max(0, Math.floor(requestedCount))
        : DEFAULT_PRIMARY_MODEL_COUNT;
    const primaryModels = [];
    const primaryIds = new Set();
    const preferredCanonicalIds = [...new Set(input.presentationPolicy?.primaryCanonicalModelIds ?? [])];
    for (const canonicalModelId of preferredCanonicalIds) {
        let best;
        for (let index = 0; index < visibleModels.length; index += 1) {
            const model = visibleModels[index];
            if (primaryIds.has(model.id))
                continue;
            const score = modelIdentityScore(model, canonicalModelId);
            if (score === Number.MAX_SAFE_INTEGER)
                continue;
            if (!best || score < best.score || (score === best.score && index < best.index)) {
                best = { model, score, index };
            }
        }
        if (best) {
            primaryModels.push(best.model);
            primaryIds.add(best.model.id);
        }
        if (primaryModels.length >= maxPrimaryModels)
            break;
    }
    for (const model of visibleModels) {
        if (primaryModels.length >= maxPrimaryModels)
            break;
        if (primaryIds.has(model.id))
            continue;
        primaryModels.push(model);
        primaryIds.add(model.id);
    }
    const overflowModels = visibleModels.filter((model) => !primaryIds.has(model.id));
    const defaultModelId = resolvedSelectionId(availableModels, visibleModels, input.defaultModelId)
        ?? visibleModels[0]?.id;
    const selectedModelId = resolvedSelectionId(availableModels, visibleModels, input.selectedModelId)
        ?? defaultModelId;
    return {
        primaryModels,
        overflowModels,
        ...(selectedModelId ? { selectedModelId } : {}),
        ...(defaultModelId ? { defaultModelId } : {}),
    };
}
const modelPickerResolver = {
    resolveModelPicker,
};
export default modelPickerResolver;
