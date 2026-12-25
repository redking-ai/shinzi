// Shinzi Music Service - Full player engine with Queue, Shuffle, Playlists, History, Cloud Sync, and Native Android Background Service
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebaseConfig';

export interface MusicTrack {
  id: string; // YouTube video ID
  title: string;
  artist: string;
  artistId?: string;
  thumbnail: string;
  duration?: string;
  durationSeconds?: number;
}

export interface UserMusicPlaylist {
  id: string;
  name: string;
  tracks: MusicTrack[];
  createdAt: number;
}

export interface SavedExternalPlaylist {
  id: string;
  title: string;
  author: string;
  trackCount: number;
  thumbnail: string;
  tracks?: MusicTrack[];
}

export interface FollowedArtist {
  id: string;
  name: string;
  avatar: string;
}

export interface MusicHistoryItem extends MusicTrack {
  playedAt: number;
}

export interface MusicPlayerState {
  currentTrack: MusicTrack | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  isShuffle: boolean;
  isRepeat: boolean;
  queue: MusicTrack[]; // Context playlist/list
  upNextQueue: MusicTrack[]; // Manually queued songs (swipe-right)
  currentIndex: number;
  isExpanded: boolean;
}

type MusicPlayerListener = (state: MusicPlayerState) => void;

const FAVORITES_KEY = 'shinzi_music_favorites';
const PLAYLISTS_KEY = 'shinzi_music_user_playlists';
const SAVED_PLAYLISTS_KEY = 'shinzi_music_saved_playlists';
const FOLLOWED_ARTISTS_KEY = 'shinzi_music_followed_artists';
const HISTORY_KEY = 'shinzi_music_history';

class ShinziMusicService {
  private player: any = null;
  private isReady = false;
  private currentTrack: MusicTrack | null = null;
  private isPlaying = false;
  private isBuffering = false;
  private currentTime = 0;
  private duration = 0;
  private queue: MusicTrack[] = [];
  private upNextQueue: MusicTrack[] = [];
  private playHistoryStack: MusicTrack[] = [];
  private currentIndex = -1;
  private isShuffle = false;
  private isRepeat = false;
  private isExpanded = false;
  private progressInterval: any = null;
  private listeners: Set<MusicPlayerListener> = new Set();
  private pendingTrack: MusicTrack | null = null;

  private favorites: MusicTrack[] = [];
  private userPlaylists: UserMusicPlaylist[] = [];
  private savedExternalPlaylists: SavedExternalPlaylist[] = [];
  private followedArtists: FollowedArtist[] = [];
  private playHistory: MusicHistoryItem[] = [];

  private userPaused = false;
  private isSeeking = false;
  private seekGuardTimer: any = null;
  private cloudUid: string | null = null;
  private cloudHydrated = false;
  private cloudSaveTimer: any = null;

  constructor() {
    if (typeof window !== 'undefined') {
      this.loadAllStorage();
      this.initCloudSync();
      if (this.isNativeAndroid()) {
        this.setupNativeListeners();
      } else {
        this.initYouTube();
        this.setupMediaSessionHandlers();
      }
    }
  }

  private initCloudSync() {
    try {
      onAuthStateChanged(auth, (user) => {
        const nextUid = user?.uid || null;
        if (nextUid === this.cloudUid) return;
        this.cloudUid = nextUid;
        this.cloudHydrated = false;
        if (nextUid) {
          void this.hydrateFromCloud(nextUid);
        }
      });
    } catch {}
  }

