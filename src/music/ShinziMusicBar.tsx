import React, { useState, useEffect } from 'react';
import { Play, Pause, SkipForward, X, Music } from 'lucide-react';
import { shinziMusicService, MusicPlayerState } from './shinziMusicService';
import './ShinziMusicBar.css';

interface ShinziMusicBarProps {
  onOpenMusic: () => void;
}

export default function ShinziMusicBar({ onOpenMusic }: ShinziMusicBarProps) {
  const [playerState, setPlayerState] = useState<MusicPlayerState>(shinziMusicService.getState());
  const [isDismissed, setIsDismissed] = useState(false);

  useEffect(() => {
    const unsub = shinziMusicService.subscribe((state) => {
      setPlayerState(state);
      if (state.isPlaying) {
        setIsDismissed(false);
      }
    });
    return () => unsub();
  }, []);

  if (!playerState.currentTrack || isDismissed) {
    return null;
  }

  const handleTogglePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    shinziMusicService.togglePlay();
  };

  const handleNext = (e: React.MouseEvent) => {
    e.stopPropagation();
    shinziMusicService.playNext();
  };

  const handleDismiss = (e: React.MouseEvent) => {
    e.stopPropagation();
    shinziMusicService.pause();
    setIsDismissed(true);
  };

  const currentDuration = playerState.duration || playerState.currentTrack?.durationSeconds || 180;
  const progressRatio = currentDuration > 0
    ? Math.min(1, Math.max(0, playerState.currentTime / currentDuration))
    : 0;

  return (
    <aside
      className={`sh-global-music-bar ${playerState.isPlaying ? 'playing' : ''}`}
      onClick={onOpenMusic}
      title="Open Shinzi Music"
      aria-label="Now playing music bar"
    >
      {/* Top thin progress line */}
      <div className="sh-global-music-progress">
        <div
          className="sh-global-music-fill"
          style={{ width: `${progressRatio * 100}%` }}
        />
      </div>

      <div className="sh-global-left">
        <div className="sh-global-thumb">
          {playerState.currentTrack.thumbnail ? (
            <img
              src={playerState.currentTrack.thumbnail}
              alt={playerState.currentTrack.title}
            />
          ) : (
            <Music size={18} color="#fff" />
          )}

          {playerState.isPlaying && (
            <div className="sh-global-bars">
              <span className="sh-mini-bar" />
              <span className="sh-mini-bar" />
              <span className="sh-mini-bar" />
            </div>
          )}
        </div>

        <div className="sh-global-text">
          <span className="sh-global-title">{playerState.currentTrack.title}</span>
          <span className="sh-global-artist">{playerState.currentTrack.artist}</span>
        </div>
      </div>

      <div className="sh-global-controls">
        <button
          type="button"
          className="sh-global-btn play"
          onClick={handleTogglePlay}
          title={playerState.isPlaying ? 'Pause' : 'Play'}
        >
          {playerState.isPlaying ? (
            <Pause size={16} fill="#fff" />
          ) : (
            <Play size={16} fill="#fff" style={{ marginLeft: 2 }} />
          )}
        </button>

        <button
          type="button"
          className="sh-global-btn"
          onClick={handleNext}
          title="Next track"
        >
          <SkipForward size={16} />
        </button>

        <button
          type="button"
          className="sh-global-btn close"
          onClick={handleDismiss}
          title="Close player"
        >
          <X size={15} />
        </button>
      </div>
    </aside>
  );
}
