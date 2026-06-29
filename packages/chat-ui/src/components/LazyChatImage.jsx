import * as React from 'react';
export const LazyChatImage = ({ src, alt, className, onClick, rootMarginPx = 800, fallbackHeightPx = 256, }) => {
    const wrapperRef = React.useRef(null);
    const [isNear, setIsNear] = React.useState(false);
    const [measured, setMeasured] = React.useState(null);
    React.useEffect(() => {
        const element = wrapperRef.current;
        if (!element)
            return undefined;
        if (typeof IntersectionObserver === 'undefined') {
            setIsNear(true);
            return undefined;
        }
        const observer = new IntersectionObserver((entries) => {
            for (const entry of entries)
                setIsNear(entry.isIntersecting);
        }, { rootMargin: `${rootMarginPx}px 0px ${rootMarginPx}px 0px` });
        observer.observe(element);
        return () => observer.disconnect();
    }, [rootMarginPx]);
    const handleLoad = React.useCallback((event) => {
        const image = event.currentTarget;
        const width = image.clientWidth || image.naturalWidth;
        const height = image.clientHeight || image.naturalHeight;
        if (height <= 0)
            return;
        setMeasured((prev) => prev && prev.height === height && prev.width === width ? prev : { width, height });
    }, []);
    // Reserve the space the image occupied so the layout (and the scroll anchor)
    // stays stable when the bitmap is unmounted off-screen.
    const reservedHeight = measured?.height ?? fallbackHeightPx;
    const reservedStyle = {
        height: reservedHeight,
        ...(measured ? { width: measured.width } : {}),
    };
    return (<div ref={wrapperRef} style={!isNear ? { minHeight: reservedHeight } : undefined}>
      {isNear ? (<img src={src} alt={alt} className={className} decoding="async" loading="lazy" onClick={onClick} onLoad={handleLoad}/>) : (<div aria-hidden="true" className={className} style={{
                ...reservedStyle,
                // Faint frame so an off-screen-unmounted screenshot still reads as
                // "an image goes here" rather than a layout gap.
                background: 'var(--chat-canvas, rgba(127,127,127,0.06))',
            }}/>)}
    </div>);
};
