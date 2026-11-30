import React, { useState, useEffect } from 'react';
import { Music, MessageCircle } from 'lucide-react';
import { UserNote, noteAudioService, NoteAudioState } from './noteAudioService';
import { useResolvedAvatarUri } from './Chat';
import './NoteDetailSheet.css';

interface NoteDetailSheetProps {
  isOwnNote: boolean;
  authorUid: string;
  authorName: string;
  authorPhoto?: string;
  authorAssetId?: string;
  note: UserNote;
  onClose: () => void;
  onEditNote?: () => void;
  onNewNote?: () => void;
  onDeleteNote?: () => void;
  onOpenChat?: (targetUid: string) => void;
}

export default function NoteDetailSheet({
  isOwnNote,
  authorUid,
  authorName,
  authorPhoto,
  authorAssetId,
  note,
  onClose,
  onEditNote,
  onNewNote,
  onDeleteNote,
  onOpenChat,
}: NoteDetailSheetProps) {
  const { imageUri } = useResolvedAvatarUri(authorUid, authorPhoto, authorAssetId, false);
  const [audioState, setAudioState] = useState<NoteAudioState>(noteAudioService.getState());

  useEffect(() => {
    const unsub = noteAudioService.subscribe((state) => {
      setAudioState(state);
    });
    return () => unsub();
  }, []);

  const isSongPlaying =
    audioState.isPlaying && audioState.activeNoteId === `note_${authorUid}`;

  const handleToggleSong = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!note?.song) return;
    noteAudioService.playSnippet(note.song, `note_${authorUid}`);
  };

  const formatTimeAgo = (createdAt: number) => {
    const elapsed = Date.now() - createdAt;
    const mins = Math.floor(elapsed / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return '1d ago';
  };

  const initialLetter = (authorName || 'U').slice(0, 1).toUpperCase();

  return (
    <div className="sh-note-sheet-backdrop" onClick={onClose}>
      <div
        className="sh-note-sheet-container"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sh-note-sheet-drag" />

        {/* Avatar */}
        <div className="sh-note-sheet-avatar-wrap">
          {imageUri ? (
            <img
              src={imageUri}
              alt={authorName}
              className="sh-note-sheet-avatar-img"
              onError={(e) => {
                // If broken image, hide img tag to show letter
                (e.target as HTMLElement).style.display = 'none';
              }}
            />
          ) : (
            <span className="sh-note-sheet-fallback-letter">{initialLetter}</span>
          )}
        </div>

        {/* Song Pill */}
        {note.song && (
          <div
            className="sh-note-sheet-song-pill"
            onClick={handleToggleSong}
            title={isSongPlaying ? 'Pause song' : 'Play song'}
          >
            {isSongPlaying ? (
              <div className="sh-mini-waves">
                <span className="sh-mini-wave" />
                <span className="sh-mini-wave" />
                <span className="sh-mini-wave" />
              </div>
            ) : (
              <Music size={14} color="#5865f2" />
            )}
            <span className="sh-note-sheet-song-text">
              {note.song.title} • {note.song.artist}
            </span>
          </div>
        )}

        {/* Note Text */}
        {note.text && (
          <div className="sh-note-sheet-text">
            {note.text}
          </div>
        )}

        {/* Subtitle */}
        <div className="sh-note-sheet-subtitle">
          Shared with friends • {formatTimeAgo(note.createdAt)}
        </div>

        {/* Action Buttons */}
        <div className="sh-note-sheet-actions">
          {isOwnNote ? (
            <>
              {/* 3 buttons requested by user: Edit note, Make a new note, Delete note */}
              <button
                type="button"
                className="sh-note-sheet-primary-btn"
                onClick={() => {
                  onClose();
                  if (onEditNote) onEditNote();
                }}
              >
                Edit note
              </button>

              <button
                type="button"
                className="sh-note-sheet-secondary-btn"
                onClick={() => {
                  onClose();
                  if (onNewNote) onNewNote();
                }}
              >
                Leave a new note
              </button>

              <button
                type="button"
                className="sh-note-sheet-danger-btn"
                onClick={() => {
                  onClose();
                  if (onDeleteNote) onDeleteNote();
                }}
              >
                Delete note
              </button>
            </>
          ) : (
            <button
              type="button"
              className="sh-note-sheet-primary-btn"
              onClick={() => {
                onClose();
                if (onOpenChat) onOpenChat(authorUid);
              }}
            >
              <MessageCircle size={16} style={{ display: 'inline', marginRight: 8, verticalAlign: 'middle' }} />
              Send message
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
