import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Plus, Music } from 'lucide-react';
import { doc, updateDoc, setDoc, deleteDoc, deleteField, serverTimestamp } from 'firebase/firestore';
import { db } from './firebaseConfig';
import { UserNote, NoteSong, noteAudioService, NoteAudioState } from './noteAudioService';
import NoteModal from './NoteModal';
import NoteDetailSheet from './NoteDetailSheet';
import { useResolvedAvatarUri } from './Chat';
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

function NoteAvatar({
  uid,
  name,
  photoURL,
  profileAssetId,
  isPlaying,
  isSelf,
  hasNote,
}: {
  uid: string;
  name: string;
  photoURL?: string;
  profileAssetId?: string;
  isPlaying?: boolean;
  isSelf?: boolean;
  hasNote?: boolean;
}) {
  const { imageUri, loading } = useResolvedAvatarUri(uid, photoURL, profileAssetId, false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const fallbackLetter = initials(name || 'User');

  useEffect(() => {
    setImgFailed(false);
    if (!imageUri) {
      setImgLoaded(false);
      return;
    }
    if (imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0) {
      setImgLoaded(true);
    } else {
      setImgLoaded(false);
    }
  }, [imageUri]);

  const showSkeleton = (loading && !imageUri) || (Boolean(imageUri) && !imgLoaded && !imgFailed);
  const showFallback = !showSkeleton && (!imageUri || imgFailed);

  return (
    <div className={`sh-note-avatar-box ${isPlaying ? 'is-playing' : ''}`}>
      {showSkeleton && <div className="sh-note-avatar-skeleton" aria-hidden="true" />}
      {imageUri && !imgFailed ? (
        <img
          ref={imgRef}
          src={imageUri}
          alt={name}
          className={`sh-note-avatar-img ${imgLoaded ? 'is-loaded' : 'is-loading'}`}
          onLoad={() => setImgLoaded(true)}
          onError={() => setImgFailed(true)}
        />
      ) : null}
      {showFallback && (
        <div className="sh-note-fallback-circle" aria-hidden="true">
          {fallbackLetter}
        </div>
      )}
      {isSelf && !hasNote && (
        <div className="sh-note-self-plus-badge">
          <Plus size={11} strokeWidth={3} />
        </div>
      )}
    </div>
  );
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
    authorAssetId?: string;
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

  // Update selfNote and auto-sync to Firestore if locally present but not yet on server
  useEffect(() => {
    if (!currentUser?.uid) return;

    if (currentUser.note) {
      setSelfNote(currentUser.note);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(`shinzi_note_${currentUser.uid}`, JSON.stringify(currentUser.note));
        } catch {}
      }
    } else {
      // If server does not have a note, check if localStorage has a valid unsynced note
      if (typeof window !== 'undefined') {
        try {
          const cachedStr = localStorage.getItem(`shinzi_note_${currentUser.uid}`);
          if (cachedStr) {
            const cachedNote: UserNote = JSON.parse(cachedStr);
            if (isNoteValid(cachedNote)) {
              setSelfNote(cachedNote);
              // Push it to Firestore in the background now that rules are deployed!
              setDoc(doc(db, 'notes', currentUser.uid), cachedNote).catch(() => {});
              setDoc(
                doc(db, 'users', currentUser.uid),
                { note: cachedNote, updatedAt: serverTimestamp() },
                { merge: true }
              ).catch(() => {});
            } else {
              setSelfNote(null);
            }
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
      setDetailSheet({
        isOwn: true,
        authorUid: currentUser!.uid,
        authorName: currentUser!.displayName || currentUser!.username || 'You',
        authorPhoto: currentUser!.photoURL,
        authorAssetId: currentUser!.profileAssetId,
        note: selfNote!,
      });
    } else {
      setModalInitialNote(null);
      setShowNoteModal(true);
    }
  };

  const handleFriendClick = (friend: NoteFriendItem, e: React.MouseEvent) => {
    e.stopPropagation();
    if (isNoteValid(friend.note)) {
      setDetailSheet({
        isOwn: false,
        authorUid: friend.id,
        authorName: friend.displayName || friend.username || 'Friend',
        authorPhoto: friend.photoURL,
        authorAssetId: friend.profileAssetId,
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
      await Promise.allSettled([
        deleteDoc(doc(db, 'notes', currentUser.uid)).catch(() => {}),
        updateDoc(doc(db, 'users', currentUser.uid), {
          note: deleteField(),
          updatedAt: serverTimestamp(),
        }).catch(() => {}),
      ]);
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
            ) : null}
          </div>

          <NoteAvatar
            uid={currentUser.uid}
            name={currentUser.displayName || currentUser.username || 'You'}
            photoURL={currentUser.photoURL}
            profileAssetId={currentUser.profileAssetId}
            isPlaying={isSelfPlaying}
            isSelf={true}
            hasNote={Boolean(validSelfNote)}
          />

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

              <NoteAvatar
                uid={friend.id}
                name={friend.displayName}
                photoURL={friend.photoURL}
                profileAssetId={friend.profileAssetId}
                isPlaying={isFriendPlaying}
                isSelf={false}
                hasNote={hasNote}
              />

              <span className="sh-note-username">
                {friend.displayName || friend.username || 'Friend'}
              </span>
            </div>
          );
        })}
      </div>

      {/* Note Detail Sheet */}
      {detailSheet && (
        <NoteDetailSheet
          isOwnNote={detailSheet.isOwn}
          authorUid={detailSheet.authorUid}
          authorName={detailSheet.authorName}
          authorPhoto={detailSheet.authorPhoto}
          authorAssetId={detailSheet.authorAssetId}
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
          profileAssetId={currentUser.profileAssetId}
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
