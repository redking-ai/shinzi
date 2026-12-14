import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, Heart, Music } from 'lucide-react';
import { shinziMusicService, MusicPlayerState } from './shinziMusicService';
import './ShinziMusicBar.css';

interface ShinziMusicBarProps {
  onOpenMusic: () => void;
}

export const ShinziMusicBar: React.FC<ShinziMusicBarProps> = ({ onOpenMusic }) => {
  const [state, setState] = useState<MusicPlayerState>(() => shinziMusicService.getState());
  const miniVideoRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsub = shinziMusicService.subscribe(setState);
    return () => { unsub(); };
  }, []);

  // Dock live video into global bottom bar thumbnail when minimized in Video mode
  useEffect(() => {
    const modalOpen = Boolean(document.querySelector('.sh-music-backdrop'));
    if (!modalOpen && !state.isExpanded && state.isVideoMode && state.currentTrack && miniVideoRef.current) {
      shinziMusicService.dockVideo(miniVideoRef.current);
    } else if (!modalOpen) {
      shinziMusicService.dockVideo(null);
    }
  }, [state.isExpanded, state.isVideoMode, state.currentTrack?.id]);

  if (!state.currentTrack) return null;

  const progressPct = state.duration > 0 ? Math.min(100, (state.currentTime / state.duration) * 100) : 0;
  const isFav = shinziMusicService.isFavorite(state.currentTrack.id);

  const handleOpenPlayer = () => {
    shinziMusicService.setExpanded(true);
    onOpenMusic();
  };

  return (
    <div className="shm-mini-bar" onClick={handleOpenPlayer} role="button" tabIndex={0}>
      {/* Pure White Top Progress Bar */}
      <div className="shm-mini-progress-track">
        <div className="shm-mini-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      <div className="shm-mini-content">
        <div className="shm-mini-thumb-wrap" style={{ position: 'relative' }}>
          {state.currentTrack.thumbnail ? (
            <img src={state.currentTrack.thumbnail} alt="" className="shm-mini-thumb" />
          ) : (
            <div className="shm-mini-thumb shm-mini-thumb-fallback">
              <Music size={16} />
            </div>
          )}
          {state.isVideoMode && (
            <div
              ref={miniVideoRef}
              style={{
                position: 'absolute',
                inset: 0,
                overflow: 'hidden',
                borderRadius: 'inherit',
                pointerEvents: 'none',
              }}
            />
          )}
        </div>

        <div className="shm-mini-info">
          <div className="shm-mini-title">{state.currentTrack.title}</div>
          <div className="shm-mini-artist">{state.currentTrack.artist}</div>
        </div>

        <div className="shm-mini-controls" onClick={(e) => e.stopPropagation()}>
          <button
            className={`shm-mini-btn ${isFav ? 'fav-active' : ''}`}
            onClick={() => shinziMusicService.toggleFavorite(state.currentTrack!)}
            aria-label={isFav ? 'Remove from Favorites' : 'Save to Favorites'}
          >
            <Heart size={18} fill={isFav ? '#ffffff' : 'none'} />
          </button>

          <button
            className="shm-mini-btn shm-mini-play-btn"
            onClick={() => shinziMusicService.togglePlay()}
            aria-label={state.isPlaying ? 'Pause' : 'Play'}
          >
            {state.isPlaying ? (
              <Pause size={18} fill="currentColor" />
            ) : (
              <Play size={18} fill="currentColor" style={{ marginLeft: 1 }} />
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
