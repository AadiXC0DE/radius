import * as React from 'react';
import { animate, useReducedMotion } from 'framer-motion';
import { TranscriptLayoutAnimationContext } from '../contexts/TranscriptLayoutAnimationContext';
const DISCLOSURE_TRANSITION = { duration: 0.3, ease: [0.19, 1, 0.22, 1] };
/** Mount at zero height, measure the natural inner content, then reveal it.
 * The transcript follows each height write in the same animation callback.
 */
export function MeasuredDisclosure({ open, children }) {
    const [retained, setRetained] = React.useState(open);
    const [initiallyOpen] = React.useState(open);
    const wrapperRef = React.useRef(null);
    const contentRef = React.useRef(null);
    const beginLayoutAnimation = React.useContext(TranscriptLayoutAnimationContext);
    const reducedMotion = useReducedMotion();
    const present = open || retained;
    React.useLayoutEffect(() => {
        if (open)
            setRetained(true);
    }, [open]);
    React.useLayoutEffect(() => {
        const wrapper = wrapperRef.current;
        const content = contentRef.current;
        if (!present || !wrapper || !content)
            return;
        let controls;
        let layoutAnimation;
        let targetHeight = -1;
        let disposed = false;
        let resizeFrame;
        const finish = () => {
            layoutAnimation?.finish();
            layoutAnimation = undefined;
        };
        const measure = () => {
            // Observe the natural content, not the animated wrapper. Streaming updates
            // can retarget the animation without measuring our own intermediate height.
            const nextHeight = open ? content.getBoundingClientRect().height : 0;
            if (nextHeight === targetHeight)
                return;
            targetHeight = nextHeight;
            controls?.stop();
            const fromHeight = Number.parseFloat(wrapper.style.height) || wrapper.getBoundingClientRect().height;
            const fromOpacity = Number.parseFloat(wrapper.style.opacity) || 0;
            const toOpacity = open ? 1 : 0;
            const write = (progress) => {
                wrapper.style.height = `${fromHeight + (nextHeight - fromHeight) * progress}px`;
                wrapper.style.opacity = `${fromOpacity + (toOpacity - fromOpacity) * progress}`;
                layoutAnimation?.update();
            };
            const complete = () => {
                if (disposed)
                    return;
                finish();
                if (!open)
                    setRetained(false);
            };
            layoutAnimation ??= beginLayoutAnimation?.();
            if (reducedMotion || (fromHeight === nextHeight && fromOpacity === toOpacity)) {
                write(1);
                complete();
            }
            else {
                controls = animate(0, 1, {
                    ...DISCLOSURE_TRANSITION,
                    onUpdate: write,
                    onComplete: complete,
                });
            }
        };
        measure();
        // Starting/retargeting Motion from a ResizeObserver delivery can write a
        // height in that same delivery and trigger an observer-loop warning.
        const observer = open && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
            resizeFrame ??= requestAnimationFrame(() => {
                resizeFrame = undefined;
                measure();
            });
        }) : null;
        observer?.observe(content);
        return () => {
            disposed = true;
            observer?.disconnect();
            if (resizeFrame !== undefined)
                cancelAnimationFrame(resizeFrame);
            controls?.stop();
            finish();
        };
    }, [beginLayoutAnimation, open, present, reducedMotion]);
    if (!present)
        return null;
    return (<div ref={wrapperRef} data-streaming-style-part="measured-disclosure" aria-hidden={!open} inert={!open} style={{ height: initiallyOpen ? 'auto' : 0, opacity: initiallyOpen ? 1 : 0, overflow: 'hidden' }}>
      <div ref={contentRef} style={{ display: 'flow-root' }}>{children}</div>
    </div>);
}
