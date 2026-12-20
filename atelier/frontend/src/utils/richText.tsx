import React from 'react';

const INLINE_TOKEN_RE =
  /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+)|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*]+)\*|`([^`]+)`)/g;

const HTML_BLOCK_RE =
  /<\s*\/?\s*(p|div|br|strong|b|em|i|u|s|strike|del|a|ul|ol|li|h[1-6]|blockquote|code|pre|span)\b[^>]*>/i;

const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'strike',
  'del',
  'a',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'blockquote',
  'code',
  'pre',
]);

function sanitizeHref(rawUrl: string): string | null {
  try {
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;
    const withProto = /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed;
    const parsed = new URL(withProto);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function sanitizeRichHtml(rawHtml: string): string {
  if (typeof window === 'undefined' || !rawHtml) return '';
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');

  const walk = (node: Node): Node | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      return doc.createTextNode(node.textContent || '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return null;
    }
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object' || tag === 'embed') {
      return null;
    }

    const fragment = doc.createDocumentFragment();
    el.childNodes.forEach((child) => {
      const cleanedChild = walk(child);
      if (cleanedChild) fragment.appendChild(cleanedChild);
    });

    if (tag === 'div') {
      const p = doc.createElement('p');
      p.appendChild(fragment);
      return p;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      return fragment;
    }

    const cleanEl = doc.createElement(tag === 'strike' ? 's' : tag);
    if (tag === 'a') {
      const href = sanitizeHref(el.getAttribute('href') || '');
      if (href) {
        cleanEl.setAttribute('href', href);
        cleanEl.setAttribute('target', '_blank');
        cleanEl.setAttribute('rel', 'noopener noreferrer');
      } else {
        return fragment;
      }
    }
    if (tag !== 'br') {
      cleanEl.appendChild(fragment);
    }
    return cleanEl;
  };

  const out = doc.createElement('div');
  doc.body.childNodes.forEach((child) => {
    const cleaned = walk(child);
    if (cleaned) out.appendChild(cleaned);
  });
  return out.innerHTML;
}

export function looksLikeRichHtml(content: string): boolean {
  return HTML_BLOCK_RE.test(content);
}

export function markdownToSimpleHtml(content: string): string {
  const normalized = content.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';
  if (looksLikeRichHtml(normalized)) {
    return sanitizeRichHtml(normalized);
  }
  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const formatInline = (text: string) => {
    let out = '';
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    INLINE_TOKEN_RE.lastIndex = 0;
    while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
      if (match.index > lastIndex) {
        out += esc(text.slice(lastIndex, match.index));
      }
      if (match[2] && match[3]) {
        const safe = sanitizeHref(match[3]);
        out += safe
          ? `<a href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${esc(match[2])}</a>`
          : esc(match[0]);
      } else if (match[4]) {
        const rawUrl = match[4].replace(/[),.;!?]+$/, '');
        const trailing = match[4].slice(rawUrl.length);
        const safe = sanitizeHref(rawUrl);
        out += safe
          ? `<a href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${esc(rawUrl)}</a>${esc(trailing)}`
          : esc(match[0]);
      } else if (match[5] || match[6]) {
        out += `<strong>${esc(match[5] || match[6])}</strong>`;
      } else if (match[7]) {
        out += `<s>${esc(match[7])}</s>`;
      } else if (match[8]) {
        out += `<em>${esc(match[8])}</em>`;
      } else if (match[9]) {
        out += `<code>${esc(match[9])}</code>`;
      }
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < text.length) out += esc(text.slice(lastIndex));
    return out;
  };

  return normalized
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split('\n').filter((l) => l.trim().length > 0);
      if (lines.length > 0 && lines.every((l) => /^\s*[-*•]\s+/.test(l))) {
        return `<ul>${lines.map((l) => `<li>${formatInline(l.replace(/^\s*[-*•]\s+/, ''))}</li>`).join('')}</ul>`;
      }
      return `<p>${lines.map(formatInline).join('<br>')}</p>`;
    })
    .join('');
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
            className="font-medium text-[var(--accent)] no-underline transition-colors hover:underline [overflow-wrap:anywhere]"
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
            className="font-medium text-[var(--accent)] no-underline transition-colors hover:underline [overflow-wrap:anywhere]"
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

  if (looksLikeRichHtml(normalized)) {
    const safeHtml = sanitizeRichHtml(normalized);
    if (!safeHtml.trim()) return null;
    return (
      <div
        className={`ibe-prose min-w-0 w-full break-words text-base leading-relaxed text-[var(--ink)] ${className}`}
        dangerouslySetInnerHTML={{ __html: safeHtml }}
      />
    );
  }

  const blocks = normalized.split(/\n{2,}/);

  return (
    <div
      className={`ibe-prose min-w-0 w-full space-y-4 break-words text-base leading-relaxed text-[var(--ink)] ${className}`}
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
