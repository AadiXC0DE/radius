import type { Components } from 'react-markdown'

export const thinkingMarkdownComponents: Components = {
  p({ node, children, ...props }: any) {
    const firstChild = node?.children?.[0]
    if (firstChild && firstChild.tagName === 'code') return <>{children}</>
    return <p className="my-1" {...props}>{children}</p>
  },
  code(props: any) {
    const { className, children, ...rest } = props || {}
    const isInline = !className || !className.includes('language-')
    if (isInline) {
      return (
        <code className="px-1 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[0.9em] font-mono not-italic" {...rest}>
          {children}
        </code>
      )
    }
    return (
      <code className="rounded bg-neutral-100/60 dark:bg-neutral-800/60 text-[0.9em] font-mono block p-2 my-1 overflow-x-auto not-italic" {...rest}>
        {children}
      </code>
    )
  },
  pre(props: any) {
    return <pre className="my-1 overflow-x-auto" {...props} />
  },
  strong(props: any) {
    return <strong className="font-semibold not-italic" {...props} />
  },
  em(props: any) {
    return <em className="italic" {...props} />
  },
  del(props: any) {
    return <del className="line-through" {...props} />
  },
  a(props: any) {
    const { href, children, ...rest } = props
    return (
      <a
        href={href}
        className="text-blue-500 dark:text-blue-400 underline hover:text-blue-600 dark:hover:text-blue-300"
        target="_blank"
        rel="noopener noreferrer"
        {...rest}
      >
        {children}
      </a>
    )
  },
  blockquote(props: any) {
    return (
      <blockquote
        className="border-l-2 border-neutral-300 dark:border-neutral-600 pl-2 my-1 text-(--chat-message-text)"
        {...props}
      />
    )
  },
  hr(props: any) {
    return <hr className="my-2 border-neutral-300 dark:border-neutral-600" {...props} />
  },
  ul(props: any) {
    return <ul className="list-disc list-outside my-1 ml-4 space-y-0.5" {...props} />
  },
  ol(props: any) {
    return <ol className="list-decimal list-outside my-1 ml-4 space-y-0.5" {...props} />
  },
  li(props: any) {
    return <li {...props} />
  },
  h1({ children, ...props }: any) {
    return <h1 className="text-sm font-semibold mt-2 mb-1 not-italic" {...props}>{children}</h1>
  },
  h2({ children, ...props }: any) {
    return <h2 className="text-sm font-semibold mt-2 mb-1 not-italic" {...props}>{children}</h2>
  },
  h3({ children, ...props }: any) {
    return <h3 className="text-sm font-semibold mt-1.5 mb-0.5 not-italic" {...props}>{children}</h3>
  },
  h4({ children, ...props }: any) {
    return <h4 className="text-sm font-semibold mt-1 mb-0.5 not-italic" {...props}>{children}</h4>
  },
  h5({ children, ...props }: any) {
    return <h5 className="text-sm font-medium mt-1 mb-0.5 not-italic" {...props}>{children}</h5>
  },
  h6({ children, ...props }: any) {
    return <h6 className="text-sm font-medium mt-1 mb-0.5 not-italic" {...props}>{children}</h6>
  },
  table(props: any) {
    return (
      <div className="my-1 rounded overflow-hidden border border-neutral-300 dark:border-neutral-600">
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs border-separate border-spacing-0" {...props} />
        </div>
      </div>
    )
  },
  thead(props: any) {
    return <thead className="bg-neutral-100 dark:bg-neutral-800" {...props} />
  },
  tbody(props: any) {
    return <tbody className="[&_tr:last-child_td]:border-b-0" {...props} />
  },
  tr(props: any) {
    return <tr {...props} />
  },
  th(props: any) {
    return (
      <th
        className="border-r border-b border-neutral-300 dark:border-neutral-600 px-2 py-1 text-left font-medium not-italic first:border-l-0 last:border-r-0"
        {...props}
      />
    )
  },
  td(props: any) {
    return (
      <td
        className="border-r border-b border-neutral-300 dark:border-neutral-600 px-2 py-1 first:border-l-0 last:border-r-0"
        {...props}
      />
    )
  },
}

export const thinkingMarkdownComponentsCompact: Components = {
  p({ children, ...props }: any) {
    return <p className="my-1" {...props}>{children}</p>
  },
  code(props: any) {
    const { className, children, ...rest } = props || {}
    const isInline = !className || !className.includes('language-')
    if (isInline) {
      return (
        <code className="px-1 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[0.9em] font-mono" {...rest}>
          {children}
        </code>
      )
    }
    return (
      <code className="rounded bg-neutral-100/60 dark:bg-neutral-800/60 text-[0.9em] font-mono block p-2 my-1 overflow-x-auto" {...rest}>
        {children}
      </code>
    )
  },
  pre(props: any) {
    return <pre className="my-1 overflow-x-auto" {...props} />
  },
  strong(props: any) {
    return <strong className="font-semibold" {...props} />
  },
  em(props: any) {
    return <em className="italic" {...props} />
  },
  a(props: any) {
    const { href, children, ...rest } = props
    return (
      <a
        href={href}
        className="text-blue-500 dark:text-blue-400 underline hover:text-blue-600 dark:hover:text-blue-300"
        target="_blank"
        rel="noopener noreferrer"
        {...rest}
      >
        {children}
      </a>
    )
  },
  ul(props: any) {
    return <ul className="list-disc list-outside my-1 ml-4 space-y-0.5" {...props} />
  },
  ol(props: any) {
    return <ol className="list-decimal list-outside my-1 ml-4 space-y-0.5" {...props} />
  },
  li(props: any) {
    return <li {...props} />
  },
}
