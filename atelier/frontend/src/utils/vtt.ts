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
