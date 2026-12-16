import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  FolderUp,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { ApiError, uploadWithProgress } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { ModuleItem } from '../../types';
import { formatBytes } from '../../utils/format';

interface QueueEntry {
  uid: string;
  token: string;
  file: File;
  relativePath: string;
  title: string;
  destination: string;
  newModuleName: string;
  topic: string;
  subtitleFile: File | null;
  promptText: string;
  state: 'ready' | 'paused' | 'sending' | 'done' | 'failed';
  progress: number;
  statusText: string;
  createdLessonId?: number;
}

interface BatchVideoQueueProps {
  courseId: number;
  modules: ModuleItem[];
  onUploaded: () => void;
  onEditLesson: (lessonId: number) => void;
}

const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|mkv|ogv)$/i;
const TRANSCRIPT_EXT_RE = /\.(vtt|srt|txt)$/i;
const SUBTITLE_DIR_SET = new Set([
  'subs',
  'sub',
  'subss',
  'subtitles',
  'subtitle',
  'legendas',
  'legenda',
  'captions',
  'caption',
  'srt',
  'vtt',
]);
const PT_HINTS = new Set(['pt', 'pt-br', 'pt_br', 'ptbr', 'por', 'br', 'portuguese', 'portugues', 'português']);
const EN_HINTS = new Set(['en', 'en-us', 'en_us', 'eng', 'english', 'ingles', 'inglês']);

function cleanTitleFromFilename(filename: string) {
  const stem = filename.replace(/\.[^.]+$/, '').trim();
  const match = /^\s*(?:0\d{1,3}|[1-9]\d{0,2})\s*(?:[-–—]+|\.(?=\s)|\)(?=\s)|_(?=\s))\s*(.+)$/.exec(stem);
  return (match && match[1].trim() ? match[1].trim() : stem).slice(0, 300);
}

function stemOf(filename: string) {
  return filename.replace(/\.[^.]+$/, '').toLowerCase();
}

function langRankOf(hint: string) {
  const clean = hint.replace(/^[._-]+|[._-]+$/g, '').toLowerCase();
  if (PT_HINTS.has(clean)) return 0;
  if (EN_HINTS.has(clean)) return 1;
  return clean ? 2 : 1;
}

function subtitleExtRank(name: string) {
  const low = name.toLowerCase();
  return low.endsWith('.vtt') ? 0 : low.endsWith('.srt') ? 1 : 2;
}

function matchBestSubtitle(
  videoPath: string,
  videoName: string,
  subtitles: Array<{ file: File; path: string }>,
): File | null {
  const vParts = videoPath.split('/').filter(Boolean);
  const vFolder = vParts.slice(0, -1).join('/');
  const rootFolder = vParts.length > 1 ? vParts[0] : '';
  const vStem = stemOf(videoName);
  const stems: Array<[number, string]> = [[0, vStem]];
  if (VIDEO_EXT_RE.test(vStem)) {
    const innerStem = stemOf(vStem);
    if (innerStem && innerStem !== vStem) stems.push([1, innerStem]);
  }

  let best: { score: [number, number, number, number]; file: File } | null = null;
  for (const sub of subtitles) {
    const sParts = sub.path.split('/').filter(Boolean);
    const dirParts = sParts.slice(0, -1);
    const subIdx = dirParts.findIndex((p) => SUBTITLE_DIR_SET.has(p.toLowerCase()));
    const baseFolder = (subIdx >= 0 ? dirParts.slice(0, subIdx) : dirParts).join('/');

    let dirRank = -1;
    if (subIdx < 0 && baseFolder === vFolder) dirRank = 0;
    else if (subIdx >= 0 && baseFolder === vFolder) dirRank = 1;
    else if (subIdx >= 0 && rootFolder && baseFolder === rootFolder) dirRank = 2;
    if (dirRank < 0) continue;

    const folderLangHint = subIdx >= 0 && dirParts.length > subIdx + 1 ? dirParts[dirParts.length - 1] : '';
    const sStem = stemOf(sub.file.name);
    for (const [baseRank, target] of stems) {
      let matchRank = -1;
      let langRank = langRankOf(folderLangHint);
      if (sStem === target) {
        matchRank = baseRank * 2;
      } else {
        for (const sep of ['.', '_', '-']) {
          const prefix = `${target}${sep}`;
          if (sStem.startsWith(prefix)) {
            const tail = sStem.slice(prefix.length);
            if (!tail || tail.includes(' ') || tail.length > 15) continue;
            matchRank = baseRank * 2 + 1;
            langRank = folderLangHint ? Math.min(langRankOf(tail), langRank) : langRankOf(tail);
            break;
          }
        }
      }
      if (matchRank < 0) continue;
      const score: [number, number, number, number] = [
        dirRank,
        matchRank,
        langRank,
        subtitleExtRank(sub.file.name),
      ];
      if (
        !best ||
        score[0] < best.score[0] ||
        (score[0] === best.score[0] &&
          (score[1] < best.score[1] ||
            (score[1] === best.score[1] &&
              (score[2] < best.score[2] ||
                (score[2] === best.score[2] && score[3] < best.score[3])))))
      ) {
        best = { score, file: sub.file };
      }
    }
  }
  return best ? best.file : null;
}

