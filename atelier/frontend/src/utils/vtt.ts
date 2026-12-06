export interface TranscriptCue {
  index: number;
  startSeconds: number | null;
  endSeconds: number | null;
  timeLabel: string;
  text: string;
}

function parseStamp(raw: string): number {
  const match = raw.match(/(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{1,3})/);
  if (!match) return 0;
  const [, hours = '0', mins, secs, frac] = match;
  return Number(hours) * 3600 + Number(mins) * 60 + Number(secs) + Number(`0.${frac}`);
}

export function parseTranscript(rawText: string): { timed: boolean; cues: TranscriptCue[] } {
  const text = (rawText || '').trim();
  if (!text) return { timed: false, cues: [] };

  const hasTimestamps = /\d{2}:\d{2}[.,]\d+\s*-->/.test(text);
  if (!hasTimestamps) {
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    return {
      timed: false,
      cues: lines.map((line, index) => ({
        index,
        startSeconds: null,
        endSeconds: null,
        timeLabel: '',
        text: line,
      })),
    };
  }

  const blocks = text
    .replace(/^WEBVTT[^\n]*\n+/i, '')
    .split(/\r?\n\s*\r?\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  const cues: TranscriptCue[] = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim());
    const timingIdx = lines.findIndex((l) => /\d{2}:\d{2}[.,]\d+\s*-->/.test(l));
    if (timingIdx === -1) continue;
    const timingLine = lines[timingIdx];
    const [startRaw, endRaw = ''] = timingLine.split('-->').map((s) => s.trim());
    const startSeconds = parseStamp(startRaw);
    const endSeconds = endRaw ? parseStamp(endRaw) : null;
    const content = lines.slice(timingIdx + 1).join(' ').trim();
    if (!content) continue;
    const mins = Math.floor(startSeconds / 60);
    const secs = Math.floor(startSeconds % 60);
    const hours = Math.floor(mins / 60);
    const timeLabel = hours
      ? `${hours}:${String(mins % 60).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
      : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    cues.push({
      index: cues.length,
      startSeconds,
      endSeconds,
      timeLabel,
      text: content,
    });
  }
  return { timed: cues.length > 0, cues };
}

export function hasTimedSubtitles(rawText: string): boolean {
  return /\d{2}:\d{2}[.,]\d+\s*-->/.test(rawText || '');
}

function formatHms(seconds: number, decimalSep: '.' | ','): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const whole = Math.floor(safe);
  const ms = Math.round((safe - whole) * 1000) % 1000;
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${decimalSep}${String(ms).padStart(3, '0')}`;
}

export function formatTranscriptForCopy(
  rawText: string,
  format: 'txt' | 'srt' | 'vtt',
): string {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return '';
  const parsed = parseTranscript(trimmed);
  if (format === 'txt') {
    if (!parsed.timed) return trimmed;
    return parsed.cues.map((c) => c.text).join('\n');
  }
  if (!parsed.timed) {
    return trimmed;
  }
  if (format === 'vtt') {
    const body = parsed.cues
      .map((c) => {
        const start = c.startSeconds ?? 0;
        const end = c.endSeconds ?? start + 3;
        return `${formatHms(start, '.')} --> ${formatHms(end, '.')}\n${c.text}`;
      })
      .join('\n\n');
    return `WEBVTT\n\n${body}`;
  }
  // SRT format
  return parsed.cues
    .map((c, idx) => {
      const start = c.startSeconds ?? 0;
      const end = c.endSeconds ?? start + 3;
      return `${idx + 1}\n${formatHms(start, ',')} --> ${formatHms(end, ',')}\n${c.text}`;
    })
    .join('\n\n');
}
