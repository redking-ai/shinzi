
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { Icon } from '@iconify/react';
import SpotifyListeningCard from './SpotifyListeningCard';
import { subscribeUserConnections, PlatformConnection, getPlatformMeta } from './spotifyService';
import { ArrowLeft, Ban, Check, Clock3, Ellipsis, Info, MessageCircle, MessageSquare, Phone, UserPlus, UserRound, UserX, VolumeX } from 'lucide-react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { auth, db } from './firebaseConfig';
import { getAbsoluteApiUrl } from './apiUtils';
import { useDriveStore } from './driveStore';
import {
  getCachedProfile,
  setCachedProfile,
  getCachedAssetMeta,
  setCachedAssetMeta,
  navigateTo,
} from './profileCache';
import { getUserEffectiveStatus } from './presenceService';
import { renderStyledContent, renderStyledDisplayName } from './textStyleService';
import './Profile.css';

type AnyRecord = Record<string, any>;

function dateLabel(value: any): string {
  if (!value) return 'October 2026';

  let date: Date | null = null;
  if (typeof value.toDate === 'function') {
    date = value.toDate();
  } else if (typeof value.seconds === 'number') {
    date = new Date(value.seconds * 1000);
  } else if (value instanceof Date) {
    date = value;
  } else if (typeof value === 'number') {
    date = new Date(value);
  } else if (typeof value === 'string') {
    const parsed = new Date(value);
    if (!isNaN(parsed.getTime())) date = parsed;
  }

  return date
    ? date.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      })
    : 'October 2026';
}

function errorText(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'Something went wrong. Please try again.';
}

function isMediaVideo(url?: string | null): boolean {
  if (!url) return false;
  const decoded = decodeURIComponent(url).toLowerCase();
  return (
    decoded.includes('video/') ||
    decoded.includes('.mp4') ||
    decoded.includes('.webm') ||
    decoded.includes('mime=video') ||
    decoded.includes('ext=mp4')
  );
}

