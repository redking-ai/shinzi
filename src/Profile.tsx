import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  ArrowLeft,
  Bell,
  Check,
  ChevronRight,
  MessageCircle,
  Pencil,
  Plus,
  Search,
  Server,
  Sparkles,
  X,
} from 'lucide-react';
import { auth, db } from './firebaseConfig';
import { useDriveStore, type DriveFolderType } from './driveStore';
import MediaCropModal from './MediaCropModal';
import { Icon } from '@iconify/react';
import SpotifyListeningCard from './SpotifyListeningCard';
import { subscribeUserConnections, PlatformConnection, getPlatformMeta } from './spotifyService';
import Settings from './Settings';
import ColorPickerModal from './ColorPickerModal';
import { extractMaterialYouTheme, DEFAULT_THEME_COLORS, type ProfileThemeColors } from './materialYouTheme';
import {
  getCachedProfile,
  setCachedProfile,
  invalidateCachedProfile,
  getCachedAssetMeta,
  setCachedAssetMeta,
  navigateTo,
} from './profileCache';
import { getAbsoluteApiUrl } from './apiUtils';
import { updateUserPresence, type OnlineStatusMode } from './presenceService';
import { renderStyledContent, renderStyledDisplayName } from './textStyleService';
import DisplayNameStyleModal from './DisplayNameStyleModal';
import {
  DEFAULT_DISPLAY_NAME_STYLE,
  DISPLAY_EFFECTS,
  WEB_GRADIENTS_LIBRARY,
  type DisplayNameStyleConfig,
} from './webGradientsData';
import './DisplayNameStyleModal.css';
import './Profile.css';

type AnyRecord = Record<string, any>;

const usernamePattern = /^[a-z0-9_]{3,15}$/;

function dateValue(value: any): Date | null {
  if (!value) return null;

  if (typeof value.toDate === 'function') {
    return value.toDate();
  }

  if (typeof value.seconds === 'number') {
    return new Date(value.seconds * 1000);
  }

  if (value instanceof Date) {
    return value;
  }

  if (typeof value === 'number') {
    return new Date(value);
  }

  if (typeof value === 'string') {
    const parsed = new Date(value);
    if (!isNaN(parsed.getTime())) return parsed;
  }

  return null;
}

function dateLabel(value: any): string {
  const date = dateValue(value);

  return date
    ? date.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      })
    : 'October 2026';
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

function messageOf(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'Something went wrong. Please try again.';
}

export default function Profile() {
  const drive = useDriveStore();
  const [currentUser, setCurrentUser] = useState<FirebaseUser | null>(
    () => auth.currentUser,
  );
  const [authLoading, setAuthLoading] = useState(() => !auth.currentUser);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      setCurrentUser(u);
      setAuthLoading(false);
    });
    return unsubscribe;
  }, []);

  const [userData, setUserData] = useState<AnyRecord | null>(() => {
    const user = auth.currentUser;
    return user ? getCachedProfile(user.uid) : null;
  });
  const [platformConnections, setPlatformConnections] = useState<Record<string, PlatformConnection>>({});

  useEffect(() => {
    if (!currentUser?.uid) return;
    const unsub = subscribeUserConnections(currentUser.uid, (data) => {
      setPlatformConnections(data);
    });
    return () => unsub();
  }, [currentUser?.uid]);
  const [loading, setLoading] = useState<boolean>(() => {
    const user = auth.currentUser;
    return user ? !getCachedProfile(user.uid) : true;
  });
  const [assetLoading, setAssetLoading] = useState(false);
const [assetError, setAssetError] = useState('');
const [retryAssets, setRetryAssets] = useState(0);
 const [showAssetError, setShowAssetError] = useState(false);

