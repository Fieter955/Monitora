"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function MarkdownContent({content}: {content: string}) {
  return (
    <div className="text-[14.5px] leading-[1.68] text-ink-900 break-words [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({children}) => (
            <h1 className="mt-4 mb-2 text-[17px] font-semibold text-ink-950 tracking-[-0.01em]">{children}</h1>
          ),
          h2: ({children}) => (
            <h2 className="mt-3.5 mb-1.5 text-[15.5px] font-semibold text-ink-950">{children}</h2>
          ),
          h3: ({children}) => (
            <h3 className="mt-3 mb-1 text-[14.5px] font-semibold text-navy-900">{children}</h3>
          ),
          p: ({children}) => <p className="my-2">{children}</p>,
          ul: ({children}) => <ul className="my-2 pl-5 list-disc space-y-1.5 marker:text-blue-600">{children}</ul>,
          ol: ({children}) => <ol className="my-2 pl-5 list-decimal space-y-1.5 marker:font-semibold marker:text-navy-900">{children}</ol>,
          li: ({children}) => <li className="leading-[1.6]">{children}</li>,
          strong: ({children}) => (
            <strong className="font-semibold text-ink-950">{children}</strong>
          ),
          blockquote: ({children}) => (
            <blockquote className="my-3 pl-3.5 pr-3 py-2 border-l-[3px] border-blue-600 text-ink-700 bg-blue-50/70 rounded-r-xl">
              {children}
            </blockquote>
          ),
          code: ({className, children}) => {
            const isBlock = Boolean(className);
            if (isBlock) {
              return (
                <code className="block my-2.5 p-3.5 rounded-xl bg-navy-950 text-white font-mono text-[12.5px] overflow-x-auto">
                  {children}
                </code>
              );
            }
            return (
              <code className="px-1.5 py-0.5 rounded-md bg-surface-subtle border border-line font-mono text-[12.5px] text-navy-900">
                {children}
              </code>
            );
          },
          table: ({children}) => (
            <div className="my-3 overflow-x-auto rounded-xl border border-line bg-surface">
              <table className="w-full border-collapse text-[13px]">{children}</table>
            </div>
          ),
          th: ({children}) => (
            <th className="bg-surface-subtle px-3 py-2 text-left font-semibold text-ink-900 border-b border-line">
              {children}
            </th>
          ),
          td: ({children}) => (
            <td className="px-3 py-2 border-b border-line text-ink-700">{children}</td>
          ),
          tr: ({children}) => (
            <tr className="even:bg-surface-subtle/40 last:[&>td]:border-b-0">{children}</tr>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
