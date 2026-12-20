import React, { useEffect, useRef, useState } from 'react';
import {
  Bold,
  Code2,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Underline,
  Undo2,
  Unlink,
} from 'lucide-react';
import { markdownToSimpleHtml, sanitizeRichHtml } from '../utils/richText';

interface RichTextEditorProps {
  value: string;
  onChange: (nextHtml: string) => void;
  placeholder?: string;
  minHeightClass?: string;
}

export function RichTextEditor({
  value,
  onChange,
  placeholder = 'Escreva seu texto formatado aqui...',
  minHeightClass = 'min-h-[150px]',
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const lastEmittedRef = useRef<string>('');
  const savedRangeRef = useRef<Range | null>(null);

  const [sourceMode, setSourceMode] = useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkText, setLinkText] = useState('');
  const [linkUrl, setLinkUrl] = useState('https://');
  const [linkError, setLinkError] = useState('');

  // Sync external value changes into the contentEditable without resetting cursor on own edits
  useEffect(() => {
    if (sourceMode) return;
    const el = editorRef.current;
    if (!el) return;
    if (value === lastEmittedRef.current) return;
    const html = value.trim() ? markdownToSimpleHtml(value) : '';
    el.innerHTML = html;
    lastEmittedRef.current = value;
  }, [value, sourceMode]);

  const emitChange = () => {
    const el = editorRef.current;
    if (!el) return;
    const raw = el.innerHTML;
    const textOnly = (el.textContent || '').trim();
    const cleaned = textOnly || /<br\s*\/?>|<a\b/i.test(raw) ? sanitizeRichHtml(raw) : '';
    const finalVal = textOnly ? cleaned : '';
    lastEmittedRef.current = finalVal;
    onChange(finalVal);
  };

  const saveSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
    }
  };

  const restoreSelection = () => {
    const range = savedRangeRef.current;
    if (!range) return;
    const sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(range);
  };

  const exec = (command: string, cmdValue?: string) => {
    if (sourceMode) return;
    editorRef.current?.focus();
    restoreSelection();
    document.execCommand(command, false, cmdValue);
    saveSelection();
    emitChange();
  };

  const openLinkPopover = () => {
    if (sourceMode) return;
    saveSelection();
    const sel = window.getSelection();
    const selectedText = sel?.toString().trim() || '';
    let existingHref = 'https://';
    if (sel && sel.anchorNode) {
      const parentEl =
        sel.anchorNode.nodeType === Node.ELEMENT_NODE
          ? (sel.anchorNode as HTMLElement)
          : sel.anchorNode.parentElement;
      const anchor = parentEl?.closest('a');
      if (anchor?.getAttribute('href')) {
        existingHref = anchor.getAttribute('href') || 'https://';
      }
    }
    setLinkText(selectedText);
    setLinkUrl(existingHref);
    setLinkError('');
    setLinkDialogOpen(true);
  };

  const applyLink = () => {
    const rawUrl = linkUrl.trim();
    if (!rawUrl || rawUrl === 'https://') {
      setLinkError('Informe uma URL válida (ex: https://exemplo.com).');
      return;
    }
    let normalizedUrl = rawUrl;
    if (!/^(https?:\/\/|mailto:)/i.test(normalizedUrl)) {
      normalizedUrl = `https://${normalizedUrl}`;
    }
    try {
      const parsed = new URL(normalizedUrl);
      if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) {
        setLinkError('Use um link http://, https:// ou mailto:.');
        return;
      }
      normalizedUrl = parsed.href;
    } catch {
      setLinkError('URL inválida. Verifique o endereço digitado.');
      return;
    }

    editorRef.current?.focus();
    restoreSelection();
    const sel = window.getSelection();
    const label = linkText.trim() || normalizedUrl;

    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      const anchor = document.createElement('a');
      anchor.href = normalizedUrl;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = label;
      range.deleteContents();
      range.insertNode(anchor);
      const space = document.createTextNode(' ');
      anchor.after(space);
      range.setStartAfter(space);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } else if (editorRef.current) {
      const anchor = document.createElement('a');
      anchor.href = normalizedUrl;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = label;
      editorRef.current.appendChild(anchor);
    }

    setLinkDialogOpen(false);
    setLinkError('');
    emitChange();
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const html = e.clipboardData.getData('text/html');
    const text = e.clipboardData.getData('text/plain');
    if (html) {
      const clean = sanitizeRichHtml(html);
      document.execCommand('insertHTML', false, clean);
    } else if (text) {
      const converted = markdownToSimpleHtml(text);
      document.execCommand('insertHTML', false, converted || text);
    }
    emitChange();
  };

  const ToolbarBtn = ({
    onClick,
    title,
    active = false,
    children,
  }: {
    onClick: () => void;
    title: string;
    active?: boolean;
    children: React.ReactNode;
  }) => (
    <button
      type="button"
      onMouseDown={(e) => {
        e.preventDefault();
        saveSelection();
        onClick();
      }}
      title={title}
      aria-label={title}
      className={`inline-flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 text-xs transition ${
        active
          ? 'bg-[var(--accent)] text-white'
          : 'text-[var(--ink)] hover:bg-[var(--surface)] hover:text-[var(--accent)]'
      }`}
    >
      {children}
    </button>
  );

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--bg)] focus-within:border-[var(--accent)]">
      {/* Word-like Formatting Toolbar */}
      <div className="flex flex-wrap items-center gap-0.5 border-b border-[var(--line)] bg-[var(--surface-muted)]/60 px-2 py-1.5">
        <ToolbarBtn onClick={() => exec('undo')} title="Desfazer (Ctrl+Z)">
          <Undo2 className="h-3.5 w-3.5" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => exec('redo')} title="Refazer (Ctrl+Y)">
          <Redo2 className="h-3.5 w-3.5" />
        </ToolbarBtn>

        <span className="mx-1 h-4 w-px bg-[var(--line)]" />

        <ToolbarBtn onClick={() => exec('formatBlock', '<p>')} title="Parágrafo normal">
          <span className="font-medium">P</span>
        </ToolbarBtn>
        <ToolbarBtn onClick={() => exec('formatBlock', '<h2>')} title="Título grande">
          <Heading2 className="h-3.5 w-3.5" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => exec('formatBlock', '<h3>')} title="Subtítulo">
          <Heading3 className="h-3.5 w-3.5" />
        </ToolbarBtn>

        <span className="mx-1 h-4 w-px bg-[var(--line)]" />

        <ToolbarBtn onClick={() => exec('bold')} title="Negrito (Ctrl+B)">
          <Bold className="h-3.5 w-3.5" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => exec('italic')} title="Itálico (Ctrl+I)">
          <Italic className="h-3.5 w-3.5" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => exec('underline')} title="Sublinhado (Ctrl+U)">
          <Underline className="h-3.5 w-3.5" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => exec('strikeThrough')} title="Tachado">
          <Strikethrough className="h-3.5 w-3.5" />
        </ToolbarBtn>

        <span className="mx-1 h-4 w-px bg-[var(--line)]" />

        <ToolbarBtn onClick={() => exec('insertUnorderedList')} title="Lista com marcadores">
          <List className="h-3.5 w-3.5" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => exec('insertOrderedList')} title="Lista numerada">
          <ListOrdered className="h-3.5 w-3.5" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => exec('formatBlock', '<blockquote>')} title="Citação">
          <Quote className="h-3.5 w-3.5" />
        </ToolbarBtn>

        <span className="mx-1 h-4 w-px bg-[var(--line)]" />

        <ToolbarBtn onClick={openLinkPopover} title="Inserir ou editar link">
          <span className="inline-flex items-center gap-1 px-0.5 font-semibold text-[var(--accent)]">
            <Link2 className="h-3.5 w-3.5" />
            Link
          </span>
        </ToolbarBtn>
        <ToolbarBtn onClick={() => exec('unlink')} title="Remover link">
          <Unlink className="h-3.5 w-3.5" />
        </ToolbarBtn>
        <ToolbarBtn onClick={() => exec('removeFormat')} title="Limpar formatação">
          <RemoveFormatting className="h-3.5 w-3.5" />
        </ToolbarBtn>

        <div className="ml-auto flex items-center">
          <ToolbarBtn
            active={sourceMode}
            onClick={() => setSourceMode((v) => !v)}
            title="Alternar entre editor visual e código HTML"
          >
            <Code2 className="h-3.5 w-3.5" />
          </ToolbarBtn>
        </div>
      </div>

      {/* Inline Link Insertion Bar (clean Word-style dialog without browser prompt) */}
      {linkDialogOpen && (
        <div className="border-b border-[var(--line)] bg-[var(--surface)] p-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-[160px] flex-1 space-y-1">
              <span className="text-[10px] font-bold tracking-wider text-[var(--muted)] uppercase">
                Texto do link
              </span>
              <input
                type="text"
                value={linkText}
                onChange={(e) => setLinkText(e.target.value)}
                placeholder="Ex: clique aqui"
                className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="min-w-[200px] flex-[1.4] space-y-1">
              <span className="text-[10px] font-bold tracking-wider text-[var(--muted)] uppercase">
                Endereço (URL)
              </span>
              <input
                type="text"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    applyLink();
                  } else if (e.key === 'Escape') {
                    setLinkDialogOpen(false);
                  }
                }}
                placeholder="https://..."
                autoFocus
                className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={applyLink}
                className="h-8 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
              >
                Inserir
              </button>
              <button
                type="button"
                onClick={() => setLinkDialogOpen(false)}
                className="h-8 rounded-lg border border-[var(--line)] px-2.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)]"
              >
                Cancelar
              </button>
            </div>
          </div>
          {linkError && <p className="mt-1.5 text-[11px] font-medium text-[var(--danger)]">{linkError}</p>}
        </div>
      )}

      {/* Editor Body */}
      {sourceMode ? (
        <textarea
          rows={7}
          value={value}
          onChange={(e) => {
            lastEmittedRef.current = e.target.value;
            onChange(e.target.value);
          }}
          placeholder="<p>Escreva seu HTML ou Markdown aqui...</p>"
          className={`w-full resize-y bg-[var(--bg)] px-3.5 py-3 font-mono text-xs leading-relaxed text-[var(--ink)] outline-none ${minHeightClass}`}
        />
      ) : (
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          data-placeholder={placeholder}
          onInput={emitChange}
          onBlur={() => {
            saveSelection();
            emitChange();
          }}
          onMouseUp={saveSelection}
          onKeyUp={saveSelection}
          onPaste={handlePaste}
          className={`ibe-prose rich-editor-surface w-full resize-y overflow-auto px-3.5 py-3 text-sm leading-relaxed text-[var(--ink)] outline-none ${minHeightClass}`}
        />
      )}
    </div>
  );
}