// only reveal the error if it is still there after 10 seconds
useEffect(() => {
  if (!assetError) {
    setShowAssetError(false);
    return;
  }
  const t = setTimeout(() => setShowAssetError(true), 10000);
  return () => clearTimeout(t);
}, [assetError]);
  const [profileImageUri, setProfileImageUri] = useState<string>(() => {
    const user = auth.currentUser;
    if (user && typeof window !== 'undefined') {
      try {
        const local = localStorage.getItem(`shinzi_avatar_${user.uid}`);
        if (local && !local.includes('icon-192') && !local.includes('icon-512')) return local;
        if (local) localStorage.removeItem(`shinzi_avatar_${user.uid}`);
      } catch {}
    }
    const cached = user ? getCachedProfile(user.uid) : null;
    if (cached?.profileAssetId) {
      const meta = getCachedAssetMeta(cached.profileAssetId);
      if (meta?.providerFileId && typeof window !== 'undefined' && window.sessionStorage) {
        const stored = window.sessionStorage.getItem(`shinzi_drive_${meta.providerFileId}`);
        if (stored) return stored;
      }
    }
    return String(cached?.photoURL ?? '');
  });
  const [bannerImageUri, setBannerImageUri] = useState<string>(() => {
    const user = auth.currentUser;
    const cached = user ? getCachedProfile(user.uid) : null;
    if (cached?.bannerAssetId) {
      const meta = getCachedAssetMeta(cached.bannerAssetId);
      if (meta?.providerFileId && typeof window !== 'undefined' && window.sessionStorage) {
        const stored = window.sessionStorage.getItem(`shinzi_drive_${meta.providerFileId}`);
        if (stored) return stored;
      }
    }
    return String(cached?.bannerUrl ?? '');
  });
  const [isEditing, setIsEditing] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Online / DND / Ghost Status System (Discord style)

  const [statusMode, setStatusMode] = useState<OnlineStatusMode>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('shinzi_status_mode') as OnlineStatusMode;
      if (saved === 'online' || saved === 'dnd' || saved === 'ghost') return saved;
    }
    const user = auth.currentUser;
    const cached = user ? getCachedProfile(user.uid) : null;
    if (cached?.onlineStatusMode) return cached.onlineStatusMode as OnlineStatusMode;
    return 'online';
  });

  const [showStatusSheet, setShowStatusSheet] = useState(false);
  const [showSetStatusModal, setShowSetStatusModal] = useState(false);
  const [statusInput, setStatusInput] = useState('');
  const [statusSaving, setStatusSaving] = useState(false);

  useEffect(() => {
    if (!showSetStatusModal) return;
    const handlePopState = () => {
      setShowSetStatusModal(false);
    };
    window.history.pushState({ modal: 'set-status' }, '');
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [showSetStatusModal]);

  const handleCloseSetStatus = () => {
    if (typeof window !== 'undefined' && window.history.state?.modal === 'set-status') {
      window.history.back();
    } else {
      setShowSetStatusModal(false);
    }
  };

  const handleSaveStatus = async (newStatus: string) => {
    if (!currentUser) return;
    setStatusSaving(true);
    try {
      const cleanStatus = newStatus.trim().slice(0, 100);
      const userRef = doc(db, 'users', currentUser.uid);
      await updateDoc(userRef, {
        bubleText: cleanStatus,
        updatedAt: serverTimestamp(),
      });
      setUserData((prev) => (prev ? { ...prev, bubleText: cleanStatus } : prev));
      setEditForm((prev) => ({ ...prev, bubleText: cleanStatus }));
      setCachedProfile(currentUser.uid, {
        ...(userData || {}),
        bubleText: cleanStatus,
      });
      handleCloseSetStatus();
    } catch (err) {
      console.error('Error saving status:', err);
    } finally {
      setStatusSaving(false);
    }
  };

  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(() => {
    return typeof navigator !== 'undefined' ? navigator.onLine : true;
  });

  useEffect(() => {
    const handleOnline = () => setIsBrowserOnline(true);
    const handleOffline = () => setIsBrowserOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Compute effective visual status:
  // If user explicitly chose 'dnd' -> always red Do Not Disturb block
  // If user explicitly chose 'ghost' -> always gray Ghost icon
  // If user chose 'online' -> green when online, gray when browser goes offline
  const effectiveStatus: 'online' | 'offline' | 'dnd' | 'ghost' =
    statusMode === 'dnd'
      ? 'dnd'
      : statusMode === 'ghost'
      ? 'ghost'
      : isBrowserOnline
      ? 'online'
      : 'offline';

  const handleSelectStatus = async (newMode: OnlineStatusMode) => {
    setStatusMode(newMode);
    try {
      localStorage.setItem('shinzi_status_mode', newMode);
    } catch {}
    setShowStatusSheet(false);

    if (currentUser?.uid) {
      try {
        await updateUserPresence(currentUser.uid, isBrowserOnline, newMode);
        const cached = getCachedProfile(currentUser.uid) || {};
        setCachedProfile(currentUser.uid, {
          ...cached,
          onlineStatusMode: newMode,
        });
      } catch (err) {
        console.warn('Could not update status mode in Firestore:', err);
      }
    }
  };

  // Media cropping & upload state
  const [mediaUploadLoading, setMediaUploadLoading] = useState(false);
  const [mediaUploadStatus, setMediaUploadStatus] = useState('');
  const [cropModalData, setCropModalData] = useState<{
    imageSrc: string;
    originalFile?: File;
    isGif?: boolean;
    type: 'avatar' | 'banner';
  } | null>(null);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);

  const [colorPickerTarget, setColorPickerTarget] = useState<'primary' | 'secondary' | 'accent' | null>(null);
  const [extractingTheme, setExtractingTheme] = useState(false);
  const [showDisplayNameStyleModal, setShowDisplayNameStyleModal] = useState(false);

  // Profile Edit Tabs: Profile | Per-server Profile | Per-user Profile
  type EditProfileTab = 'profile' | 'server' | 'user';
  const [editTab, setEditTab] = useState<EditProfileTab>('profile');

  // Per-Server Profile state
  const [userServers, setUserServers] = useState<Array<{ id: string; name: string; iconUrl?: string }>>([]);
  const [selectedServer, setSelectedServer] = useState<{ id: string; name: string; iconUrl?: string } | null>(null);
  const [showServerPicker, setShowServerPicker] = useState(false);
  const [serverPickerSearch, setServerPickerSearch] = useState('');
  const [serverEditForm, setServerEditForm] = useState<{
    nickname: string;
    bio: string;
    photoURL: string;
    profileAssetId?: string;
    bannerURL: string;
    bannerAssetId?: string;
    themeColors?: ProfileThemeColors;
    displayNameStyle?: DisplayNameStyleConfig;
  }>({
    nickname: '',
    bio: '',
    photoURL: '',
    bannerURL: '',
    themeColors: DEFAULT_THEME_COLORS,
  });

  // Per-User Profile state
  const [userFriends, setUserFriends] = useState<Array<{ id: string; displayName: string; username?: string; photoURL?: string }>>([]);
  const [selectedUser, setSelectedUser] = useState<{ id: string; displayName: string; username?: string; photoURL?: string } | null>(null);
  const [showUserPicker, setShowUserPicker] = useState(false);
  const [userPickerSearch, setUserPickerSearch] = useState('');
  const [userEditForm, setUserEditForm] = useState<{
    nickname: string;
    bio: string;
    photoURL: string;
    profileAssetId?: string;
    bannerURL: string;
    bannerAssetId?: string;
    themeColors?: ProfileThemeColors;
    displayNameStyle?: DisplayNameStyleConfig;
  }>({
    nickname: '',
    bio: '',
    photoURL: '',
    bannerURL: '',
    themeColors: DEFAULT_THEME_COLORS,
  });

  const [editForm, setEditForm] = useState<{
    displayName: string;
    username: string;
    bio: string;
    bubleText: string;
    pronouns: string;
    themeColors: ProfileThemeColors;
    displayNameStyle: DisplayNameStyleConfig;
  }>({
    displayName: '',
    username: '',
    bio: '',
    bubleText: '',
    pronouns: '',
    themeColors: {
      primary: '#000000',
      secondary: '#000000',
      accent: '#000000',
    },
    displayNameStyle: DEFAULT_DISPLAY_NAME_STYLE,
  });

  const resetEditForm = useCallback((data: AnyRecord) => {
    setEditForm({
      displayName: String(data.displayName ?? ''),
      username: String(data.username ?? ''),
      bio: String(data.bio ?? ''),
      bubleText: String(data.bubleText ?? ''),
      pronouns: String(data.pronouns ?? ''),
      themeColors: {
        primary: data.themeColors?.primary || '#000000',
        secondary: data.themeColors?.secondary || '#000000',
        accent: data.themeColors?.accent || '#000000',
      },
      displayNameStyle: (data.displayNameStyle as DisplayNameStyleConfig) || DEFAULT_DISPLAY_NAME_STYLE,
    });
  }, []);

  const hasChanges = useMemo(() => {
    if (!userData) return false;
    const currentDisplayName = String(userData.displayName ?? '').trim();
    const currentUsername = String(userData.username ?? '').trim().toLowerCase();
    const currentBio = String(userData.bio ?? '').trim();
    const currentPronouns = String(userData.pronouns ?? '').trim();
    const currentBubble = String(userData.bubleText ?? '').trim().replace(/^\+\s*/, '');
    const currentTheme = (userData.themeColors as ProfileThemeColors) || DEFAULT_THEME_COLORS;
    const currentStyle = (userData.displayNameStyle as DisplayNameStyleConfig) || DEFAULT_DISPLAY_NAME_STYLE;
    const newStyle = editForm.displayNameStyle || DEFAULT_DISPLAY_NAME_STYLE;

    const newDisplayName = editForm.displayName.trim();
    const newUsername = editForm.username.trim().toLowerCase();
    const newBio = editForm.bio.trim();
    const newPronouns = editForm.pronouns.trim();
    const newBubble = editForm.bubleText.trim().replace(/^\+\s*/, '');

    const themeChanged =
      (editForm.themeColors?.primary || '#000000').toUpperCase() !==
        (currentTheme.primary || '#000000').toUpperCase() ||
      (editForm.themeColors?.secondary || '#000000').toUpperCase() !==
        (currentTheme.secondary || '#000000').toUpperCase() ||
      (editForm.themeColors?.accent || '#000000').toUpperCase() !==
        (currentTheme.accent || '#000000').toUpperCase();

    const styleChanged =
      (newStyle.fontId || 'standard') !== (currentStyle.fontId || 'standard') ||
      (newStyle.effectId || 'standard') !== (currentStyle.effectId || 'standard') ||
      (newStyle.gradientCss || 'none') !== (currentStyle.gradientCss || 'none') ||
      (newStyle.colors?.[0] || '') !== (currentStyle.colors?.[0] || '') ||
      (newStyle.colors?.[1] || '') !== (currentStyle.colors?.[1] || '');

    return (
      newDisplayName !== currentDisplayName ||
      newUsername !== currentUsername ||
      newBio !== currentBio ||
      newPronouns !== currentPronouns ||
      newBubble !== currentBubble ||
      themeChanged ||
      styleChanged
    );
  }, [editForm, userData]);

  const loadProfile = useCallback(async () => {
    if (!currentUser) {
      setUserData(null);
      setLoading(false);
      return;
    }

    // Only show full blocking loading state if no cached data is present
    setLoading((prevLoading) => {
      const cached = getCachedProfile(currentUser.uid);
      return cached ? false : prevLoading;
    });
    setError('');

    try {
      const snap = await getDoc(doc(db, 'users', currentUser.uid));

      if (!snap.exists()) {
        setUserData(null);
        return;
      }

      const data = snap.data() as AnyRecord;
      setUserData(data);
      setCachedProfile(currentUser.uid, data);
      resetEditForm(data);
    } catch (e) {
      console.error('[PROFILE] Failed to load user document:', e);
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }, [currentUser, resetEditForm]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  // Load profile and banner assets from Firestore and Google Drive.
  useEffect(() => {
    let cancelled = false;

    const loadAssets = async () => {
      setAssetError('');

      if (!userData) {
        setProfileImageUri('');
        setBannerImageUri('');
        setAssetLoading(false);
        return;
      }

      const fallbackAvatar = String(userData.photoURL ?? '');
      const fallbackBanner = String(userData.bannerUrl ?? '');

      // Keep previously loaded image to prevent UI flicker while fetching
      if (fallbackAvatar) setProfileImageUri(fallbackAvatar);
      if (fallbackBanner) setBannerImageUri(fallbackBanner);

      const profileAssetId = userData.profileAssetId;
      const bannerAssetId = userData.bannerAssetId;

      if (!profileAssetId && !bannerAssetId) {
        setProfileImageUri(fallbackAvatar);
        setBannerImageUri(fallbackBanner);
        setAssetLoading(false);
        return;
      }

      // Only show loading placeholder if there is no image at all yet
      if (!fallbackAvatar && profileAssetId) {
        setAssetLoading(true);
      }

      const loadAsset = async (
        assetId: unknown,
        kind: 'profile' | 'banner',
      ): Promise<string> => {
        if (typeof assetId !== 'string' || !assetId.trim()) {
          console.info(`[PROFILE IMAGE] No ${kind} asset ID found.`);
          return '';
        }

        const trimmedAssetId = assetId.trim();

        try {
          let asset = getCachedAssetMeta(trimmedAssetId);

          if (!asset) {
            const snap = await getDoc(doc(db, 'assets', trimmedAssetId));

            if (!snap.exists()) {
              console.error(
                `[PROFILE IMAGE] ${kind} asset document not found:`,
                trimmedAssetId,
              );
              return '';
            }

            asset = snap.data() as AnyRecord;
            setCachedAssetMeta(trimmedAssetId, asset);
          }

          console.info(`[PROFILE IMAGE] ${kind} asset metadata:`, {
            assetId,
            status: asset.status,
            provider: asset.provider,
            providerFileIdPresent: Boolean(asset.providerFileId),
            mimeType: asset.mimeType,
            visibility: asset.visibility,
          });

          if (asset.status !== 'active') {
            console.error(
              `[PROFILE IMAGE] ${kind} asset is not active:`,
              asset.status,
            );
            return '';
          }

          if (
            (asset.mimeType && String(asset.mimeType).startsWith('video/')) ||
            isMediaVideo(asset.mediaUrl) ||
            isMediaVideo(asset.fileName)
          ) {
            console.info('[PROFILE IMAGE] Video assets are deprecated and disabled.');
            return '';
          }

          if (asset.mediaUrl && typeof asset.mediaUrl === 'string') {
            return getAbsoluteApiUrl(asset.mediaUrl);
          }

          if (asset.provider === 'google_drive' && asset.providerFileId) {
            try {
              const dataUri = await drive.getFileDataUri(
                asset.providerFileId,
              );
              if (drive.hasActiveSession) {
                void drive.makeFilePublic(asset.providerFileId);
              }
              if (
                dataUri.startsWith('data:image/') ||
                dataUri.startsWith('https://')
              ) {
                return dataUri;
              }
            } catch {}
          }

          const finalUrl = getAbsoluteApiUrl(`/api/avatar?assetId=${encodeURIComponent(assetId)}`);
          if (asset.dataUriPreview && typeof asset.dataUriPreview === 'string' && asset.dataUriPreview.startsWith('data:image/')) {
            if (kind === 'profile' && currentUser?.uid && typeof window !== 'undefined') {
              try {
                localStorage.setItem(`shinzi_avatar_${currentUser.uid}`, finalUrl);
              } catch {}
            }
            // Prefer instant dataUriPreview if /api/avatar is slow or offline, or return finalUrl
            return finalUrl;
          }
          if (kind === 'profile' && currentUser?.uid && typeof window !== 'undefined') {
            try {
              localStorage.setItem(`shinzi_avatar_${currentUser.uid}`, finalUrl);
            } catch {}
          }
          return finalUrl;
        } catch (e) {
          console.error(
            `[PROFILE IMAGE] Failed to load ${kind} asset "${assetId}":`,
            e,
          );

          if (kind === 'profile' && currentUser?.uid && typeof window !== 'undefined') {
            try {
              const local = localStorage.getItem(`shinzi_avatar_${currentUser.uid}`);
              if (local) return local;
            } catch {}
          }

          if (!cancelled) {
            setAssetError(
              'The profile image could not be loaded. The connected Google account may not have access to this file.',
            );
          }

          return '';
        }
      };

      try {
        const [avatarUri, bannerUri] = await Promise.all([
          loadAsset(profileAssetId, 'profile'),
          loadAsset(bannerAssetId, 'banner'),
        ]);

        if (!cancelled) {
          setProfileImageUri(avatarUri || fallbackAvatar);
          setBannerImageUri(bannerUri || fallbackBanner);

          if (avatarUri && currentUser?.uid && userData?.photoURL !== avatarUri) {
            updateDoc(doc(db, 'users', currentUser.uid), {
              photoURL: avatarUri,
            }).catch(() => {});
          }
        }
      } finally {
        if (!cancelled) {
          setAssetLoading(false);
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
    userData?.photoURL,
    userData?.bannerUrl,
    drive.hasActiveSession,
    drive.getFileDataUri,
    retryAssets,
  ]);

  const handleSurpriseMe = async () => {
    setExtractingTheme(true);
    try {
      const imgUri =
        editTab === 'server' && selectedServer
          ? serverEditForm.bannerURL || serverEditForm.photoURL || bannerImageUri || profileImageUri
          : editTab === 'user' && selectedUser
            ? userEditForm.bannerURL || userEditForm.photoURL || bannerImageUri || profileImageUri
            : bannerImageUri || profileImageUri || userData?.bannerUrl || userData?.photoURL;
      const extracted = await extractMaterialYouTheme(imgUri);
      if (editTab === 'server') {
        setServerEditForm((prev) => ({ ...prev, themeColors: extracted }));
      } else if (editTab === 'user') {
        setUserEditForm((prev) => ({ ...prev, themeColors: extracted }));
      } else {
        setEditForm((prev) => ({
          ...prev,
          themeColors: extracted,
        }));
      }
    } catch (e) {
      console.error('[PROFILE] Material You theme extraction error:', e);
    } finally {
      setExtractingTheme(false);
    }
  };

  const cancelEditing = () => {
    if (userData) {
      resetEditForm(userData);
    }
    if (selectedServer) {
      handleSelectServer(selectedServer);
    }
    if (selectedUser) {
      handleSelectUser(selectedUser);
    }
    setIsEditing(false);
    setError('');
  };

  const saveProfile = async () => {
    if (!currentUser || !userData || saving) return;

    const displayName = editForm.displayName.trim();
    const username = editForm.username.trim().toLowerCase();

    if (!displayName) {
      setError('Display name cannot be empty.');
      return;
    }

    if (displayName.length > 50) {
      setError('Display name cannot exceed 50 characters.');
      return;
    }

    if (!usernamePattern.test(username)) {
      setError(
        'Username must be 3–15 characters using lowercase letters, numbers, or underscores.',
      );
      return;
    }

    setSaving(true);
    setError('');

    try {
      const userRef = doc(db, 'users', currentUser.uid);
      const oldUsername = String(userData.username ?? '').toLowerCase();
      const usernameChanged = username !== oldUsername;
      const batch = writeBatch(db);

      const updates: AnyRecord = {
        displayName: displayName,
        bio: editForm.bio.trim().slice(0, 300),
        bubleText: editForm.bubleText.trim().replace(/^\+\s*/, '').slice(0, 100),
        pronouns: editForm.pronouns.trim().slice(0, 20),
        themeColors: editForm.themeColors,
        displayNameStyle: editForm.displayNameStyle || DEFAULT_DISPLAY_NAME_STYLE,
        updatedAt: serverTimestamp(),
      };

      if (usernameChanged) {
        const lastChanged = dateValue(userData.usernameLastChanged);
        const twoDays = 2 * 24 * 60 * 60 * 1000;

        if (
          lastChanged &&
          Date.now() - lastChanged.getTime() < twoDays
        ) {
          const daysLeft = Math.ceil(
            (twoDays - (Date.now() - lastChanged.getTime())) /
              (24 * 60 * 60 * 1000),
          );

          throw new Error(
            `You can change your username again in about ${daysLeft} day(s).`,
          );
        }

        const newUsernameRef = doc(db, 'usernames', username);
        const newUsernameSnap = await getDoc(newUsernameRef);

        if (
          newUsernameSnap.exists() &&
          newUsernameSnap.data().uid !== currentUser.uid
        ) {
          throw new Error('That username is already taken.');
        }

        // Delete only a reservation owned by this user.
        if (oldUsername && oldUsername !== username) {
          const oldUsernameRef = doc(db, 'usernames', oldUsername);
          const oldUsernameSnap = await getDoc(oldUsernameRef);

          if (
            oldUsernameSnap.exists() &&
            oldUsernameSnap.data().uid === currentUser.uid
          ) {
            batch.delete(oldUsernameRef);
          }
        }

        // An existing reservation belonging to this user does not
        // need to be recreated; the rules prohibit reservation updates.
        if (!newUsernameSnap.exists()) {
          batch.set(newUsernameRef, {
            uid: currentUser.uid,
            username,
            updatedAt: serverTimestamp(),
          });
        }

        updates.username = username;
        updates.usernameLastChanged = serverTimestamp();
      }

      batch.update(userRef, updates);
      await batch.commit();

      setIsEditing(false);
      await loadProfile();
    } catch (e) {
      console.error('[PROFILE] Failed to save profile:', e);
      setError(messageOf(e));
    } finally {
      setSaving(false);
    }
  };

  // Load user servers and friends for Per-Server & Per-User profiles
  useEffect(() => {
    if (!currentUser?.uid) return;

    const loadServers = async () => {
      try {
        const qMemberServers = query(
          collection(db, 'servers'),
          where('memberIds', 'array-contains', currentUser.uid)
        );
        const snap = await getDocs(qMemberServers);
        const list: Array<{ id: string; name: string; iconUrl?: string }> = snap.docs.map((d) => ({
          id: d.id,
          name: d.data().name || 'Server',
          iconUrl: d.data().iconUrl || '',
        }));

        try {
          const qCreated = query(collection(db, 'servers'), where('ownerId', '==', currentUser.uid));
          const snapCreated = await getDocs(qCreated);
          snapCreated.docs.forEach((docSnap) => {
            if (!list.some((s) => s.id === docSnap.id)) {
              list.push({
                id: docSnap.id,
                name: docSnap.data().name || 'Server',
                iconUrl: docSnap.data().iconUrl || '',
              });
            }
          });
        } catch {}

        setUserServers(list);
      } catch (err) {
        console.warn('Failed to load user servers for profile:', err);
      }
    };

    const loadFriends = async () => {
      try {
        const snap = await getDocs(collection(db, 'users', currentUser.uid, 'friends'));
        const list: Array<{ id: string; displayName: string; username?: string; photoURL?: string }> = snap.docs
          .filter((d) => d.id !== 'presence' && d.id !== currentUser.uid)
          .map((d) => {
            const data = d.data();
            const uid = d.id;
            const cachedAvatar =
              typeof window !== 'undefined'
                ? localStorage.getItem(`shinzi_avatar_${uid}`)
                : null;
            const photoURL =
              cachedAvatar ||
              data.photoURL ||
              getAbsoluteApiUrl(`/api/avatar?uid=${encodeURIComponent(uid)}`);
            return {
              id: uid,
              displayName: data.displayName || data.username || 'Friend',
              username: data.username || '',
              photoURL,
            };
          });
        setUserFriends(list);
      } catch (err) {
        console.warn('Failed to load user friends for profile:', err);
      }
    };

    void loadServers();
    void loadFriends();
  }, [currentUser?.uid]);

  const filteredServers = useMemo(() => {
    const q = serverPickerSearch.trim().toLowerCase();
    if (!q) return userServers;
    return userServers.filter((s) => s.name.toLowerCase().includes(q));
  }, [userServers, serverPickerSearch]);

  const filteredUsers = useMemo(() => {
    const q = userPickerSearch.trim().toLowerCase();
    if (!q) return userFriends;
    return userFriends.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        (u.username && u.username.toLowerCase().includes(q))
    );
  }, [userFriends, userPickerSearch]);

  const handleSelectServer = (srv: { id: string; name: string; iconUrl?: string }) => {
    setSelectedServer(srv);
    setShowServerPicker(false);
    let persona = null;
    try {
      const cached = localStorage.getItem(`shinzi_sp_${currentUser?.uid}_${srv.id}`);
      if (cached) persona = JSON.parse(cached);
    } catch {}
    if (!persona && userData?.serverProfiles?.[srv.id]) {
      persona = userData.serverProfiles[srv.id];
    }
    if (persona) {
      setServerEditForm({
        nickname: persona.nickname || persona.displayName || '',
        bio: persona.bio || '',
        photoURL: persona.photoURL || '',
        profileAssetId: persona.profileAssetId || '',
        bannerURL: persona.bannerURL || '',
        bannerAssetId: persona.bannerAssetId || '',
        themeColors: persona.themeColors || DEFAULT_THEME_COLORS,
        displayNameStyle: persona.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig),
      });
    } else {
      setServerEditForm({
        nickname: String(userData?.displayName || ''),
        bio: String(userData?.bio || ''),
        photoURL: profileImageUri || String(userData?.photoURL || ''),
        profileAssetId: userData?.profileAssetId || '',
        bannerURL: bannerImageUri || String(userData?.bannerUrl || ''),
        bannerAssetId: userData?.bannerAssetId || '',
        themeColors: (userData?.themeColors as ProfileThemeColors) || DEFAULT_THEME_COLORS,
        displayNameStyle: (userData?.displayNameStyle as DisplayNameStyleConfig),
      });
    }
  };

  const handleSelectUser = (u: { id: string; displayName: string; username?: string; photoURL?: string }) => {
    setSelectedUser(u);
    setShowUserPicker(false);
    let persona = null;
    try {
      const cached = localStorage.getItem(`shinzi_up_${currentUser?.uid}_${u.id}`);
      if (cached) persona = JSON.parse(cached);
    } catch {}
    if (!persona && userData?.userProfiles?.[u.id]) {
      persona = userData.userProfiles[u.id];
    }
    if (persona) {
      setUserEditForm({
        nickname: persona.nickname || persona.displayName || '',
        bio: persona.bio || '',
        photoURL: persona.photoURL || '',
        profileAssetId: persona.profileAssetId || '',
        bannerURL: persona.bannerURL || '',
        bannerAssetId: persona.bannerAssetId || '',
        themeColors: persona.themeColors || DEFAULT_THEME_COLORS,
        displayNameStyle: persona.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig),
      });
    } else {
      setUserEditForm({
        nickname: String(userData?.displayName || ''),
        bio: String(userData?.bio || ''),
        photoURL: profileImageUri || String(userData?.photoURL || ''),
        profileAssetId: userData?.profileAssetId || '',
        bannerURL: bannerImageUri || String(userData?.bannerUrl || ''),
        bannerAssetId: userData?.bannerAssetId || '',
        themeColors: (userData?.themeColors as ProfileThemeColors) || DEFAULT_THEME_COLORS,
        displayNameStyle: (userData?.displayNameStyle as DisplayNameStyleConfig),
      });
    }
  };

  const saveServerProfile = async () => {
    if (!currentUser || !selectedServer || saving) return;
    setSaving(true);
    setError('');
    try {
      const persona = {
        nickname: serverEditForm.nickname.trim(),
        bio: serverEditForm.bio.trim().slice(0, 300),
        photoURL: serverEditForm.photoURL || '',
        profileAssetId: serverEditForm.profileAssetId || '',
        bannerURL: serverEditForm.bannerURL || '',
        bannerAssetId: serverEditForm.bannerAssetId || '',
        themeColors: serverEditForm.themeColors || DEFAULT_THEME_COLORS,
        displayNameStyle: serverEditForm.displayNameStyle || null,
        updatedAt: serverTimestamp(),
      };

      try {
        localStorage.setItem(
          `shinzi_sp_${currentUser.uid}_${selectedServer.id}`,
          JSON.stringify(persona)
        );
      } catch {}

      await setDoc(
        doc(db, 'users', currentUser.uid),
        {
          serverProfiles: {
            [selectedServer.id]: persona,
          },
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await loadProfile();
      setIsEditing(false);
    } catch (e) {
      console.error('Failed to save server profile:', e);
      setError(messageOf(e));
    } finally {
      setSaving(false);
    }
  };

  const saveUserProfile = async () => {
    if (!currentUser || !selectedUser || saving) return;
    setSaving(true);
    setError('');
    try {
      const persona = {
        nickname: userEditForm.nickname.trim(),
        bio: userEditForm.bio.trim().slice(0, 300),
        photoURL: userEditForm.photoURL || '',
        profileAssetId: userEditForm.profileAssetId || '',
        bannerURL: userEditForm.bannerURL || '',
        bannerAssetId: userEditForm.bannerAssetId || '',
        themeColors: userEditForm.themeColors || DEFAULT_THEME_COLORS,
        displayNameStyle: userEditForm.displayNameStyle || null,
        updatedAt: serverTimestamp(),
      };

      try {
        localStorage.setItem(
          `shinzi_up_${currentUser.uid}_${selectedUser.id}`,
          JSON.stringify(persona)
        );
      } catch {}

      await setDoc(
        doc(db, 'users', currentUser.uid),
        {
          userProfiles: {
            [selectedUser.id]: persona,
          },
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await loadProfile();
      setIsEditing(false);
    } catch (e) {
      console.error('Failed to save user profile:', e);
      setError(messageOf(e));
    } finally {
      setSaving(false);
    }
  };

  const canSaveChanges = useMemo(() => {
    if (saving) return false;
    if (editTab === 'profile') return hasChanges;
    if (editTab === 'server') {
      if (!selectedServer) return false;
      const orig = userData?.serverProfiles?.[selectedServer.id] || {};
      return (
        (serverEditForm.nickname || '').trim() !== (orig.nickname || orig.displayName || '').trim() ||
        (serverEditForm.bio || '').trim() !== (orig.bio || '').trim() ||
        (serverEditForm.photoURL || '') !== (orig.photoURL || '') ||
        (serverEditForm.bannerURL || '') !== (orig.bannerURL || '') ||
        JSON.stringify(serverEditForm.displayNameStyle || {}) !== JSON.stringify(orig.displayNameStyle || {}) ||
        Boolean(serverEditForm.themeColors?.primary && serverEditForm.themeColors?.primary !== orig.themeColors?.primary)
      );
    }
    if (editTab === 'user') {
      if (!selectedUser) return false;
      const orig = userData?.userProfiles?.[selectedUser.id] || {};
      return (
        (userEditForm.nickname || '').trim() !== (orig.nickname || orig.displayName || '').trim() ||
        (userEditForm.bio || '').trim() !== (orig.bio || '').trim() ||
        (userEditForm.photoURL || '') !== (orig.photoURL || '') ||
        (userEditForm.bannerURL || '') !== (orig.bannerURL || '') ||
        JSON.stringify(userEditForm.displayNameStyle || {}) !== JSON.stringify(orig.displayNameStyle || {}) ||
        Boolean(userEditForm.themeColors?.primary && userEditForm.themeColors?.primary !== orig.themeColors?.primary)
      );
    }
    return false;
  }, [saving, editTab, hasChanges, selectedServer, selectedUser, serverEditForm, userEditForm, userData]);


  // Handle selected file from input (Avatar or Banner)
  const handleMediaFileSelect = async (
    e: React.ChangeEvent<HTMLInputElement>,
    type: 'avatar' | 'banner'
  ) => {
    const rawFile = e.target.files?.[0];
    e.target.value = '';
    if (!rawFile || !currentUser) return;

    // Immediately copy the picked file into memory so Android Chrome never revokes permissions
    let file: File;
    try {
      const buffer = await rawFile.arrayBuffer();
      file = new File([buffer], rawFile.name, {
        type: rawFile.type || 'application/octet-stream',
        lastModified: rawFile.lastModified || Date.now(),
      });
    } catch (readErr) {
      console.warn('[handleMediaFileSelect] Direct buffer read failed, using raw handle:', readErr);
      file = rawFile;
    }

    const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov|mkv|avi)$/i.test(file.name);
    const isGif = file.type === 'image/gif' || file.name.toLowerCase().endsWith('.gif');
    const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(file.name);

    if (isVideo) {
      setError('Videos are not supported. Please choose an image (PNG, JPG, WebP) or animated GIF (up to 10MB).');
      return;
    }

    if (!isImage && !isGif) {
      setError('Please choose an image (PNG, JPG, WebP) or animated GIF.');
      return;
    }

    // GIF selected: open crop modal to preview and frame animated GIF
    if (isGif) {
      if (file.size > 10 * 1024 * 1024) {
        setError('GIFs must be under 10MB.');
        return;
      }

      const previewUrl = URL.createObjectURL(file);
      setCropModalData({
        imageSrc: previewUrl,
        originalFile: file,
        isGif: true,
        type,
      });
      return;
    }

    // Static image selected (PNG, JPG, WebP): open interactive crop modal
    const reader = new FileReader();
    reader.onload = () => {
      setCropModalData({
        imageSrc: reader.result as string,
        type,
      });
    };
    reader.readAsDataURL(file);
  };

  // Upload cropped image or video to Google Drive and update profile
  const uploadMediaFile = async (
    file: File,
    type: 'avatar' | 'banner',
    dataUriPreview?: string
  ) => {
    if (!currentUser) return;
    setMediaUploadLoading(true);
    setMediaUploadStatus(`Uploading ${type}…`);
    setError('');

    try {
      // 1. File size check
      if (file.size > 10 * 1024 * 1024) {
        throw new Error(`[File Size] File is too large (${(file.size / (1024 * 1024)).toFixed(1)}MB). Maximum allowed is 10MB.`);
      }

      // 2. Note old asset and Drive file ID before proceeding
      const isBanner = type === 'banner';
      const folderType: DriveFolderType = isBanner ? 'banners' : 'profiles';
      const oldDriveFileId = isBanner
        ? ((userData as any)?.bannerDriveFileId || null)
        : ((userData as any)?.avatarDriveFileId || null);

      // 3. Drive session check
      setMediaUploadStatus(`Connecting Google Drive…`);
      const hasSession = drive.hasActiveSession || (await drive.getValidAccessToken());
      if (!hasSession) {
        const token = await drive.connectDrive(false);
        if (!token) {
          throw new Error('[Drive Auth] Google Drive authorization required.');
        }
      }

      const isGifFile = file.type === 'image/gif' || /\.gif$/i.test(file.name);
      const fileMime = file.type || (
        isGifFile ? 'image/gif' :
        file.name.endsWith('.png') ? 'image/png' :
        file.name.endsWith('.webp') ? 'image/webp' : 'image/jpeg'
      );

      // 4. Resumable chunked upload directly to Google Drive (with Drive offset recovery)
      setMediaUploadStatus(`Uploading ${type} to Google Drive…`);
      const uploadedFile = await drive.uploadFile({
        file,
        fileName: file.name,
        mimeType: fileMime,
        folderType,
      });

      if (!uploadedFile?.fileId) {
        throw new Error('[Drive Upload] Google Drive upload completed without returning a file ID.');
      }

      // Ensure Drive permissions are made public so direct Google CDN URLs load on any device
      try {
        await drive.makeFilePublic(uploadedFile.fileId);
      } catch (pubErr) {
        console.warn('[PROFILE] makeFilePublic warning:', pubErr);
      }

      // Handle Per-Server profile upload
      if (editTab === 'server' && selectedServer) {
        const driveUrl = dataUriPreview || `https://lh3.googleusercontent.com/d/${uploadedFile.fileId}=s800`;
        if (type === 'banner') {
          setServerEditForm((prev) => ({
            ...prev,
            bannerURL: driveUrl,
            bannerAssetId: uploadedFile.fileId,
          }));
          try {
            localStorage.setItem(`shinzi_sp_${currentUser.uid}_${selectedServer.id}_banner`, driveUrl);
          } catch {}
        } else {
          setServerEditForm((prev) => ({
            ...prev,
            photoURL: driveUrl,
            profileAssetId: uploadedFile.fileId,
          }));
          try {
            localStorage.setItem(`shinzi_sp_${currentUser.uid}_${selectedServer.id}_avatar`, driveUrl);
          } catch {}
        }
        setMediaUploadLoading(false);
        setCropModalData(null);
        return;
      }

      // Handle Per-User profile upload
      if (editTab === 'user' && selectedUser) {
        const driveUrl = dataUriPreview || `https://lh3.googleusercontent.com/d/${uploadedFile.fileId}=s800`;
        if (type === 'banner') {
          setUserEditForm((prev) => ({
            ...prev,
            bannerURL: driveUrl,
            bannerAssetId: uploadedFile.fileId,
          }));
          try {
            localStorage.setItem(`shinzi_up_${currentUser.uid}_${selectedUser.id}_banner`, driveUrl);
          } catch {}
        } else {
          setUserEditForm((prev) => ({
            ...prev,
            photoURL: driveUrl,
            profileAssetId: uploadedFile.fileId,
          }));
          try {
            localStorage.setItem(`shinzi_up_${currentUser.uid}_${selectedUser.id}_avatar`, driveUrl);
          } catch {}
        }
        setMediaUploadLoading(false);
        setCropModalData(null);
        return;
      }

      // 5. Update profile and save asset record via serverless API
      setMediaUploadStatus(`Saving profile metadata…`);
      const assetId = `ast_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

      const idToken = await currentUser.getIdToken();
      const apiRes = await fetch('/api/update-profile-media', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          type,
          assetId,
          providerFileId: uploadedFile.fileId,
          driveFolderId: uploadedFile.folderId,
          fileName: file.name,
          mimeType: fileMime,
          sizeBytes: uploadedFile.sizeBytes || file.size,
          dataUriPreview:
            dataUriPreview && dataUriPreview.length < 500000
              ? dataUriPreview
              : undefined,
        }),
      });

      if (!apiRes.ok) {
        const errorText = await apiRes.text().catch(() => '');
        throw new Error(`[Metadata API] Server returned status ${apiRes.status}: ${errorText || 'Failed to save media metadata.'}`);
      }

      const resData = await apiRes.json();
      if (!resData.ok) {
        throw new Error(`[Metadata API] Failed to save media metadata: ${resData.error || 'Unknown error'}`);
      }

      // 6. Update state for instant view with cache-busting asset ID
      let finalUrl = resData.mediaUrl || dataUriPreview || `https://lh3.googleusercontent.com/d/${uploadedFile.fileId}=s800`;
      const cacheBustSep = finalUrl.includes('?') ? '&' : '?';
      const cacheBustedUrl = `${finalUrl}${cacheBustSep}v=${assetId}`;

      if (type === 'banner') {
        setBannerImageUri(cacheBustedUrl);
      } else {
        setProfileImageUri(cacheBustedUrl);
      }

      // Invalidate caches so Chat and other views immediately see new photo
      invalidateCachedProfile(currentUser.uid);
      if (typeof window !== 'undefined') {
        try {
          if (type === 'avatar') {
            localStorage.setItem(`shinzi_avatar_${currentUser.uid}`, finalUrl);
          }
          sessionStorage.removeItem(`shinzi_profile_${currentUser.uid}`);
        } catch {}
      }

      await loadProfile();

      // 7. Delete old Drive file only after metadata API confirms the new image
      const fileIdToDelete = resData.oldDriveFileId || oldDriveFileId;
      if (
        fileIdToDelete &&
        fileIdToDelete !== uploadedFile.fileId &&
        fileIdToDelete !== (userData as any)?.avatarDriveFileId &&
        fileIdToDelete !== (userData as any)?.bannerDriveFileId
      ) {
        try {
          await drive.deleteFile(fileIdToDelete);
        } catch (delErr) {
          console.warn('[PROFILE] Old Drive file delete failed:', delErr);
        }
      }

    } catch (uploadErr) {
      console.error('[PROFILE] Media upload failed:', uploadErr);
      setError(messageOf(uploadErr));
    } finally {
      setMediaUploadLoading(false);
      setMediaUploadStatus('');
      setCropModalData(null);
    }
  };

  if (loading || authLoading) {
    return (
      <main className="sh-profile-page sh-profile-loading">
        <div className="sh-profile-state">Loading profile…</div>
      </main>
    );
  }

  if (!currentUser) {
    return (
      <main className="sh-profile-page">
        <div className="sh-profile-state">
          Please log in to view your profile.
        </div>
      </main>
    );
  }

  if (!userData) {
    return (
      <main className="sh-profile-page">
        <div className="sh-profile-state">
          Your profile could not be found.
          {error && <p>{error}</p>}
          <button
            type="button"
            className="sh-button"
            onClick={() => void loadProfile()}
          >
            Try again
          </button>
        </div>
      </main>
    );
  }

  const effectiveTheme = isEditing
    ? (editTab === 'server' && selectedServer
        ? (serverEditForm.themeColors || DEFAULT_THEME_COLORS)
        : editTab === 'user' && selectedUser
          ? (userEditForm.themeColors || DEFAULT_THEME_COLORS)
          : editForm.themeColors)
    : ((userData?.themeColors as ProfileThemeColors) || DEFAULT_THEME_COLORS);

  const activeBannerUri =
    isEditing && editTab === 'server' && selectedServer
      ? (serverEditForm.bannerURL || bannerImageUri)
      : isEditing && editTab === 'user' && selectedUser
        ? (userEditForm.bannerURL || bannerImageUri)
        : bannerImageUri;

  const activeAvatarUri =
    isEditing && editTab === 'server' && selectedServer
      ? (serverEditForm.photoURL || profileImageUri)
      : isEditing && editTab === 'user' && selectedUser
        ? (userEditForm.photoURL || profileImageUri)
        : profileImageUri;

  const activeDisplayName =
    isEditing && editTab === 'server' && selectedServer
      ? (serverEditForm.nickname || editForm.displayName || 'Server Nickname')
      : isEditing && editTab === 'user' && selectedUser
        ? (userEditForm.nickname || editForm.displayName || 'Custom Nickname')
        : (editForm.displayName || 'Shinzi User');

  const activeDisplayNameStyle =
    isEditing && editTab === 'server' && selectedServer
      ? (serverEditForm.displayNameStyle || userData?.serverProfiles?.[selectedServer.id]?.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))
      : isEditing && editTab === 'user' && selectedUser
        ? (userEditForm.displayNameStyle || userData?.userProfiles?.[selectedUser.id]?.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))
        : (isEditing ? editForm.displayNameStyle : (userData?.displayNameStyle as DisplayNameStyleConfig));

  const hasCustomTheme = Boolean(
    effectiveTheme &&
    ((effectiveTheme.primary && effectiveTheme.primary.toLowerCase() !== '#000000') ||
     (effectiveTheme.secondary && effectiveTheme.secondary.toLowerCase() !== '#000000') ||
     (effectiveTheme.accent && effectiveTheme.accent.toLowerCase() !== '#000000'))
  );

  return (
    <main
      className="sh-profile-page"
      style={
        hasCustomTheme
          ? {
              background: `linear-gradient(180deg, ${effectiveTheme.primary || '#000000'} 0%, ${effectiveTheme.secondary || '#000000'} 100%)`,
            }
          : undefined
      }
    >
      {/* Top Edit Tabs: Profile | Per-server Profile | Per-user Profile (IMG-20261128-WA0002) */}
      {isEditing && (
        <div className="sh-edit-tabs-nav-container">
          <div className="sh-edit-tabs-nav">
            <button
              type="button"
              className={`sh-edit-tab-btn ${editTab === 'profile' ? 'active' : ''}`}
              onClick={() => setEditTab('profile')}
            >
              Profile
            </button>
            <button
              type="button"
              className={`sh-edit-tab-btn ${editTab === 'server' ? 'active' : ''}`}
              onClick={() => setEditTab('server')}
            >
              Per-server Profile
            </button>
            <button
              type="button"
              className={`sh-edit-tab-btn ${editTab === 'user' ? 'active' : ''}`}
              onClick={() => setEditTab('user')}
            >
              Per-user Profile
            </button>
          </div>

          {/* Per-server Selector (IMG-20261128-WA0001, IMG-20261128-WA0009) */}
          {editTab === 'server' && (
            <div
              className="sh-persona-selector-card"
              onClick={() => setShowServerPicker(true)}
              role="button"
              tabIndex={0}
            >
              <div className="sh-persona-selector-left">
                <span className="sh-persona-selector-label">SERVER</span>
                {selectedServer ? (
                  <div className="sh-persona-selector-val">
                    {selectedServer.iconUrl ? (
                      <img src={selectedServer.iconUrl} alt="" className="sh-persona-srv-icon" />
                    ) : (
                      <div className="sh-persona-srv-icon-fallback">
                        {selectedServer.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <span className="sh-persona-srv-name">{selectedServer.name}</span>
                  </div>
                ) : (
                  <span className="sh-persona-selector-placeholder">Select server &gt;</span>
                )}
              </div>
              <ChevronRight size={18} className="sh-persona-selector-arrow" />
            </div>
          )}

          {/* Per-user Selector */}
          {editTab === 'user' && (
            <div
              className="sh-persona-selector-card"
              onClick={() => setShowUserPicker(true)}
              role="button"
              tabIndex={0}
            >
              <div className="sh-persona-selector-left">
                <span className="sh-persona-selector-label">USER</span>
                {selectedUser ? (
                  <div className="sh-persona-selector-val">
                    {selectedUser.photoURL ? (
                      <img src={selectedUser.photoURL} alt="" className="sh-persona-srv-icon" />
                    ) : (
                      <div className="sh-persona-srv-icon-fallback">
                        {selectedUser.displayName.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <span className="sh-persona-srv-name">{selectedUser.displayName}</span>
                  </div>
                ) : (
                  <span className="sh-persona-selector-placeholder">Select user &gt;</span>
                )}
              </div>
              <ChevronRight size={18} className="sh-persona-selector-arrow" />
            </div>
          )}
        </div>
      )}

      <section
        className={`sh-profile-card ${hasCustomTheme ? 'sh-profile-custom-theme' : ''}`}
        style={
          hasCustomTheme
            ? ({
                background: 'transparent',
                borderColor: effectiveTheme.accent ? `${effectiveTheme.accent}44` : undefined,
                boxShadow: effectiveTheme.accent ? `0 16px 48px ${effectiveTheme.accent}24` : undefined,
                '--sh-custom-bg': `linear-gradient(180deg, ${effectiveTheme.primary || '#000000'} 0%, ${effectiveTheme.secondary || '#000000'} 100%)`,
                '--sh-theme-accent':
                  effectiveTheme.accent && effectiveTheme.accent.toLowerCase() !== '#000000'
                    ? effectiveTheme.accent
                    : '#5865f2',
              } as React.CSSProperties)
            : undefined
        }
      >
        <div
          className="sh-profile-banner"
          style={
            activeBannerUri && !isMediaVideo(activeBannerUri)
              ? {
                  backgroundImage:
                    `linear-gradient(180deg, transparent, #00000099), url("${activeBannerUri}")`,
                }
              : undefined
          }
        >
          {(!activeBannerUri || isMediaVideo(activeBannerUri)) && (
            <div className="sh-banner-glow" />
          )}

          {(assetLoading || (assetError && !showAssetError)) && (
            <span className="sh-asset-status">Loading images…</span>
          )}

          {/* Root-style Banner Pencil Edit Button (Only visible in editing mode; settings gear hidden in editing mode) */}
          <div className="sh-banner-edit-overlay">
            {isEditing ? (
              <button
                type="button"
                className="sh-banner-edit-btn"
                title="Change banner"
                aria-label="Change banner"
                onClick={() => bannerInputRef.current?.click()}
              >
                <Pencil size={18} />
              </button>
            ) : (
              <button
                type="button"
                className="sh-banner-settings-button"
                title="Settings"
                aria-label="Settings"
                onClick={() => setShowSettings(true)}
              >
                ⚙
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="sh-profile-alert" role="alert">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError('')}
              aria-label="Dismiss"
            >
              ×
            </button>
          </div>
        )}

        {assetError && showAssetError && (
          <div className="sh-profile-alert" role="alert">
            <span>{assetError}</span>

            <div className="sh-drive-recovery-actions">
              <button
                type="button"
                className="sh-button sh-button-muted"
                disabled={assetLoading}
                onClick={() => setRetryAssets((value) => value + 1)}
              >
                {assetLoading ? 'Retrying…' : 'Retry images'}
              </button>

              <button
                type="button"
                className="sh-button"
                disabled={!drive.isReady || drive.isConnecting}
                onClick={async () => {
                  try {
                    const token = await drive.connectDrive(true);

                    if (token) {
                      setAssetError('');
                      setRetryAssets((value) => value + 1);
                    } else {
                      setAssetError(
                        'Google account selection was cancelled. Please try again.',
                      );
                    }
                  } catch (e) {
                    console.error('[PROFILE] Drive account switch failed:', e);
                    setAssetError(messageOf(e));
                  }
                }}
              >
                {drive.isConnecting
                  ? 'Connecting…'
                  : 'Switch Google account'}
              </button>
            </div>
          </div>
        )}

        <div className="sh-profile-identity">
          <div className="sh-avatar-thought-row">
            <div
              className="sh-avatar-wrap"
              onClick={() => {
                if (!isEditing) {
                  setShowStatusSheet(true);
                }
              }}
              style={{ cursor: isEditing ? 'default' : 'pointer' }}
              title={isEditing ? 'Edit Profile' : 'Change Online Status'}
            >
              {assetLoading && !activeAvatarUri ? (
                <div className="sh-avatar sh-avatar-skeleton" />
              ) : activeAvatarUri && !isMediaVideo(activeAvatarUri) ? (
                <img
                  className="sh-avatar"
                  src={activeAvatarUri}
                  alt="Profile"
                  loading="eager"
                  decoding="async"
                  onError={() => {
                    console.error(
                      '[PROFILE IMAGE] Browser could not render the profile image.',
                    );
                    setProfileImageUri('');
                  }}
                />
              ) : (
                <div className="sh-avatar sh-avatar-fallback">
                  {String(userData.displayName ?? '?')
                    .slice(0, 1)
                    .toUpperCase()}
                </div>
              )}

              {/* Status Badge (Online green, DND red block, Ghost gray) */}
              <div
                className={`sh-status-badge sh-status-${effectiveStatus}`}
                title={`Status: ${effectiveStatus === 'dnd' ? 'Do Not Disturb' : effectiveStatus === 'ghost' ? 'Ghost' : effectiveStatus}`}
              >
                {effectiveStatus === 'dnd' && <div className="sh-status-dnd-bar" />}
              </div>

              {/* Root-style Avatar Pencil Edit Button (Only visible in editing mode, placed cleanly on the avatar) */}
              {isEditing && (
                <button
                  type="button"
                  className="sh-avatar-edit-overlay"
                  onClick={(e) => {
                    e.stopPropagation();
                    avatarInputRef.current?.click();
                  }}
                  title="Change avatar"
                  aria-label="Change avatar"
                >
                  <div className="sh-avatar-edit-btn">
                    <Pencil size={16} />
                  </div>
                </button>
              )}
            </div>

            {/* Discord Status Thought Bubble (IMG-20261112-WA0009, IMG-20261112-WA0010) */}
            {(() => {
              const currentStatus = String(
                (isEditing ? editForm.bubleText : userData?.bubleText) ||
                userData?.bubleText ||
                editForm.bubleText ||
                ''
              ).replace(/^\+\s*/, '').trim();

              return (
                <div
                  className="sh-status-bubble-wrap"
                  onClick={() => {
                    setStatusInput(currentStatus);
                    setShowSetStatusModal(true);
                  }}
                  role="button"
                  tabIndex={0}
                  aria-label={currentStatus ? `Status: ${currentStatus}` : 'Add Status'}
                  title={currentStatus ? 'Change Status' : 'Add Status'}
                >
                  <div className="sh-status-bubble-dot-sm" aria-hidden="true" />
                  <div className="sh-status-bubble-dot-md" aria-hidden="true" />
                  <div className="sh-status-bubble">
                    {currentStatus ? (
                      <span className="sh-status-bubble-text">
                        {renderStyledContent(currentStatus)}
                      </span>
                    ) : (
                      <>
                        <span className="sh-status-plus-circle" aria-hidden="true">
                          <Plus size={12} strokeWidth={3} />
                        </span>
                        <span>Add Status</span>
                      </>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="sh-identity-copy">
            <h2>
              {renderStyledDisplayName(
                isEditing ? activeDisplayName : (userData.displayName || 'Shinzi User'),
                activeDisplayNameStyle
              )}
            </h2>
            <p className="sh-username">
              {userData.username || 'username'}
            </p>
            {userData.pronouns && (
              <p className="sh-pronouns">
                {String(userData.pronouns)}
              </p>
            )}
          </div>
        </div>

        {!isEditing && (
          <div className="sh-profile-edit-action">
            <button
              type="button"
              className="sh-profile-edit-button"
              style={
                hasCustomTheme && effectiveTheme.accent && effectiveTheme.accent.toLowerCase() !== '#000000'
                  ? { backgroundColor: effectiveTheme.accent, color: '#ffffff' }
                  : undefined
              }
              onClick={() => {
                setError('');
                setIsEditing(true);
              }}
            >
              <Pencil size={15} aria-hidden="true" />
              <span>Edit Profile</span>
            </button>
          </div>
        )}
     

        {isEditing ? (
          editTab === 'server' ? (
            /* Per-server Profile Edit Form */
            selectedServer ? (
              <section className="sh-edit-panel">
                <label>
                  Server Nickname
                  <input
                    maxLength={50}
                    value={serverEditForm.nickname}
                    placeholder={String(userData?.displayName || 'Server Nickname')}
                    onChange={(e) =>
                      setServerEditForm((v) => ({ ...v, nickname: e.target.value }))
                    }
                  />
                  <small>Customize how your nickname appears in {selectedServer.name}.</small>
                </label>

                <label>
                  Server Bio
                  <textarea
                    maxLength={300}
                    rows={3}
                    value={serverEditForm.bio}
                    placeholder={String(userData?.bio || 'About me in this server...')}
                    onChange={(e) =>
                      setServerEditForm((v) => ({ ...v, bio: e.target.value }))
                    }
                  />
                </label>

                {/* Discord Profile Theme Section for Server */}
                <div className="sh-profile-theme-section">
                  <div className="sh-theme-section-header">
                    <span className="sh-theme-section-title">PROFILE THEME</span>
                    <p className="sh-theme-section-subtitle">Customize the colors for this server</p>
                  </div>

                  <div className="sh-theme-boxes-row">
                    <div
                      className="sh-theme-box-wrap"
                      onClick={() => setColorPickerTarget('primary')}
                      role="button"
                      tabIndex={0}
                    >
                      <div
                        className="sh-theme-color-box"
                        style={{ backgroundColor: serverEditForm.themeColors?.primary || '#000000' }}
                      >
                        <div className="sh-theme-box-pencil">
                          <Pencil size={11} color="#ffffff" />
                        </div>
                      </div>
                      <span className="sh-theme-box-label">Primary</span>
                    </div>

                    <div
                      className="sh-theme-box-wrap"
                      onClick={() => setColorPickerTarget('secondary')}
                      role="button"
                      tabIndex={0}
                    >
                      <div
                        className="sh-theme-color-box"
                        style={{ backgroundColor: serverEditForm.themeColors?.secondary || '#000000' }}
                      >
                        <div className="sh-theme-box-pencil">
                          <Pencil size={11} color="#ffffff" />
                        </div>
                      </div>
                      <span className="sh-theme-box-label">Secondary</span>
                    </div>

                    <div
                      className="sh-theme-box-wrap"
                      onClick={() => setColorPickerTarget('accent')}
                      role="button"
                      tabIndex={0}
                    >
                      <div
                        className="sh-theme-color-box"
                        style={{ backgroundColor: serverEditForm.themeColors?.accent || '#000000' }}
                      >
                        <div className="sh-theme-box-pencil">
                          <Pencil size={11} color="#ffffff" />
                        </div>
                      </div>
                      <span className="sh-theme-box-label">Accent</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="sh-surprise-me-button"
                    disabled={extractingTheme}
                    onClick={() => void handleSurpriseMe()}
                  >
                    <Sparkles size={16} />
                    <span>{extractingTheme ? 'Extracting colors…' : 'Surprise me'}</span>
                  </button>
                </div>

                {/* Display Name Styles Entry Card for Server */}
                <div className="sh-dns-entry-container" style={{ margin: '14px 0 10px' }}>
                  <div className="sh-theme-section-header" style={{ marginBottom: 6 }}>
                    <span className="sh-theme-section-title">DISPLAY NAME STYLES</span>
                    <p className="sh-theme-section-subtitle">Customize the font, gradient &amp; effect of your name</p>
                  </div>
                  <div
                    className="sh-style-entry-card"
                    onClick={() => setShowDisplayNameStyleModal(true)}
                    role="button"
                    tabIndex={0}
                  >
                    <div className="sh-style-entry-badge">
                      {renderStyledDisplayName(serverEditForm.nickname || 'Text', serverEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))}
                    </div>
                    <div className="sh-style-entry-info">
                      <div className="sh-style-entry-title">
                        {((serverEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))?.fontName || 'Standard')} + {(
                          DISPLAY_EFFECTS.find((e) => e.id === (serverEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))?.effectId)?.name ||
                          WEB_GRADIENTS_LIBRARY.find((g) => g.id === (serverEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))?.effectId)?.name ||
                          ((serverEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))?.effectId
                            ? (serverEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))!.effectId!.charAt(0).toUpperCase() +
                              (serverEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))!.effectId!.slice(1)
                            : 'Standard')
                        )}
                      </div>
                    </div>
                    <div
                      className="sh-style-entry-swatch"
                      style={{
                        background:
                          (serverEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))?.gradientCss &&
                          (serverEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))?.gradientCss !== 'none'
                            ? (serverEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))!.gradientCss
                            : 'linear-gradient(135deg, #ffffff, #aaaaaa)',
                      }}
                    />
                    <ChevronRight size={18} className="sh-style-entry-arrow" />
                  </div>
                </div>

                <div className="sh-edit-actions">
                  <button
                    type="button"
                    className="sh-button sh-button-muted"
                    disabled={saving}
                    onClick={cancelEditing}
                  >
                    Cancel
                  </button>

                  <button
                    type="button"
                    className={`sh-button ${!canSaveChanges || saving ? 'sh-button-disabled' : ''}`}
                    disabled={!canSaveChanges || saving}
                    onClick={() => void saveServerProfile()}
                  >
                    {saving ? 'Saving…' : 'Save changes'}
                  </button>
                </div>
              </section>
            ) : null
          ) : editTab === 'user' ? (
            /* Per-user Profile Edit Form */
            selectedUser ? (
              <section className="sh-edit-panel">
                <label>
                  Custom Nickname
                  <input
                    maxLength={50}
                    value={userEditForm.nickname}
                    placeholder={String(userData?.displayName || 'Custom Nickname')}
                    onChange={(e) =>
                      setUserEditForm((v) => ({ ...v, nickname: e.target.value }))
                    }
                  />
                  <small>Customize how your nickname appears when chatting with {selectedUser.displayName}.</small>
                </label>

                <label>
                  Custom Bio
                  <textarea
                    maxLength={300}
                    rows={3}
                    value={userEditForm.bio}
                    placeholder={String(userData?.bio || 'About me for this friend...')}
                    onChange={(e) =>
                      setUserEditForm((v) => ({ ...v, bio: e.target.value }))
                    }
                  />
                </label>

                {/* Discord Profile Theme Section for Friend */}
                <div className="sh-profile-theme-section">
                  <div className="sh-theme-section-header">
                    <span className="sh-theme-section-title">PROFILE THEME</span>
                    <p className="sh-theme-section-subtitle">Customize the colors for this friend</p>
                  </div>

                  <div className="sh-theme-boxes-row">
                    <div
                      className="sh-theme-box-wrap"
                      onClick={() => setColorPickerTarget('primary')}
                      role="button"
                      tabIndex={0}
                    >
                      <div
                        className="sh-theme-color-box"
                        style={{ backgroundColor: userEditForm.themeColors?.primary || '#000000' }}
                      >
                        <div className="sh-theme-box-pencil">
                          <Pencil size={11} color="#ffffff" />
                        </div>
                      </div>
                      <span className="sh-theme-box-label">Primary</span>
                    </div>

                    <div
                      className="sh-theme-box-wrap"
                      onClick={() => setColorPickerTarget('secondary')}
                      role="button"
                      tabIndex={0}
                    >
                      <div
                        className="sh-theme-color-box"
                        style={{ backgroundColor: userEditForm.themeColors?.secondary || '#000000' }}
                      >
                        <div className="sh-theme-box-pencil">
                          <Pencil size={11} color="#ffffff" />
                        </div>
                      </div>
                      <span className="sh-theme-box-label">Secondary</span>
                    </div>

                    <div
                      className="sh-theme-box-wrap"
                      onClick={() => setColorPickerTarget('accent')}
                      role="button"
                      tabIndex={0}
                    >
                      <div
                        className="sh-theme-color-box"
                        style={{ backgroundColor: userEditForm.themeColors?.accent || '#000000' }}
                      >
                        <div className="sh-theme-box-pencil">
                          <Pencil size={11} color="#ffffff" />
                        </div>
                      </div>
                      <span className="sh-theme-box-label">Accent</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="sh-surprise-me-button"
                    disabled={extractingTheme}
                    onClick={() => void handleSurpriseMe()}
                  >
                    <Sparkles size={16} />
                    <span>{extractingTheme ? 'Extracting colors…' : 'Surprise me'}</span>
                  </button>
                </div>

                {/* Display Name Styles Entry Card for User */}
                <div className="sh-dns-entry-container" style={{ margin: '14px 0 10px' }}>
                  <div className="sh-theme-section-header" style={{ marginBottom: 6 }}>
                    <span className="sh-theme-section-title">DISPLAY NAME STYLES</span>
                    <p className="sh-theme-section-subtitle">Customize the font, gradient &amp; effect of your name</p>
                  </div>
                  <div
                    className="sh-style-entry-card"
                    onClick={() => setShowDisplayNameStyleModal(true)}
                    role="button"
                    tabIndex={0}
                  >
                    <div className="sh-style-entry-badge">
                      {renderStyledDisplayName(userEditForm.nickname || 'Text', userEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))}
                    </div>
                    <div className="sh-style-entry-info">
                      <div className="sh-style-entry-title">
                        {((userEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))?.fontName || 'Standard')} + {(
                          DISPLAY_EFFECTS.find((e) => e.id === (userEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))?.effectId)?.name ||
                          WEB_GRADIENTS_LIBRARY.find((g) => g.id === (userEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))?.effectId)?.name ||
                          ((userEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))?.effectId
                            ? (userEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))!.effectId!.charAt(0).toUpperCase() +
                              (userEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))!.effectId!.slice(1)
                            : 'Standard')
                        )}
                      </div>
                    </div>
                    <div
                      className="sh-style-entry-swatch"
                      style={{
                        background:
                          (userEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))?.gradientCss &&
                          (userEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))?.gradientCss !== 'none'
                            ? (userEditForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))!.gradientCss
                            : 'linear-gradient(135deg, #ffffff, #aaaaaa)',
                      }}
                    />
                    <ChevronRight size={18} className="sh-style-entry-arrow" />
                  </div>
                </div>

                <div className="sh-edit-actions">
                  <button
                    type="button"
                    className="sh-button sh-button-muted"
                    disabled={saving}
                    onClick={cancelEditing}
                  >
                    Cancel
                  </button>

                  <button
                    type="button"
                    className={`sh-button ${!canSaveChanges || saving ? 'sh-button-disabled' : ''}`}
                    disabled={!canSaveChanges || saving}
                    onClick={() => void saveUserProfile()}
                  >
                    {saving ? 'Saving…' : 'Save changes'}
                  </button>
                </div>
              </section>
            ) : null
          ) : (
            /* Main Profile Edit Form */
            <section className="sh-edit-panel">
              <label>
                Display name
                <input
                  maxLength={50}
                  value={editForm.displayName}
                  onChange={(e) =>
                    setEditForm((v) => ({
                      ...v,
                      displayName: e.target.value,
                    }))
                  }
                />
              </label>

              <label>
                Username
                <input
                  maxLength={15}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={editForm.username}
                  onChange={(e) =>
                    setEditForm((v) => ({
                      ...v,
                      username: e.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9_]/g, ''),
                    }))
                  }
                />
                <small>
                  3–15 lowercase letters, numbers, or underscores.
                  Username can be changed up to 2 days per change.
                </small>
              </label>

              <label>
                Bio
                <textarea
                  maxLength={300}
                  rows={3}
                  value={editForm.bio}
                  onChange={(e) =>
                    setEditForm((v) => ({
                      ...v,
                      bio: e.target.value,
                    }))
                  }
                />
              </label>

              <label>
                Pronouns
                <input
                  maxLength={20}
                  placeholder="Add your pronouns"
                  value={editForm.pronouns}
                  onChange={(e) =>
                    setEditForm((v) => ({ ...v, pronouns: e.target.value }))
                  }
                />
              </label>

              {/* Discord Profile Theme Section (IMG-20261120-WA0001, IMG-20261120-WA0003) */}
              <div className="sh-profile-theme-section">
                <div className="sh-theme-section-header">
                  <span className="sh-theme-section-title">PROFILE THEME</span>
                  <p className="sh-theme-section-subtitle">Customize the colors of your profile</p>
                </div>

                <div className="sh-theme-boxes-row">
                  {/* Primary */}
                  <div
                    className="sh-theme-box-wrap"
                    onClick={() => setColorPickerTarget('primary')}
                    role="button"
                    tabIndex={0}
                  >
                    <div
                      className="sh-theme-color-box"
                      style={{ backgroundColor: editForm.themeColors?.primary || '#000000' }}
                    >
                      <div className="sh-theme-box-pencil">
                        <Pencil size={11} color="#ffffff" />
                      </div>
                    </div>
                    <span className="sh-theme-box-label">Primary</span>
                  </div>

                  {/* Secondary */}
                  <div
                    className="sh-theme-box-wrap"
                    onClick={() => setColorPickerTarget('secondary')}
                    role="button"
                    tabIndex={0}
                  >
                    <div
                      className="sh-theme-color-box"
                      style={{ backgroundColor: editForm.themeColors?.secondary || '#000000' }}
                    >
                      <div className="sh-theme-box-pencil">
                        <Pencil size={11} color="#ffffff" />
                      </div>
                    </div>
                    <span className="sh-theme-box-label">Secondary</span>
                  </div>

                  {/* Accent */}
                  <div
                    className="sh-theme-box-wrap"
                    onClick={() => setColorPickerTarget('accent')}
                    role="button"
                    tabIndex={0}
                  >
                    <div
                      className="sh-theme-color-box"
                      style={{ backgroundColor: editForm.themeColors?.accent || '#000000' }}
                    >
                      <div className="sh-theme-box-pencil">
                        <Pencil size={11} color="#ffffff" />
                      </div>
                    </div>
                    <span className="sh-theme-box-label">Accent</span>
                  </div>
                </div>

                {/* Display Name Styles Entry Card */}
                <div className="sh-dns-entry-container" style={{ margin: '14px 0 10px' }}>
                  <div className="sh-theme-section-header" style={{ marginBottom: 6 }}>
                    <span className="sh-theme-section-title">DISPLAY NAME STYLES</span>
                    <p className="sh-theme-section-subtitle">Customize the font, gradient &amp; effect of your name</p>
                  </div>
                  <div
                    className="sh-style-entry-card"
                    onClick={() => setShowDisplayNameStyleModal(true)}
                    role="button"
                    tabIndex={0}
                  >
                    <div className="sh-style-entry-badge">
                      {renderStyledDisplayName('Text', editForm.displayNameStyle)}
                    </div>
                    <div className="sh-style-entry-info">
                      <div className="sh-style-entry-title">
                        {(editForm.displayNameStyle?.fontName || 'Standard')} + {(
                          DISPLAY_EFFECTS.find((e) => e.id === editForm.displayNameStyle?.effectId)?.name ||
                          WEB_GRADIENTS_LIBRARY.find((g) => g.id === editForm.displayNameStyle?.effectId)?.name ||
                          (editForm.displayNameStyle?.effectId
                            ? editForm.displayNameStyle.effectId.charAt(0).toUpperCase() +
                              editForm.displayNameStyle.effectId.slice(1)
                            : 'Standard')
                        )}
                      </div>
                    </div>
                    <div
                      className="sh-style-entry-swatch"
                      style={{
                        background:
                          editForm.displayNameStyle?.gradientCss &&
                          editForm.displayNameStyle.gradientCss !== 'none'
                            ? editForm.displayNameStyle.gradientCss
                            : 'linear-gradient(135deg, #ffffff, #aaaaaa)',
                      }}
                    />
                    <ChevronRight size={18} className="sh-style-entry-arrow" />
                  </div>
                </div>

                {/* Surprise me button */}
                <button
                  type="button"
                  className="sh-surprise-me-button"
                  disabled={extractingTheme}
                  onClick={() => void handleSurpriseMe()}
                >
                  <Sparkles size={16} />
                  <span>{extractingTheme ? 'Extracting colors…' : 'Surprise me'}</span>
                </button>
              </div>

              <div className="sh-edit-actions">
                <button
                  type="button"
                  className="sh-button sh-button-muted"
                  disabled={saving}
                  onClick={cancelEditing}
                >
                  Cancel
                </button>

                <button
                  type="button"
                  className={`sh-button ${!canSaveChanges || saving ? 'sh-button-disabled' : ''}`}
                  disabled={!canSaveChanges || saving}
                  onClick={() => {
                    if (!canSaveChanges || saving) return;
                    void saveProfile();
                  }}
                >
                  {saving ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </section>
          )
        ) : (
              <div className="sh-profile-content">
                {/* Spotify Live Listening Card (IMG-20261123-WA0002) */}
                {platformConnections.spotify?.displayOnProfile &&
                  platformConnections.spotify.presence?.isPlaying && (
                    <SpotifyListeningCard presence={platformConnections.spotify.presence} />
                  )}

                <div className="sh-profile-info-card">
                  {userData.bio ? (
                    <div className="sh-info-card-section">
                      <h3 className="sh-info-card-label">Bio</h3>
                      <p className="sh-bio-text">{userData.bio}</p>
                    </div>
                  ) : null}

                  <div className="sh-info-card-section">
                    <h3 className="sh-info-card-label">Joined Shinzi</h3>
                    <p className="sh-joined-text">
                      {dateLabel(userData.createdAt || currentUser?.metadata?.creationTime)}
                    </p>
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
        )}
      </section>

      <nav className="sh-profile-bottom-nav" aria-label="Main navigation">
        <button
          type="button"
          onClick={() => setError('AI is not connected yet.')}
          aria-label="AI"
        >
          <Sparkles size={22} />
        </button>

        <button
          type="button"
          onClick={() => {
            navigateTo('/servers');
          }}
          aria-label="Servers"
        >
          <Server size={22} />
        </button>

        <button
          type="button"
          onClick={() => {
            navigateTo('/chat');
          }}
          aria-label="Chat"
        >
          <MessageCircle size={23} />
        </button>

        <button
          type="button"
          onClick={() => {
            navigateTo('/chat?screen=notifications');
          }}
          aria-label="Notifications"
        >
          <Bell size={22} />
        </button>

        <button
          type="button"
          className="sh-bottom-active shc-bottom-profile-btn"
          aria-label="Profile"
        >
          <div style={{ position: 'relative', display: 'inline-block' }}>
            {assetLoading && !profileImageUri ? (
              <div className="shc-avatar shc-avatar-nav shc-avatar-skeleton" />
            ) : profileImageUri && !isMediaVideo(profileImageUri) ? (
              <img
                src={profileImageUri}
                alt="Profile"
                className="shc-avatar-nav"
              />
            ) : (
              <div className="shc-avatar shc-avatar-nav">
                <span>
                  {String(userData?.displayName ?? '?')
                    .slice(0, 1)
                    .toUpperCase()}
                </span>
              </div>
            )}
          </div>
        </button>
      </nav>

      {/* Hidden file inputs for avatar & banner selection (Images and GIFs only) */}
      <input
        ref={avatarInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        style={{ display: 'none' }}
        onChange={(e) => void handleMediaFileSelect(e, 'avatar')}
      />
      <input
        ref={bannerInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        style={{ display: 'none' }}
        onChange={(e) => void handleMediaFileSelect(e, 'banner')}
      />

      {/* Loading overlay during Drive upload */}
      {mediaUploadLoading && (
        <div className="sh-media-upload-progress">
          <span className="shc-spinner" />
          <span>{mediaUploadStatus || 'Uploading media…'}</span>
        </div>
      )}

      {/* Discord-style Drag & Zoom Cropper Modal with Box Scaler & 3x3 Grid */}
      {cropModalData && (
        <MediaCropModal
          imageSrc={cropModalData.imageSrc}
          originalFile={cropModalData.originalFile}
          isGif={cropModalData.isGif}
          cropShape="rect"
          aspect={cropModalData.type === 'avatar' ? 1 : 16 / 9}
          title={cropModalData.type === 'avatar' ? 'Edit Image' : 'Edit Banner'}
          onConfirm={({ file, dataUri }) => {
            void uploadMediaFile(file, cropModalData.type, dataUri);
          }}
          onCancel={() => setCropModalData(null)}
        />
      )}

      {showSettings && (
        <Settings onBack={() => setShowSettings(false)} />
      )}

      {/* Change Online Status Bottom Sheet (IMG-20261110-WA0003.jpg) */}
      {showStatusSheet && (
        <div
          className="sh-status-sheet-overlay"
          onClick={() => setShowStatusSheet(false)}
        >
          <div
            className="sh-status-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sh-status-sheet-handle" />
            <h3 className="sh-status-sheet-title">Change Online Status</h3>

            <div className="sh-status-sheet-section">Online Status</div>

            <div className="sh-status-options-card">
              {/* Online Mode */}
              <div
                className={`sh-status-option ${statusMode === 'online' ? 'sh-status-option-selected' : ''}`}
                onClick={() => handleSelectStatus('online')}
              >
                <div className="sh-status-option-left">
                  <span className="sh-status-dot-green" />
                  <span className="sh-status-option-name">Online</span>
                </div>
                <div className="sh-status-radio">
                  {statusMode === 'online' && <div className="sh-status-radio-inner" />}
                </div>
              </div>

              {/* Do Not Disturb Mode */}
              <div
                className={`sh-status-option ${statusMode === 'dnd' ? 'sh-status-option-selected' : ''}`}
                onClick={() => handleSelectStatus('dnd')}
              >
                <div className="sh-status-option-left">
                  <div className="sh-status-dot-dnd">
                    <span className="sh-status-dot-dnd-bar" />
                  </div>
                  <span className="sh-status-option-name">Do Not Disturb</span>
                </div>
                <div className="sh-status-radio">
                  {statusMode === 'dnd' && <div className="sh-status-radio-inner" />}
                </div>
              </div>

              {/* Ghost Mode (Invisible) */}
              <div
                className={`sh-status-option ${statusMode === 'ghost' ? 'sh-status-option-selected' : ''}`}
                onClick={() => handleSelectStatus('ghost')}
              >
                <div className="sh-status-option-left">
                  <span className="sh-status-dot-ghost" />
                  <span className="sh-status-option-name">Ghost</span>
                </div>
                <div className="sh-status-radio">
                  {statusMode === 'ghost' && <div className="sh-status-radio-inner" />}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Set a status Modal (Screenshot_20261104-175239_Root) */}
      {showSetStatusModal && (
        <div className="sh-set-status-page" role="dialog" aria-modal="true" aria-label="Set a status">
          <header className="sh-set-status-topbar">
            <button
              type="button"
              className="sh-set-status-back-btn"
              onClick={handleCloseSetStatus}
              aria-label="Go back"
            >
              <ArrowLeft size={22} />
            </button>
            <h1 className="sh-set-status-title">Set a status</h1>
          </header>

          <div className="sh-set-status-card">
            <div
              className="sh-set-status-banner"
              style={
                bannerImageUri && !isMediaVideo(bannerImageUri)
                  ? { backgroundImage: `url("${bannerImageUri}")` }
                  : userData?.bannerColor
                  ? { backgroundColor: userData.bannerColor }
                  : { background: 'linear-gradient(135deg, #eb459e, #b83377)' }
              }
            />
            <div className="sh-set-status-card-body">
              <div className="sh-set-status-avatar-wrap">
                {profileImageUri && !isMediaVideo(profileImageUri) ? (
                  <img src={profileImageUri} alt="Avatar" className="sh-set-status-avatar-img" />
                ) : (
                  <div className="sh-set-status-avatar-fallback">
                    {(userData?.displayName || currentUser?.displayName || 'U').charAt(0).toUpperCase()}
                  </div>
                )}
                <div className={`sh-status-badge sh-status-${effectiveStatus}`}>
                  {effectiveStatus === 'dnd' && <div className="sh-status-dnd-bar" />}
                </div>
              </div>
            </div>
          </div>

          <div className="sh-set-status-form">
            <label className="sh-set-status-label" htmlFor="sh-status-input">
              Status
            </label>
            <div className="sh-set-status-input-box">
              <input
                id="sh-status-input"
                type="text"
                className="sh-set-status-input"
                placeholder="What's on your mind?"
                maxLength={100}
                value={statusInput}
                onChange={(e) => setStatusInput(e.target.value)}
                autoFocus
              />
            </div>
            <div className="sh-set-status-counter">
              {statusInput.length}/100
            </div>
          </div>

          <div className="sh-set-status-bottom">
            <button
              type="button"
              className={`sh-set-status-save-btn ${
                statusInput.trim() !== String(userData?.bubleText ?? editForm.bubleText ?? '').replace(/^\+\s*/, '').trim()
                  ? 'sh-set-status-save-active'
                  : ''
              }`}
              disabled={
                statusSaving ||
                statusInput.trim() === String(userData?.bubleText ?? editForm.bubleText ?? '').replace(/^\+\s*/, '').trim()
              }
              onClick={() => void handleSaveStatus(statusInput)}
            >
              {statusSaving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      )}
      {/* Color Picker Bottom Sheet Modal (IMG-20261120-WA0003) */}
      <ColorPickerModal
        isOpen={Boolean(colorPickerTarget)}
        title={
          colorPickerTarget === 'primary'
            ? 'Pick Primary Color'
            : colorPickerTarget === 'secondary'
            ? 'Pick Secondary Color'
            : 'Pick Accent Color'
        }
        initialColor={
          colorPickerTarget
            ? (editTab === 'server'
                ? serverEditForm.themeColors?.[colorPickerTarget]
                : editTab === 'user'
                  ? userEditForm.themeColors?.[colorPickerTarget]
                  : editForm.themeColors?.[colorPickerTarget]) || '#000000'
            : '#000000'
        }
        onSelect={(selectedColor) => {
          if (colorPickerTarget) {
            if (editTab === 'server') {
              setServerEditForm((prev) => ({
                ...prev,
                themeColors: {
                  ...(prev.themeColors || DEFAULT_THEME_COLORS),
                  [colorPickerTarget]: selectedColor,
                },
              }));
            } else if (editTab === 'user') {
              setUserEditForm((prev) => ({
                ...prev,
                themeColors: {
                  ...(prev.themeColors || DEFAULT_THEME_COLORS),
                  [colorPickerTarget]: selectedColor,
                },
              }));
            } else {
              setEditForm((prev) => ({
                ...prev,
                themeColors: {
                  ...prev.themeColors,
                  [colorPickerTarget]: selectedColor,
                },
              }));
            }
          }
        }}
        onClose={() => setColorPickerTarget(null)}
      />

      {/* Choose a Server Bottom Sheet (IMG-20261128-WA0009) */}
      {showServerPicker && (
        <div className="sh-picker-modal-backdrop" onClick={() => setShowServerPicker(false)}>
          <div className="sh-picker-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sh-picker-header">
              <h3>Choose a server</h3>
              <button
                type="button"
                className="sh-picker-close-btn"
                onClick={() => setShowServerPicker(false)}
                aria-label="Close"
              >
                <X size={20} />
              </button>
            </div>
            <div className="sh-picker-searchbox">
              <Search size={16} />
              <input
                placeholder="Search"
                value={serverPickerSearch}
                onChange={(e) => setServerPickerSearch(e.target.value)}
                autoFocus
              />
            </div>
            <div className="sh-picker-list">
              {filteredServers.length === 0 ? (
                <div className="sh-picker-empty">No servers found</div>
              ) : (
                filteredServers.map((srv) => (
                  <button
                    key={srv.id}
                    type="button"
                    className={`sh-picker-row ${selectedServer?.id === srv.id ? 'active' : ''}`}
                    onClick={() => handleSelectServer(srv)}
                  >
                    <div className="sh-picker-row-left">
                      {srv.iconUrl ? (
                        <img src={srv.iconUrl} alt="" className="sh-picker-icon" />
                      ) : (
                        <div className="sh-picker-icon-fallback">
                          {srv.name.charAt(0).toUpperCase()}
                        </div>
                      )}
                      <span className="sh-picker-row-name">{srv.name}</span>
                    </div>
                    {selectedServer?.id === srv.id && <Check size={18} className="sh-picker-check" />}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Choose a User Bottom Sheet */}
      {showUserPicker && (
        <div className="sh-picker-modal-backdrop" onClick={() => setShowUserPicker(false)}>
          <div className="sh-picker-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sh-picker-header">
              <h3>Choose a user</h3>
              <button
                type="button"
                className="sh-picker-close-btn"
                onClick={() => setShowUserPicker(false)}
                aria-label="Close"
              >
                <X size={20} />
              </button>
            </div>
            <div className="sh-picker-searchbox">
              <Search size={16} />
              <input
                placeholder="Search"
                value={userPickerSearch}
                onChange={(e) => setUserPickerSearch(e.target.value)}
                autoFocus
              />
            </div>
            <div className="sh-picker-list">
              {filteredUsers.length === 0 ? (
                <div className="sh-picker-empty">No users found</div>
              ) : (
                filteredUsers.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    className={`sh-picker-row ${selectedUser?.id === u.id ? 'active' : ''}`}
                    onClick={() => handleSelectUser(u)}
                  >
                    <div className="sh-picker-row-left">
                      <img
                        src={getAbsoluteApiUrl(u.photoURL) || getAbsoluteApiUrl(`/api/avatar?uid=${encodeURIComponent(u.id)}`)}
                        alt=""
                        className="sh-picker-icon"
                        loading="lazy"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).src = '/icon-192.png';
                        }}
                      />
                      <div className="sh-picker-user-text">
                        <span className="sh-picker-row-name">{u.displayName}</span>
                        {u.username && (
                          <span className="sh-picker-user-sub">{u.username.replace(/^@/, '')}</span>
                        )}
                      </div>
                    </div>
                    {selectedUser?.id === u.id && <Check size={18} className="sh-picker-check" />}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Display Name Style Modal (IMG-20261120-WA0011 & WA0012) */}
      {showDisplayNameStyleModal && (
        <DisplayNameStyleModal
          isOpen={showDisplayNameStyleModal}
          rawDisplayName={
            editTab === 'server'
              ? (serverEditForm.nickname || userData?.displayName || 'Shinzi User')
              : editTab === 'user'
              ? (userEditForm.nickname || userData?.displayName || 'Shinzi User')
              : (editForm.displayName || userData?.displayName || 'Shinzi User')
          }
          username={editForm.username || userData?.username || 'username'}
          pronouns={editForm.pronouns || userData?.pronouns}
          avatarUrl={
            editTab === 'server'
              ? (serverEditForm.photoURL || profileImageUri || userData?.photoURL)
              : editTab === 'user'
              ? (userEditForm.photoURL || profileImageUri || userData?.photoURL)
              : (profileImageUri || userData?.photoURL)
          }
          bannerUrl={
            editTab === 'server'
              ? (serverEditForm.bannerURL || bannerImageUri || userData?.bannerUrl)
              : editTab === 'user'
              ? (userEditForm.bannerURL || bannerImageUri || userData?.bannerUrl)
              : (bannerImageUri || userData?.bannerUrl)
          }
          initialStyle={
            editTab === 'server'
              ? (serverEditForm.displayNameStyle || userData?.serverProfiles?.[selectedServer?.id || '']?.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))
              : editTab === 'user'
              ? (userEditForm.displayNameStyle || userData?.userProfiles?.[selectedUser?.id || '']?.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))
              : (editForm.displayNameStyle || (userData?.displayNameStyle as DisplayNameStyleConfig))
          }
          onApply={(newStyle) => {
            if (editTab === 'server') {
              setServerEditForm((prev) => ({
                ...prev,
                displayNameStyle: newStyle,
              }));
            } else if (editTab === 'user') {
              setUserEditForm((prev) => ({
                ...prev,
                displayNameStyle: newStyle,
              }));
            } else {
              setEditForm((prev) => ({
                ...prev,
                displayNameStyle: newStyle,
              }));
            }
            setShowDisplayNameStyleModal(false);
          }}
          onClose={() => setShowDisplayNameStyleModal(false)}
        />
      )}
    </main>
  );
}
