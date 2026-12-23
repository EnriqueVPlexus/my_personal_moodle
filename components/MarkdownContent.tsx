import React from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

type Props = {
  children: string
  className?: string
}

// Raw HTML in the source is NOT rendered (react-markdown's default; we never
// enable rehype-raw), so no extra sanitizer is needed: the output is only the
// React elements mapped below. `urlTransform` keeps react-markdown's default
// protection against `javascript:` URLs.
const components: Components = {
  h1: ({ node: _node, ...props }) => <h4 className="mt-4 text-base font-semibold text-slate-900 first:mt-0" {...props} />,
  h2: ({ node: _node, ...props }) => <h4 className="mt-4 text-base font-semibold text-slate-900 first:mt-0" {...props} />,
  h3: ({ node: _node, ...props }) => <h5 className="mt-3 text-sm font-semibold text-slate-900 first:mt-0" {...props} />,
  h4: ({ node: _node, ...props }) => <h6 className="mt-3 text-sm font-semibold text-slate-800 first:mt-0" {...props} />,
  h5: ({ node: _node, ...props }) => <h6 className="mt-3 text-sm font-semibold text-slate-800 first:mt-0" {...props} />,
  h6: ({ node: _node, ...props }) => <h6 className="mt-3 text-sm font-semibold text-slate-800 first:mt-0" {...props} />,
  p: ({ node: _node, ...props }) => <p className="mt-2 leading-6 first:mt-0" {...props} />,
  ul: ({ node: _node, ...props }) => <ul className="mt-2 list-disc space-y-1 pl-5" {...props} />,
  ol: ({ node: _node, ...props }) => <ol className="mt-2 list-decimal space-y-1 pl-5" {...props} />,
  blockquote: ({ node: _node, ...props }) => (
    <blockquote className="mt-2 border-l-4 border-slate-200 pl-3 text-slate-600" {...props} />
  ),
  a: ({ node: _node, ...props }) => (
    <a
      className="font-medium text-sky-700 underline hover:text-sky-900"
      target="_blank"
      rel="noopener noreferrer"
      {...props}
    />
  ),
  hr: () => <hr className="my-4 border-slate-200" />,
  pre: ({ node: _node, ...props }) => (
    <pre className="mt-2 overflow-x-auto rounded-md bg-slate-900 p-3 text-xs leading-5 text-slate-100" {...props} />
  ),
  code: ({ node: _node, className, ...props }) => (
    // Fenced blocks get a `language-*` class and live inside <pre>; inline code does not.
    <code
      className={className ? `${className} font-mono` : 'rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.85em] text-slate-800'}
      {...props}
    />
  ),
  table: ({ node: _node, ...props }) => (
    <div className="mt-2 overflow-x-auto">
      <table className="min-w-full border-collapse text-left text-xs" {...props} />
    </div>
  ),
  th: ({ node: _node, ...props }) => <th className="border border-slate-200 bg-slate-50 px-2 py-1 font-semibold" {...props} />,
  td: ({ node: _node, ...props }) => <td className="border border-slate-200 px-2 py-1" {...props} />
}

/** Presentational renderer for Markdown study material (GFM, no raw HTML). */
export default function MarkdownContent({ children, className = '' }: Props) {
  return (
    <div className={`break-words text-sm text-slate-700 ${className}`.trim()}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  )
}