export function BatchVideoQueue({
  courseId,
  modules,
  onUploaded,
  onEditLesson,
}: BatchVideoQueueProps) {
  const { notify } = useAuth();
  const filesInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [defaultDestination, setDefaultDestination] = useState<string>(
    modules[0] ? `id:${modules[0].id}` : 'name:Aulas',
  );
  const [defaultTopic, setDefaultTopic] = useState<string>('');
  const [entries, setEntries] = useState<QueueEntry[]>([]);
  const [dragging, setDragging] = useState(false);
  const [running, setRunning] = useState(false);
  const stopFlagRef = useRef(false);

  const allExistingTopics = Array.from(
    new Set(modules.flatMap((m) => m.topics || []).filter(Boolean)),
  );

  useEffect(() => {
    if (!modules.length) return;
    if (defaultDestination === 'name:Aulas' || !defaultDestination) {
      setDefaultDestination(`id:${modules[0].id}`);
    }
  }, [modules, defaultDestination]);

  const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });

  const ingestFiles = (rawList: Array<{ file: File; path: string }>) => {
    const videos: Array<{ file: File; path: string }> = [];
    const subtitles: Array<{ file: File; path: string }> = [];

    for (const item of rawList) {
      if (TRANSCRIPT_EXT_RE.test(item.file.name)) {
        subtitles.push(item);
      } else if (VIDEO_EXT_RE.test(item.file.name) || item.file.type.startsWith('video/')) {
        videos.push(item);
      }
    }

    if (!videos.length) {
      notify('Nenhum arquivo de vídeo compatível (.mp4, .webm, .mov, .mkv) encontrado.', 'error');
      return;
    }

    videos.sort((a, b) => collator.compare(a.path, b.path));

    setEntries((prev) => {
      const next = [...prev];
      for (const { file, path } of videos) {
        if (
          next.some(
            (e) =>
              e.relativePath === path &&
              e.file.size === file.size &&
              e.file.lastModified === file.lastModified,
          )
        ) {
          continue;
        }
        const parts = path.split('/').filter(Boolean);
        const parentFolder = parts.length >= 2 ? parts[parts.length - 2] : '';
        let dest = defaultDestination;
        if (parentFolder) {
          const existingMod = modules.find(
            (m) => m.title.toLowerCase() === parentFolder.toLowerCase(),
          );
          dest = existingMod ? `id:${existingMod.id}` : `name:${parentFolder}`;
        }
        const matchedSubtitle = matchBestSubtitle(path, file.name, subtitles);

        next.push({
          uid: crypto.randomUUID(),
          token: crypto.randomUUID(),
          file,
          relativePath: path,
          title: cleanTitleFromFilename(file.name),
          destination: dest,
          newModuleName: '',
          topic: defaultTopic.trim(),
          subtitleFile: matchedSubtitle,
          promptText: '',
          state: 'ready',
          progress: 0,
          statusText: 'Pronto na fila',
        });
      }
      return next;
    });
  };

  const readDropEntry = async (entry: FileSystemEntry): Promise<Array<{ file: File; path: string }>> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) =>
        (entry as FileSystemFileEntry).file(resolve, reject),
      );
      return [{ file, path: entry.fullPath.replace(/^\//, '') }];
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const children: FileSystemEntry[] = [];
    while (true) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
        reader.readEntries(resolve, reject),
      );
      if (!batch.length) break;
      children.push(...batch);
    }
    const nested = await Promise.all(children.map(readDropEntry));
    return nested.flat();
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (running) return;
    const droppedItems = Array.from(e.dataTransfer.items || [])
      .map((item) => item.webkitGetAsEntry?.())
      .filter((x): x is FileSystemEntry => Boolean(x));

    if (droppedItems.length) {
      const collected = (await Promise.all(droppedItems.map(readDropEntry))).flat();
      ingestFiles(collected);
    } else {
      const files = Array.from(e.dataTransfer.files).map((file) => ({
        file,
        path: file.name,
      }));
      ingestFiles(files);
    }
  };

  const updateEntry = (uid: string, patch: Partial<QueueEntry>) => {
    setEntries((prev) => prev.map((item) => (item.uid === uid ? { ...item, ...patch } : item)));
  };

  const runQueue = async (targetStates: Array<QueueEntry['state']>) => {
    if (running) return;
    setRunning(true);
    stopFlagRef.current = false;

    const snapshot = entries.filter((e) => targetStates.includes(e.state));
    let successCount = 0;

    for (const item of snapshot) {
      if (stopFlagRef.current) {
        updateEntry(item.uid, { state: 'paused', statusText: 'Pausado · pode retomar' });
        continue;
      }
      updateEntry(item.uid, { state: 'sending', progress: 0, statusText: 'Enviando vídeo...' });

      const form = new FormData();
      form.set('token', item.token);
      const derivedTitle = item.title.trim() || cleanTitleFromFilename(item.file.name);
      form.set('title', derivedTitle);
      form.set(
        'destination',
        item.destination === '__new__'
          ? `name:${item.newModuleName.trim() || 'Aulas'}`
          : item.destination,
      );
      form.set('video', item.file);
      if (item.topic.trim()) form.set('topic', item.topic.trim());
      if (item.subtitleFile) form.set('subtitle', item.subtitleFile);
      if (item.promptText.trim()) form.set('prompt', item.promptText.trim());

      try {
        const res = await uploadWithProgress<{ lesson: number }>(
          `/api/admin/courses/${courseId}/upload-queue`,
          'POST',
          form,
          (pct) => {
            updateEntry(item.uid, {
              progress: pct,
              statusText: pct >= 100 ? 'Validando vídeo no servidor...' : `Enviando ${pct}%`,
            });
          },
        );
        successCount++;
        updateEntry(item.uid, {
          state: 'done',
          progress: 100,
          statusText: 'Aula criada!',
          createdLessonId: res.lesson,
        });
      } catch (err) {
        updateEntry(item.uid, {
          state: 'failed',
          statusText: err instanceof ApiError ? err.message : 'Falha no envio',
        });
      }
    }

    setRunning(false);
    if (successCount > 0) {
      notify(`${successCount} vídeo(s) enviado(s) com sucesso!`, 'success');
      onUploaded();
    }
  };

  const folderModules = Array.from(
    new Set(
      entries
        .map((e) => e.destination)
        .filter((d) => d.startsWith('name:'))
        .map((d) => d.slice(5)),
    ),
  );

  return (
    <div className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-[var(--ink)]">
            <UploadCloud className="h-5 w-5 text-[var(--accent)]" />
            Envio Rápido de Vídeos em Lote
          </h3>
          <p className="text-xs text-[var(--muted)]">
            Arraste vários vídeos ou uma pasta inteira (subpastas viram módulos e legendas .vtt/.srt/.txt com o mesmo nome são pareadas automaticamente).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs font-medium text-[var(--muted)]">
            <span>Módulo padrão:</span>
            <select
              value={defaultDestination}
              onChange={(e) => setDefaultDestination(e.target.value)}
              className="rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
            >
              {modules.map((m) => (
                <option key={m.id} value={`id:${m.id}`}>
                  {m.title}
                </option>
              ))}
              <option value="name:Aulas">Aulas (criar se não existir)</option>
            </select>
          </label>
          <input
            type="text"
            list="batch-topics-datalist"
            value={defaultTopic}
            onChange={(e) => setDefaultTopic(e.target.value)}
            placeholder="Módulo interno padrão (opcional)"
            className="w-56 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
          />
          <datalist id="batch-topics-datalist">
            {allExistingTopics.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </div>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!running) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition ${
          dragging
            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
            : 'border-[var(--line)] bg-[var(--surface-muted)]/40'
        }`}
      >
        <input
          ref={filesInputRef}
          type="file"
          multiple
          accept=".mp4,.webm,.mov,.m4v,.mkv,.ogv,.vtt,.srt,.txt"
          className="hidden"
          onChange={(e) => {
            const list = Array.from(e.target.files || []).map((file) => ({
              file,
              path: file.name,
            }));
            if (list.length) ingestFiles(list);
            e.target.value = '';
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          webkitdirectory=""
          className="hidden"
          onChange={(e) => {
            const list = Array.from(e.target.files || []).map((file) => ({
              file,
              path: file.webkitRelativePath || file.name,
            }));
            if (list.length) ingestFiles(list);
            e.target.value = '';
          }}
        />

        <p className="text-sm font-semibold text-[var(--ink)]">
          Arraste vídeos ou pastas de aulas aqui
        </p>
        <p className="mt-1 text-xs text-[var(--muted)]">
          Formatos: MP4, WebM, MOV, MKV • Legendas automáticas: .vtt, .srt, .txt
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2.5">
          <button
            type="button"
            disabled={running}
            onClick={() => filesInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
          >
            <UploadCloud className="h-4 w-4 text-[var(--accent)]" />
            Selecionar vídeos
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => folderInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
          >
            <FolderUp className="h-4 w-4 text-[var(--accent)]" />
            Escolher pasta do PC
          </button>
        </div>
      </div>

      {entries.length > 0 && (
        <div className="space-y-3">
          <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)]">
            {entries.map((item) => (
              <div key={item.uid} className="space-y-2.5 p-3.5">
                <div className="grid gap-2.5 sm:grid-cols-[1.3fr_1fr_auto]">
                  <div className="space-y-1">
                    <input
                      type="text"
                      disabled={running || item.state === 'done'}
                      value={item.title}
                      onChange={(e) => updateEntry(item.uid, { title: e.target.value })}
                      placeholder={`Automático: ${cleanTitleFromFilename(item.file.name)}`}
                      className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1.5 text-sm font-medium text-[var(--ink)] disabled:opacity-60"
                    />
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted)]">
                      <span className="truncate">{item.relativePath}</span>
                      <span>• {formatBytes(item.file.size)}</span>
                      {item.subtitleFile && (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                          <FileText className="h-3 w-3" />
                          {item.subtitleFile.name}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <select
                      disabled={running || item.state === 'done'}
                      value={item.destination}
                      onChange={(e) => updateEntry(item.uid, { destination: e.target.value })}
                      className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1.5 text-xs text-[var(--ink)] disabled:opacity-60"
                    >
                      {modules.map((m) => (
                        <option key={m.id} value={`id:${m.id}`}>
                          Módulo: {m.title}
                        </option>
                      ))}
                      {folderModules.map((name) => (
                        <option key={`name:${name}`} value={`name:${name}`}>
                          + Criar módulo: {name}
                        </option>
                      ))}
                      <option value="__new__">+ Outro novo módulo...</option>
                    </select>
                    {item.destination === '__new__' && (
                      <input
                        type="text"
                        disabled={running || item.state === 'done'}
                        value={item.newModuleName}
                        onChange={(e) => updateEntry(item.uid, { newModuleName: e.target.value })}
                        placeholder="Nome do novo módulo"
                        className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-xs text-[var(--ink)]"
                      />
                    )}
                    <input
                      type="text"
                      list="batch-topics-datalist"
                      disabled={running || item.state === 'done'}
                      value={item.topic}
                      onChange={(e) => updateEntry(item.uid, { topic: e.target.value })}
                      placeholder="Módulo interno (ex: Comece por aqui)"
                      className="w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-xs text-[var(--ink)]"
                    />
                  </div>

                  <div className="flex items-start justify-end gap-1.5">
                    {item.createdLessonId && (
                      <button
                        type="button"
                        onClick={() => onEditLesson(item.createdLessonId!)}
                        className="rounded-lg bg-[var(--accent-soft)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                      >
                        Editar aula
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={running || item.state === 'sending'}
                      onClick={() =>
                        setEntries((prev) => prev.filter((e) => e.uid !== item.uid))
                      }
                      className="rounded-lg p-1.5 text-[var(--muted)] hover:text-[var(--danger)] disabled:opacity-40"
                      title="Remover da fila"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {item.state !== 'done' && (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-[var(--muted)] hover:text-[var(--accent)]">
                      <Sparkles className="mr-1 inline h-3 w-3" />
                      Opcional: adicionar prompt para copiar antes de enviar
                    </summary>
                    <textarea
                      rows={2}
                      disabled={running}
                      value={item.promptText}
                      onChange={(e) => updateEntry(item.uid, { promptText: e.target.value })}
                      placeholder="Cole o prompt principal desta aula..."
                      className="mt-2 w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] p-2 font-mono text-xs text-[var(--ink)]"
                    />
                  </details>
                )}

                <div className="flex items-center gap-3">
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--surface-muted)]">
                    <div
                      className={`h-full transition-all ${
                        item.state === 'failed'
                          ? 'bg-[var(--danger)]'
                          : item.state === 'done'
                            ? 'bg-[var(--success)]'
                            : 'bg-[var(--accent)]'
                      }`}
                      style={{ width: `${item.progress}%` }}
                    />
                  </div>
                  <span
                    className={`flex items-center gap-1 text-xs font-medium ${
                      item.state === 'failed'
                        ? 'text-[var(--danger)]'
                        : item.state === 'done'
                          ? 'text-[var(--success)]'
                          : 'text-[var(--muted)]'
                    }`}
                  >
                    {item.state === 'done' && <CheckCircle2 className="h-3.5 w-3.5" />}
                    {item.statusText}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={running || !entries.some((e) => e.state === 'ready' || e.state === 'paused')}
                onClick={() => void runQueue(['ready', 'paused'])}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                Enviar fila ({entries.filter((e) => e.state === 'ready' || e.state === 'paused').length})
              </button>

              {entries.some((e) => e.state === 'failed') && (
                <button
                  type="button"
                  disabled={running}
                  onClick={() => void runQueue(['failed'])}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Repetir falhas
                </button>
              )}

              {running && (
                <button
                  type="button"
                  onClick={() => {
                    stopFlagRef.current = true;
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2 text-xs font-semibold text-[var(--danger)]"
                >
                  <Square className="h-3.5 w-3.5" />
                  Parar após atual
                </button>
              )}
            </div>

            {!running && (
              <button
                type="button"
                onClick={() => setEntries([])}
                className="text-xs font-medium text-[var(--muted)] hover:text-[var(--danger)]"
              >
                Limpar fila
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
