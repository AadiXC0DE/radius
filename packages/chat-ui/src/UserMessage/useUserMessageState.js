import * as React from 'react';
import { ChatMessageEditingContext } from '../contexts/ChatMessageEditingContext';
import { UserMessageEditingStateContext } from '../contexts/UserMessageEditingStateContext';
import { getResubmitDefaultAction, getResubmitSkipPreference, setResubmitDefaultAction, setResubmitSkipPreference, } from './ConfirmResubmitDialog';
import { MAX_CONSOLE_LOG_SNAPSHOTS, EMPTY_ATTACHMENTS } from './constants';
import { getAutomaticResubmitAction } from './resubmitState';
import { readResubmitDraft } from './resubmitDraft';
import { mapExistingAttachments } from './utils';
const log = {
    warn: (...args) => console.warn(...args),
    error: (...args) => console.error(...args),
};
const ACTIVE_RESUBMIT_REVERT_PHASES = new Set(['preflighting', 'submitted', 'streaming']);
const noopExtractMentions = () => [];
const EMPTY_ATTACHMENT_FEATURE = {
    attachments: [],
    readyAttachments: [],
    hasPendingAttachments: false,
    handleRemoveAttachment: () => { },
    clearAttachments: () => { },
    isDragOver: false,
    handleDragEnter: () => { },
    handleDragOver: () => { },
    handleDragLeave: () => { },
    handleDrop: () => { },
    handlePaste: () => { },
};
function fallbackExistingAttachmentMetadata(attachment) {
    return {
        id: attachment.id,
        ...(attachment.attachmentKind ? { attachmentKind: attachment.attachmentKind } : {}),
        ...(attachment.source ? { source: attachment.source } : {}),
        originalName: attachment.originalName,
        ...(attachment.absolutePath ? { absolutePath: attachment.absolutePath } : {}),
        ...(attachment.relativePath ? { relativePath: attachment.relativePath } : {}),
        ...(attachment.materializedPath ? { materializedPath: attachment.materializedPath } : {}),
        ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
        ...(typeof attachment.size === 'number' ? { size: attachment.size } : {}),
        ...(typeof attachment.createdAt === 'number' ? { createdAt: attachment.createdAt } : {}),
        ...(attachment.extraction ? { extraction: attachment.extraction } : {}),
        ...(attachment.dataUrl ? { dataUrl: attachment.dataUrl } : {}),
    };
}
function fallbackNewAttachmentMetadata(attachment) {
    return {
        ...attachment.metadata,
        id: attachment.metadata?.id ?? attachment.id,
        attachmentKind: attachment.metadata?.attachmentKind ?? attachment.attachmentKind,
        originalName: attachment.metadata?.originalName ?? attachment.originalName,
        ...(attachment.absolutePath ? { absolutePath: attachment.absolutePath } : {}),
        ...(attachment.relativePath ? { relativePath: attachment.relativePath } : {}),
    };
}
export const useUserMessageState = (props) => {
    const { text, providerOptions, modelOptions: modelOptionsProp, defaultProvider, defaultModel, providerConnectionStatus, refreshConnectionStatus: refreshConnectionStatusProp, onProviderChange, contentAsHTML = false, showToolbar = false, attachments, quoteAttachments, pageReferences, messageKey, messageIndex, historyIndex, enableEditing = true, turnIndex, onResubmitMessage, consoleLogs, sessionLifecycle, attachmentsFeature: attachmentsFeatureProp, extractMentionContexts: extractMentionContextsProp, formatConsoleLogsSnapshot, getInlineSpacer, imagesEventName, } = props;
    const attachmentList = attachments ?? EMPTY_ATTACHMENTS;
    const attachmentsFeature = attachmentsFeatureProp ?? EMPTY_ATTACHMENT_FEATURE;
    const extractMentionContexts = extractMentionContextsProp ?? noopExtractMentions;
    const containerRef = React.useRef(null);
    const editorRef = React.useRef(null);
    const refreshConnectionStatus = React.useCallback(async () => {
        if (!refreshConnectionStatusProp)
            return;
        await refreshConnectionStatusProp();
    }, [refreshConnectionStatusProp]);
    const [shortProviderText, setShortProviderText] = React.useState(true);
    React.useEffect(() => {
        const el = containerRef.current;
        if (!el)
            return;
        const compute = () => {
            const w = el.clientWidth;
            setShortProviderText(w < 400);
        };
        compute();
        const ro = new ResizeObserver(compute);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const editingContext = React.useContext(ChatMessageEditingContext);
    const editingStateContext = React.useContext(UserMessageEditingStateContext);
    const editingKey = editingContext?.editingKey ?? null;
    const editingIndexContext = editingContext?.editingIndex ?? null;
    const setEditingState = editingContext?.setEditingState;
    const latestEditingKeyRef = React.useRef(editingKey);
    const [isEditing, setIsEditing] = React.useState(false);
    // Default provider resolution: honor caller value when available, else first option
    const resolvedDefaultProvider = React.useMemo(() => {
        const ids = providerOptions.map((option) => option.id);
        if (defaultProvider && ids.includes(defaultProvider))
            return defaultProvider;
        return ids[0] ?? defaultProvider ?? '';
    }, [defaultProvider, providerOptions]);
    const resolvedDefaultModel = React.useMemo(() => {
        if (defaultModel)
            return defaultModel;
        return modelOptionsProp[0]?.id ?? '';
    }, [defaultModel, modelOptionsProp]);
    const [draftText, setDraftTextState] = React.useState(contentAsHTML ? '' : text);
    const [draftHTML, setDraftHTMLState] = React.useState(contentAsHTML ? text : text);
    const [model, setModelState] = React.useState(resolvedDefaultModel);
    const [provider, setProviderState] = React.useState(resolvedDefaultProvider);
    const [overrideModelOptions, setOverrideModelOptions] = React.useState(null);
    const modelOptions = overrideModelOptions ?? modelOptionsProp;
    const setProvider = React.useCallback((nextProvider) => {
        setProviderState(nextProvider);
        const nextModelOptions = onProviderChange?.(nextProvider);
        if (nextModelOptions) {
            setOverrideModelOptions(nextModelOptions);
            const nextDefault = nextModelOptions[0]?.id;
            if (nextDefault) {
                setModelState(nextDefault);
            }
        }
    }, [onProviderChange]);
    const [existingAttachmentsState, setExistingAttachmentsState] = React.useState(() => mapExistingAttachments(attachmentList));
    const [removedExistingAttachmentIds, setRemovedExistingAttachmentIds] = React.useState(() => new Set());
    // Restore shared cross-message editing state
    const hasRestoredSharedStateRef = React.useRef(false);
    React.useEffect(() => {
        if (!isEditing || hasRestoredSharedStateRef.current || !messageKey || !editingStateContext) {
            return;
        }
        const sharedEditingState = editingStateContext.getEditingState(messageKey);
        if (sharedEditingState) {
            setDraftTextState(sharedEditingState.draftText);
            setDraftHTMLState(sharedEditingState.draftHTML);
            setModelState(sharedEditingState.model);
            setProvider(sharedEditingState.provider);
            setExistingAttachmentsState(sharedEditingState.existingAttachments);
            setRemovedExistingAttachmentIds(sharedEditingState.removedExistingAttachmentIds);
            hasRestoredSharedStateRef.current = true;
        }
    }, [isEditing, messageKey, editingStateContext, setProvider]);
    React.useEffect(() => {
        if (!isEditing) {
            hasRestoredSharedStateRef.current = false;
        }
    }, [isEditing]);
    const [showResubmitDialog, setShowResubmitDialog] = React.useState(false);
    const [resubmitSkipConfirmation, setResubmitSkipConfirmation] = React.useState(() => getResubmitSkipPreference());
    const [resubmitDefaultAction, setResubmitDefaultActionState] = React.useState(() => getResubmitDefaultAction());
    const [hasAlreadyReverted, setHasAlreadyReverted] = React.useState(false);
    const [pendingResubmitPayload, setPendingResubmitPayload] = React.useState(null);
    const [isSubmitting, setIsSubmitting] = React.useState(false);
    const [optimisticResubmitPending, setOptimisticResubmitPending] = React.useState(false);
    // Sync editing state to shared context when editing
    React.useEffect(() => {
        if (!messageKey || !editingStateContext)
            return;
        if (isEditing || optimisticResubmitPending) {
            editingStateContext.setEditingState(messageKey, {
                draftText,
                draftHTML,
                model,
                provider,
                existingAttachments: existingAttachmentsState,
                removedExistingAttachmentIds,
                newAttachments: attachmentsFeature.attachments
                    .map((a) => a.file)
                    .filter((file) => Boolean(file)),
            });
        }
        else {
            editingStateContext.setEditingState(messageKey, null);
        }
    }, [
        isEditing,
        messageKey,
        editingStateContext,
        draftText,
        draftHTML,
        model,
        provider,
        existingAttachmentsState,
        removedExistingAttachmentIds,
        attachmentsFeature.attachments,
        optimisticResubmitPending,
    ]);
    // Reset draft state when leaving edit mode
    React.useEffect(() => {
        if (!isEditing && !optimisticResubmitPending) {
            const editor = editorRef.current;
            if (editor) {
                setDraftTextState(editor.getText());
                setDraftHTMLState(editor.getHTML());
            }
            else {
                setDraftTextState(text);
                setDraftHTMLState(contentAsHTML ? text : text);
            }
            setExistingAttachmentsState(mapExistingAttachments(attachmentList));
            setRemovedExistingAttachmentIds(new Set());
            setProviderState(resolvedDefaultProvider);
            setModelState(resolvedDefaultModel);
        }
    }, [
        isEditing,
        optimisticResubmitPending,
        text,
        contentAsHTML,
        resolvedDefaultProvider,
        resolvedDefaultModel,
        attachmentList,
    ]);
    // Forward window-level "attach images" events into the host's attachment store
    const addFilesRef = React.useRef(attachmentsFeature.addFiles);
    React.useEffect(() => {
        addFilesRef.current = attachmentsFeature.addFiles;
    }, [attachmentsFeature.addFiles]);
    React.useEffect(() => {
        if (!isEditing)
            return;
        if (!imagesEventName)
            return;
        const handler = (event) => {
            try {
                const detail = event.detail;
                if (Array.isArray(detail) && detail.length > 0) {
                    addFilesRef.current?.(detail);
                }
            }
            catch (error) {
                log.error(`[UserMessage] Failed to handle ${imagesEventName} event:`, error);
            }
        };
        window.addEventListener(imagesEventName, handler);
        return () => {
            window.removeEventListener(imagesEventName, handler);
        };
    }, [isEditing, imagesEventName]);
    // Paste handler for clipboard images while editing
    React.useEffect(() => {
        if (!isEditing)
            return;
        const handlePaste = attachmentsFeature.handlePaste;
        if (!handlePaste)
            return;
        const onPaste = (event) => {
            const container = containerRef.current;
            const editorDom = editorRef.current
                ?.view?.dom;
            const targetInEditor = container?.contains(event.target) ||
                editorDom?.contains(event.target) ||
                event.target === editorDom;
            if (!targetInEditor)
                return;
            const clipboardData = event.clipboardData;
            if (!clipboardData)
                return;
            const hasImages = Array.from(clipboardData.items ?? []).some((item) => item.kind === 'file' && item.type?.startsWith('image/'));
            if (hasImages) {
                handlePaste(event);
            }
        };
        document.addEventListener('paste', onPaste);
        return () => {
            document.removeEventListener('paste', onPaste);
        };
    }, [isEditing, attachmentsFeature.handlePaste]);
    const consoleLogSnapshotsRef = React.useRef(new Map());
    React.useEffect(() => {
        if (!isEditing) {
            attachmentsFeature.clearAttachments?.();
            consoleLogSnapshotsRef.current.clear();
        }
        // Intentionally limited deps to mirror desktop behavior — clearAttachments
        // identity changes are tolerated.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isEditing]);
    React.useEffect(() => {
        if (!consoleLogs || consoleLogs.entries.length === 0) {
            consoleLogSnapshotsRef.current.clear();
        }
    }, [consoleLogs]);
    const handleRequestConsoleLogs = React.useCallback(() => {
        if (!consoleLogs || !editorRef.current || !formatConsoleLogsSnapshot) {
            return;
        }
        const { label, logsText, snapshotId, statusColor } = formatConsoleLogsSnapshot(consoleLogs);
        if (consoleLogSnapshotsRef.current.size >= MAX_CONSOLE_LOG_SNAPSHOTS) {
            const oldestKey = consoleLogSnapshotsRef.current.keys().next().value;
            if (oldestKey) {
                consoleLogSnapshotsRef.current.delete(oldestKey);
            }
        }
        consoleLogSnapshotsRef.current.set(snapshotId, logsText);
        const editor = editorRef.current;
        if (getInlineSpacer) {
            const spacer = getInlineSpacer(editor.getText());
            if (spacer) {
                editor.commands.insertContent(spacer);
            }
        }
        editor.commands.insertContent({
            type: 'mention',
            attrs: {
                id: snapshotId,
                label,
                path: 'log.info',
                statusColor: statusColor ?? consoleLogs.statusColor,
            },
        });
        editor.commands.focus('end');
        setDraftTextState(editor.getText());
        setDraftHTMLState(editor.getHTML());
    }, [consoleLogs, formatConsoleLogsSnapshot, getInlineSpacer]);
    // Sync read-only HTML content into the editor when text/contentAsHTML change
    React.useEffect(() => {
        if (!editorRef.current)
            return;
        if (contentAsHTML) {
            const currentHTML = editorRef.current.getHTML();
            if (currentHTML !== text) {
                queueMicrotask(() => {
                    editorRef.current?.commands.setContent(text, { emitUpdate: false });
                });
            }
        }
    }, [text, contentAsHTML]);
    React.useEffect(() => {
        if (!enableEditing)
            return;
        if (!editorRef.current)
            return;
        if (!isEditing) {
            queueMicrotask(() => {
                editorRef.current?.commands.setContent(text, { emitUpdate: false });
            });
        }
    }, [isEditing, contentAsHTML, text, enableEditing]);
    React.useEffect(() => {
        latestEditingKeyRef.current = editingKey;
    }, [editingKey]);
    React.useEffect(() => {
        if (!enableEditing)
            return;
        if (!isEditing)
            return;
        const editor = editorRef.current;
        requestAnimationFrame(() => {
            editor?.commands.focus('end');
        });
    }, [isEditing, enableEditing]);
    React.useEffect(() => {
        if (!enableEditing)
            return;
        if (!isEditing)
            return;
        const handlePointerDown = (event) => {
            if (!containerRef.current)
                return;
            if (containerRef.current.contains(event.target))
                return;
            const modelSelectorDropdown = document.getElementById('model-selector-dropdown');
            if (modelSelectorDropdown && modelSelectorDropdown.contains(event.target))
                return;
            setIsEditing(false);
        };
        const handleKeyDown = (event) => {
            if (event.key === 'Escape') {
                setIsEditing(false);
                editorRef.current?.commands.blur();
            }
        };
        document.addEventListener('pointerdown', handlePointerDown);
        window.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
            window.removeEventListener('keydown', handleKeyDown);
        };
    }, [isEditing, enableEditing]);
    React.useEffect(() => {
        if (!enableEditing)
            return;
        if (!setEditingState || messageKey == null)
            return;
        const targetIndex = messageIndex ?? null;
        if (isEditing) {
            if (editingKey !== messageKey || editingIndexContext !== targetIndex) {
                setEditingState({ key: messageKey, index: targetIndex });
            }
        }
        else if (editingKey === messageKey &&
            editingIndexContext === targetIndex &&
            (editingKey !== null || editingIndexContext !== null)) {
            setEditingState({ key: null, index: null });
        }
    }, [
        isEditing,
        enableEditing,
        setEditingState,
        messageKey,
        messageIndex,
        editingKey,
        editingIndexContext,
    ]);
    React.useEffect(() => {
        if (!enableEditing)
            return;
        if (!isEditing)
            return;
        if (!editingKey)
            return;
        if (editingKey !== messageKey) {
            setIsEditing(false);
        }
    }, [enableEditing, messageKey, isEditing, editingKey]);
    React.useEffect(() => {
        if (!enableEditing)
            return;
        if (!setEditingState || messageKey == null)
            return;
        const targetIndex = messageIndex ?? null;
        return () => {
            if (latestEditingKeyRef.current === messageKey &&
                editingIndexContext === targetIndex) {
                setEditingState({ key: null, index: null });
            }
        };
    }, [enableEditing, setEditingState, messageKey, editingIndexContext, messageIndex]);
    const handleStartEditing = React.useCallback((event) => {
        if (!enableEditing)
            return;
        const target = event?.target;
        if (event && target && target.closest('[data-prevent-edit="true"]')) {
            return;
        }
        if (!isEditing) {
            const editor = editorRef.current;
            if (editor) {
                setDraftTextState(editor.getText());
                setDraftHTMLState(editor.getHTML());
            }
            else {
                setDraftTextState(text);
                setDraftHTMLState(contentAsHTML ? text : text);
            }
            setExistingAttachmentsState(mapExistingAttachments(attachmentList));
            setRemovedExistingAttachmentIds(new Set());
        }
        setIsEditing(true);
    }, [enableEditing, isEditing, text, attachmentList, contentAsHTML]);
    const handleRemoveExistingAttachment = React.useCallback((id) => {
        setRemovedExistingAttachmentIds((prev) => {
            const next = new Set(prev);
            next.add(id);
            return next;
        });
    }, []);
    const requestedEdit = editingContext?.requestedEdit;
    const acknowledgeEditRequest = editingContext?.acknowledgeEditRequest;
    const consumedEditRequest = React.useRef(undefined);
    React.useEffect(() => {
        if (!requestedEdit || requestedEdit.key !== messageKey || consumedEditRequest.current === requestedEdit.nonce)
            return;
        consumedEditRequest.current = requestedEdit.nonce;
        handleStartEditing();
        acknowledgeEditRequest?.(requestedEdit.nonce);
    }, [requestedEdit, messageKey, handleStartEditing, acknowledgeEditRequest]);
    const activeExistingAttachments = React.useMemo(() => existingAttachmentsState.filter((attachment) => !removedExistingAttachmentIds.has(attachment.id)), [existingAttachmentsState, removedExistingAttachmentIds]);
    const hasAttachmentContext = activeExistingAttachments.length > 0 || attachmentsFeature.readyAttachments.length > 0;
    const hasAnyAttachments = activeExistingAttachments.length > 0 || attachmentsFeature.attachments.length > 0;
    const trimmedDraft = draftText.trim();
    const canSubmitContent = trimmedDraft.length > 0 || hasAttachmentContext || Boolean(quoteAttachments?.length);
    const sendDisabled = !isEditing ||
        !onResubmitMessage ||
        historyIndex == null ||
        attachmentsFeature.hasPendingAttachments ||
        isSubmitting ||
        !canSubmitContent;
    const isActiveTurnInFlight = React.useMemo(() => {
        if (!sessionLifecycle)
            return false;
        if (sessionLifecycle.activeTurnIndex !== turnIndex)
            return false;
        return ACTIVE_RESUBMIT_REVERT_PHASES.has(sessionLifecycle.phase);
    }, [sessionLifecycle, turnIndex]);
    const isMentionSuggestionActive = React.useCallback(() => {
        const editor = editorRef.current;
        if (!editor) {
            return false;
        }
        const { state } = editor;
        for (const plugin of state.plugins) {
            const pluginState = plugin.getState(state);
            if (pluginState &&
                typeof pluginState === 'object' &&
                'active' in pluginState &&
                pluginState.active === true) {
                return true;
            }
        }
        return false;
    }, []);
    const handleResubmitSkipChange = React.useCallback((value) => {
        setResubmitSkipConfirmation(value);
        setResubmitSkipPreference(value);
    }, []);
    const submitWithAction = React.useCallback(async (action, payloadOverride) => {
        if (!onResubmitMessage) {
            log.warn('[UserMessage] onResubmitMessage is not defined');
            return;
        }
        const payload = payloadOverride ?? pendingResubmitPayload;
        if (!payload) {
            log.warn('[UserMessage] No payload available for resubmit');
            return;
        }
        if (isSubmitting)
            return;
        setIsSubmitting(true);
        setPendingResubmitPayload(payload);
        setOptimisticResubmitPending(true);
        setIsEditing(false);
        setShowResubmitDialog(false);
        try {
            if (resubmitSkipConfirmation) {
                setResubmitDefaultAction(action);
                setResubmitDefaultActionState(action);
            }
            await onResubmitMessage({ ...payload, action });
            consoleLogSnapshotsRef.current.clear();
            setOptimisticResubmitPending(false);
            setShowResubmitDialog(false);
            setPendingResubmitPayload(null);
            setHasAlreadyReverted(false);
            setIsEditing(false);
            attachmentsFeature.clearAttachments?.();
        }
        catch (error) {
            setOptimisticResubmitPending(false);
            setIsEditing(true);
            setShowResubmitDialog(false);
            log.error('[UserMessage] Resubmit transaction failed', error);
        }
        finally {
            setIsSubmitting(false);
        }
    }, [
        onResubmitMessage,
        pendingResubmitPayload,
        isSubmitting,
        resubmitSkipConfirmation,
        attachmentsFeature,
    ]);
    const handleSubmitAttempt = React.useCallback(() => {
        if (!isEditing ||
            isSubmitting ||
            attachmentsFeature.hasPendingAttachments ||
            !onResubmitMessage ||
            historyIndex == null ||
            !canSubmitContent) {
            return;
        }
        const editor = editorRef.current;
        let mentionContexts = [];
        let messageHTML = draftHTML;
        let messageText = draftText;
        if (editor) {
            const currentDraft = readResubmitDraft(editor, { text: draftText, html: draftHTML });
            messageText = currentDraft.text;
            messageHTML = currentDraft.html;
            setDraftTextState(messageText);
            setDraftHTMLState(messageHTML);
            try {
                const doc = editor.getJSON();
                mentionContexts = extractMentionContexts(doc);
            }
            catch (error) {
                log.error('[UserMessage] Failed to extract mention contexts for resubmit', error);
            }
        }
        const trimmedMessageText = messageText.trim();
        const consoleLogMentions = [];
        const fileMentions = [];
        for (const mention of mentionContexts) {
            if (mention.path === 'log.info') {
                consoleLogMentions.push(mention);
            }
            else {
                fileMentions.push(mention);
            }
        }
        const consoleLogSections = [];
        const missingSnapshots = [];
        for (const mention of consoleLogMentions) {
            const snapshotId = mention.id || mention.label || 'unknown';
            const logsText = consoleLogSnapshotsRef.current.get(snapshotId);
            if (logsText) {
                consoleLogSections.push(`Console:\n\`\`\`\n${logsText}\n\`\`\``);
            }
            else {
                missingSnapshots.push(snapshotId);
            }
        }
        if (missingSnapshots.length > 0) {
            log.warn('[UserMessage] Missing console log snapshots for resubmit', missingSnapshots);
        }
        const materializeAttachment = async (attachment, fallback) => {
            if (!attachmentsFeature.materializeAttachment)
                return fallback;
            try {
                return await attachmentsFeature.materializeAttachment(attachment) ?? fallback;
            }
            catch (error) {
                log.error('[UserMessage] Failed to materialize image attachment for resubmit', error);
                return fallback;
            }
        };
        void (async () => {
            const existingAttachmentMetadata = await Promise.all(activeExistingAttachments.map((attachment) => materializeAttachment(attachment, fallbackExistingAttachmentMetadata(attachment))));
            const newAttachmentMetadata = await Promise.all(attachmentsFeature.readyAttachments.map((attachment) => materializeAttachment(attachment, fallbackNewAttachmentMetadata(attachment))));
            const attachmentMetadata = [
                ...existingAttachmentMetadata,
                ...newAttachmentMetadata,
            ];
            const attachmentNote = attachmentMetadata.length
                ? [
                    `Attached file${attachmentMetadata.length > 1 ? 's' : ''}:`,
                    ...attachmentMetadata.map((attachment, index) => `${index + 1}. ${attachment.absolutePath ?? attachment.originalName}`),
                ].join('\n')
                : '';
            const segments = [];
            if (trimmedMessageText.length > 0)
                segments.push(trimmedMessageText);
            if (consoleLogSections.length > 0)
                segments.push(...consoleLogSections);
            if (attachmentNote)
                segments.push(attachmentNote);
            const combinedMessage = segments.join('\n\n');
            if (!combinedMessage && !quoteAttachments?.length)
                return;
            const metadataPayload = {};
            if (messageHTML)
                metadataPayload.htmlContent = messageHTML;
            if (attachmentMetadata.length) {
                metadataPayload.attachments = attachmentMetadata;
                metadataPayload.imageAttachments = attachmentMetadata.filter((attachment) => attachment.attachmentKind === 'image' || attachment.mimeType?.startsWith('image/'));
            }
            if (pageReferences && pageReferences.length > 0) {
                metadataPayload.pageReferences = pageReferences;
            }
            if (quoteAttachments?.length) {
                metadataPayload.quoteAttachments = [...quoteAttachments];
            }
            metadataPayload.provider = provider;
            metadataPayload.model = model;
            const body = {
                model,
                provider,
            };
            const allMentionContexts = pageReferences && pageReferences.length > 0
                ? [
                    ...fileMentions,
                    ...pageReferences.map((reference) => ({
                        path: reference.path,
                        label: reference.label,
                        id: reference.id,
                        ...(reference.kind ? { kind: reference.kind } : {}),
                        ...(reference.tabId ? { tabId: reference.tabId } : {}),
                        ...(reference.url ? { url: reference.url } : {}),
                        ...(reference.favicon ? { favicon: reference.favicon } : {}),
                    })),
                ]
                : fileMentions;
            if (allMentionContexts.length)
                body.mentionContexts = allMentionContexts;
            if (attachmentMetadata.length) {
                body.attachments = attachmentMetadata;
                body.imageAttachments = attachmentMetadata.filter((attachment) => attachment.attachmentKind === 'image' || attachment.mimeType?.startsWith('image/'));
            }
            if (quoteAttachments?.length) {
                body.quoteAttachments = [...quoteAttachments];
            }
            const basePayload = {
                messageIndex: historyIndex,
                combinedMessage,
                ...(Object.keys(metadataPayload).length ? { metadata: metadataPayload } : {}),
                body,
            };
            setPendingResubmitPayload(basePayload);
            const automaticAction = getAutomaticResubmitAction({
                hasAlreadyReverted,
                skipConfirmation: resubmitSkipConfirmation,
                defaultAction: resubmitDefaultAction,
                isActiveTurnInFlight,
            });
            const fallbackAction = resubmitDefaultAction === 'cancel'
                ? 'continueAndRevert'
                : resubmitDefaultAction;
            void submitWithAction(automaticAction ?? fallbackAction, basePayload);
        })();
    }, [
        isEditing,
        isSubmitting,
        attachmentsFeature.hasPendingAttachments,
        attachmentsFeature.readyAttachments,
        onResubmitMessage,
        historyIndex,
        canSubmitContent,
        draftHTML,
        draftText,
        trimmedDraft,
        hasAlreadyReverted,
        resubmitSkipConfirmation,
        resubmitDefaultAction,
        isActiveTurnInFlight,
        submitWithAction,
        activeExistingAttachments,
        attachmentsFeature.materializeAttachment,
        quoteAttachments,
        provider,
        model,
        pageReferences,
        extractMentionContexts,
    ]);
    const handleResubmitDialogAction = React.useCallback((action) => {
        if (action === 'cancel') {
            setShowResubmitDialog(false);
            setPendingResubmitPayload(null);
            return;
        }
        void submitWithAction(action);
    }, [submitWithAction]);
    const handleEditorKeyDown = React.useCallback((event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
            return false;
        }
        if (sendDisabled || isMentionSuggestionActive()) {
            return false;
        }
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
        handleSubmitAttempt();
        return true;
    }, [sendDisabled, isMentionSuggestionActive, handleSubmitAttempt]);
    const shouldShowToolbar = showToolbar || isEditing;
    const setModel = React.useCallback((next) => {
        setModelState(next);
    }, []);
    return {
        containerRef,
        editorRef,
        providerOptions,
        providerConnectionStatus,
        refreshConnectionStatus,
        modelOptions,
        provider,
        setProvider,
        model,
        setModel,
        isEditing,
        handleStartEditing,
        draftText,
        setDraftText: setDraftTextState,
        draftHTML,
        setDraftHTML: setDraftHTMLState,
        activeExistingAttachments,
        handleRemoveExistingAttachment,
        newAttachments: attachmentsFeature.attachments,
        handleRemoveAttachment: attachmentsFeature.handleRemoveAttachment,
        hasAnyAttachments,
        isDragOver: attachmentsFeature.isDragOver,
        handleDragEnter: attachmentsFeature.handleDragEnter,
        handleDragOver: attachmentsFeature.handleDragOver,
        handleDragLeave: attachmentsFeature.handleDragLeave,
        handleDrop: attachmentsFeature.handleDrop,
        sendDisabled,
        handleSubmitAttempt,
        showResubmitDialog,
        handleResubmitDialogAction,
        resubmitSkipConfirmation,
        handleResubmitSkipChange,
        handleRequestConsoleLogs,
        handleEditorKeyDown,
        shouldShowToolbar,
        shortProviderText,
    };
};
