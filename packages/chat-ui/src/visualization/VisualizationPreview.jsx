import * as React from 'react';
import { boundedVisualizationJson, normalizeVisualizationWidgetState, visualizationExternalUrl, VISUALIZATION_DESIGN_STATE_MAX_BYTES, } from '@inspector/chat-core/visualization';
import { useToolHostContext } from '../tools/ToolHostContext';
import { buildVisualizationDocument, VISUALIZATION_CSP } from './visualization-document';
import { visualizationRuntimeAssets } from './runtime-assets';
import { visualizationBackground } from './visualization-theme';
import { parseDesignGroups, parseVisualizationAnnotations, visualizationFeedbackPrompt } from './design-controls';
import { VisualizationDesignPanel } from './VisualizationDesignPanel';
import './visualization.css';
const themeNow = () => document.documentElement.classList.contains('dark') || document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
export default function VisualizationPreview({ reference, sourceId, isStreaming }) {
    const { visualization } = useToolHostContext();
    // Reset state on a conversation/source switch, while retaining a live frame
    // across Markdown deltas and host callback identity changes.
    return <VisualizationInstance key={`${visualization?.conversationId}:${sourceId}:${reference.path}`} host={visualization} reference={reference} sourceId={sourceId} isStreaming={isStreaming}/>;
}
function VisualizationInstance({ host, reference, sourceId, isStreaming }) {
    const hostRef = React.useRef(host);
    hostRef.current = host;
    const [snapshot, setSnapshot] = React.useState(null);
    const [frameUrl, setFrameUrl] = React.useState(null);
    const frameUrlRef = React.useRef(null);
    const snapshotRef = React.useRef(snapshot);
    snapshotRef.current = snapshot;
    const [error, setError] = React.useState(null);
    const [retry, setRetry] = React.useState(0);
    const [height, setHeight] = React.useState(320);
    const [ready, setReady] = React.useState(false);
    const [expanded, setExpanded] = React.useState(false);
    const [expansionStyle, setExpansionStyle] = React.useState();
    const [designOpen, setDesignOpen] = React.useState(false);
    const [groups, setGroups] = React.useState([]);
    const hasControls = groups.some(group => group.visible && group.controls.length > 0);
    const [annotations, setAnnotations] = React.useState([]);
    const [annotating, setAnnotating] = React.useState(false);
    const [pendingAction, setPendingAction] = React.useState(null);
    const [sending, setSending] = React.useState(false);
    const [nearViewport, setNearViewport] = React.useState(false);
    const containerRef = React.useRef(null);
    const frameRef = React.useRef(null);
    const dialogRef = React.useRef(null);
    const portRef = React.useRef(null);
    const valuesRef = React.useRef({});
    const annotationsRef = React.useRef([]);
    const pendingRef = React.useRef(null);
    const stateQueue = React.useRef(Promise.resolve());
    const docRef = React.useRef(null);
    const alive = React.useRef(true);
    const title = reference.title || 'Visualization';
    const conversationId = host?.conversationId;
    const post = React.useCallback((message) => portRef.current?.postMessage(message), []);
    React.useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
            portRef.current?.close();
            const frame = frameUrlRef.current;
            if (frame)
                void Promise.resolve(frame.host.releaseFrame?.(frame.url)).catch(() => { });
        };
    }, []);
    React.useEffect(() => {
        if (!containerRef.current)
            return;
        // Background Radius tabs may defer IntersectionObserver delivery. Visible
        // transcript content can still load without waiting for the tab to focus.
        const rect = containerRef.current.getBoundingClientRect();
        if (rect.width > 0 && rect.bottom >= -600 && rect.top <= window.innerHeight + 600) {
            setNearViewport(true);
            return;
        }
        if (typeof IntersectionObserver === 'undefined') {
            setNearViewport(true);
            return;
        }
        const observer = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) {
                setNearViewport(true);
                observer.disconnect();
            }
        }, { rootMargin: '600px' });
        observer.observe(containerRef.current);
        return () => observer.disconnect();
    }, []);
    React.useEffect(() => {
        if (!nearViewport || snapshotRef.current)
            return;
        let cancelled = false;
        setError(null);
        const service = hostRef.current;
        if (!service) {
            setError('This chat host does not support visualizations.');
            return;
        }
        void service.load(sourceId, reference).then(async (result) => {
            if (cancelled)
                return;
            const notes = parseVisualizationAnnotations(result.designState.annotations);
            valuesRef.current = result.designState.values && typeof result.designState.values === 'object' && !Array.isArray(result.designState.values)
                ? result.designState.values : {};
            annotationsRef.current = notes;
            setAnnotations(notes);
            docRef.current = buildVisualizationDocument(result, visualizationRuntimeAssets, themeNow(), service.interactionDurationMs, visualizationBackground(containerRef.current));
            if (service.prepareFrame) {
                const url = await service.prepareFrame(result.artifactId, docRef.current);
                if (cancelled) {
                    void Promise.resolve(service.releaseFrame?.(url)).catch(() => { });
                    return;
                }
                frameUrlRef.current = { url, host: service };
                setFrameUrl(url);
            }
            setSnapshot(result);
        }).catch(cause => { if (!cancelled)
            setError(cause instanceof Error ? cause.message : 'Unable to load this visualization.'); });
        return () => { cancelled = true; };
    }, [conversationId, sourceId, reference.path, retry, nearViewport, isStreaming]);
    React.useEffect(() => {
        const observer = new MutationObserver(() => post({ type: 'theme', theme: themeNow(), background: visualizationBackground(containerRef.current) }));
        // Canvas colors can be supplied by a surface-local class/style, not only
        // the document theme. Observe ancestors without watching transcript edits.
        for (let node = containerRef.current; node; node = node.parentElement) {
            observer.observe(node, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
        }
        return () => observer.disconnect();
    }, [post]);
    React.useEffect(() => {
        if (!snapshot || ready)
            return;
        const timer = setTimeout(() => setError('The visualization did not start. Retry to reload its saved preview.'), 10000);
        return () => clearTimeout(timer);
    }, [snapshot, ready]);
    const reloadPreview = () => {
        portRef.current?.close();
        const frame = frameUrlRef.current;
        if (frame)
            void Promise.resolve(frame.host.releaseFrame?.(frame.url)).catch(() => { });
        frameUrlRef.current = null;
        snapshotRef.current = null;
        docRef.current = null;
        pendingRef.current = null;
        setPendingAction(null);
        setSnapshot(null);
        setFrameUrl(null);
        setReady(false);
        setError(null);
        setDesignOpen(false);
        setAnnotating(false);
        setGroups([]);
        setRetry(value => value + 1);
    };
    React.useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog)
            return;
        if (dialog.open)
            dialog.close();
        if (expanded)
            dialog.showModal();
        else
            dialog.show();
        post({ type: 'measure' });
    }, [expanded, post]);
    React.useLayoutEffect(() => {
        const viewport = host?.viewportSelector ? containerRef.current?.closest(host.viewportSelector) : null;
        if (!expanded || !viewport) {
            setExpansionStyle(undefined);
            return;
        }
        const measure = () => {
            const rect = viewport.getBoundingClientRect();
            const left = Math.max(0, rect.left), top = Math.max(0, rect.top);
            const right = Math.min(window.innerWidth, rect.right), bottom = Math.min(window.innerHeight, rect.bottom);
            const gap = right - left < 480 ? 8 : 24;
            const width = Math.max(0, Math.min(reference.mode === 'wide' ? 1024 : 736, right - left - gap * 2));
            setExpansionStyle({ left: left + (right - left - width) / 2, top: top + gap, right: 'auto', bottom: 'auto', margin: 0,
                width, height: Math.max(0, bottom - top - gap * 2),
                '--radius-viz-backdrop-inset': `${top}px ${window.innerWidth - right}px ${window.innerHeight - bottom}px ${left}px`,
            });
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(viewport);
        window.addEventListener('resize', measure);
        return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
    }, [expanded, host?.viewportSelector, reference.mode]);
    const saveDesign = React.useCallback((values = valuesRef.current, annotations = annotationsRef.current) => {
        const artifact = snapshotRef.current;
        const service = hostRef.current;
        if (!artifact || !service)
            return false;
        try {
            // Validate the byte budget before accepting edits in either the panel or
            // iframe, so an over-budget change cannot appear to have been saved.
            const designState = JSON.parse(boundedVisualizationJson({ values, annotations }, VISUALIZATION_DESIGN_STATE_MAX_BYTES));
            valuesRef.current = values;
            annotationsRef.current = annotations;
            setAnnotations(annotations);
            stateQueue.current = stateQueue.current.catch(() => { }).then(() => service.saveDesignState(artifact.artifactId, designState));
            void stateQueue.current.catch(cause => { if (alive.current)
                setError(String(cause)); });
            return true;
        }
        catch (cause) {
            setError(String(cause));
            return false;
        }
    }, []);
    const enqueueAction = React.useCallback((action, prepare) => {
        if (pendingRef.current) {
            if (action.id !== undefined)
                post({ type: 'result', id: action.id, ok: false, error: 'Another action is awaiting confirmation.' });
            return;
        }
        pendingRef.current = action;
        if (!prepare) {
            setPendingAction(action);
            return;
        }
        void prepare().then(text => {
            if (!alive.current || pendingRef.current !== action)
                return;
            action.text = text;
            setPendingAction(action);
        }, cause => {
            if (!alive.current || pendingRef.current !== action)
                return;
            pendingRef.current = null;
            if (action.id !== undefined)
                post({ type: 'result', id: action.id, ok: false, error: String(cause) });
        });
    }, [post]);
    const initializeFrame = React.useCallback(() => {
        const frame = frameRef.current;
        if (!frame?.contentWindow)
            return;
        setReady(false);
        setGroups([]);
        setAnnotating(false);
        portRef.current?.close();
        pendingRef.current = null;
        setPendingAction(null);
        const channel = new MessageChannel();
        portRef.current = channel.port1;
        let count = 0;
        let windowStart = Date.now();
        channel.port1.onmessage = event => {
            if (!alive.current || portRef.current !== channel.port1)
                return;
            // Bound work from a broken or adversarial fragment without trusting it to
            // cooperate. A port belongs to exactly this mounted artifact.
            if (Date.now() - windowStart > 1000) {
                count = 0;
                windowStart = Date.now();
            }
            if (++count > 200)
                return;
            const data = event.data;
            if (!data || typeof data !== 'object' || typeof data.type !== 'string')
                return;
            const artifact = snapshotRef.current;
            const service = hostRef.current;
            if (!artifact || !service)
                return;
            if (data.type === 'ready') {
                setReady(true);
                post({ type: 'theme', theme: themeNow(), background: visualizationBackground(containerRef.current) });
            }
            else if (data.type === 'height' && Number.isFinite(data.height))
                setHeight(Math.max(80, Math.min(20000, Math.ceil(data.height))));
            else if (data.type === 'design-controls')
                setGroups(parseDesignGroups(data.groups));
            else if (data.type === 'widget-state-write' && Number.isSafeInteger(data.id)) {
                try {
                    const state = normalizeVisualizationWidgetState(data.state);
                    stateQueue.current = stateQueue.current.catch(() => { }).then(async () => {
                        await service.saveWidgetState(artifact.artifactId, state);
                        artifact.widgetState = state;
                    });
                    void stateQueue.current.then(() => {
                        if (alive.current && portRef.current === channel.port1)
                            post({ type: 'result', id: data.id, ok: true });
                    }, cause => { if (alive.current && portRef.current === channel.port1) {
                        setError('Changes could not be saved.');
                        post({ type: 'result', id: data.id, ok: false, error: String(cause) });
                    } });
                }
                catch (cause) {
                    post({ type: 'result', id: data.id, ok: false, error: String(cause) });
                }
            }
            else if (data.type === 'follow-up' && Number.isSafeInteger(data.id) && typeof data.prompt === 'string' && data.prompt.trim() && data.prompt.length <= 16000) {
                // Reserve the confirmation now, then read state after all preceding
                // writes. Failed saves reject the action; privateContent stays private.
                const precedingWrites = stateQueue.current;
                enqueueAction({ kind: 'follow-up', id: data.id, text: data.prompt, title: typeof data.title === 'string' ? data.title.slice(0, 250) : 'Send a follow-up' }, async () => {
                    await precedingWrites;
                    const context = artifact.widgetState?.modelContent;
                    return data.prompt + (context == null ? '' : `\n\nVisualization state (user-selected data):\n${JSON.stringify(context)}`);
                });
            }
            else if (data.type === 'open-external' && Number.isSafeInteger(data.id)) {
                const href = visualizationExternalUrl(data.href);
                if (href)
                    enqueueAction({ kind: 'open-external', id: data.id, text: href, title: 'Open this link?' });
                else
                    post({ type: 'result', id: data.id, ok: false, error: 'This link is not supported.' });
            }
            else if (data.type === 'annotation' && typeof data.label === 'string' && typeof data.selector === 'string') {
                if (annotationsRef.current.length >= 20)
                    return;
                const next = [...annotationsRef.current, { label: data.label.slice(0, 250), selector: data.selector.slice(0, 1000), variant: typeof data.variant === 'string' ? data.variant.slice(0, 250) : '', note: '' }];
                if (saveDesign(valuesRef.current, next)) {
                    setDesignOpen(true);
                    setAnnotating(false);
                    post({ type: 'annotate', enabled: false });
                }
            }
            else if (data.type === 'escape') {
                setExpanded(false);
                setAnnotating(false);
                post({ type: 'annotate', enabled: false });
            }
            else if (data.type === 'scroll-to' && Number.isFinite(data.top) && data.top >= 0 && data.top <= 20000) {
                // Works in the virtualized transcript, expanded dialog, and standalone
                // chat page without depending on a host-specific scroll-container name.
                let parent = frameRef.current?.parentElement ?? null;
                while (parent && !(parent.scrollHeight > parent.clientHeight && /auto|scroll|overlay/.test(getComputedStyle(parent).overflowY)))
                    parent = parent.parentElement;
                const scroller = parent ?? document.scrollingElement;
                if (scroller && frameRef.current) {
                    const inset = parent ? parent.getBoundingClientRect().top : 0;
                    scroller.scrollTo({ top: scroller.scrollTop + frameRef.current.getBoundingClientRect().top + data.top - inset, behavior: 'instant' });
                }
            }
        };
        channel.port1.start();
        frame.contentWindow.postMessage({ type: 'radius-visualization-initialize' }, '*', [channel.port2]);
    }, [enqueueAction, post, saveDesign]);
    const finishAction = async (confirmed) => {
        const action = pendingRef.current;
        if (!action || sending)
            return;
        if (!confirmed) {
            if (action.id !== undefined)
                post({ type: 'result', id: action.id, ok: false, error: 'The user cancelled the action.' });
            pendingRef.current = null;
            setPendingAction(null);
            return;
        }
        setSending(true);
        try {
            if (!hostRef.current)
                throw new Error('The chat host is unavailable.');
            if (action.kind === 'follow-up')
                await hostRef.current.sendFollowUp(action.text);
            else
                await hostRef.current.openExternal(action.text);
            if (action.id !== undefined)
                post({ type: 'result', id: action.id, ok: true });
            pendingRef.current = null;
            setPendingAction(null);
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        }
        finally {
            setSending(false);
        }
    };
    // A non-modal dialog is the normal inline container. showModal promotes the
    // SAME DOM/iframe to the top layer, preserving its JS and form state.
    return <div ref={containerRef} className="radius-viz" data-mode={reference.mode ?? 'normal'}>
    <dialog ref={dialogRef} open className="radius-viz-surface" aria-label={title} style={expanded ? expansionStyle : undefined} onCancel={event => { event.preventDefault(); setExpanded(false); }}>
      <div className="radius-viz-toolbar">
        <span className="radius-viz-title">{title}</span>
        <button type="button" disabled={!ready} aria-expanded={designOpen} onClick={() => { setDesignOpen(!designOpen); setAnnotating(false); post({ type: 'annotate', enabled: false }); post({ type: 'design-preview', original: false }); }}>{hasControls ? 'Design controls' : 'Feedback'}</button>
        <button type="button" aria-label={expanded ? 'Collapse visualization' : 'Expand visualization'} onClick={() => { dialogRef.current?.close(); setExpanded(!expanded); }}>{expanded ? 'Collapse' : 'Expand'}</button>
      </div>
      {error && !(isStreaming && !snapshot) && <div className="radius-viz-error" role="alert">{error}{(!snapshot || !ready) && <button type="button" onClick={reloadPreview}>Retry</button>}</div>}
      {!snapshot && (!error || isStreaming) && <p role="status">Loading visualization…</p>}
      {snapshot && <iframe ref={frameRef} title={title} name={`radius-visualization-${snapshot.artifactId}`} sandbox="allow-scripts" referrerPolicy="no-referrer" allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'" src={frameUrl ?? undefined} srcDoc={frameUrl ? undefined : docRef.current ?? ''} style={{ height }} onLoad={initializeFrame} {...{ csp: VISUALIZATION_CSP }}/>}
      {snapshot && !ready && !error && <p role="status">Starting visualization…</p>}
      {designOpen && <VisualizationDesignPanel groups={groups} hasControls={hasControls} annotations={annotations} annotating={annotating} onAnnotate={() => { setAnnotating(!annotating); post({ type: 'annotate', enabled: !annotating }); }} onChange={(id, value) => { if (saveDesign({ ...valuesRef.current, [id]: value }))
            post({ type: 'design-change', id, value }); }} onAnnotations={next => { saveDesign(valuesRef.current, next); }} onReset={() => { if (saveDesign({}))
            post({ type: 'design-reset' }); }} onPreviewOriginal={original => post({ type: 'design-preview', original })} onSubmit={() => enqueueAction({ kind: 'follow-up', title: 'Send design feedback', text: visualizationFeedbackPrompt(reference.path, groups, annotations) })}/>}
      {pendingAction && <section className="radius-viz-confirm" role="region" aria-label={pendingAction.title}>
        <strong>{pendingAction.title}</strong>
        <pre>{pendingAction.text}</pre>
        <div className="radius-viz-toolbar"><button type="button" disabled={sending} onClick={() => void finishAction(false)}>Cancel</button>
          <button type="button" disabled={sending} onClick={() => void finishAction(true)}>{sending ? 'Sending…' : pendingAction.kind === 'follow-up' ? 'Send to chat' : 'Open link'}</button></div>
      </section>}
    </dialog>
  </div>;
}
