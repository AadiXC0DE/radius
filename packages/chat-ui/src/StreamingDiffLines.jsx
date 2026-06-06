import * as React from 'react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus, vs } from 'react-syntax-highlighter/dist/cjs/styles/prism';
import { createTransparentTheme, normalizeLanguage } from './helpers/diffUtils';
const vsDarkTransparent = createTransparentTheme(vscDarkPlus);
const vsLightTransparent = createTransparentTheme(vs);
const monoFont = 'SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';
const codeStyles = {
    fontFamily: monoFont,
    fontSize: '0.75rem',
    lineHeight: 1.5,
};
function useIsDarkMode() {
    const [isDarkMode, setIsDarkMode] = React.useState(() => {
        if (typeof document === 'undefined')
            return false;
        return document.documentElement.classList.contains('dark');
    });
    React.useEffect(() => {
        if (typeof document === 'undefined')
            return;
        const root = document.documentElement;
        const update = () => setIsDarkMode(root.classList.contains('dark'));
        update();
        if (typeof MutationObserver === 'undefined')
            return;
        const observer = new MutationObserver(() => update());
        observer.observe(root, { attributes: true, attributeFilter: ['class', 'data-theme'] });
        return () => observer.disconnect();
    }, []);
    return isDarkMode;
}
function rowColorsFor(type, isDarkMode) {
    if (type === 'added') {
        return {
            borderColor: isDarkMode ? '#2F6B47' : '#78B8A2',
            bgClass: isDarkMode ? 'bg-green-900/40' : 'bg-green-100/50',
            textOpacity: 1,
            caretColor: isDarkMode ? '#a3e635' : '#16a34a',
        };
    }
    if (type === 'removed') {
        return {
            borderColor: isDarkMode ? '#A14A59' : '#E17F98',
            bgClass: isDarkMode ? 'bg-red-900/30' : 'bg-red-100/50',
            textOpacity: 0.7,
            caretColor: isDarkMode ? '#fb7185' : '#dc2626',
        };
    }
    return {
        borderColor: 'transparent',
        bgClass: 'bg-white dark:bg-neutral-900',
        textOpacity: 1,
        caretColor: isDarkMode ? '#a3e635' : '#16a34a',
    };
}
/**
 * Cursor-style streaming diff. When `lines` is provided, renders each entry as
 * a real git-style diff row (red removed / green added / neutral context),
 * matching the look of EditToolView's completed-state diff. When `content` is
 * provided instead, renders a single-color block (Write-tool case).
 *
 * Auto-scrolls to the latest content and shows a pulsing caret on the final
 * line so the user can see the diff growing in real time.
 */
export const StreamingDiffLines = React.memo(({ lines, content, language, showCaret = true, maxLines, variant = 'added' }) => {
    const isDarkMode = useIsDarkMode();
    const normalizedLanguage = React.useMemo(() => normalizeLanguage(language), [language]);
    const containerRef = React.useRef(null);
    const theme = isDarkMode ? vsDarkTransparent : vsLightTransparent;
    const renderedLines = React.useMemo(() => {
        const source = lines && lines.length > 0
            ? lines
            : (content ?? '').split('\n').map((text) => ({ text, type: variant }));
        if (maxLines && source.length > maxLines) {
            return source.slice(-maxLines);
        }
        return source;
    }, [lines, content, variant, maxLines]);
    const hiddenCount = React.useMemo(() => {
        const total = lines?.length ?? (content ? content.split('\n').length : 0);
        return maxLines && total > maxLines ? total - maxLines : 0;
    }, [lines, content, maxLines]);
    React.useLayoutEffect(() => {
        const node = containerRef.current;
        if (!node)
            return;
        node.scrollTop = node.scrollHeight;
    }, [renderedLines]);
    return (<div ref={containerRef} className="scrollbar-hide overflow-x-auto bg-white pb-1 pt-1.5 dark:bg-neutral-900" style={{ maxHeight: 320 }}>
        <div className="min-w-max">
          {hiddenCount > 0 ? (<div className="px-3 py-0.5 font-mono text-[10px] text-neutral-400 dark:text-neutral-500">
              … {hiddenCount} earlier line{hiddenCount === 1 ? '' : 's'}
            </div>) : null}
          {renderedLines.map((line, idx) => {
            const isLast = idx === renderedLines.length - 1;
            const colors = rowColorsFor(line.type, isDarkMode);
            return (<div key={`stream-${idx}`} className={`whitespace-pre border-l-[3px] px-3 ${colors.bgClass}`} style={{ borderLeftColor: colors.borderColor }}>
                {line.text ? (<SyntaxHighlighter language={normalizedLanguage} style={theme} customStyle={{
                        margin: 0,
                        padding: 0,
                        background: 'transparent',
                        border: 'none',
                        boxShadow: 'none',
                        fontSize: '0.75rem',
                        lineHeight: 1.5,
                        display: 'inline',
                        opacity: colors.textOpacity,
                    }} codeTagProps={{
                        style: {
                            fontFamily: monoFont,
                            fontSize: '0.75rem',
                            background: 'transparent',
                            border: 'none',
                            boxShadow: 'none',
                        },
                    }} PreTag="span">
                    {line.text}
                  </SyntaxHighlighter>) : (<span style={codeStyles}>&nbsp;</span>)}
                {isLast && showCaret ? (<span aria-hidden className="ml-px inline-block animate-pulse align-baseline" style={{
                        ...codeStyles,
                        color: colors.caretColor,
                    }}>
                    ▍
                  </span>) : null}
              </div>);
        })}
        </div>
      </div>);
});
StreamingDiffLines.displayName = 'StreamingDiffLines';
