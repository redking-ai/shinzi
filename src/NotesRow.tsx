import React, { useState, useEffect, useMemo } from 'react';
import { Plus, Music } from 'lucide-react';
import { UserNote, NoteSong, noteAudioService, NoteAudioState } from './noteAudioService';
import NoteModal from './NoteModal';
import './NotesRow.css';

export interface NoteFriendItem {
  id: string;
  displayName: string;
  username?: string;
  photoURL?: string;
  profileAssetId?: string;
  note?: UserNote | null;
}

interface NotesRowProps {
  currentUser: {
    uid: string;
    displayName?: string;
    username?: string;
    photoURL?: string;
    profileAssetId?: string;
    note?: UserNote | null;
  } | null;
  friends: NoteFriendItem[];
  onOpenUserProfile?: (uid: string) => void;
  onOpenDm?: (uid: string) => void;
}

export default function NotesRow({
  currentUser,
  friends,
  onOpenUserProfile,
  onOpenDm,
}: NotesRowProps) {
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [selfNote, setSelfNote] = useState<UserNote | null>(() => {
    if (!currentUser?.uid) return null;
    if (typeof window !== 'undefined') {
      try {
        const cached = localStorage.getItem(`shinzi_note_${currentUser.uid}`);
        if (cached) return JSON.parse(cached);
      } catch {}
    }
    return currentUser.note || null;
  });

  const [audioState, setAudioState] = useState<NoteAudioState>(noteAudioService.getState());

  useEffect(() => {
    const unsub = noteAudioService.subscribe((state) => {
      setAudioState(state);
    });
    return () => unsub();
  }, []);

  // Update selfNote if currentUser.note changes
  useEffect(() => {
    if (currentUser?.note) {
      setSelfNote(currentUser.note);
      if (typeof window !== 'undefined' && currentUser.uid) {
        try {
          localStorage.setItem(`shinzi_note_${currentUser.uid}`, JSON.stringify(currentUser.note));
        } catch {}
      }
    }
  }, [currentUser?.note, currentUser?.uid]);

  const isNoteValid = (note?: UserNote | null): boolean => {
    if (!note) return false;
    if (note.expiresAt && Date.now() > note.expiresAt) return false;
    return Boolean(note.text?.trim() || note.song);
  };

  // Sort friends: friends with active notes first!
  const sortedFriends = useMemo(() => {
    const withNotes: NoteFriendItem[] = [];
    const withoutNotes: NoteFriendItem[] = [];

    friends.forEach((f) => {
      // Also check local cache for friend's note if not attached yet
      let note = f.note;
      if (!note && typeof window !== 'undefined') {
        try {
          const cached = localStorage.getItem(`shinzi_note_${f.id}`);
          if (cached) note = JSON.parse(cached);
        } catch {}
      }

      if (isNoteValid(note)) {
        withNotes.push({ ...f, note });
      } else {
        withoutNotes.push(f);
      }
    });

    return [...withNotes, ...withoutNotes];
  }, [friends]);

  const handleSelfBubbleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setShowNoteModal(true);
  };

  const handleFriendClick = (friend: NoteFriendItem, e: React.MouseEvent) => {
    e.stopPropagation();
    if (isNoteValid(friend.note) && friend.note?.song) {
      // Toggle 30s playback
      noteAudioService.playSnippet(friend.note.song, `note_${friend.id}`);
    } else if (onOpenUserProfile) {
      onOpenUserProfile(friend.id);
    } else if (onOpenDm) {
      onOpenDm(friend.id);
    }
  };

  const handleSongPillClick = (song: NoteSong, noteKey: string, e: React.MouseEvent) => {
    e.stopPropagation();
    noteAudioService.playSnippet(song, noteKey);
  };

  if (!currentUser?.uid) return null;

  const validSelfNote = isNoteValid(selfNote) ? selfNote : null;
  const isSelfPlaying = audioState.isPlaying && audioState.activeNoteId === `note_${currentUser.uid}`;

  return (
    <>
      <div className="sh-notes-row-container" aria-label="Notes">
        {/* Current User Bubble (First on the left) */}
        <div
          className="sh-note-user-bubble"
          onClick={handleSelfBubbleClick}
          title={validSelfNote ? 'Edit your note' : "What's on your mind today?"}
        >
          <div className="sh-note-thought-wrap">
            {validSelfNote ? (
              <>
                <div className={`sh-note-thought-pill ${isSelfPlaying ? 'is-playing' : ''}`}>
                  {validSelfNote.song && (
                    <div
                      className="sh-note-mini-song-pill"
                      onClick={(e) => handleSongPillClick(validSelfNote.song!, `note_${currentUser.uid}`, e)}
                    >
                      {isSelfPlaying ? (
                        <div className="sh-mini-waves">
                          <span className="sh-mini-wave" />
                          <span className="sh-mini-wave" />
                          <span className="sh-mini-wave" />
                        </div>
                      ) : (
                        <Music size={10} color="#fff" />
                      )}
                      <div className="sh-note-mini-marquee">
                        <span className="sh-note-mini-marquee-inner">
                          {validSelfNote.song.title}
                        </span>
                      </div>
                    </div>
                  )}

                  {validSelfNote.text && (
                    <span className="sh-note-thought-text">{validSelfNote.text}</span>
                  )}
                </div>
                <div className="sh-note-dot-sm" />
                <div className="sh-note-dot-xs" />
              </>
            ) : (
              <div className="sh-note-thought-empty">
                <span className="sh-note-plus-icon">+</span>
                <span>Note...</span>
              </div>
            )}
          </div>

          <div className={`sh-note-avatar-box ${isSelfPlaying ? 'is-playing' : ''}`}>
            <img
              src={currentUser.photoURL || '/icon-192.png'}
              alt="You"
              className="sh-note-avatar-img"
              onError={(e) => {
                (e.target as HTMLImageElement).src = '/icon-192.png';
              }}
            />
            {!validSelfNote && (
              <div className="sh-note-self-plus-badge">
                <Plus size={11} strokeWidth={3} />
              </div>
            )}
          </div>

          <span className="sh-note-username">Your note</span>
        </div>

        {/* Friends with notes first, then other friends */}
        {sortedFriends.map((friend) => {
          const hasNote = isNoteValid(friend.note);
          const isFriendPlaying = audioState.isPlaying && audioState.activeNoteId === `note_${friend.id}`;

          return (
            <div
              key={friend.id}
              className="sh-note-user-bubble"
              onClick={(e) => handleFriendClick(friend, e)}
            >
              <div className="sh-note-thought-wrap">
                {hasNote && friend.note ? (
                  <>
                    <div className={`sh-note-thought-pill ${isFriendPlaying ? 'is-playing' : ''}`}>
                      {friend.note.song && (
                        <div
                          className="sh-note-mini-song-pill"
                          onClick={(e) => handleSongPillClick(friend.note!.song!, `note_${friend.id}`, e)}
                        >
                          {isFriendPlaying ? (
                            <div className="sh-mini-waves">
                              <span className="sh-mini-wave" />
                              <span className="sh-mini-wave" />
                              <span className="sh-mini-wave" />
                            </div>
                          ) : (
                            <Music size={10} color="#fff" />
                          )}
                          <div className="sh-note-mini-marquee">
                            <span className="sh-note-mini-marquee-inner">
                              {friend.note.song.title}
                            </span>
                          </div>
                        </div>
                      )}

                      {friend.note.text && (
                        <span className="sh-note-thought-text">{friend.note.text}</span>
                      )}
                    </div>
                    <div className="sh-note-dot-sm" />
                    <div className="sh-note-dot-xs" />
                  </>
                ) : null}
              </div>

              <div className={`sh-note-avatar-box ${isFriendPlaying ? 'is-playing' : ''}`}>
                <img
                  src={friend.photoURL || '/icon-192.png'}
                  alt={friend.displayName}
                  className="sh-note-avatar-img"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = '/icon-192.png';
                  }}
                />
              </div>

              <span className="sh-note-username">
                {friend.displayName || friend.username || 'Friend'}
              </span>
            </div>
          );
        })}
      </div>

      {/* Note Creator Modal */}
      {showNoteModal && (
        <NoteModal
          currentUserUid={currentUser.uid}
          avatarUrl={currentUser.photoURL}
          initialNote={validSelfNote}
          onClose={() => setShowNoteModal(false)}
          onSaved={(savedNote) => {
            setSelfNote(savedNote);
          }}
        />
      )}
    </>
  );
}
