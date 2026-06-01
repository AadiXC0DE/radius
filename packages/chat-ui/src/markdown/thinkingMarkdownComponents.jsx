export const thinkingMarkdownComponents = {
    p({ node, children, ...props }) {
        const firstChild = node?.children?.[0];
        if (firstChild && firstChild.tagName === 'code')
            return <>{children}</>;
        return <p className="my-1" {...props}>{children}</p>;
    },
    code(props) {
        const { className, children, ...rest } = props || {};
        const isInline = !className || !className.includes('language-');
        if (isInline) {
            return (<code className="px-1 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[0.9em] font-mono not-italic" {...rest}>
          {children}
        </code>);
        }
        return (<code className="rounded bg-neutral-100/60 dark:bg-neutral-800/60 text-[0.9em] font-mono block p-2 my-1 overflow-x-auto not-italic" {...rest}>
        {children}
      </code>);
    },
    pre(props) {
        return <pre className="my-1 overflow-x-auto" {...props}/>;
    },
    strong(props) {
        return <strong className="font-semibold not-italic" {...props}/>;
    },
    em(props) {
        return <em className="italic" {...props}/>;
    },
    del(props) {
        return <del className="line-through" {...props}/>;
    },
    a(props) {
        const { href, children, ...rest } = props;
        return (<a href={href} className="text-blue-500 dark:text-blue-400 underline hover:text-blue-600 dark:hover:text-blue-300" target="_blank" rel="noopener noreferrer" {...rest}>
        {children}
      </a>);
    },
    blockquote(props) {
        return (<blockquote className="border-l-2 border-neutral-300 dark:border-neutral-600 pl-2 my-1 text-(--chat-message-text)" {...props}/>);
    },
    hr(props) {
        return <hr className="my-2 border-neutral-300 dark:border-neutral-600" {...props}/>;
    },
    ul(props) {
        return <ul className="list-disc list-outside my-1 ml-4 space-y-0.5" {...props}/>;
    },
    ol(props) {
        return <ol className="list-decimal list-outside my-1 ml-4 space-y-0.5" {...props}/>;
    },
    li(props) {
        return <li {...props}/>;
    },
    h1({ children, ...props }) {
        return <h1 className="text-sm font-semibold mt-2 mb-1 not-italic" {...props}>{children}</h1>;
    },
    h2({ children, ...props }) {
        return <h2 className="text-sm font-semibold mt-2 mb-1 not-italic" {...props}>{children}</h2>;
    },
    h3({ children, ...props }) {
        return <h3 className="text-sm font-semibold mt-1.5 mb-0.5 not-italic" {...props}>{children}</h3>;
    },
    h4({ children, ...props }) {
        return <h4 className="text-sm font-semibold mt-1 mb-0.5 not-italic" {...props}>{children}</h4>;
    },
    h5({ children, ...props }) {
        return <h5 className="text-sm font-medium mt-1 mb-0.5 not-italic" {...props}>{children}</h5>;
    },
    h6({ children, ...props }) {
        return <h6 className="text-sm font-medium mt-1 mb-0.5 not-italic" {...props}>{children}</h6>;
    },
    table(props) {
        return (<div className="my-1 rounded overflow-hidden border border-neutral-300 dark:border-neutral-600">
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs border-separate border-spacing-0" {...props}/>
        </div>
      </div>);
    },
    thead(props) {
        return <thead className="bg-neutral-100 dark:bg-neutral-800" {...props}/>;
    },
    tbody(props) {
        return <tbody className="[&_tr:last-child_td]:border-b-0" {...props}/>;
    },
    tr(props) {
        return <tr {...props}/>;
    },
    th(props) {
        return (<th className="border-r border-b border-neutral-300 dark:border-neutral-600 px-2 py-1 text-left font-medium not-italic first:border-l-0 last:border-r-0" {...props}/>);
    },
    td(props) {
        return (<td className="border-r border-b border-neutral-300 dark:border-neutral-600 px-2 py-1 first:border-l-0 last:border-r-0" {...props}/>);
    },
};
export const thinkingMarkdownComponentsCompact = {
    p({ children, ...props }) {
        return <p className="my-1" {...props}>{children}</p>;
    },
    code(props) {
        const { className, children, ...rest } = props || {};
        const isInline = !className || !className.includes('language-');
        if (isInline) {
            return (<code className="px-1 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[0.9em] font-mono" {...rest}>
          {children}
        </code>);
        }
        return (<code className="rounded bg-neutral-100/60 dark:bg-neutral-800/60 text-[0.9em] font-mono block p-2 my-1 overflow-x-auto" {...rest}>
        {children}
      </code>);
    },
    pre(props) {
        return <pre className="my-1 overflow-x-auto" {...props}/>;
    },
    strong(props) {
        return <strong className="font-semibold" {...props}/>;
    },
    em(props) {
        return <em className="italic" {...props}/>;
    },
    a(props) {
        const { href, children, ...rest } = props;
        return (<a href={href} className="text-blue-500 dark:text-blue-400 underline hover:text-blue-600 dark:hover:text-blue-300" target="_blank" rel="noopener noreferrer" {...rest}>
        {children}
      </a>);
    },
    ul(props) {
        return <ul className="list-disc list-outside my-1 ml-4 space-y-0.5" {...props}/>;
    },
    ol(props) {
        return <ol className="list-decimal list-outside my-1 ml-4 space-y-0.5" {...props}/>;
    },
    li(props) {
        return <li {...props}/>;
    },
};