export default function OtherProfile({
  targetUid: targetUidProp,
  dmTargetUid,
  onClose,
  onOpenChat,
  serverContext,
}: {
  targetUid?: string;
  dmTargetUid?: string;
  onClose?: () => void;
  onOpenChat?: (targetUid: string) => void;
  serverContext?: {
    server: any;
    onEquipTag?: (tagId: string) => void;
  };
}) {
  const drive = useDriveStore();
  const [currentUser, setCurrentUser] = useState<FirebaseUser | null>(
    () => auth.currentUser,
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      setCurrentUser(u);
    });
    return unsubscribe;
  }, []);

  const targetUid =
    targetUidProp ||
    new URLSearchParams(window.location.search).get('uid') ||
    '';

  const [userData, setUserData] = useState<AnyRecord | null>(() => {
    return targetUid ? getCachedProfile(targetUid) : null;
  });

  const effectivePersona = useMemo(() => {
    if (!userData) return null;
    if (serverContext?.server?.id && userData.serverProfiles?.[serverContext.server.id]) {
      return userData.serverProfiles[serverContext.server.id];
    }
    // If viewing own profile while in a DM
    if (currentUser?.uid === targetUid && dmTargetUid) {
      if (userData.userProfiles?.[dmTargetUid]) {
        return userData.userProfiles[dmTargetUid];
      }
      if (typeof window !== 'undefined') {
        try {
          const cached = localStorage.getItem(`shinzi_up_${currentUser.uid}_${dmTargetUid}`);
          if (cached) return JSON.parse(cached);
        } catch {}
      }
    }
    // If viewing another user's profile who might have a persona for current user
    if (currentUser?.uid && userData.userProfiles?.[currentUser.uid]) {
      return userData.userProfiles[currentUser.uid];
    }
    // Fallback if dmTargetUid is provided and user has persona for dmTargetUid
    if (dmTargetUid && userData.userProfiles?.[dmTargetUid]) {
      return userData.userProfiles[dmTargetUid];
    }
    if (currentUser?.uid === targetUid && targetUid) {
      if (typeof window !== 'undefined') {
        try {
          const cached = localStorage.getItem(`shinzi_up_${currentUser.uid}_${targetUid}`);
          if (cached) return JSON.parse(cached);
        } catch {}
      }
    }
    return null;
  }, [userData, serverContext, currentUser, targetUid, dmTargetUid]);

  const effectiveDisplayName = effectivePersona?.nickname || userData?.displayName || 'Shinzi User';
  const effectiveStyle = effectivePersona?.displayNameStyle || userData?.displayNameStyle;
  const effectiveBio = effectivePersona?.bio || userData?.bio;
  const [platformConnections, setPlatformConnections] = useState<Record<string, PlatformConnection>>({});

  useEffect(() => {
    if (!targetUid) return;
    const unsub = subscribeUserConnections(targetUid, (data) => {
      setPlatformConnections(data);
    });
    return () => unsub();
  }, [targetUid]);
  const [loading, setLoading] = useState<boolean>(() => {
    return targetUid ? !getCachedProfile(targetUid) : true;
  });
  const [avatar, setAvatar] = useState<string>(() => {
    if (typeof window !== 'undefined' && targetUid) {
      try {
        const stored = localStorage.getItem(`shinzi_avatar_${targetUid}`);
        if (stored && !stored.includes('icon-192') && !stored.includes('icon-512')) return stored;
        if (stored) localStorage.removeItem(`shinzi_avatar_${targetUid}`);
      } catch {}
    }
    const cached = targetUid ? getCachedProfile(targetUid) : null;
    const url = String(cached?.photoURL ?? '').trim();
    if (url && !isMediaVideo(url)) return getAbsoluteApiUrl(url);
    if (cached?.profileAssetId) return getAbsoluteApiUrl(`/api/avatar?assetId=${cached.profileAssetId}`);
    return targetUid ? getAbsoluteApiUrl(`/api/avatar?uid=${targetUid}`) : '';
  });
  const [banner, setBanner] = useState<string>(() => {
    const cached = targetUid ? getCachedProfile(targetUid) : null;
    const url = String(cached?.bannerUrl ?? '').trim();
    if (url && !isMediaVideo(url)) return getAbsoluteApiUrl(url);
    if (cached?.bannerAssetId) return getAbsoluteApiUrl(`/api/avatar?assetId=${cached.bannerAssetId}`);
    return '';
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [friendState, setFriendState] = useState({
    friend: false,
    outgoing: false,
    incoming: false,
  });
  const [friendActionBusy, setFriendActionBusy] = useState(false);

  const serverEquippedTag = useMemo(() => {
    if (!serverContext?.server || !targetUid) return null;
    const srv = serverContext.server;
    const userTagIds: string[] = srv.memberTags?.[targetUid] || [];
    const allTags = srv.tags || [];
    const tagsForUser = allTags.filter((t: any) => userTagIds.includes(t.id));
    if (tagsForUser.length === 0) return null;
    const eqId = srv.equippedTags?.[targetUid] || tagsForUser[tagsForUser.length - 1]?.id;
    return allTags.find((t: any) => t.id === eqId) || null;
  }, [serverContext, targetUid]);

  useEffect(() => {
    if (!currentUser || !targetUid || currentUser.uid === targetUid) {
      setFriendState({ friend: false, outgoing: false, incoming: false });
      return undefined;
    }

    const friendRef = doc(db, 'users', currentUser.uid, 'friends', targetUid);
    const outgoingRef = doc(db, 'friendRequests', `${currentUser.uid}_${targetUid}`);
    const incomingRef = doc(db, 'friendRequests', `${targetUid}_${currentUser.uid}`);
    const unsubscribers = [
      onSnapshot(friendRef, (snap) =>
        setFriendState((previous) => ({ ...previous, friend: snap.exists() })),
      ),
      onSnapshot(outgoingRef, (snap) =>
        setFriendState((previous) => ({
          ...previous,
          outgoing: snap.exists() && snap.data()?.status === 'pending',
        })),
      ),
      onSnapshot(incomingRef, (snap) =>
        setFriendState((previous) => ({
          ...previous,
          incoming: snap.exists() && snap.data()?.status === 'pending',
        })),
      ),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [currentUser, targetUid]);

  const [relationship, setRelationship] = useState({
    blocked: false,
    muted: false,
  });

  const [showAllTags, setShowAllTags] = useState(false);
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadProfile = useCallback(async () => {
    if (!targetUid) {
      setError(
        'No profile was selected. Open a profile using /profile?uid=USER_ID.'
      );
      setLoading(false);
      return;
    }

    setLoading((prev) => (getCachedProfile(targetUid) ? false : prev));
    setError('');

    try {
      const snap = await getDoc(
        doc(db, 'users', targetUid)
      );

      if (!snap.exists()) {
        setUserData(null);
        setError(
          'This profile does not exist or is not available.'
        );
        setLoading(false);
        return;
      }

      const data = snap.data() as AnyRecord;

      setUserData(data);
      setCachedProfile(targetUid, data);
      const freshPhoto = String(data.photoURL ?? '').trim();
      let resolvedPhoto = '';
      if (freshPhoto && !isMediaVideo(freshPhoto)) {
        resolvedPhoto = freshPhoto;
      } else if (typeof window !== 'undefined' && targetUid) {
        try {
          resolvedPhoto = localStorage.getItem(`shinzi_avatar_${targetUid}`) || '';
        } catch {}
      }
      if (!resolvedPhoto && (data.profileAssetId || targetUid)) {
        resolvedPhoto = data.profileAssetId
          ? getAbsoluteApiUrl(`/api/avatar?assetId=${encodeURIComponent(String(data.profileAssetId))}`)
          : getAbsoluteApiUrl(`/api/avatar?uid=${encodeURIComponent(targetUid)}`);
      }
      if (resolvedPhoto) {
        setAvatar(getAbsoluteApiUrl(resolvedPhoto));
      }

      const freshBanner = String(data.bannerUrl ?? '').trim();
      let resolvedBanner = '';
      if (freshBanner && !isMediaVideo(freshBanner)) {
        resolvedBanner = getAbsoluteApiUrl(freshBanner);
      } else if (data.bannerAssetId) {
        resolvedBanner = getAbsoluteApiUrl(`/api/avatar?assetId=${encodeURIComponent(String(data.bannerAssetId))}`);
      }
      if (resolvedBanner) {
        setBanner(getAbsoluteApiUrl(resolvedBanner));
      }
      setLoading(false); // Reveal profile immediately

      if (currentUser) {
        const [block, mute] = await Promise.all([
          getDoc(
            doc(
              db,
              'users',
              currentUser.uid,
              'blocked',
              targetUid
            )
          ),
          getDoc(
            doc(
              db,
              'users',
              currentUser.uid,
              'muted',
              targetUid
            )
          ),
        ]);

        setRelationship({
          blocked: block.exists(),
          muted: mute.exists(),
        });
      } else {
        setRelationship({
          blocked: false,
          muted: false,
        });
      }
    } catch (e) {
      setError(errorText(e));
      setLoading(false);
    }
  }, [targetUid, currentUser]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  // Real-time snapshot listener for target user presence & profile changes
  const [presenceData, setPresenceData] = useState<AnyRecord | null>(null);

  useEffect(() => {
    if (!targetUid) return;

    const unsub = onSnapshot(
      doc(db, 'users', targetUid),
      (snap) => {
        if (snap.exists()) {
          const fresh = snap.data() as AnyRecord;
          setUserData((prev) => ({ ...prev, ...fresh }));
          setCachedProfile(targetUid, fresh);
        }
      },
      (err) => {
        console.warn('Realtime profile listener error:', err);
      }
    );

    const unsubPresence = onSnapshot(
      doc(db, 'users', targetUid, 'friends', 'presence'),
      (snap) => {
        if (snap.exists()) {
          setPresenceData(snap.data() as AnyRecord);
        }
      },
      () => {}
    );

    return () => {
      unsub();
      unsubPresence();
    };
  }, [targetUid]);

  // Periodic presence tick to re-evaluate lastSeen (< 60s)
  const [, setPresenceTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => {
      setPresenceTick((t) => t + 1);
    }, 15000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadAssets = async () => {
      if (!userData) return;

      const loadAsset = async (
        id: unknown
      ): Promise<string> => {
        if (typeof id !== 'string' || !id.trim()) {
          return '';
        }

        const trimmedId = id.trim();

        try {
          let data = getCachedAssetMeta(trimmedId);

          if (!data) {
            const snap = await getDoc(
              doc(db, 'assets', trimmedId)
            );

            if (!snap.exists()) return '';
            data = snap.data() as AnyRecord;
            setCachedAssetMeta(trimmedId, data);
          }

          if (
            data.status !== 'active' ||
            (
              data.mimeType &&
              !String(data.mimeType).startsWith('image/')
            )
          ) {
            return '';
          }

          // Reject video assets: videos are disabled in favor of static images & GIFs
          const isVideo = (
            (data.mimeType && String(data.mimeType).startsWith('video/')) ||
            isMediaVideo(data.mediaUrl) ||
            isMediaVideo(data.fileName)
          );

          if (isVideo) {
            return '';
          }

          if (data.mediaUrl && typeof data.mediaUrl === 'string') {
            return getAbsoluteApiUrl(data.mediaUrl);
          }

          // Backend proxy endpoint with server-side caching & public header
          const apiAvatarUrl = getAbsoluteApiUrl(`/api/avatar?assetId=${encodeURIComponent(trimmedId)}`);
          if (data.provider === 'google_drive' && data.providerFileId) {
            try {
              const dataUri = await drive.getFileDataUri(
                String(data.providerFileId)
              );
              if (dataUri) {
                if (targetUid && typeof window !== 'undefined') {
                  try {
                    localStorage.setItem(`shinzi_avatar_${targetUid}`, dataUri);
                  } catch {}
                }
                return dataUri;
              }
            } catch {}
          }

          if (targetUid && typeof window !== 'undefined') {
            try {
              localStorage.setItem(`shinzi_avatar_${targetUid}`, apiAvatarUrl);
            } catch {}
          }

          // Fallback to backend avatar proxy or Google Drive CDN
          return apiAvatarUrl;
        } catch (e) {
          console.warn(
            'Unable to load other profile asset:',
            e
          );
          if (targetUid && typeof window !== 'undefined') {
            try {
              const local = localStorage.getItem(`shinzi_avatar_${targetUid}`);
              if (local) return local;
            } catch {}
          }
          return getAbsoluteApiUrl(`/api/avatar?assetId=${encodeURIComponent(trimmedId)}`);
        }
      };

      const [avatarUri, bannerUri] = await Promise.all([
        loadAsset(userData.profileAssetId),
        loadAsset(userData.bannerAssetId),
      ]);

      if (!cancelled) {
        const fallbackPhoto = userData?.photoURL && !isMediaVideo(userData.photoURL) ? String(userData.photoURL) : '';
        const resolvedAvatar = (avatarUri && !isMediaVideo(avatarUri))
          ? getAbsoluteApiUrl(avatarUri)
          : (fallbackPhoto || (userData?.profileAssetId ? getAbsoluteApiUrl(`/api/avatar?uid=${encodeURIComponent(targetUid)}`) : ''));
        if (resolvedAvatar) {
          setAvatar(resolvedAvatar);
        }

        const fallbackBanner = userData?.bannerUrl && !isMediaVideo(userData.bannerUrl) ? String(userData.bannerUrl) : '';
        const resolvedBanner = (bannerUri && !isMediaVideo(bannerUri))
          ? getAbsoluteApiUrl(bannerUri)
          : (fallbackBanner || (userData?.bannerAssetId ? getAbsoluteApiUrl(`/api/avatar?assetId=${encodeURIComponent(String(userData.bannerAssetId))}`) : ''));
        if (resolvedBanner) {
          setBanner(resolvedBanner);
        }
      }
    };

    void loadAssets();

    return () => {
      cancelled = true;
    };
  }, [
    userData?.profileAssetId,
    userData?.bannerAssetId,
    drive.getFileDataUri,
  ]);

  const toggleRelationship = async (
    kind: 'blocked' | 'muted'
  ) => {
    if (!currentUser) {
      setError(
        'Log in to mute or block.'
      );
      return;
    }

    if (currentUser.uid === targetUid) {
      setError("You can't manage a relationship with yourself.");
      return;
    }

    if (busy) return;

    const collectionName = kind === 'blocked' ? 'blocked' : 'muted';

    const active = relationship[kind];

    setBusy(true);
    setError('');

    try {
      const relationshipRef = doc(
        db,
        'users',
        currentUser.uid,
        collectionName,
        targetUid
      );

      if (active) {
        await deleteDoc(relationshipRef);
        if (targetUid && currentUser?.uid) {
          const dmId1 = `dm_${currentUser.uid}_${targetUid}`;
          const dmId2 = `dm_${targetUid}_${currentUser.uid}`;
          void updateDoc(doc(db, 'conversations', dmId1), {
            [`blockedBy.${currentUser.uid}`]: deleteField(),
          }).catch(() => {});
          void updateDoc(doc(db, 'conversations', dmId2), {
            [`blockedBy.${currentUser.uid}`]: deleteField(),
          }).catch(() => {});
        }
      } else {
        await setDoc(relationshipRef, {
          uid: targetUid,
          targetUid,
          displayName: userData?.displayName || userData?.username || 'User',
          username: userData?.username || '',
          photoURL: userData?.photoURL || avatar || '',
          profileAssetId: userData?.profileAssetId || null,
          createdAt: Date.now(),
        });
        if (targetUid && currentUser?.uid) {
          const dmId1 = `dm_${currentUser.uid}_${targetUid}`;
          const dmId2 = `dm_${targetUid}_${currentUser.uid}`;
          void updateDoc(doc(db, 'conversations', dmId1), {
            [`blockedBy.${currentUser.uid}`]: true,
          }).catch(() => {});
          void updateDoc(doc(db, 'conversations', dmId2), {
            [`blockedBy.${currentUser.uid}`]: true,
          }).catch(() => {});
        }
      }

      setRelationship((previous) => ({
        ...previous,
        [kind]: !active,
      }));

      setMenuOpen(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const sendFriendRequest = async () => {
    if (!currentUser || !userData || friendActionBusy) return;
    setFriendActionBusy(true);
    setError('');
    try {
      const myProfile = getCachedProfile(currentUser.uid);
      await setDoc(doc(db, 'friendRequests', `${currentUser.uid}_${targetUid}`), {
        fromUid: currentUser.uid,
        toUid: targetUid,
        fromProfile: {
          displayName: myProfile?.displayName || currentUser.displayName || 'User',
          username: myProfile?.username || '',
        },
        toProfile: {
          displayName: userData.displayName || userData.username || 'User',
          username: userData.username || '',
        },
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setFriendActionBusy(false);
    }
  };

  const acceptIncomingFriendRequest = async () => {
    if (!currentUser || !userData || friendActionBusy) return;
    setFriendActionBusy(true);
    setError('');
    try {
      await runTransaction(db, async (transaction) => {
        const requestRef = doc(db, 'friendRequests', `${targetUid}_${currentUser.uid}`);
        const requestSnap = await transaction.get(requestRef);
        if (!requestSnap.exists() || requestSnap.data()?.status !== 'pending') {
          throw new Error('This friend request is no longer pending.');
        }
        transaction.set(doc(db, 'users', currentUser.uid, 'friends', targetUid), {
          uid: targetUid,
          username: userData.username || '',
          displayName: userData.displayName || userData.username || 'User',
          addedAt: serverTimestamp(),
        }, { merge: true });
        transaction.set(doc(db, 'users', targetUid, 'friends', currentUser.uid), {
          uid: currentUser.uid,
          username: '',
          displayName: currentUser.displayName || 'User',
          addedAt: serverTimestamp(),
        }, { merge: true });
        transaction.update(requestRef, {
          status: 'accepted',
          updatedAt: serverTimestamp(),
        });
      });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setFriendActionBusy(false);
    }
  };

  const openMessage = () => {
    if (onOpenChat && targetUid) {
      onOpenChat(targetUid);
      return;
    }
    if (onClose) {
      onClose();
      return;
    }
    navigateTo(`/chat?user=${encodeURIComponent(targetUid)}`);
  };

  if (loading) {
    return (
      <main className="sh-profile-page sh-other-profile-page">
        <div className="sh-profile-banner" style={{ height: 60 }} />
        <div className="sh-profile-state">
          Loading profile…
        </div>
      </main>
    );
  }

  if (!userData) {
    return (
      <main className="sh-profile-page sh-other-profile-page">
        <div className="sh-profile-banner" style={{ height: 60 }} />
        <div className="sh-profile-state">
          {error || 'Profile unavailable.'}

          <button
            className="sh-button"
            onClick={() => void loadProfile()}
          >
            Try again
          </button>
        </div>
      </main>
    );
  }

  const personaAvatar = effectivePersona?.photoURL && !isMediaVideo(effectivePersona.photoURL)
    ? getAbsoluteApiUrl(effectivePersona.photoURL)
    : '';
  const personaBanner = effectivePersona?.bannerURL && !isMediaVideo(effectivePersona.bannerURL)
    ? getAbsoluteApiUrl(effectivePersona.bannerURL)
    : '';

  const displayAvatar = personaAvatar || avatar;
  const displayBanner = personaBanner || banner;
  const theme = effectivePersona?.themeColors || userData.themeColors;
  const hasCustomTheme = Boolean(
    theme &&
    ((theme.primary && theme.primary.toLowerCase() !== '#000000') ||
     (theme.secondary && theme.secondary.toLowerCase() !== '#000000') ||
     (theme.accent && theme.accent.toLowerCase() !== '#000000'))
  );

  const accentBtnStyle =
    hasCustomTheme && theme?.accent && theme.accent.toLowerCase() !== '#000000'
      ? { backgroundColor: theme.accent, color: '#ffffff' }
      : undefined;

  return (
    <main
      className="sh-profile-page sh-other-profile-page"
      style={
        hasCustomTheme
          ? {
              background: `linear-gradient(180deg, ${theme.primary || '#000000'} 0%, ${theme.secondary || '#000000'} 100%)`,
            }
          : undefined
      }
    >
      {error && (
        <div className="sh-profile-alert" role="alert">
          <span>{error}</span>

          <button
            onClick={() => setError('')}
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}

      <section
        className={`sh-profile-card ${hasCustomTheme ? 'sh-profile-custom-theme' : ''}`}
        style={
          hasCustomTheme
            ? ({
                background: 'transparent',
                borderColor: theme.accent ? `${theme.accent}44` : undefined,
                boxShadow: theme.accent ? `0 16px 48px ${theme.accent}24` : undefined,
                '--sh-custom-bg': `linear-gradient(180deg, ${theme.primary || '#000000'} 0%, ${theme.secondary || '#000000'} 100%)`,
                '--sh-theme-accent':
                  theme.accent && theme.accent.toLowerCase() !== '#000000'
                    ? theme.accent
                    : '#5865f2',
              } as React.CSSProperties)
            : undefined
        }
      >
        <div
          className="sh-profile-banner"
          style={
            displayBanner && !isMediaVideo(displayBanner)
              ? {
                  backgroundImage:
                    `linear-gradient(180deg, transparent, #00000099), url("${displayBanner}")`,
                }
              : undefined
          }
        >
          {(!displayBanner || isMediaVideo(displayBanner)) && (
            <div className="sh-banner-glow" />
          )}
          <button
            type="button"
            className="sh-banner-back-button"
            onClick={() => {
              if (onClose) {
                onClose();
              } else if (window.history.length > 1) {
                window.history.back();
              } else {
                navigateTo('/chat');
              }
            }}
            title="Go back"
            aria-label="Go back"
          >
            <ArrowLeft size={20} />
          </button>
          <button
            type="button"
            className="sh-banner-settings-button sh-banner-more-button"
            title="More actions"
            aria-label="More profile actions"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((value) => !value)}
          >
            <Ellipsis size={22} />
          </button>
        </div>

        {menuOpen && (
          <div className="sh-profile-menu sh-other-profile-menu" role="menu">
            <button role="menuitem" disabled={busy || !currentUser} onClick={() => void toggleRelationship('muted')}>
              <VolumeX size={16} aria-hidden="true" />
              <span>{relationship.muted ? 'Unmute user' : 'Mute user'}</span>
            </button>
            <button
              role="menuitem"
              className="sh-danger-action"
              disabled={busy || !currentUser}
              onClick={() => {
                setMenuOpen(false);
                if (relationship.blocked) {
                  void toggleRelationship('blocked');
                } else {
                  setShowBlockModal(true);
                }
              }}
            >
              {relationship.blocked ? <UserX size={16} aria-hidden="true" /> : <Ban size={16} aria-hidden="true" />}
              <span>{relationship.blocked ? 'Unblock user' : 'Block user'}</span>
            </button>
          </div>
        )}

        <div className="sh-profile-identity">
          <div className="sh-avatar-thought-row">
            <div className="sh-avatar-wrap">
              {displayAvatar && !isMediaVideo(displayAvatar) ? (
                <img
                  className="sh-avatar"
                  src={displayAvatar}
                  alt={`${effectiveDisplayName} profile`}
                  loading="eager"
                  decoding="async"
                  onError={() => {
                    const driveFileId = (userData as any)?.avatarDriveFileId;
                    const driveUrl = driveFileId
                      ? `https://lh3.googleusercontent.com/d/${encodeURIComponent(String(driveFileId))}=s800`
                      : '';
                    if (driveUrl && avatar !== driveUrl) {
                      setAvatar(driveUrl);
                    } else if (typeof window !== 'undefined' && targetUid && localStorage.getItem(`shinzi_avatar_${targetUid}`)) {
                      const localAvatar = localStorage.getItem(`shinzi_avatar_${targetUid}`)!;
                      if (localAvatar && localAvatar !== avatar) {
                        setAvatar(localAvatar);
                        return;
                      }
                      setAvatar('');
                    } else {
                      setAvatar('');
                    }
                  }}
                />
              ) : (
                <div className="sh-avatar sh-avatar-fallback">
                  {String(
                    userData.displayName ?? '?'
                  )
                    .slice(0, 1)
                    .toUpperCase()}
                </div>
              )}

              {/* Status Badge */}
              {(() => {
                const effective = getUserEffectiveStatus(userData, presenceData);
                return (
                  <div className={`sh-status-badge sh-status-${effective}`}>
                    {effective === 'dnd' && <div className="sh-status-dnd-bar" />}
                  </div>
                );
              })()}
            </div>

            {userData.bubleText && (
              <div className="sh-status-bubble-wrap" style={{ cursor: 'default' }}>
                <div className="sh-status-bubble-dot-sm" aria-hidden="true" />
                <div className="sh-status-bubble-dot-md" aria-hidden="true" />
                <div className="sh-status-bubble">
                  <span className="sh-status-bubble-text">
                    {renderStyledContent(String(userData.bubleText).replace(/^\+\s*/, ''))}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="sh-identity-copy">
            <h2 style={{ color: serverEquippedTag?.color || (userData as any).displayNameColor || (userData as any).customColor || (userData as any).nameColor || undefined }}>
              {renderStyledDisplayName(effectiveDisplayName, effectiveStyle)}{' '}
              <span className="sh-beta-badge">
                BETA
              </span>
            </h2>

            <p className="sh-username">
              {userData.username || 'username'}
            </p>

            {userData.pronouns && (
              <p className="sh-pronouns">{String(userData.pronouns)}</p>
            )}
          </div>
        </div>

        {currentUser?.uid !== targetUid && (
          <div className="sh-other-profile-actions">
            {friendState.friend ? (
              <>
                <button type="button" className="sh-other-action-button" onClick={openMessage}>
                  <MessageCircle size={18} aria-hidden="true" /> Message
                </button>
                <button type="button" className="sh-other-action-button" onClick={() => setError('Calling is not connected yet.')}>
                  <Phone size={18} aria-hidden="true" /> Call
                </button>
              </>
            ) : friendState.outgoing ? (
              <button type="button" className="sh-other-pending-button" disabled>
                <span className="sh-profile-user-clock" aria-hidden="true">
                  <UserRound size={18} />
                  <Clock3 size={9} />
                </span>
                Request Pending
              </button>
            ) : friendState.incoming ? (
              <button
                type="button"
                className="sh-other-add-friend"
                style={accentBtnStyle}
                disabled={friendActionBusy}
                onClick={() => void acceptIncomingFriendRequest()}
              >
                <UserPlus size={18} aria-hidden="true" /> {friendActionBusy ? 'Accepting…' : 'Accept Request'}
              </button>
            ) : (
              <button
                type="button"
                className="sh-other-add-friend"
                style={accentBtnStyle}
                disabled={!currentUser || friendActionBusy}
                onClick={() => void sendFriendRequest()}
              >
                <UserPlus size={18} aria-hidden="true" /> {friendActionBusy ? 'Sending…' : 'Add Friend'}
              </button>
            )}

            {!friendState.friend && (
              <>
                <button type="button" className="sh-other-action-button" onClick={openMessage}>
                  <MessageCircle size={18} aria-hidden="true" /> Message
                </button>
                <button type="button" className="sh-other-action-button" onClick={() => setError('Calling is not connected yet.')}>
                  <Phone size={18} aria-hidden="true" /> Call
                </button>
              </>
            )}
          </div>
        )}

        <div className="sh-profile-content">
          {/* Spotify Live Listening Card (IMG-20261123-WA0002) */}
          {platformConnections.spotify?.displayOnProfile &&
            platformConnections.spotify.presence?.isPlaying && (
              <SpotifyListeningCard presence={platformConnections.spotify.presence} />
            )}

          <div className="sh-profile-info-card">
            {/* Server Roles / Tags Section (IMG-20261127-WA0000) */}
            {(() => {
              if (!serverContext?.server || !targetUid) return null;
              const srv = serverContext.server;
              const userTagIds: string[] = srv.memberTags?.[targetUid] || [];
              const allTags = srv.tags || [];
              const tagsForUser = allTags.filter((t: any) => userTagIds.includes(t.id));
              if (tagsForUser.length === 0) return null;

              const equippedId = srv.equippedTags?.[targetUid] || tagsForUser[tagsForUser.length - 1]?.id;
              const displayedTags = showAllTags ? tagsForUser : tagsForUser.slice(0, 8);
              const remainingCount = tagsForUser.length - 8;
              const isSelf = currentUser?.uid === targetUid;

              return (
                <div className="sh-info-card-section" style={{ borderBottom: '1px solid rgba(255, 255, 255, 0.08)', paddingBottom: 16, marginBottom: 16 }}>
                  <h3 className="sh-info-card-label" style={{ marginBottom: 10 }}>Roles</h3>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {displayedTags.map((tag: any) => {
                      const isEquipped = tag.id === equippedId;
                      return (
                        <div
                          key={tag.id}
                          className="sh-server-profile-role-pill"
                          onClick={() => {
                            if (isSelf && serverContext.onEquipTag) {
                              serverContext.onEquipTag(tag.id);
                            }
                          }}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '4px 10px',
                            borderRadius: 6,
                            backgroundColor: 'rgba(255, 255, 255, 0.06)',
                            border: isEquipped ? `1px solid ${tag.color}` : '1px solid rgba(255, 255, 255, 0.1)',
                            cursor: isSelf ? 'pointer' : 'default',
                            color: '#ffffff',
                            fontSize: 12,
                            fontWeight: 600,
                            userSelect: 'none',
                          }}
                          title={isSelf ? 'Tap to equip this tag' : undefined}
                        >
                          <span
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: 2,
                              backgroundColor: tag.color || '#5865F2',
                              flexShrink: 0,
                            }}
                          />
                          <span>{tag.name}</span>
                          {isEquipped && (
                            <Check size={12} color="#ffffff" strokeWidth={3} />
                          )}
                        </div>
                      );
                    })}

                    {remainingCount > 0 && !showAllTags && (
                      <button
                        type="button"
                        onClick={() => setShowAllTags(true)}
                        style={{
                          background: 'rgba(255, 255, 255, 0.06)',
                          border: '1px solid rgba(255, 255, 255, 0.1)',
                          color: '#949ba4',
                          borderRadius: 6,
                          padding: '4px 10px',
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Show {remainingCount} more ∨
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}

            {effectiveBio ? (
              <div className="sh-info-card-section">
                <h3 className="sh-info-card-label">Bio</h3>
                <p className="sh-bio-text">{effectiveBio}</p>
              </div>
            ) : null}

            <div className="sh-info-card-section">
              <h3 className="sh-info-card-label">Joined Shinzi</h3>
              <p className="sh-joined-text">{dateLabel(userData.createdAt)}</p>
            </div>

            {/* Other Platforms Section (IMG-20261123-WA0001) */}
            {Object.values(platformConnections).some((c) => c.displayOnProfile) && (
              <div className="sh-info-card-section">
                <h3 className="sh-info-card-label">Other Platforms</h3>
                <div className="sh-profile-platforms-section">
                  {Object.values(platformConnections)
                    .filter((c) => c.displayOnProfile)
                    .map((conn) => {
                      const meta = getPlatformMeta(conn.platformId);
                      return (
                        <a
                          key={conn.platformId}
                          href={conn.profileUrl || '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="sh-profile-platform-item"
                        >
                          <div className="sh-profile-platform-left">
                            <Icon icon={meta.icon} width={22} height={22} />
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                              <span className="sh-profile-platform-name">
                                {conn.displayName || conn.username || meta.name}
                              </span>
                              {conn.platformId === 'youtube' && conn.showSubscribers !== false && conn.subscribersCount && (
                                <span style={{ fontSize: 11, color: '#949ba4', lineHeight: 1 }}>
                                  {conn.subscribersCount} subscribers
                                </span>
                              )}
                              {conn.platformId === 'facebook' && (
                                <span style={{ fontSize: 11, color: '#949ba4', lineHeight: 1 }}>
                                  {[
                                    conn.showFollowers !== false && conn.followersCount ? `${conn.followersCount} followers` : null,
                                    conn.showFriends !== false && conn.friendsCount ? `${conn.friendsCount} friends` : null,
                                  ].filter(Boolean).join(' • ')}
                                </span>
                              )}
                            </div>
                          </div>
                          <Icon icon="lucide:arrow-up-right" width={18} height={18} color="#949ba4" />
                        </a>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
        </div>

        {relationship.muted ? (
          <div className="sh-profile-footer-actions">
            <span className="sh-status-on">Muted</span>
          </div>
        ) : null}
      </section>

      {/* Block Confirmation Bottom Sheet (matching IMG-20261122-WA0037) */}
      {showBlockModal && (
        <div className="sh-block-modal-backdrop" onClick={() => setShowBlockModal(false)}>
          <div
            className="sh-block-modal-sheet"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="sh-block-modal-handle" />

            <div className="sh-block-modal-avatar-container">
              <div className="sh-block-modal-avatar-wrap">
                <img
                  src={displayAvatar || '/icon-192.png'}
                  alt=""
                  className="sh-block-modal-avatar"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = '/icon-192.png';
                  }}
                />
                <div className="sh-block-modal-badge">
                  <Ban size={15} color="#ffffff" />
                </div>
              </div>
            </div>

            <h2 className="sh-block-modal-title">
              Block {userData?.displayName || userData?.username || 'user'}?
            </h2>
            <p className="sh-block-modal-subtitle">
              It will stop direct messages and less accesses
            </p>

            <div className="sh-block-modal-info-box">
              <div className="sh-block-modal-row">
                <div className="sh-block-modal-icon-cell">
                  <MessageSquare size={19} color="#949ba4" />
                </div>
                <div className="sh-block-modal-text-cell">
                  Stop direct message completely
                </div>
              </div>

              <div className="sh-block-modal-row">
                <div className="sh-block-modal-icon-cell">
                  <Ban size={19} color="#949ba4" />
                </div>
                <div className="sh-block-modal-text-cell">
                  Stop suggesting users and activities
                </div>
              </div>

              <div className="sh-block-modal-row">
                <div className="sh-block-modal-icon-cell">
                  <Info size={19} color="#949ba4" />
                </div>
                <div className="sh-block-modal-text-cell">
                  The user still can show your profile and old chats
                </div>
              </div>
            </div>

            <button
              type="button"
              className="sh-block-modal-confirm-btn"
              disabled={busy}
              onClick={() => {
                setShowBlockModal(false);
                void toggleRelationship('blocked');
              }}
            >
              <UserX size={19} />
              <span>Block</span>
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
