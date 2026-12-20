import React from 'react';

const INLINE_TOKEN_RE =
  /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+)|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*]+)\*|`([^`]+)`)/g;

function sanitizeHref(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function renderInlineRichText(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  INLINE_TOKEN_RE.lastIndex = 0;
  let keyCounter = 0;

  while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    if (match[2] && match[3]) {
      const safe = sanitizeHref(match[3]);
      if (safe) {
        nodes.push(
          <a
            key={`lnk-${keyCounter++}`}
            href={safe}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[var(--accent)] no-underline hover:underline [overflow-wrap:anywhere]"
          >
            {match[2]}
          </a>,
        );
      } else {
        nodes.push(match[0]);
      }
    } else if (match[4]) {
      const rawUrl = match[4].replace(/[),.;!?]+$/, '');
      const trailing = match[4].slice(rawUrl.length);
      const safe = sanitizeHref(rawUrl);
      if (safe) {
        nodes.push(
          <a
            key={`url-${keyCounter++}`}
            href={safe}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[var(--accent)] no-underline hover:underline [overflow-wrap:anywhere]"
          >
            {rawUrl}
          </a>,
        );
        if (trailing) nodes.push(trailing);
      } else {
        nodes.push(match[0]);
      }
    } else if (match[5] || match[6]) {
      nodes.push(
        <strong key={`b-${keyCounter++}`} className="font-semibold text-[var(--ink)]">
          {match[5] || match[6]}
        </strong>,
      );
    } else if (match[7]) {
      nodes.push(
        <s key={`s-${keyCounter++}`} className="opacity-75">
          {match[7]}
        </s>,
      );
    } else if (match[8]) {
      nodes.push(
        <em key={`i-${keyCounter++}`} className="italic">
          {match[8]}
        </em>,
      );
    } else if (match[9]) {
      nodes.push(
        <code
          key={`c-${keyCounter++}`}
          className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[0.9em] text-[var(--ink)]"
        >
          {match[9]}
        </code>,
      );
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

export function RichMarkdownText({
  content,
  className = '',
}: {
  content: string;
  className?: string;
}) {
  const normalized = content.replace(/\r\n/g, '\n').trim();
  if (!normalized) return null;

  const blocks = normalized.split(/\n{2,}/);

  return (
    <div
      className={`min-w-0 w-full space-y-4 break-words text-base leading-relaxed text-[var(--ink)] ${className}`}
    >
      {blocks.map((block, bIdx) => {
        const lines = block.split('\n').filter((l) => l.trim().length > 0);
        const isBulletList =
          lines.length > 0 && lines.every((l) => /^\s*[-*•]\s+/.test(l));

        if (isBulletList) {
          return (
            <ul key={bIdx} className="list-disc space-y-1.5 pl-6 text-[var(--ink)]">
              {lines.map((line, lIdx) => (
                <li key={lIdx}>{renderInlineRichText(line.replace(/^\s*[-*•]\s+/, ''))}</li>
              ))}
            </ul>
          );
        }

        return (
          <p key={bIdx} className="leading-relaxed text-[var(--ink)]">
            {lines.map((line, lIdx) => (
              <React.Fragment key={lIdx}>
                {lIdx > 0 && <br />}
                {renderInlineRichText(line)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
