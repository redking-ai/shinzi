import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Music,
  ArrowRight,
  Play,
  Sliders,
  Search,
} from 'lucide-react';
import { doc, updateDoc, setDoc, deleteDoc, deleteField, serverTimestamp } from 'firebase/firestore';
import { db } from './firebaseConfig';
import { NoteSong, UserNote, noteAudioService } from './noteAudioService';
import { searchMusic, saveRecentSearch, getRecentSearches, MusicSearchResult } from './noteMusicService';
import { useResolvedAvatarUri } from './Chat';
import './NoteModal.css';

interface NoteModalProps {
  currentUserUid: string;
  avatarUrl?: string;
  profileAssetId?: string;
  initialNote?: UserNote | null;
  onClose: () => void;
  onSaved: (note: UserNote | null) => void;
}

// Generate static simulated waveform bar heights
const WAVEFORM_HEIGHTS = [
  12, 18, 24, 16, 28, 22, 14, 30, 26, 18, 32, 20, 16, 28, 22, 34, 18, 24, 30,
  16, 20, 28, 22, 32, 26, 18, 14, 22, 30, 24, 18, 26, 20, 14, 18, 24, 16, 20,
];

export default function NoteModal({
  currentUserUid,
  avatarUrl,
  profileAssetId,
  initialNote,
  onClose,
  onSaved,
}: NoteModalProps) {
  const { imageUri } = useResolvedAvatarUri(currentUserUid, avatarUrl, profileAssetId, false);
  const [noteText, setNoteText] = useState(initialNote?.text || '');
  const [selectedSong, setSelectedSong] = useState<NoteSong | null>(initialNote?.song || null);
  const [saving, setSaving] = useState(false);

  // Music search state
  const [showMusicSearch, setShowMusicSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MusicSearchResult[]>(() => getRecentSearches());
  const [searching, setSearching] = useState(false);
  const [activePreviewSong, setActivePreviewSong] = useState<MusicSearchResult | null>(null);

  // Scrubber state
  const [showScrubber, setShowScrubber] = useState(false);
  const [scrubbingSong, setScrubbingSong] = useState<MusicSearchResult | null>(null);
  const [startSeconds, setStartSeconds] = useState(0);

  // Audio player state
  const [audioState, setAudioState] = useState(noteAudioService.getState());
  const waveformRef = useRef<HTMLDivElement>(null);
  const isDraggingScrubber = useRef(false);

  useEffect(() => {
    const unsub = noteAudioService.subscribe((state) => {
      setAudioState(state);
    });
    return () => unsub();
  }, []);

  // Search trigger with debounce
  useEffect(() => {
    if (!showMusicSearch) return;

    if (!searchQuery.trim()) {
      setSearchResults(getRecentSearches());
      setSearching(false);
      return;
    }

    let isCancelled = false;
    setSearching(true);

    const timer = setTimeout(async () => {
      try {
        const results = await searchMusic(searchQuery);
        if (!isCancelled) {
          setSearchResults(results);
        }
      } catch (e) {
        console.warn('Search error:', e);
      } finally {
        if (!isCancelled) setSearching(false);
      }
    }, 400);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, showMusicSearch]);

  const handleClose = () => {
    noteAudioService.stopSnippet();
    onClose();
  };

  const handleShare = async () => {
    if (!noteText.trim() && !selectedSong) return;
    setSaving(true);

    const cleanSong = selectedSong ? {
      id: String(selectedSong.id || ''),
      title: String(selectedSong.title || ''),
      artist: String(selectedSong.artist || ''),
      thumbnail: String(selectedSong.thumbnail || ''),
      startSeconds: Number(selectedSong.startSeconds) || 0,
      duration: 30,
    } : null;

    const newNote: UserNote = {
      text: noteText.trim(),
      ...(cleanSong ? { song: cleanSong } : {}),
      createdAt: Date.now(),
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    };

    try {
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(`shinzi_note_${currentUserUid}`, JSON.stringify(newNote));
        } catch {}
      }

      // Write to both dedicated 'notes' collection and 'users' doc concurrently
      // Promise.allSettled ensures that a rejection in one never blocks the other
      await Promise.allSettled([
        setDoc(doc(db, 'notes', currentUserUid), newNote).catch((err) => {
          console.warn('NoteModal: Failed to write to notes collection:', err);
        }),
        setDoc(
          doc(db, 'users', currentUserUid),
          {
            note: newNote,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch((err) => {
          console.warn('NoteModal: Failed to write note to users doc:', err);
        }),
      ]);

      onSaved(newNote);
      handleClose();
    } catch (err) {
      console.error('Failed to share note:', err);
      onSaved(newNote);
      handleClose();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setSaving(true);
    try {
      if (typeof window !== 'undefined') {
        try {
          localStorage.removeItem(`shinzi_note_${currentUserUid}`);
        } catch {}
      }

      await Promise.allSettled([
        deleteDoc(doc(db, 'notes', currentUserUid)).catch((err) => {
          console.warn('NoteModal: Failed to delete from notes collection:', err);
        }),
        updateDoc(doc(db, 'users', currentUserUid), {
          note: deleteField(),
          updatedAt: serverTimestamp(),
        }).catch((err) => {
          console.warn('NoteModal: Failed to delete note from users doc:', err);
        }),
      ]);

      onSaved(null);
      handleClose();
    } catch (err) {
      console.error('Failed to delete note:', err);
      onSaved(null);
      handleClose();
    } finally {
      setSaving(false);
    }
  };

  // Previewing song in search list
  const handleSelectTrackForPreview = (track: MusicSearchResult) => {
    setActivePreviewSong(track);
    saveRecentSearch(track);
    noteAudioService.playSnippet(
      {
        id: track.id,
        title: track.title,
        artist: track.artist,
        thumbnail: track.thumbnail,
        startSeconds: 0,
        duration: 30,
      },
      `preview_${track.id}`
    );
  };

  const togglePreviewPlay = () => {
    if (!activePreviewSong) return;
    noteAudioService.playSnippet(
      {
        id: activePreviewSong.id,
        title: activePreviewSong.title,
        artist: activePreviewSong.artist,
        thumbnail: activePreviewSong.thumbnail,
        startSeconds: 0,
        duration: 30,
      },
      `preview_${activePreviewSong.id}`
    );
  };

  // Open 30s scrubber
  const handleProceedToScrubber = (track: MusicSearchResult) => {
    setScrubbingSong(track);
    saveRecentSearch(track);
    setStartSeconds(0);
    setShowScrubber(true);
    // Audition the 30-second start
    noteAudioService.playSnippet(
      {
        id: track.id,
        title: track.title,
        artist: track.artist,
        thumbnail: track.thumbnail,
        startSeconds: 0,
        duration: 30,
      },
      `scrubber_${track.id}`
    );
  };

  const updateScrubberFromClientX = (clientX: number) => {
    if (!waveformRef.current || !scrubbingSong) return;
    const rect = waveformRef.current.getBoundingClientRect();
    const clickX = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const ratio = clickX / rect.width;
    const totalSec = scrubbingSong.durationSeconds || 180;
    const maxStart = Math.max(1, totalSec - 30);
    const newStart = Math.round(ratio * maxStart);

    setStartSeconds(newStart);
    noteAudioService.playSnippet(
      {
        id: scrubbingSong.id,
        title: scrubbingSong.title,
        artist: scrubbingSong.artist,
        thumbnail: scrubbingSong.thumbnail,
        startSeconds: newStart,
        duration: 30,
      },
      `scrubber_${scrubbingSong.id}`
    );
  };

  const handleWaveformPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    isDraggingScrubber.current = true;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    updateScrubberFromClientX(e.clientX);
  };

  const handleWaveformPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingScrubber.current) return;
    updateScrubberFromClientX(e.clientX);
  };

  const handleWaveformPointerUp = () => {
    isDraggingScrubber.current = false;
  };

  const handleDoneScrubber = () => {
    if (!scrubbingSong) return;
    setSelectedSong({
      id: scrubbingSong.id,
      title: scrubbingSong.title,
      artist: scrubbingSong.artist,
      thumbnail: scrubbingSong.thumbnail,
      startSeconds,
      duration: 30,
    });
    noteAudioService.stopSnippet();
    setShowScrubber(false);
    setShowMusicSearch(false);
    setActivePreviewSong(null);
  };

  const canShare = Boolean(noteText.trim() || selectedSong);

  // Calculation for 30s selection window position
  const totalDuration = scrubbingSong?.durationSeconds || 180;
  const maxStart = Math.max(1, totalDuration - 30);
  const windowWidthPercent = Math.min(35, Math.max(22, (30 / totalDuration) * 100));
  const windowLeftPercent = (startSeconds / maxStart) * (100 - windowWidthPercent);

  const isScrubberPlaying =
    audioState.isPlaying &&
    scrubbingSong &&
    audioState.activeNoteId === `scrubber_${scrubbingSong.id}`;

  return (
    <div className="sh-note-modal-overlay">
      {/* Top Bar */}
      <div className="sh-note-modal-header">
        <button
          type="button"
          className="sh-note-modal-close-btn"
          onClick={handleClose}
          aria-label="Close"
        >
          <X size={20} />
        </button>

        <div className="sh-note-modal-header-actions">
          {initialNote && (
            <button
              type="button"
              className="sh-note-delete-btn"
              onClick={handleDelete}
              disabled={saving}
            >
              Delete
            </button>
          )}

          <button
            type="button"
            className="sh-note-share-btn"
            onClick={handleShare}
            disabled={!canShare || saving}
          >
            {saving ? 'Sharing...' : 'Share'}
          </button>
        </div>
      </div>

      {/* Center Body */}
      <div className="sh-note-modal-body">
        {/* Thought Bubble with Attached Song */}
        <div className="sh-note-bubble-container">
          <div className="sh-note-thought-card">
            {selectedSong && (
              <div className="sh-note-attached-song-badge">
                <div className="sh-note-attached-song-info">
                  <div className="sh-sound-bars">
                    <span className="sh-sound-bar" />
                    <span className="sh-sound-bar" />
                    <span className="sh-sound-bar" />
                  </div>
                  <div className="sh-note-marquee-wrapper">
                    <span className="sh-note-marquee-text">
                      {selectedSong.title} • {selectedSong.artist}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  className="sh-note-remove-song-btn"
                  onClick={() => setSelectedSong(null)}
                  title="Remove song"
                >
                  <X size={12} />
                </button>
              </div>
            )}

            <textarea
              className="sh-note-textarea"
              placeholder={selectedSong ? 'Current mood...' : "Share a thought..."}
              maxLength={60}
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              rows={2}
              autoFocus
            />
          </div>

          <div className="sh-note-bubble-dot-1" />
          <div className="sh-note-bubble-dot-2" />
        </div>

        {/* User Avatar */}
        <div className="sh-note-avatar-wrapper">
          <img
            src={imageUri || avatarUrl || '/icon-192.png'}
            alt="Your avatar"
            className="sh-note-avatar-img"
            onError={(e) => {
              (e.target as HTMLImageElement).src = '/icon-192.png';
            }}
          />
        </div>

        {/* Centered Button Under Avatar (Music or Adjust) */}
        {!selectedSong ? (
          <button
            type="button"
            className="sh-note-under-avatar-btn"
            onClick={() => setShowMusicSearch(true)}
          >
            <Music size={16} />
            <span>Music</span>
          </button>
        ) : (
          <button
            type="button"
            className="sh-note-under-avatar-btn"
            onClick={() => {
              handleProceedToScrubber({
                id: selectedSong.id,
                title: selectedSong.title,
                artist: selectedSong.artist,
                thumbnail: selectedSong.thumbnail,
                duration: '3:00',
                durationSeconds: 180,
              });
            }}
          >
            <Sliders size={16} />
            <span>Adjust</span>
          </button>
        )}
      </div>

      {/* Music Search Modal Sheet */}
      {showMusicSearch && !showScrubber && (
        <div className="sh-music-sheet-overlay" onClick={() => setShowMusicSearch(false)}>
          <div
            className="sh-music-sheet-content"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sh-music-sheet-drag-handle" />

            <div className="sh-music-sheet-search-wrap">
              <div className="sh-music-search-bar">
                <Search size={18} color="rgba(255, 255, 255, 0.5)" />
                <input
                  type="text"
                  className="sh-music-search-input"
                  placeholder="Search music..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  autoFocus
                />
                {searchQuery && (
                  <button
                    type="button"
                    style={{ background: 'transparent', border: 'none', color: '#aaa', cursor: 'pointer' }}
                    onClick={() => setSearchQuery('')}
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
            </div>

            <div className="sh-music-sheet-list">
              {searching ? (
                <div style={{ textAlign: 'center', color: '#888', padding: '30px 0' }}>
                  Searching tracks...
                </div>
              ) : searchResults.length === 0 ? (
                <div style={{ textAlign: 'center', color: '#888', padding: '30px 16px', lineHeight: 1.5 }}>
                  {!searchQuery.trim()
                    ? "You haven't searched anything, try searching a song"
                    : "No tracks found."}
                </div>
              ) : (
                searchResults.map((track) => (
                  <div
                    key={track.id}
                    className={`sh-music-item ${activePreviewSong?.id === track.id ? 'active' : ''}`}
                    onClick={() => handleSelectTrackForPreview(track)}
                  >
                    <div className="sh-music-item-left">
                      <img
                        src={track.thumbnail}
                        alt=""
                        className="sh-music-item-thumb"
                        onError={(e) => {
                          (e.target as HTMLImageElement).src = `https://img.youtube.com/vi/${track.id}/hqdefault.jpg`;
                        }}
                      />
                      <div className="sh-music-item-details">
                        <span className="sh-music-item-title">{track.title}</span>
                        <span className="sh-music-item-artist">
                          {track.artist} {track.duration ? `• ${track.duration}` : ''}
                        </span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Bottom floating player bar when a song is tapped (IMG-20261129-WA0006) */}
            {activePreviewSong && (
              <div
                className="sh-music-bottom-bar"
                onClick={() => handleProceedToScrubber(activePreviewSong)}
                style={{ cursor: 'pointer' }}
              >
                <div className="sh-music-bar-left">
                  <img
                    src={activePreviewSong.thumbnail}
                    alt=""
                    className="sh-music-bar-thumb"
                  />
                  <div className="sh-music-bar-info">
                    <span className="sh-music-bar-title">{activePreviewSong.title}</span>
                    <span className="sh-music-bar-artist">{activePreviewSong.artist}</span>
                  </div>
                </div>

                <div className="sh-music-bar-actions">
                  <button
                    type="button"
                    className="sh-music-bar-play-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePreviewPlay();
                    }}
                  >
                    {audioState.isPlaying && audioState.activeNoteId === `preview_${activePreviewSong.id}` ? (
                      <div className="sh-scrubber-stop-icon" style={{ background: '#fff' }} />
                    ) : (
                      <Play size={22} fill="#fff" />
                    )}
                  </button>

                  <button
                    type="button"
                    className="sh-music-bar-continue-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleProceedToScrubber(activePreviewSong);
                    }}
                    title="Continue"
                  >
                    <ArrowRight size={18} color="#000000" strokeWidth={2.5} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 30-Second Scrubber Sheet (IMG-20261129-WA0007) */}
      {showScrubber && scrubbingSong && (
        <div className="sh-music-sheet-overlay" onClick={() => setShowScrubber(false)}>
          <div
            className="sh-music-sheet-content sh-scrubber-sheet"
            onClick={(e) => e.stopPropagation()}
            style={{ height: 'auto', minHeight: '340px' }}
          >
            <div className="sh-scrubber-header">
              <button
                type="button"
                className="sh-scrubber-done-btn"
                onClick={handleDoneScrubber}
              >
                Done
              </button>
            </div>

            <div className="sh-scrubber-center-info">
              <img
                src={scrubbingSong.thumbnail}
                alt=""
                className="sh-scrubber-thumb"
              />
              <span className="sh-scrubber-title">{scrubbingSong.title}</span>
              <span className="sh-scrubber-artist">{scrubbingSong.artist}</span>
            </div>

            {/* Timeline dots indicator (IMG-20261129-WA0007) */}
            <div className="sh-scrubber-timeline-bar">
              <div
                className="sh-scrubber-timeline-progress"
                style={{
                  left: `${(startSeconds / maxStart) * 85}%`,
                  width: `${windowWidthPercent}%`,
                }}
              />
              <div
                className="sh-scrubber-timeline-dot"
                style={{ left: `${(startSeconds / maxStart) * 85}%` }}
              />
              <div
                className="sh-scrubber-timeline-dot"
                style={{ left: `${(startSeconds / maxStart) * 85 + windowWidthPercent}%` }}
              />
            </div>

            {/* Scrubber waveform container and play/stop toggle (IMG-20261129-WA0007) */}
            <div className="sh-scrubber-controls-row">
              <div
                ref={waveformRef}
                className="sh-scrubber-waveform-container"
                onPointerDown={handleWaveformPointerDown}
                onPointerMove={handleWaveformPointerMove}
                onPointerUp={handleWaveformPointerUp}
              >
                {/* Background static waveform bars */}
                <div className="sh-scrubber-waveform-bars">
                  {WAVEFORM_HEIGHTS.map((h, idx) => (
                    <span
                      key={idx}
                      className="sh-scrubber-bar"
                      style={{ height: `${h}px` }}
                    />
                  ))}
                </div>

                {/* 30-Second Drag Selection Window (IMG-20261129-WA0007) */}
                <div
                  className="sh-scrubber-window"
                  style={{
                    left: `${windowLeftPercent}%`,
                    width: `${windowWidthPercent}%`,
                  }}
                >
                  <div className="sh-scrubber-window-indicator" />
                  <div className="sh-scrubber-window-bars">
                    <span className="sh-scrubber-window-bar" style={{ height: '14px' }} />
                    <span className="sh-scrubber-window-bar" style={{ height: '22px' }} />
                    <span className="sh-scrubber-window-bar center-accent" style={{ height: '26px' }} />
                    <span className="sh-scrubber-window-bar" style={{ height: '20px' }} />
                    <span className="sh-scrubber-window-bar" style={{ height: '14px' }} />
                  </div>
                </div>
              </div>

              {/* Circular play/stop toggle button on the right */}
              <button
                type="button"
                className="sh-scrubber-play-toggle"
                onClick={() => {
                  if (isScrubberPlaying) {
                    noteAudioService.stopSnippet();
                  } else {
                    noteAudioService.playSnippet(
                      {
                        id: scrubbingSong.id,
                        title: scrubbingSong.title,
                        artist: scrubbingSong.artist,
                        thumbnail: scrubbingSong.thumbnail,
                        startSeconds,
                        duration: 30,
                      },
                      `scrubber_${scrubbingSong.id}`
                    );
                  }
                }}
                title={isScrubberPlaying ? 'Stop' : 'Play'}
              >
                {isScrubberPlaying ? (
                  <div className="sh-scrubber-stop-icon" />
                ) : (
                  <Play size={20} fill="#000" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
