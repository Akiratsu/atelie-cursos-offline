import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Captions,
  Check,
  Languages,
  Play,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  MediaControlBar,
  MediaController,
  MediaFullscreenButton,
  MediaMuteButton,
  MediaPipButton,
  MediaPlayButton,
  MediaPlaybackRateButton,
  MediaSeekBackwardButton,
  MediaSeekForwardButton,
  MediaTimeDisplay,
  MediaTimeRange,
  MediaVolumeRange,
} from 'media-chrome/react';

import type { StudentSubtitleTrack } from '../types';

interface VideoPlayerProps {
  src: string;
  subtitleVttUrl?: string | null;
  subtitleTracks?: StudentSubtitleTrack[];
  autoCaptions?: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  playing: boolean;
  playbackRate: number;
  onPlayStateChange: (playing: boolean) => void;
  onTimeUpdate: (time: number) => void;
  onDurationChange: (duration: number) => void;
  onPauseSave: () => void;
  onSeekedSave: () => void;
  onEnded: () => void;
}

type SubtitleSizeId = '75' | '100' | '125' | '150' | '200';
type SubtitleFontId = 'sans' | 'serif' | 'mono';
type SubtitleBgId = 'default' | 'solid' | 'soft' | 'none' | 'light';

interface SubtitleStylePrefs {
  size: SubtitleSizeId;
  color: string;
  bg: SubtitleBgId;
  font: SubtitleFontId;
  bottomPct: number;
}

const SUB_PREFS_STORAGE_KEY = 'atelie_subtitle_prefs_v1';
const SUB_LANG_STORAGE_KEY = 'atelie_preferred_sub_lang_v1';

const DEFAULT_SUB_PREFS: SubtitleStylePrefs = {
  size: '100',
  color: '#ffffff',
  bg: 'default',
  font: 'sans',
  bottomPct: 6,
};

const SIZE_OPTIONS: Array<{ id: SubtitleSizeId; label: string; css: string; previewPx: number }> = [
  { id: '75', label: '75%', css: 'clamp(12px, 1.45cqw, 20px)', previewPx: 11 },
  { id: '100', label: '100%', css: 'clamp(15px, 1.9cqw, 28px)', previewPx: 14 },
  { id: '125', label: '125%', css: 'clamp(19px, 2.35cqw, 36px)', previewPx: 17 },
  { id: '150', label: '150%', css: 'clamp(23px, 2.85cqw, 44px)', previewPx: 20 },
  { id: '200', label: '200%', css: 'clamp(28px, 3.5cqw, 56px)', previewPx: 24 },
];

const COLOR_OPTIONS = [
  { id: '#ffffff', label: 'Branco' },
  { id: '#fde047', label: 'Amarelo' },
  { id: '#67e8f9', label: 'Ciano' },
  { id: '#86efac', label: 'Verde' },
  { id: '#f9a8d4', label: 'Rosa' },
  { id: '#111827', label: 'Preto' },
];

const BG_OPTIONS: Array<{ id: SubtitleBgId; label: string; css: string; shadow: string }> = [
  {
    id: 'default',
    label: 'Padrão (82%)',
    css: 'rgba(8, 8, 16, 0.82)',
    shadow: '0 1px 4px rgba(0, 0, 0, 0.85)',
  },
  {
    id: 'solid',
    label: 'Sólido',
    css: 'rgba(0, 0, 0, 0.96)',
    shadow: 'none',
  },
  {
    id: 'soft',
    label: 'Suave',
    css: 'rgba(8, 8, 16, 0.45)',
    shadow: '0 1px 6px rgba(0, 0, 0, 0.95)',
  },
  {
    id: 'none',
    label: 'Sem fundo',
    css: 'transparent',
    shadow: '0 2px 6px #000000, 0 0 3px #000000, 1px 1px 2px #000000',
  },
  {
    id: 'light',
    label: 'Claro',
    css: 'rgba(255, 255, 255, 0.92)',
    shadow: 'none',
  },
];

