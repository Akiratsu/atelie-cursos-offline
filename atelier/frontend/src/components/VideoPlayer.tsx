import React, { useEffect, useRef } from 'react';
import { Play } from 'lucide-react';
import {
  MediaCaptionsButton,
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

interface VideoPlayerProps {
  src: string;
  subtitleVttUrl?: string | null;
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

export function VideoPlayer({
  src,
  subtitleVttUrl,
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

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.playbackRate = playbackRate;
  }, [playbackRate, src, videoRef]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !subtitleVttUrl) return;
    const applyTrackMode = () => {
      const track = vid.textTracks?.[0];
      if (track) {
        track.mode = autoCaptions ? 'showing' : 'disabled';
      }
    };
    vid.addEventListener('loadedmetadata', applyTrackMode);
    applyTrackMode();
    return () => {
      vid.removeEventListener('loadedmetadata', applyTrackMode);
    };
  }, [subtitleVttUrl, autoCaptions, src, videoRef]);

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

  return (
    <div className="relative overflow-hidden rounded-2xl border border-[var(--line)] bg-[#07070c] shadow-lg">
      <MediaController
        ref={(el: unknown) => {
          controllerRef.current = el as HTMLElement | null;
        }}
        className="atelie-player"
        hotkeys="noarrowleft noarrowright"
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
          {subtitleVttUrl && (
            <track
              key={subtitleVttUrl}
              kind="subtitles"
              src={subtitleVttUrl}
              srcLang="pt"
              label="Legendas"
              default={autoCaptions}
            />
          )}
        </video>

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

        <MediaControlBar className="w-full bg-gradient-to-t from-black/95 via-black/75 to-transparent px-3 pt-4 pb-2">
          <MediaPlayButton />
          <MediaSeekBackwardButton seekOffset={10} />
          <MediaSeekForwardButton seekOffset={10} />
          <MediaMuteButton />
          <MediaVolumeRange />
          <MediaTimeDisplay showDuration />
          <MediaTimeRange className="flex-1" />
          {subtitleVttUrl && <MediaCaptionsButton />}
          <MediaPlaybackRateButton rates={[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]} />
          <MediaPipButton />
          <MediaFullscreenButton />
        </MediaControlBar>
      </MediaController>
    </div>
  );
}
