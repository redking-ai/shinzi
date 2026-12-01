// Shinzi Music Service - Full track playback with Native Android Background Service & Desktop MediaSession

export interface MusicTrack {
  id: string; // YouTube video ID
  title: string;
  artist: string;
  thumbnail: string;
  duration?: string;
  durationSeconds?: number;
}

export interface MusicPlayerState {
  currentTrack: MusicTrack | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  isShuffle: boolean;
  isRepeat: boolean;
  queue: MusicTrack[];
  currentIndex: number;
  isExpanded: boolean; // Full inner player open/closed
}

type MusicPlayerListener = (state: MusicPlayerState) => void;

const FAVORITES_KEY = 'shinzi_music_favorites';

class ShinziMusicService {
  private player: any = null;
  private isReady = false;
  private currentTrack: MusicTrack | null = null;
  private isPlaying = false;
  private currentTime = 0;
  private duration = 0;
  private queue: MusicTrack[] = [];
  private currentIndex = -1;
  private isShuffle = false;
  private isRepeat = false;
  private isExpanded = false;
  private progressInterval: any = null;
  private listeners: Set<MusicPlayerListener> = new Set();
  private pendingTrack: MusicTrack | null = null;
  private favorites: MusicTrack[] = [];
  private userPaused = false;
  private isSeeking = false;
  private seekGuardTimer: any = null;

  constructor() {
    if (typeof window !== 'undefined') {
      this.loadFavorites();
      if (this.isNativeAndroid()) {
        this.setupNativeListeners();
      } else {
        this.initYouTube();
        this.setupMediaSessionHandlers();
      }
    }
  }

  private getNativePlugin(): any {
    if (typeof window === 'undefined') return null;
    return (window as any).Capacitor?.Plugins?.ShinziNotification || null;
  }

  private isNativeAndroid(): boolean {
    const plugin = this.getNativePlugin();
    return Boolean(plugin && typeof plugin.musicPlayTrack === 'function');
  }

  private loadFavorites() {
    try {
      const raw = localStorage.getItem(FAVORITES_KEY);
      if (raw) {
        this.favorites = JSON.parse(raw);
      }
    } catch {}
  }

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
    this.emit();
    return !exists;
  }

  private setupNativeListeners() {
    window.addEventListener('shinzi:nativeMusicSync', (e: any) => {
      const detail = e?.detail || {};
      if (typeof detail.isPlaying === 'boolean') {
        this.isPlaying = detail.isPlaying;
      }
      if (typeof detail.currentTime === 'number' && !this.isSeeking) {
        this.currentTime = detail.currentTime;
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
      container.innerHTML = '<div id="shinzi-music-yt-iframe"></div>';
      document.body.appendChild(container);
    }

    try {
      this.player = new (window as any).YT.Player('shinzi-music-yt-iframe', {
        height: '135',
        width: '240',
        playerVars: {
          autoplay: 1,
          controls: 0,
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
              this.isPlaying = true;
              this.duration = this.player.getDuration() || this.currentTrack?.durationSeconds || 180;
              this.startProgress();
              this.updateMediaSession(true);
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
              this.stopProgress();
              this.updateMediaSession(false);
              this.emit();
            } else if (event.data === YT.PlayerState.ENDED) {
              this.handleTrackEnded();
            }
          },
          onError: (e: any) => {
            console.warn('Shinzi Music player error:', e);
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
          const dur = this.player.getDuration() || this.duration;
          if (dur > 0) this.duration = dur;
          this.emit();

          if (Math.floor(cur) % 5 === 0 && 'mediaSession' in navigator) {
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
      currentTime: this.currentTime,
      duration: this.duration,
      isShuffle: this.isShuffle,
      isRepeat: this.isRepeat,
      queue: this.queue,
      currentIndex: this.currentIndex,
      isExpanded: this.isExpanded,
    };
  }

  public playTrack(track: MusicTrack, queue?: MusicTrack[]) {
    if (!track?.id) return;

    if (queue && queue.length > 0) {
      this.queue = queue;
      this.currentIndex = queue.findIndex((t) => t.id === track.id);
      if (this.currentIndex === -1) {
        this.queue.unshift(track);
        this.currentIndex = 0;
      }
    } else {
      if (this.queue.length === 0 || !this.queue.some((t) => t.id === track.id)) {
        this.queue = [track];
        this.currentIndex = 0;
      } else {
        this.currentIndex = this.queue.findIndex((t) => t.id === track.id);
      }
    }

    this.currentTrack = track;
    this.currentTime = 0;
    this.duration = track.durationSeconds || 180;
    this.userPaused = false;
    this.isSeeking = false;

    if (this.isNativeAndroid()) {
      this.isPlaying = true;
      this.emit();
      this.getNativePlugin()?.musicPlayTrack?.({
        videoId: track.id,
        title: track.title,
        artist: track.artist,
        artworkUrl: track.thumbnail || '',
        durationSec: Math.max(1, Math.round(this.duration)),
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
    if (this.queue.length === 0) return;

    let nextIndex = this.currentIndex + 1;
    if (this.isShuffle) {
      nextIndex = Math.floor(Math.random() * this.queue.length);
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
    if (this.queue.length === 0) return;

    if (this.currentTime > 3) {
      this.seekTo(0);
      return;
    }

    let prevIndex = this.currentIndex - 1;
    if (prevIndex < 0) {
      prevIndex = this.queue.length - 1;
    }

    this.currentIndex = prevIndex;
    const prevTrack = this.queue[prevIndex];
    if (prevTrack) {
      this.playTrack(prevTrack, this.queue);
    }
  }

  public seekTo(seconds: number) {
    const target = Math.max(0, Math.min(seconds, this.duration || seconds));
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
        if ('mediaSession' in navigator && 'setPositionState' in navigator.mediaSession) {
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
}

export const shinziMusicService = new ShinziMusicService();