const FONT_OPTIONS: Array<{ id: SubtitleFontId; label: string; css: string }> = [
  { id: 'sans', label: 'Padrão', css: 'var(--font-sans)' },
  { id: 'serif', label: 'Serifa', css: 'var(--font-serif)' },
  { id: 'mono', label: 'Mono', css: 'var(--font-mono)' },
];

const POSITION_PRESETS = [
  { pct: 6, label: 'Base (6%)' },
  { pct: 12, label: 'Acima (12%)' },
  { pct: 20, label: 'Médio (20%)' },
  { pct: 32, label: 'Alto (32%)' },
];

function clampBottomPct(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return DEFAULT_SUB_PREFS.bottomPct;
  return Math.max(2, Math.min(82, Math.round(num)));
}

function loadSubtitlePrefs(): SubtitleStylePrefs {
  try {
    const raw = window.localStorage.getItem(SUB_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_SUB_PREFS;
    const parsed = JSON.parse(raw) as Partial<SubtitleStylePrefs>;
    return {
      size: SIZE_OPTIONS.some((o) => o.id === parsed.size) ? parsed.size! : DEFAULT_SUB_PREFS.size,
      color: COLOR_OPTIONS.some((c) => c.id === parsed.color) ? parsed.color! : DEFAULT_SUB_PREFS.color,
      bg: BG_OPTIONS.some((b) => b.id === parsed.bg) ? parsed.bg! : DEFAULT_SUB_PREFS.bg,
      font: FONT_OPTIONS.some((f) => f.id === parsed.font) ? parsed.font! : DEFAULT_SUB_PREFS.font,
      bottomPct:
        parsed.bottomPct !== undefined ? clampBottomPct(parsed.bottomPct) : DEFAULT_SUB_PREFS.bottomPct,
    };
  } catch {
    return DEFAULT_SUB_PREFS;
  }
}

function cleanCueText(raw: string): string {
  return raw.replace(/<\/?[^>]+>/g, '').trim();
}

export function VideoPlayer({
  src,
  subtitleVttUrl,
  subtitleTracks,
  autoCaptions = true,
  videoRef,
  playing,
  playbackRate,
  onPlayStateChange,
  onTimeUpdate,
  onDurationChange,
  onPauseSave,
  onSeekedSave,
  onEnded,
}: VideoPlayerProps) {
  const controllerRef = useRef<HTMLElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const langMenuRef = useRef<HTMLDivElement | null>(null);
  const langBtnRef = useRef<HTMLButtonElement | null>(null);
  const trackRefs = useRef<Record<string, HTMLTrackElement | null>>({});

  const effectiveTracks: StudentSubtitleTrack[] = useMemo(() => {
    if (subtitleTracks && subtitleTracks.length > 0) {
      return subtitleTracks;
    }
    if (subtitleVttUrl) {
      return [
        {
          id: 'default',
          name: 'legendas.vtt',
          lang: 'pt',
          label: 'Legendas',
          ext: '.vtt',
          url: subtitleVttUrl,
          default: true,
        },
      ];
    }
    return [];
  }, [subtitleTracks, subtitleVttUrl]);

  const hasSubtitles = effectiveTracks.length > 0;

  const [subPrefs, setSubPrefs] = useState<SubtitleStylePrefs>(() => loadSubtitlePrefs());
  const [subMenuOpen, setSubMenuOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [captionsOn, setCaptionsOn] = useState(autoCaptions);
  const [selectedTrackId, setSelectedTrackId] = useState<string>('');
  const [activeCueLines, setActiveCueLines] = useState<string[]>([]);
  const [inPip, setInPip] = useState(false);

  const trackSignature = effectiveTracks.map((t) => t.url).join('|');

  useEffect(() => {
    try {
      window.localStorage.setItem(SUB_PREFS_STORAGE_KEY, JSON.stringify(subPrefs));
    } catch {
      // Ignore storage errors in private contexts
    }
  }, [subPrefs]);

  useEffect(() => {
    setCaptionsOn(autoCaptions);
  }, [autoCaptions, src]);

  useEffect(() => {
    if (effectiveTracks.length === 0) {
      setSelectedTrackId('');
      setLangMenuOpen(false);
      setSubMenuOpen(false);
      return;
    }
    let savedLang = '';
    try {
      savedLang = window.localStorage.getItem(SUB_LANG_STORAGE_KEY) || '';
    } catch {
      savedLang = '';
    }
    setSelectedTrackId((prev) => {
      if (prev && effectiveTracks.some((t) => t.id === prev)) return prev;
      if (savedLang) {
        const byLang = effectiveTracks.find(
          (t) => (t.lang || '').toLowerCase() === savedLang.toLowerCase(),
        );
        if (byLang) return byLang.id;
      }
      const def = effectiveTracks.find((t) => t.default);
      return def ? def.id : effectiveTracks[0].id;
    });
  }, [trackSignature]);

  const activeTrackDesc = useMemo(() => {
    if (!effectiveTracks.length) return null;
    return effectiveTracks.find((t) => t.id === selectedTrackId) || effectiveTracks[0];
  }, [effectiveTracks, selectedTrackId]);

  const selectTrack = (track: StudentSubtitleTrack) => {
    setSelectedTrackId(track.id);
    setCaptionsOn(true);
    setLangMenuOpen(false);
    try {
      if (track.lang && track.lang !== 'und') {
        window.localStorage.setItem(SUB_LANG_STORAGE_KEY, track.lang.toLowerCase());
      }
    } catch {
      // Ignore storage errors
    }
  };

  useEffect(() => {
    if (!subMenuOpen && !langMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        menuRef.current?.contains(target) ||
        menuBtnRef.current?.contains(target) ||
        langMenuRef.current?.contains(target) ||
        langBtnRef.current?.contains(target)
      ) {
        return;
      }
      setSubMenuOpen(false);
      setLangMenuOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSubMenuOpen(false);
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [subMenuOpen, langMenuOpen]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.playbackRate = playbackRate;
  }, [playbackRate, src, videoRef]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !hasSubtitles || !activeTrackDesc) {
      setActiveCueLines([]);
      return;
    }

    const resolveActiveTextTrack = (): TextTrack | null => {
      const trackEl = trackRefs.current[activeTrackDesc.id];
      if (trackEl?.track) return trackEl.track;
      const list = Array.from(vid.textTracks || []);
      return (
        list.find(
          (t) =>
            t.label === activeTrackDesc.label &&
            (t.language || 'und') === (activeTrackDesc.lang || 'und'),
        ) ||
        list[0] ||
        null
      );
    };

    const syncCueLines = () => {
      const track = resolveActiveTextTrack();
      if (!track || !captionsOn) {
        setActiveCueLines([]);
        return;
      }
      const cues = Array.from(track.activeCues || []) as VTTCue[];
      const lines = cues
        .map((c) => cleanCueText(c.text || ''))
        .filter(Boolean);
      setActiveCueLines(lines);
    };

    const applyMode = () => {
      const activeTrack = resolveActiveTextTrack();
      const allTracks = Array.from(vid.textTracks || []);
      for (const tr of allTracks) {
        if (tr === activeTrack && captionsOn) {
          tr.mode = inPip ? 'showing' : 'hidden';
        } else {
          tr.mode = 'disabled';
        }
      }
      syncCueLines();
    };

    const onEnterPip = () => setInPip(true);
    const onLeavePip = () => setInPip(false);

    const bindTrack = () => {
      const allTracks = Array.from(vid.textTracks || []);
      for (const t of allTracks) {
        t.removeEventListener('cuechange', syncCueLines);
      }
      const activeTrack = resolveActiveTextTrack();
      if (activeTrack) {
        activeTrack.addEventListener('cuechange', syncCueLines);
      }
      applyMode();
    };

    vid.addEventListener('loadedmetadata', bindTrack);
    vid.addEventListener('loadeddata', bindTrack);
    vid.addEventListener('seeked', syncCueLines);
    vid.addEventListener('enterpictureinpicture', onEnterPip);
    vid.addEventListener('leavepictureinpicture', onLeavePip);
    vid.textTracks?.addEventListener?.('addtrack', bindTrack);
    bindTrack();

    return () => {
      vid.removeEventListener('loadedmetadata', bindTrack);
      vid.removeEventListener('loadeddata', bindTrack);
      vid.removeEventListener('seeked', syncCueLines);
      vid.removeEventListener('enterpictureinpicture', onEnterPip);
      vid.removeEventListener('leavepictureinpicture', onLeavePip);
      vid.textTracks?.removeEventListener?.('addtrack', bindTrack);
      for (const t of Array.from(vid.textTracks || [])) {
        t.removeEventListener('cuechange', syncCueLines);
      }
    };
  }, [trackSignature, activeTrackDesc?.id, captionsOn, inPip, src, videoRef, hasSubtitles]);

  const toggleCaptionsExplicit = () => {
    setCaptionsOn((prev) => !prev);
  };

  const toggleFullscreenFallback = async () => {
    const controller = controllerRef.current as
      | (HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    const vid = videoRef.current as
      | (HTMLVideoElement & {
          webkitRequestFullscreen?: () => Promise<void> | void;
          webkitEnterFullscreen?: () => void;
        })
      | null;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      if (controller?.requestFullscreen) {
        await controller.requestFullscreen();
        return;
      }
      if (controller?.webkitRequestFullscreen) {
        controller.webkitRequestFullscreen();
        return;
      }
      if (vid?.requestFullscreen) {
        await vid.requestFullscreen();
        return;
      }
      if (vid?.webkitEnterFullscreen) {
        vid.webkitEnterFullscreen();
      }
    } catch {
      if (vid?.requestFullscreen) {
        try {
          await vid.requestFullscreen();
        } catch {
          // Ignored if blocked by browser policy
        }
      }
    }
  };

  const activeSize = SIZE_OPTIONS.find((s) => s.id === subPrefs.size) || SIZE_OPTIONS[1];
  const activeBg = BG_OPTIONS.find((b) => b.id === subPrefs.bg) || BG_OPTIONS[0];
  const activeFont = FONT_OPTIONS.find((f) => f.id === subPrefs.font) || FONT_OPTIONS[0];

  const extraBottomPct = Math.max(0, subPrefs.bottomPct - DEFAULT_SUB_PREFS.bottomPct);
  const playerStyle: React.CSSProperties & Record<string, string> = {
    '--sub-size': activeSize.css,
    '--sub-color': subPrefs.color,
    '--sub-bg': activeBg.css,
    '--sub-shadow': activeBg.shadow,
    '--sub-font': activeFont.css,
    '--sub-extra-bottom': `${extraBottomPct}%`,
  };

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-[var(--line)] bg-black shadow-sm">
      <MediaController
        ref={(el: unknown) => {
          controllerRef.current = el as HTMLElement | null;
        }}
        className="atelie-player"
        style={playerStyle}
        hotkeys="nospace nok noj nol noarrowleft noarrowright"
      >
        <video
          slot="media"
          ref={videoRef}
          src={src}
          playsInline
          preload="metadata"
          crossOrigin="anonymous"
          onDoubleClick={() => void toggleFullscreenFallback()}
          onPlay={() => onPlayStateChange(true)}
          onPause={() => {
            onPlayStateChange(false);
            onPauseSave();
          }}
          onTimeUpdate={() => onTimeUpdate(videoRef.current?.currentTime || 0)}
          onDurationChange={() => onDurationChange(videoRef.current?.duration || 0)}
          onSeeked={onSeekedSave}
          onEnded={onEnded}
        >
          {effectiveTracks.map((tr) => (
            <track
              key={tr.url}
              ref={(el) => {
                trackRefs.current[tr.id] = el;
              }}
              kind="subtitles"
              src={tr.url}
              srcLang={tr.lang || 'und'}
              label={tr.label}
              default={Boolean(activeTrackDesc && tr.id === activeTrackDesc.id)}
            />
          ))}
        </video>

        {/* Custom positioned subtitle cue overlay (tracks native WebVTT cuechange without PiP conflict) */}
        {hasSubtitles && captionsOn && !inPip && activeCueLines.length > 0 && (
          <div
            aria-live="polite"
            {...({ noautohide: '' } as Record<string, string>)}
            className="atelie-subtitle-overlay"
          >
            {activeCueLines.map((line, idx) => (
              <span
                key={`${idx}-${line.slice(0, 24)}`}
                className="max-w-[92%] whitespace-pre-line rounded-md px-2.5 py-1 font-medium leading-snug"
                style={{
                  fontSize: activeSize.css,
                  color: subPrefs.color,
                  backgroundColor: activeBg.css,
                  textShadow: activeBg.shadow,
                  fontFamily: activeFont.css,
                }}
              >
                {line}
              </span>
            ))}
          </div>
        )}

        {!playing && (
          <button
            type="button"
            slot="centered-chrome"
            onClick={() => {
              const vid = videoRef.current;
              if (!vid) return;
              if (vid.paused) void vid.play();
              else vid.pause();
            }}
            aria-label="Reproduzir vídeo"
            className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-2xl transition hover:scale-105"
          >
            <Play className="ml-0.5 h-7 w-7 fill-current" />
          </button>
        )}

        {hasSubtitles && langMenuOpen && (
          <div
            ref={langMenuRef}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className="absolute right-12 bottom-14 z-30 w-56 rounded-2xl border border-white/15 bg-[#11121c]/95 p-2.5 text-xs text-white shadow-2xl backdrop-blur-md"
          >
            <div className="mb-1.5 flex items-center justify-between border-b border-white/10 px-1.5 pb-1.5">
              <span className="flex items-center gap-1.5 text-[11px] font-bold text-white">
                <Languages className="h-3.5 w-3.5 text-[var(--accent)]" />
                Idioma da Legenda
              </span>
              <button
                type="button"
                onClick={() => setLangMenuOpen(false)}
                className="rounded p-0.5 text-white/60 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  setCaptionsOn(false);
                  setLangMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[11px] transition ${
                  !captionsOn
                    ? 'bg-[var(--accent)] font-bold text-white'
                    : 'text-white/80 hover:bg-white/10'
                }`}
              >
                <span>Desativadas</span>
                {!captionsOn && <Check className="h-3.5 w-3.5" />}
              </button>
              {effectiveTracks.map((tr) => {
                const isSelected = captionsOn && activeTrackDesc?.id === tr.id;
                return (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() => selectTrack(tr)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[11px] transition ${
                      isSelected
                        ? 'bg-[var(--accent)] font-bold text-white'
                        : 'text-white/85 hover:bg-white/10'
                    }`}
                  >
                    <span className="truncate">{tr.label}</span>
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {hasSubtitles && subMenuOpen && (
          <div
            ref={menuRef}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className="absolute right-3 bottom-14 z-30 max-h-[calc(100%-4.5rem)] w-80 max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl border border-white/15 bg-[#11121c]/95 p-4 text-xs text-white shadow-2xl backdrop-blur-md"
          >
            <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-2.5">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span className="text-xs font-bold tracking-wide text-white">
                  Aparência das Legendas
                </span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSubPrefs(DEFAULT_SUB_PREFS)}
                  title="Restaurar padrão"
                  className="rounded-md p-1 text-white/65 hover:bg-white/10 hover:text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSubMenuOpen(false)}
                  className="rounded-md p-1 text-white/65 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mb-3 space-y-2 rounded-xl bg-white/5 px-3 py-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-white/85">Legendas (CC)</span>
                <button
                  type="button"
                  onClick={toggleCaptionsExplicit}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold transition ${
                    captionsOn
                      ? 'bg-[var(--accent)] text-white'
                      : 'bg-white/15 text-white/70 hover:bg-white/25'
                  }`}
                >
                  {captionsOn ? 'Ativadas' : 'Desativadas'}
                </button>
              </div>
              {effectiveTracks.length > 0 && (
                <div className="flex flex-wrap gap-1.5 border-t border-white/10 pt-2">
                  {effectiveTracks.map((tr) => {
                    const isSelected = captionsOn && activeTrackDesc?.id === tr.id;
                    return (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => selectTrack(tr)}
                        className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                          isSelected
                            ? 'bg-[var(--accent)] text-white'
                            : 'bg-white/10 text-white/80 hover:bg-white/20'
                        }`}
                      >
                        {tr.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Live Preview */}
            <div className="mb-3 flex min-h-12 items-center justify-center rounded-xl border border-white/10 bg-gradient-to-br from-slate-800 via-slate-900 to-black p-2.5 text-center">
              <span
                className="rounded px-2 py-0.5 leading-snug"
                style={{
                  fontSize: `${activeSize.previewPx}px`,
                  color: subPrefs.color,
                  backgroundColor: activeBg.css,
                  textShadow: activeBg.shadow,
                  fontFamily: activeFont.css,
                }}
              >
                Prévia da legenda · Subtitle
              </span>
            </div>

            <div className="space-y-3">
              {/* Vertical Position */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-white/75">
                    Posição na tela ({subPrefs.bottomPct}% da base)
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      title="Descer legenda"
                      onClick={() =>
                        setSubPrefs((p) => ({
                          ...p,
                          bottomPct: clampBottomPct(p.bottomPct - 3),
                        }))
                      }
                      className="inline-flex items-center gap-0.5 rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-white/85 hover:bg-white/20"
                    >
                      <ArrowDown className="h-3 w-3" />
                      Descer
                    </button>
                    <button
                      type="button"
                      title="Subir legenda"
                      onClick={() =>
                        setSubPrefs((p) => ({
                          ...p,
                          bottomPct: clampBottomPct(p.bottomPct + 3),
                        }))
                      }
                      className="inline-flex items-center gap-0.5 rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-white/85 hover:bg-white/20"
                    >
                      <ArrowUp className="h-3 w-3" />
                      Subir
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  min={2}
                  max={82}
                  step={1}
                  value={subPrefs.bottomPct}
                  onChange={(e) =>
                    setSubPrefs((p) => ({
                      ...p,
                      bottomPct: clampBottomPct(e.target.value),
                    }))
                  }
                  className="mb-1.5 h-1.5 w-full cursor-pointer accent-[var(--accent)]"
                />
                <div className="grid grid-cols-4 gap-1">
                  {POSITION_PRESETS.map((preset) => (
                    <button
                      key={preset.pct}
                      type="button"
                      onClick={() => setSubPrefs((p) => ({ ...p, bottomPct: preset.pct }))}
                      className={`rounded-lg py-1 text-[10px] font-semibold transition ${
                        subPrefs.bottomPct === preset.pct
                          ? 'bg-[var(--accent)] text-white'
                          : 'bg-white/10 text-white/80 hover:bg-white/20'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Font Size */}
              <div>
                <p className="mb-1.5 text-[11px] font-semibold text-white/75">Tamanho</p>
                <div className="grid grid-cols-5 gap-1">
                  {SIZE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSubPrefs((p) => ({ ...p, size: opt.id }))}
                      className={`rounded-lg py-1 text-[11px] font-semibold transition ${
                        subPrefs.size === opt.id
                          ? 'bg-[var(--accent)] text-white'
                          : 'bg-white/10 text-white/80 hover:bg-white/20'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Font Color */}
              <div>
                <p className="mb-1.5 text-[11px] font-semibold text-white/75">Cor do texto</p>
                <div className="flex flex-wrap items-center gap-2">
                  {COLOR_OPTIONS.map((c) => {
                    const selected = subPrefs.color === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        title={c.label}
                        onClick={() =>
                          setSubPrefs((p) => ({
                            ...p,
                            color: c.id,
                            bg: c.id === '#111827' && p.bg !== 'light' ? 'light' : p.bg,
                          }))
                        }
                        className={`h-6 w-6 rounded-full border-2 transition ${
                          selected
                            ? 'scale-110 border-[var(--accent)] ring-2 ring-[var(--accent)]/60'
                            : 'border-white/30 hover:scale-105'
                        }`}
                        style={{ backgroundColor: c.id }}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Background Opacity */}
              <div>
                <p className="mb-1.5 text-[11px] font-semibold text-white/75">Fundo da legenda</p>
                <div className="grid grid-cols-3 gap-1">
                  {BG_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSubPrefs((p) => ({ ...p, bg: opt.id }))}
                      className={`rounded-lg px-1.5 py-1 text-[11px] font-medium transition ${
                        subPrefs.bg === opt.id
                          ? 'bg-[var(--accent)] text-white'
                          : 'bg-white/10 text-white/80 hover:bg-white/20'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Font Family */}
              <div>
                <p className="mb-1.5 text-[11px] font-semibold text-white/75">Estilo da fonte</p>
                <div className="grid grid-cols-3 gap-1">
                  {FONT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSubPrefs((p) => ({ ...p, font: opt.id }))}
                      className={`rounded-lg py-1 text-[11px] font-medium transition ${
                        subPrefs.font === opt.id
                          ? 'bg-[var(--accent)] text-white'
                          : 'bg-white/10 text-white/80 hover:bg-white/20'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        <MediaControlBar className="relative z-20 w-full bg-gradient-to-t from-black/95 via-black/75 to-transparent px-3 pt-4 pb-2">
          <MediaPlayButton />
          <MediaSeekBackwardButton seekOffset={10} />
          <MediaSeekForwardButton seekOffset={10} />
          <MediaMuteButton />
          <MediaVolumeRange />
          <MediaTimeDisplay showDuration />
          <MediaTimeRange className="flex-1" />
          {hasSubtitles && (
            <button
              type="button"
              onClick={toggleCaptionsExplicit}
              title={captionsOn ? 'Desativar legendas' : 'Ativar legendas'}
              aria-label="Alternar legendas"
              aria-pressed={captionsOn}
              className={`flex h-10 items-center justify-center rounded-md px-2 text-white transition hover:bg-white/15 ${
                captionsOn ? 'text-[var(--accent)]' : 'opacity-70'
              }`}
            >
              <Captions className="h-4 w-4" />
            </button>
          )}
          {hasSubtitles && (effectiveTracks.length > 1 || (activeTrackDesc?.lang && activeTrackDesc.lang !== 'und')) && (
            <button
              ref={langBtnRef}
              type="button"
              onClick={() => {
                setLangMenuOpen((prev) => !prev);
                setSubMenuOpen(false);
              }}
              title={`Idioma da legenda: ${activeTrackDesc?.label || 'Padrão'}`}
              aria-label="Selecionar idioma da legenda"
              className={`flex h-10 items-center gap-1 rounded-md px-2 text-[11px] font-bold text-white uppercase transition hover:bg-white/15 ${
                langMenuOpen ? 'bg-white/20 text-[var(--accent)]' : 'text-white/90'
              }`}
            >
              <Languages className="h-3.5 w-3.5" />
              <span>
                {activeTrackDesc?.lang && activeTrackDesc.lang !== 'und'
                  ? activeTrackDesc.lang.toUpperCase()
                  : 'CC'}
              </span>
            </button>
          )}
          {hasSubtitles && (
            <button
              ref={menuBtnRef}
              type="button"
              onClick={() => {
                setSubMenuOpen((prev) => !prev);
                setLangMenuOpen(false);
              }}
              title="Idioma, estilo e posição da legenda"
              aria-label="Personalizar legendas"
              className={`flex h-10 items-center justify-center rounded-md px-2 text-white transition hover:bg-white/15 ${
                subMenuOpen ? 'bg-white/20 text-[var(--accent)]' : ''
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>
          )}
          <MediaPlaybackRateButton rates={[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]} />
          <MediaPipButton />
          <MediaFullscreenButton />
        </MediaControlBar>
      </MediaController>
    </div>
  );
}