  private mergeByKey<T>(primary: T[], secondary: T[], getKey: (item: T) => string): T[] {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const item of [...primary, ...secondary]) {
      const k = getKey(item);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(item);
    }
    return out;
  }

  private async hydrateFromCloud(uid: string) {
    try {
      const snap = await getDoc(doc(db, 'users', uid, 'sync', 'music'));
      if (this.cloudUid !== uid) return;
      if (snap.exists()) {
        const d: any = snap.data() || {};
        if (Array.isArray(d.favorites)) {
          this.favorites = this.mergeByKey(this.favorites, d.favorites, (t: MusicTrack) => t?.id || '').slice(0, 300);
          try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(this.favorites)); } catch {}
        }
        if (Array.isArray(d.userPlaylists)) {
          this.userPlaylists = this.mergeByKey(this.userPlaylists, d.userPlaylists, (p: UserMusicPlaylist) => p?.id || '').slice(0, 80);
          try { localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(this.userPlaylists)); } catch {}
        }
        if (Array.isArray(d.savedExternalPlaylists)) {
          this.savedExternalPlaylists = this.mergeByKey(this.savedExternalPlaylists, d.savedExternalPlaylists, (p: SavedExternalPlaylist) => p?.id || '').slice(0, 80);
          try { localStorage.setItem(SAVED_PLAYLISTS_KEY, JSON.stringify(this.savedExternalPlaylists)); } catch {}
        }
        if (Array.isArray(d.followedArtists)) {
          this.followedArtists = this.mergeByKey(this.followedArtists, d.followedArtists, (a: FollowedArtist) => (a?.name || '').trim().toLowerCase()).slice(0, 150);
          try { localStorage.setItem(FOLLOWED_ARTISTS_KEY, JSON.stringify(this.followedArtists)); } catch {}
        }
        if (Array.isArray(d.playHistory)) {
          this.playHistory = this.mergeByKey(this.playHistory, d.playHistory, (h: MusicHistoryItem) => h?.id || '').slice(0, 60);
          try { localStorage.setItem(HISTORY_KEY, JSON.stringify(this.playHistory)); } catch {}
        }
        this.emit();
      } else if (
        this.favorites.length > 0 ||
        this.userPlaylists.length > 0 ||
        this.savedExternalPlaylists.length > 0 ||
        this.followedArtists.length > 0 ||
        this.playHistory.length > 0
      ) {
        // First time syncing existing local library up to Firestore
        this.cloudHydrated = true;
        this.scheduleCloudSave();
        return;
      }
    } catch {} finally {
      if (this.cloudUid === uid) this.cloudHydrated = true;
    }
  }

  private scheduleCloudSave() {
    if (!this.cloudUid || !this.cloudHydrated) return;
    if (this.cloudSaveTimer) clearTimeout(this.cloudSaveTimer);
    const uid = this.cloudUid;
    this.cloudSaveTimer = setTimeout(() => {
      const compactExternal = this.savedExternalPlaylists.slice(0, 80).map((pl) => ({
        ...pl,
        tracks: Array.isArray(pl.tracks) ? pl.tracks.slice(0, 80) : undefined,
      }));
      setDoc(
        doc(db, 'users', uid, 'sync', 'music'),
        {
          favorites: this.favorites.slice(0, 300),
          userPlaylists: this.userPlaylists.slice(0, 80),
          savedExternalPlaylists: compactExternal,
          followedArtists: this.followedArtists.slice(0, 150),
          playHistory: this.playHistory.slice(0, 60),
          updatedAt: Date.now(),
        },
        { merge: true }
      ).catch(() => {});
    }, 2000);
  }

  private getNativePlugin(): any {
    if (typeof window === 'undefined') return null;
    return (window as any).Capacitor?.Plugins?.ShinziNotification || null;
  }

  public isNativeAndroid(): boolean {
    const plugin = this.getNativePlugin();
    return Boolean(plugin && typeof plugin.musicPlayTrack === 'function');
  }

  private loadAllStorage() {
    try {
      const favs = localStorage.getItem(FAVORITES_KEY);
      if (favs) this.favorites = JSON.parse(favs);
    } catch {}
    try {
      const pls = localStorage.getItem(PLAYLISTS_KEY);
      if (pls) this.userPlaylists = JSON.parse(pls);
    } catch {}
    try {
      const spl = localStorage.getItem(SAVED_PLAYLISTS_KEY);
      if (spl) this.savedExternalPlaylists = JSON.parse(spl);
    } catch {}
    try {
      const fa = localStorage.getItem(FOLLOWED_ARTISTS_KEY);
      if (fa) this.followedArtists = JSON.parse(fa);
    } catch {}
    try {
      const hist = localStorage.getItem(HISTORY_KEY);
      if (hist) this.playHistory = JSON.parse(hist);
    } catch {}
  }

  // --- Favorites ---
  public getFavorites(): MusicTrack[] {
    return this.favorites;
  }

  public isFavorite(trackId: string): boolean {
    return this.favorites.some((f) => f.id === trackId);
  }

  public toggleFavorite(track: MusicTrack): boolean {
    const exists = this.isFavorite(track.id);
    if (exists) {
      this.favorites = this.favorites.filter((f) => f.id !== track.id);
    } else {
      this.favorites.unshift(track);
    }
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(this.favorites));
    } catch {}
    this.scheduleCloudSave();
    this.emit();
    return !exists;
  }

  // --- User Playlists ---
  public getUserPlaylists(): UserMusicPlaylist[] {
    return this.userPlaylists;
  }

  public createPlaylist(name: string, initialTrack?: MusicTrack | null): UserMusicPlaylist {
    const cleanName = name.trim() || 'My Playlist';
    const pl: UserMusicPlaylist = {
      id: `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      tracks: initialTrack ? [initialTrack] : [],
      createdAt: Date.now(),
    };
    this.userPlaylists.unshift(pl);
    this.saveUserPlaylists();
    this.emit();
    return pl;
  }

  public renamePlaylist(playlistId: string, newName: string) {
    const clean = newName.trim();
    if (!clean) return;
    this.userPlaylists = this.userPlaylists.map((pl) =>
      pl.id === playlistId ? { ...pl, name: clean } : pl
    );
    this.saveUserPlaylists();
    this.emit();
  }

  public deletePlaylist(playlistId: string) {
    this.userPlaylists = this.userPlaylists.filter((pl) => pl.id !== playlistId);
    this.saveUserPlaylists();
    this.emit();
  }

  public isTrackInPlaylist(playlistId: string, trackId: string): boolean {
    const pl = this.userPlaylists.find((p) => p.id === playlistId);
    return Boolean(pl && pl.tracks.some((t) => t.id === trackId));
  }

  public toggleTrackInPlaylist(playlistId: string, track: MusicTrack): boolean {
    let added = false;
    this.userPlaylists = this.userPlaylists.map((pl) => {
      if (pl.id !== playlistId) return pl;
      const exists = pl.tracks.some((t) => t.id === track.id);
      if (exists) {
        added = false;
        return { ...pl, tracks: pl.tracks.filter((t) => t.id !== track.id) };
      } else {
        added = true;
        return { ...pl, tracks: [track, ...pl.tracks] };
      }
    });
    this.saveUserPlaylists();
    this.emit();
    return added;
  }

  private saveUserPlaylists() {
    try {
      localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(this.userPlaylists));
    } catch {}
    this.scheduleCloudSave();
  }

  // --- Saved External Playlists ---
  public getSavedExternalPlaylists(): SavedExternalPlaylist[] {
    return this.savedExternalPlaylists;
  }

  public isExternalPlaylistSaved(id: string): boolean {
    return this.savedExternalPlaylists.some((p) => p.id === id);
  }

  public toggleSaveExternalPlaylist(pl: SavedExternalPlaylist): boolean {
    const exists = this.isExternalPlaylistSaved(pl.id);
    if (exists) {
      this.savedExternalPlaylists = this.savedExternalPlaylists.filter((p) => p.id !== pl.id);
    } else {
      this.savedExternalPlaylists.unshift(pl);
    }
    try {
      localStorage.setItem(SAVED_PLAYLISTS_KEY, JSON.stringify(this.savedExternalPlaylists));
    } catch {}
    this.scheduleCloudSave();
    this.emit();
    return !exists;
  }

  // --- Followed Artists ---
  public getFollowedArtists(): FollowedArtist[] {
    return this.followedArtists;
  }

  public isArtistFollowed(name: string): boolean {
    const lower = name.trim().toLowerCase();
    return this.followedArtists.some((a) => a.name.trim().toLowerCase() === lower);
  }

  public toggleFollowArtist(artist: FollowedArtist): boolean {
    const lower = artist.name.trim().toLowerCase();
    const exists = this.followedArtists.some((a) => a.name.trim().toLowerCase() === lower);
    if (exists) {
      this.followedArtists = this.followedArtists.filter((a) => a.name.trim().toLowerCase() !== lower);
    } else {
      this.followedArtists.unshift(artist);
    }
    try {
      localStorage.setItem(FOLLOWED_ARTISTS_KEY, JSON.stringify(this.followedArtists));
    } catch {}
    this.scheduleCloudSave();
    this.emit();
    return !exists;
  }

  // --- Play History ---
  public getPlayHistory(): MusicHistoryItem[] {
    return this.playHistory;
  }

  private recordHistory(track: MusicTrack) {
    const filtered = this.playHistory.filter((h) => h.id !== track.id);
    filtered.unshift({ ...track, playedAt: Date.now() });
    this.playHistory = filtered.slice(0, 60);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(this.playHistory));
    } catch {}
    this.scheduleCloudSave();
  }

  // --- Queue Management (SoundCloud-style swipe-right) ---
  public addToQueue(track: MusicTrack) {
    if (!track?.id) return;
    this.upNextQueue.push(track);
    this.emit();
  }

  public removeFromUpNext(index: number, source: 'queued' | 'playlist' = 'queued') {
    if (source === 'queued') {
      if (index >= 0 && index < this.upNextQueue.length) {
        this.upNextQueue.splice(index, 1);
        this.emit();
      }
    } else if (source === 'playlist') {
      if (index > this.currentIndex && index < this.queue.length) {
        this.queue.splice(index, 1);
        this.emit();
      }
    }
  }

  public getCombinedUpNext(): Array<{ track: MusicTrack; source: 'queued' | 'playlist'; queueIdx: number }> {
    const list: Array<{ track: MusicTrack; source: 'queued' | 'playlist'; queueIdx: number }> = [];
    this.upNextQueue.forEach((t, idx) => {
      list.push({ track: t, source: 'queued', queueIdx: idx });
    });
    if (this.queue.length > 0 && this.currentIndex >= 0) {
      for (let i = this.currentIndex + 1; i < this.queue.length; i++) {
        list.push({ track: this.queue[i], source: 'playlist', queueIdx: i });
      }
    }
    return list;
  }

  private setupNativeListeners() {
    window.addEventListener('shinzi:nativeMusicSync', (e: any) => {
      const detail = e?.detail || {};
      if (typeof detail.isPlaying === 'boolean') {
        this.isPlaying = detail.isPlaying;
        if (detail.isPlaying) this.isBuffering = false;
      }
      if (typeof detail.currentTime === 'number' && !this.isSeeking) {
        this.currentTime = detail.currentTime;
        if (detail.currentTime > 0.2) this.isBuffering = false;
      }
      if (typeof detail.duration === 'number' && detail.duration > 0) {
        this.duration = detail.duration;
      }
      this.emit();
    });

    window.addEventListener('shinzi:nativeMusicAction', (e: any) => {
      const detail = e?.detail || {};
      const action = detail.action;
      if (action === 'play') {
        this.resume();
      } else if (action === 'pause') {
        this.pause();
      } else if (action === 'next') {
        this.playNext();
      } else if (action === 'prev') {
        this.playPrevious();
      } else if (action === 'ended') {
        this.handleTrackEnded();
      } else if (action === 'seek' && typeof detail.seekToMs === 'number' && detail.seekToMs >= 0) {
        this.seekTo(detail.seekToMs / 1000);
      }
    });
  }

  private initYouTube() {
    if ((window as any).YT && (window as any).YT.Player) {
      this.createPlayer();
      return;
    }

    const prevOnReady = (window as any).onYouTubeIframeAPIReady;
    (window as any).onYouTubeIframeAPIReady = () => {
      if (prevOnReady) prevOnReady();
      this.createPlayer();
    };

    if (!document.getElementById('yt-iframe-api-script')) {
      const tag = document.createElement('script');
      tag.id = 'yt-iframe-api-script';
      tag.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(tag);
    }
  }

  private createPlayer() {
    let container = document.getElementById('shinzi-music-yt-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'shinzi-music-yt-container';
      container.style.position = 'fixed';
      container.style.bottom = '0px';
      container.style.right = '0px';
      container.style.width = '240px';
      container.style.height = '135px';
      container.style.opacity = '0.01';
      container.style.pointerEvents = 'none';
      container.style.zIndex = '-1';
      container.style.overflow = 'hidden';
      container.innerHTML = '<div id="shinzi-music-yt-iframe"></div>';
      document.body.appendChild(container);
    }

    try {
      this.player = new (window as any).YT.Player('shinzi-music-yt-iframe', {
        height: '100%',
        width: '100%',
        playerVars: {
          autoplay: 1,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
        },
        events: {
          onReady: () => {
            this.isReady = true;
            this.player.setVolume(100);
            if (this.pendingTrack) {
              const track = this.pendingTrack;
              this.pendingTrack = null;
              this.playTrack(track, this.queue);
            }
          },
          onStateChange: (event: any) => {
            const YT = (window as any).YT;
            if (!YT) return;
            if (event.data === YT.PlayerState.PLAYING) {
              this.userPaused = false;
              this.isSeeking = false;
              this.isBuffering = false;
              this.isPlaying = true;
              const realDur = this.player.getDuration?.() || 0;
              if (realDur > 0) this.duration = realDur;
              this.startProgress();
              this.updateMediaSession(true);
              this.emit();
            } else if (event.data === YT.PlayerState.BUFFERING) {
              this.isBuffering = true;
              this.emit();
            } else if (event.data === YT.PlayerState.PAUSED) {
              if (this.isSeeking) return;
              if (!this.userPaused && this.currentTrack && typeof document !== 'undefined' && document.hidden) {
                try {
                  this.player.playVideo();
                  return;
                } catch {}
              }
              this.isPlaying = false;
              this.isBuffering = false;
              this.stopProgress();
              this.updateMediaSession(false);
              this.emit();
            } else if (event.data === YT.PlayerState.ENDED) {
              this.handleTrackEnded();
            }
          },
          onError: (e: any) => {
            console.warn('Shinzi Music player error:', e);
            this.isBuffering = false;
            this.playNext();
          },
        },
      });
    } catch (err) {
      console.warn('Failed to initialize Shinzi Music YouTube player:', err);
    }
  }

  private setupMediaSessionHandlers() {
    if (typeof window === 'undefined' || !('mediaSession' in navigator)) return;

    try {
      navigator.mediaSession.setActionHandler('play', () => this.resume());
      navigator.mediaSession.setActionHandler('pause', () => this.pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => this.playPrevious());
      navigator.mediaSession.setActionHandler('nexttrack', () => this.playNext());
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (details.seekTime != null) {
          this.seekTo(details.seekTime);
        }
      });
      navigator.mediaSession.setActionHandler('seekbackward', (details) => {
        const skipTime = details.seekOffset || 10;
        this.seekTo(Math.max(this.currentTime - skipTime, 0));
      });
      navigator.mediaSession.setActionHandler('seekforward', (details) => {
        const skipTime = details.seekOffset || 10;
        this.seekTo(Math.min(this.currentTime + skipTime, this.duration));
      });
    } catch (err) {
      console.warn('MediaSession action handler setup error:', err);
    }
  }

  private updateMediaSession(playing: boolean) {
    if (typeof window === 'undefined' || !('mediaSession' in navigator)) return;

    try {
      if (this.currentTrack) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: this.currentTrack.title,
          artist: this.currentTrack.artist,
          album: 'Shinzi Music',
          artwork: [
            { src: this.currentTrack.thumbnail, sizes: '96x96', type: 'image/jpeg' },
            { src: this.currentTrack.thumbnail, sizes: '128x128', type: 'image/jpeg' },
            { src: this.currentTrack.thumbnail, sizes: '256x256', type: 'image/jpeg' },
            { src: this.currentTrack.thumbnail, sizes: '512x512', type: 'image/jpeg' },
          ],
        });
      }

      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';

      if ('setPositionState' in navigator.mediaSession && this.duration > 0) {
        try {
          navigator.mediaSession.setPositionState({
            duration: Math.max(1, this.duration),
            playbackRate: 1,
            position: Math.min(Math.max(0, this.currentTime), this.duration),
          });
        } catch {}
      }
    } catch (err) {
      console.warn('Failed to update MediaSession metadata:', err);
    }
  }

  private startProgress() {
    this.stopProgress();
    this.progressInterval = setInterval(() => {
      if (this.player && this.player.getCurrentTime && !this.isSeeking) {
        try {
          const cur = this.player.getCurrentTime() || 0;
          this.currentTime = cur;
          const dur = this.player.getDuration?.() || 0;
          if (dur > 0) this.duration = dur;
          this.emit();

          if (Math.floor(cur) % 5 === 0 && 'mediaSession' in navigator && this.duration > 0) {
            try {
              navigator.mediaSession.setPositionState?.({
                duration: Math.max(1, this.duration),
                playbackRate: 1,
                position: Math.min(cur, this.duration),
              });
            } catch {}
          }
        } catch {}
      }
    }, 500);
  }

  private stopProgress() {
    if (this.progressInterval) {
      clearInterval(this.progressInterval);
      this.progressInterval = null;
    }
  }

  private handleTrackEnded() {
    if (this.isRepeat) {
      this.seekTo(0);
      this.resume();
      return;
    }
    this.playNext();
  }

  public subscribe(listener: MusicPlayerListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private emit() {
    const state = this.getState();
    this.listeners.forEach((fn) => fn(state));
  }

  public getState(): MusicPlayerState {
    return {
      currentTrack: this.currentTrack,
      isPlaying: this.isPlaying,
      isBuffering: this.isBuffering,
      currentTime: this.currentTime,
      duration: this.duration,
      isShuffle: this.isShuffle,
      isRepeat: this.isRepeat,
      queue: this.queue,
      upNextQueue: [...this.upNextQueue],
      currentIndex: this.currentIndex,
      isExpanded: this.isExpanded,
    };
  }

  public playTrack(track: MusicTrack, queue?: MusicTrack[], fromHistoryBack = false) {
    if (!track?.id) return;

    if (!fromHistoryBack && this.currentTrack && this.currentTrack.id !== track.id) {
      this.playHistoryStack.push(this.currentTrack);
      if (this.playHistoryStack.length > 50) this.playHistoryStack.shift();
    }

    if (queue && queue.length > 0) {
      this.queue = [...queue];
      this.currentIndex = this.queue.findIndex((t) => t.id === track.id);
      if (this.currentIndex === -1) {
        this.queue.unshift(track);
        this.currentIndex = 0;
      }
    } else if (!fromHistoryBack) {
      if (this.queue.length === 0 || !this.queue.some((t) => t.id === track.id)) {
        this.queue = [track];
        this.currentIndex = 0;
      } else {
        this.currentIndex = this.queue.findIndex((t) => t.id === track.id);
      }
    }

    this.currentTrack = track;
    this.currentTime = 0;
    // Use real duration from track metadata immediately (never fake 3:00!)
    this.duration = track.durationSeconds && track.durationSeconds > 0 ? track.durationSeconds : 0;
    this.userPaused = false;
    this.isSeeking = false;
    this.isBuffering = true;
    this.recordHistory(track);

    if (this.isNativeAndroid()) {
      this.isPlaying = true;
      this.emit();
      this.getNativePlugin()?.musicPlayTrack?.({
        videoId: track.id,
        title: track.title,
        artist: track.artist,
        artworkUrl: track.thumbnail || '',
        durationSec: Math.max(1, Math.round(this.duration || 180)),
      }).catch?.(() => {});
      return;
    }

    if (!this.isReady || !this.player?.loadVideoById) {
      this.pendingTrack = track;
      this.isPlaying = true;
      this.emit();
      return;
    }

    try {
      this.player.loadVideoById({
        videoId: track.id,
        startSeconds: 0,
      });
      this.isPlaying = true;
      this.updateMediaSession(true);
      this.emit();
    } catch (err) {
      console.error('Failed to play track:', err);
    }
  }

  public togglePlay() {
    if (this.isPlaying) {
      this.pause();
    } else {
      this.resume();
    }
  }

  public resume() {
    this.userPaused = false;
    if (this.isNativeAndroid()) {
      this.isPlaying = true;
      this.emit();
      this.getNativePlugin()?.musicResume?.().catch?.(() => {});
      return;
    }

    if (this.player?.playVideo) {
      try {
        this.player.playVideo();
        this.isPlaying = true;
        this.startProgress();
        this.updateMediaSession(true);
        this.emit();
      } catch {}
    }
  }

  public pause() {
    this.userPaused = true;
    if (this.isNativeAndroid()) {
      this.isPlaying = false;
      this.emit();
      this.getNativePlugin()?.musicPause?.().catch?.(() => {});
      return;
    }

    if (this.player?.pauseVideo) {
      try {
        this.player.pauseVideo();
        this.isPlaying = false;
        this.stopProgress();
        this.updateMediaSession(false);
        this.emit();
      } catch {}
    }
  }

  public playNext() {
    // 1. Prioritize explicitly queued songs (swipe-right)
    if (this.upNextQueue.length > 0) {
      const nextQueued = this.upNextQueue.shift()!;
      this.playTrack(nextQueued);
      return;
    }

    if (this.queue.length === 0) return;

    let nextIndex = this.currentIndex + 1;
    if (this.isShuffle) {
      if (this.queue.length > 1) {
        do {
          nextIndex = Math.floor(Math.random() * this.queue.length);
        } while (nextIndex === this.currentIndex);
      } else {
        nextIndex = 0;
      }
    } else if (nextIndex >= this.queue.length) {
      nextIndex = 0;
    }

    this.currentIndex = nextIndex;
    const nextTrack = this.queue[nextIndex];
    if (nextTrack) {
      this.playTrack(nextTrack, this.queue);
    }
  }

  public playPrevious() {
    if (this.currentTime > 3) {
      this.seekTo(0);
      return;
    }

    // Play the previous song from exact playback history (handles queued song 56 -> song 2 -> back to 56!)
    if (this.playHistoryStack.length > 0) {
      const prevTrack = this.playHistoryStack.pop()!;
      this.playTrack(prevTrack, undefined, true);
      return;
    }

    if (this.queue.length === 0) return;
    let prevIndex = this.currentIndex - 1;
    if (prevIndex < 0) prevIndex = this.queue.length - 1;
    this.currentIndex = prevIndex;
    const prevTrack = this.queue[prevIndex];
    if (prevTrack) {
      this.playTrack(prevTrack, this.queue, true);
    }
  }

  public seekTo(seconds: number) {
    const target = Math.max(0, this.duration > 0 ? Math.min(seconds, this.duration) : seconds);
    this.currentTime = target;
    this.isSeeking = true;
    if (this.seekGuardTimer) clearTimeout(this.seekGuardTimer);
    this.seekGuardTimer = setTimeout(() => {
      this.isSeeking = false;
    }, 1200);
    this.emit();

    if (this.isNativeAndroid()) {
      this.getNativePlugin()?.musicSeek?.({ positionSec: target }).catch?.(() => {});
      return;
    }

    if (this.player?.seekTo) {
      try {
        this.player.seekTo(target, true);
        if (!this.userPaused && this.player.playVideo) {
          this.player.playVideo();
        }
        if ('mediaSession' in navigator && 'setPositionState' in navigator.mediaSession && this.duration > 0) {
          try {
            navigator.mediaSession.setPositionState?.({
              duration: Math.max(1, this.duration),
              playbackRate: 1,
              position: target,
            });
          } catch {}
        }
      } catch {}
    }
  }

  public toggleShuffle() {
    this.isShuffle = !this.isShuffle;
    this.emit();
  }

  public toggleRepeat() {
    this.isRepeat = !this.isRepeat;
    this.emit();
  }

  public setExpanded(expanded: boolean) {
    this.isExpanded = expanded;
    this.emit();
  }

  public stopAndClear() {
    this.userPaused = true;
    this.isPlaying = false;
    this.isBuffering = false;
    this.currentTime = 0;
    this.duration = 0;
    this.currentTrack = null;
    this.isExpanded = false;
    this.stopProgress();
    if (this.isNativeAndroid()) {
      try {
        this.getNativePlugin()?.stopMusicNotification?.().catch?.(() => {});
      } catch {}
    }
    if (this.player?.stopVideo) {
      try {
        this.player.stopVideo();
      } catch {}
    }
    this.updateMediaSession(false);
    this.emit();
  }
}

export const shinziMusicService = new ShinziMusicService();
