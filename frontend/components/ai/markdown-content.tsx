"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function MarkdownContent({content}: {content: string}) {
  return (
    <div className="text-[13.5px] leading-[1.6] text-ink-900 break-words [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({children}) => (
            <h1 className="mt-3 mb-1.5 text-[16px] font-semibold text-ink-950">{children}</h1>
          ),
          h2: ({children}) => (
            <h2 className="mt-3 mb-1.5 text-[15px] font-semibold text-ink-950">{children}</h2>
          ),
          h3: ({children}) => (
            <h3 className="mt-2.5 mb-1 text-[14px] font-semibold text-navy-900">{children}</h3>
          ),
          p: ({children}) => <p className="my-1.5">{children}</p>,
          ul: ({children}) => <ul className="my-1.5 pl-5 list-disc space-y-1">{children}</ul>,
          ol: ({children}) => <ol className="my-1.5 pl-5 list-decimal space-y-1">{children}</ol>,
          li: ({children}) => <li className="leading-[1.55]">{children}</li>,
          strong: ({children}) => (
            <strong className="font-semibold text-ink-950">{children}</strong>
          ),
          blockquote: ({children}) => (
            <blockquote className="my-2 pl-3 border-l-2 border-blue-600 text-ink-700 bg-blue-50/50 py-1 pr-2 rounded-r">
              {children}
            </blockquote>
          ),
          code: ({className, children}) => {
            const isBlock = Boolean(className);
            if (isBlock) {
              return (
                <code className="block my-2 p-3 rounded-lg bg-navy-950 text-white font-mono text-[12px] overflow-x-auto">
                  {children}
                </code>
              );
            }
            return (
              <code className="px-1.5 py-0.5 rounded bg-surface-subtle border border-line font-mono text-[12px] text-navy-900">
                {children}
              </code>
            );
          },
          table: ({children}) => (
            <div className="my-2 overflow-x-auto rounded-lg border border-line">
              <table className="w-full border-collapse text-[12.5px]">{children}</table>
            </div>
          ),
          th: ({children}) => (
            <th className="bg-surface-subtle px-2.5 py-1.5 text-left font-semibold text-ink-900 border-b border-line">
              {children}
            </th>
          ),
          td: ({children}) => (
            <td className="px-2.5 py-1.5 border-b border-line text-ink-700">{children}</td>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
