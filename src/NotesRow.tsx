import React, { useState, useEffect, useMemo } from 'react';
import { Plus, Music } from 'lucide-react';
import { doc, updateDoc, deleteField, serverTimestamp } from 'firebase/firestore';
import { db } from './firebaseConfig';
import { UserNote, NoteSong, noteAudioService, NoteAudioState } from './noteAudioService';
import NoteModal from './NoteModal';
import NoteDetailSheet from './NoteDetailSheet';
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

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return (name[0] || 'U').toUpperCase();
}

export default function NotesRow({
  currentUser,
  friends,
  onOpenUserProfile,
  onOpenDm,
}: NotesRowProps) {
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [modalInitialNote, setModalInitialNote] = useState<UserNote | null>(null);

  // Note Detail Sheet state
  const [detailSheet, setDetailSheet] = useState<{
    isOwn: boolean;
    authorUid: string;
    authorName: string;
    authorPhoto?: string;
    note: UserNote;
  } | null>(null);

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
    if (currentUser?.note !== undefined) {
      setSelfNote(currentUser.note);
      if (typeof window !== 'undefined' && currentUser?.uid) {
        try {
          if (currentUser.note) {
            localStorage.setItem(`shinzi_note_${currentUser.uid}`, JSON.stringify(currentUser.note));
          } else {
            localStorage.removeItem(`shinzi_note_${currentUser.uid}`);
          }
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
    if (isNoteValid(selfNote)) {
      // Open Note Detail Sheet (IMG-20261129-WA0000)
      setDetailSheet({
        isOwn: true,
        authorUid: currentUser!.uid,
        authorName: currentUser!.displayName || currentUser!.username || 'You',
        authorPhoto: currentUser!.photoURL,
        note: selfNote!,
      });
    } else {
      // Open Note Creator directly
      setModalInitialNote(null);
      setShowNoteModal(true);
    }
  };

  const handleFriendClick = (friend: NoteFriendItem, e: React.MouseEvent) => {
    e.stopPropagation();
    if (isNoteValid(friend.note)) {
      // Open Note Detail Sheet
      setDetailSheet({
        isOwn: false,
        authorUid: friend.id,
        authorName: friend.displayName || friend.username || 'Friend',
        authorPhoto: friend.photoURL,
        note: friend.note!,
      });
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

  const handleDeleteSelfNote = async () => {
    if (!currentUser?.uid) return;
    try {
      setSelfNote(null);
      if (typeof window !== 'undefined') {
        try {
          localStorage.removeItem(`shinzi_note_${currentUser.uid}`);
        } catch {}
      }
      await updateDoc(doc(db, 'users', currentUser.uid), {
        note: deleteField(),
        updatedAt: serverTimestamp(),
      });
    } catch (e) {
      console.warn('Failed to delete note:', e);
    }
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
          title={validSelfNote ? 'View your note' : "What's on your mind today?"}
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
            ) : null /* Removed upper bubble (+ Note...) when no note as requested */}
          </div>

          <div className={`sh-note-avatar-box ${isSelfPlaying ? 'is-playing' : ''}`}>
            {currentUser.photoURL ? (
              <img
                src={currentUser.photoURL}
                alt="You"
                className="sh-note-avatar-img"
                onError={(e) => {
                  (e.target as HTMLElement).style.display = 'none';
                }}
              />
            ) : null}
            <div className="sh-note-fallback-circle" aria-hidden="true">
              {initials(currentUser.displayName || currentUser.username || 'You')}
            </div>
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
                {friend.photoURL ? (
                  <img
                    src={friend.photoURL}
                    alt={friend.displayName}
                    className="sh-note-avatar-img"
                    onError={(e) => {
                      (e.target as HTMLElement).style.display = 'none';
                    }}
                  />
                ) : null}
                <div className="sh-note-fallback-circle" aria-hidden="true">
                  {initials(friend.displayName || friend.username || 'U')}
                </div>
              </div>

              <span className="sh-note-username">
                {friend.displayName || friend.username || 'Friend'}
              </span>
            </div>
          );
        })}
      </div>

      {/* Note Detail Sheet (IMG-20261129-WA0000) */}
      {detailSheet && (
        <NoteDetailSheet
          isOwnNote={detailSheet.isOwn}
          authorUid={detailSheet.authorUid}
          authorName={detailSheet.authorName}
          authorPhoto={detailSheet.authorPhoto}
          note={detailSheet.note}
          onClose={() => setDetailSheet(null)}
          onEditNote={() => {
            setDetailSheet(null);
            setModalInitialNote(detailSheet.note);
            setShowNoteModal(true);
          }}
          onNewNote={() => {
            setDetailSheet(null);
            setModalInitialNote(null);
            setShowNoteModal(true);
          }}
          onDeleteNote={() => {
            setDetailSheet(null);
            handleDeleteSelfNote();
          }}
          onOpenChat={(targetUid) => {
            setDetailSheet(null);
            if (onOpenDm) onOpenDm(targetUid);
          }}
        />
      )}

      {/* Note Creator/Editor Modal */}
      {showNoteModal && (
        <NoteModal
          currentUserUid={currentUser.uid}
          avatarUrl={currentUser.photoURL}
          initialNote={modalInitialNote}
          onClose={() => setShowNoteModal(false)}
          onSaved={(savedNote) => {
            setSelfNote(savedNote);
          }}
        />
      )}
    </>
  );
}
