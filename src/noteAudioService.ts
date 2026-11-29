// Note Audio Service for Instagram-style notes with 30s YouTube audio clips

export interface NoteSong {
  id: string; // YouTube videoId
  title: string;
  artist: string;
  thumbnail: string;
  startSeconds: number; // e.g. 0 to trackLength - 30
  duration: number; // 30
}

export interface UserNote {
  text: string;
  song?: NoteSong | null;
  createdAt: number;
  expiresAt: number; // 24 hours from creation
}

export interface NoteAudioState {
  activeNoteId: string | null;
  isPlaying: boolean;
  progressSec: number;
  durationSec: number;
}

type AudioListener = (state: NoteAudioState) => void;

class NoteAudioService {
  private player: any = null;
  private isReady = false;
  private activeNoteId: string | null = null;
  private isPlaying = false;
  private currentSong: NoteSong | null = null;
  private progressSec = 0;
  private endSeconds = 0;
  private stopTimer: any = null;
  private progressInterval: any = null;
  private listeners: Set<AudioListener> = new Set();
  private pendingPlay: { song: NoteSong; noteId: string } | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      this.initYouTube();
    }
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
    let container = document.getElementById('shinzi-note-player-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'shinzi-note-player-container';
      container.style.position = 'fixed';
      container.style.bottom = '-9999px';
      container.style.left = '-9999px';
      container.style.width = '1px';
      container.style.height = '1px';
      container.style.opacity = '0';
      container.style.pointerEvents = 'none';
      container.innerHTML = '<div id="shinzi-note-yt-iframe"></div>';
      document.body.appendChild(container);
    }

    try {
      this.player = new (window as any).YT.Player('shinzi-note-yt-iframe', {
        height: '1',
        width: '1',
        playerVars: {
          autoplay: 0,
          controls: 0,
          playsinline: 1,
          rel: 0,
        },
        events: {
          onReady: () => {
            this.isReady = true;
            this.player.setVolume(100);
            if (this.pendingPlay) {
              const { song, noteId } = this.pendingPlay;
              this.pendingPlay = null;
              this.playSnippet(song, noteId);
            }
          },
          onStateChange: (event: any) => {
            const YT = (window as any).YT;
            if (!YT) return;
            if (event.data === YT.PlayerState.PLAYING) {
              this.isPlaying = true;
              this.startProgressTracker();
              this.emit();
            } else if (
              event.data === YT.PlayerState.PAUSED ||
              event.data === YT.PlayerState.ENDED ||
              event.data === YT.PlayerState.CUED
            ) {
              this.isPlaying = false;
              this.stopProgressTracker();
              this.emit();
            }
          },
          onError: (e: any) => {
            console.warn('Note audio playback error:', e);
            this.stopSnippet();
          },
        },
      });
    } catch (err) {
      console.warn('Failed to initialize YouTube player for notes:', err);
    }
  }

  public subscribe(listener: AudioListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private emit() {
    const state = this.getState();
    this.listeners.forEach((fn) => fn(state));
  }

  public getState(): NoteAudioState {
    return {
      activeNoteId: this.activeNoteId,
      isPlaying: this.isPlaying,
      progressSec: this.progressSec,
      durationSec: this.currentSong?.duration || 30,
    };
  }

  public playSnippet(song: NoteSong, noteId: string) {
    if (!song?.id) return;

    // Toggle if tapping the already playing note
    if (this.activeNoteId === noteId && this.isPlaying) {
      this.pauseSnippet();
      return;
    }

    if (!this.isReady || !this.player?.loadVideoById) {
      this.pendingPlay = { song, noteId };
      this.activeNoteId = noteId;
      this.isPlaying = true;
      this.emit();
      return;
    }

    this.activeNoteId = noteId;
    this.currentSong = song;
    const start = Math.max(0, Number(song.startSeconds) || 0);
    const duration = Math.max(1, Number(song.duration) || 30);
    this.endSeconds = start + duration;
    this.progressSec = 0;

    this.clearTimers();

    try {
      this.player.loadVideoById({
        videoId: song.id,
        startSeconds: start,
        endSeconds: this.endSeconds,
      });
      this.player.playVideo();
      this.isPlaying = true;
      this.emit();

      // Ensure hard stop when 30 seconds elapse
      this.stopTimer = setTimeout(() => {
        this.stopSnippet();
      }, (duration + 0.5) * 1000);
    } catch (err) {
      console.error('Error in playSnippet:', err);
      this.stopSnippet();
    }
  }

  public pauseSnippet() {
    if (this.player?.pauseVideo) {
      try {
        this.player.pauseVideo();
      } catch {}
    }
    this.isPlaying = false;
    this.clearTimers();
    this.emit();
  }

  public stopSnippet() {
    if (this.player?.stopVideo) {
      try {
        this.player.stopVideo();
      } catch {}
    }
    this.isPlaying = false;
    this.activeNoteId = null;
    this.currentSong = null;
    this.progressSec = 0;
    this.clearTimers();
    this.emit();
  }

  private clearTimers() {
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    this.stopProgressTracker();
  }

  private startProgressTracker() {
    this.stopProgressTracker();
    const startTime = Date.now();
    this.progressInterval = setInterval(() => {
      if (!this.isPlaying) return;
      const elapsed = (Date.now() - startTime) / 1000;
      this.progressSec = Math.min(30, elapsed);
      this.emit();
    }, 250);
  }

  private stopProgressTracker() {
    if (this.progressInterval) {
      clearInterval(this.progressInterval);
      this.progressInterval = null;
    }
  }
}

export const noteAudioService = new NoteAudioService();
