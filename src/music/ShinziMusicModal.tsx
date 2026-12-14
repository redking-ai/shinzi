import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Search,
  Home,
  Library,
  Heart,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Music,
  Plus,
  Check,
  Clock,
  MoreVertical,
  Pencil,
  Trash2,
  ListPlus,
  Headphones,
  Tv,
  ArrowUpLeft,
  ListMusic,
} from 'lucide-react';
import {
  shinziMusicService,
  MusicTrack,
  MusicPlayerState,
} from './shinziMusicService';
import {
  searchMusic,
  searchMusicVideos,
  searchMusicPlaylists,
  fetchMusicPlaylist,
  fetchArtistProfile,
  fetchArtistAllSongs,
  fetchArtistAllAlbums,
  fetchMusicFeed,
  findMatchingVideoId,
  getMusicSearchHistory,
  saveMusicSearchQuery,
  removeMusicSearchQuery,
  MusicPlaylistResult,
  MusicArtistProfile,
  MusicArtistAlbum,
} from '../noteMusicService';
import { fetchLyrics, LyricsResult } from './lyricsService';
import './ShinziMusicModal.css';

interface ShinziMusicModalProps {
  onClose: () => void;
}

type TabKey = 'home' | 'search' | 'library';
type SearchSubTab = 'songs' | 'videos' | 'playlists';

type ViewState =
  | { type: 'tabs' }
  | { type: 'playlist'; source: 'favorites' | 'user' | 'external'; id?: string; external?: MusicPlaylistResult }
  | { type: 'artist'; name: string; artistId?: string }
  | { type: 'artist_songs'; name: string; artistId?: string }
  | { type: 'artist_albums'; name: string; artistId?: string }
  | { type: 'history' };

export default function ShinziMusicModal({ onClose }: ShinziMusicModalProps) {
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [view, setView] = useState<ViewState>({ type: 'tabs' });
  const [playerState, setPlayerState] = useState<MusicPlayerState>(shinziMusicService.getState());

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchSubTab, setSearchSubTab] = useState<SearchSubTab>('songs');
  const [searchSongs, setSearchSongs] = useState<MusicTrack[]>([]);
  const [searchVideos, setSearchVideos] = useState<MusicTrack[]>([]);
  const [searchPlaylists, setSearchPlaylists] = useState<MusicPlaylistResult[]>([]);
  const [searchHistory, setSearchHistory] = useState<string[]>(() => getMusicSearchHistory());
  const [searching, setSearching] = useState(false);

  // Home Feed state (Top 4 playlists + Followed artists feed)
  const [topPlaylists, setTopPlaylists] = useState<MusicPlaylistResult[]>([]);
  const [followedFeedTracks, setFollowedFeedTracks] = useState<MusicTrack[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(false);

  // Sub-page data
  const [loadedPlaylist, setLoadedPlaylist] = useState<MusicPlaylistResult | null>(null);
  const [loadingPlaylist, setLoadingPlaylist] = useState(false);
  const [loadedArtist, setLoadedArtist] = useState<MusicArtistProfile | null>(null);
  const [loadingArtist, setLoadingArtist] = useState(false);
  const [artistAllSongs, setArtistAllSongs] = useState<MusicTrack[]>([]);
  const [loadingArtistSongs, setLoadingArtistSongs] = useState(false);
  const [artistAllAlbums, setArtistAllAlbums] = useState<MusicArtistAlbum[]>([]);
  const [loadingArtistAlbums, setLoadingArtistAlbums] = useState(false);

  // Inner player, Save-to-Playlist sheet, Lyrics sheet, Queue drawer
  const [isInnerExpanded, setIsInnerExpanded] = useState(playerState.isExpanded);
  const [showSaveSheet, setShowSaveSheet] = useState(false);
  const [showLyricsSheet, setShowLyricsSheet] = useState(false);
  const [showQueueDrawer, setShowQueueDrawer] = useState(false);

  // Create / Edit Playlist center modal
  const [playlistModal, setPlaylistModal] = useState<{
    mode: 'create' | 'edit';
    playlistId?: string;
    initialName?: string;
    pendingTrack?: MusicTrack | null;
  } | null>(null);
  const [playlistNameInput, setPlaylistNameInput] = useState('');
  const [showPlaylistMenuId, setShowPlaylistMenuId] = useState<string | null>(null);

  // Lyrics state
  const [lyricsData, setLyricsData] = useState<LyricsResult | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const lyricsScrollRef = useRef<HTMLDivElement>(null);
  const userScrolledLyrics = useRef(false);
  const userScrollResetTimer = useRef<any>(null);
  const swipeStartY = useRef<number>(0);
  const didSwipeRef = useRef<boolean>(false);
  const [matchedVideoId, setMatchedVideoId] = useState<string | null>(null);
  const [checkingVideo, setCheckingVideo] = useState(false);
  const videoMatchCacheRef = useRef<Record<string, string | null>>({});
  const innerVideoHostRef = useRef<HTMLDivElement>(null);
  const modalMiniVideoRef = useRef<HTMLDivElement>(null);

  // Resolve matching music video when Video mode is enabled
  useEffect(() => {
    const track = playerState.currentTrack;
    if (!playerState.isVideoMode || !track) {
      setCheckingVideo(false);
      return;
    }
    if (track.isVideo) {
      setMatchedVideoId(track.id);
      setCheckingVideo(false);
      return;
    }
    if (track.id in videoMatchCacheRef.current) {
      const cached = videoMatchCacheRef.current[track.id];
      setMatchedVideoId(cached);
      setCheckingVideo(false);
      if (cached) shinziMusicService.setVideoMode(true, cached);
      return;
    }
    let cancelled = false;
    setCheckingVideo(true);
    setMatchedVideoId(null);
    findMatchingVideoId(track.title, track.artist)
      .then((vid) => {
        videoMatchCacheRef.current[track.id] = vid;
        if (!cancelled) {
          setMatchedVideoId(vid);
          if (vid) shinziMusicService.setVideoMode(true, vid);
        }
      })
      .finally(() => {
        if (!cancelled) setCheckingVideo(false);
      });
    return () => {
      cancelled = true;
    };
  }, [playerState.isVideoMode, playerState.currentTrack?.id]);

  // Dock the SINGLE YT.Player into either Fullscreen Video box or Modal Mini Bar
  useEffect(() => {
    const sheetOpen = showLyricsSheet || showSaveSheet || showQueueDrawer || Boolean(playlistModal);
    if (playerState.isVideoMode && matchedVideoId && !sheetOpen) {
      if (isInnerExpanded && innerVideoHostRef.current) {
        shinziMusicService.dockVideo(innerVideoHostRef.current);
      } else if (!isInnerExpanded && modalMiniVideoRef.current) {
        shinziMusicService.dockVideo(modalMiniVideoRef.current);
      } else {
        shinziMusicService.dockVideo(null);
      }
    } else {
      shinziMusicService.dockVideo(null);
    }
  }, [
    playerState.isVideoMode,
    matchedVideoId,
    isInnerExpanded,
    playerState.currentTrack?.id,
    showLyricsSheet,
    showSaveSheet,
    showQueueDrawer,
    playlistModal,
  ]);

  useEffect(() => {
    return () => {
      shinziMusicService.dockVideo(null);
    };
  }, []);

  // Swipe-to-queue tracking
  const swipeStartX = useRef<number>(0);
  const [swipingId, setSwipingId] = useState<string | null>(null);
  const [swipeOffset, setSwipeOffset] = useState<number>(0);
  const [queueToast, setQueueToast] = useState<string | null>(null);

  const progressBarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsub = shinziMusicService.subscribe((state) => {
      setPlayerState(state);
      setIsInnerExpanded(state.isExpanded);
    });
    return () => unsub();
  }, []);

  // Load Home Top 4 Playlists & Followed Artists feed
  useEffect(() => {
    let cancelled = false;
    async function loadHome() {
      setLoadingFeed(true);
      try {
        const feedPls = await fetchMusicFeed();
        if (!cancelled && feedPls.length > 0) {
          setTopPlaylists(feedPls.slice(0, 4));
        }
        const followed = shinziMusicService.getFollowedArtists();
        if (followed.length > 0) {
          const trackBatches = await Promise.allSettled(
            followed.slice(0, 4).map((a) => searchMusic(a.name))
          );
          if (!cancelled) {
            const combined: MusicTrack[] = [];
            trackBatches.forEach((b) => {
              if (b.status === 'fulfilled') combined.push(...b.value.slice(0, 5));
            });
            setFollowedFeedTracks(combined);
          }
        }
      } catch {}
      finally {
        if (!cancelled) setLoadingFeed(false);
      }
    }
    void loadHome();
    return () => {
      cancelled = true;
    };
  }, [playerState.queue.length]);

  // Search debounce
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchSongs([]);
      setSearchVideos([]);
      setSearchPlaylists([]);
      setSearching(false);
      return;
    }

    setSearching(true);
    const timer = setTimeout(async () => {
      saveMusicSearchQuery(q);
      setSearchHistory(getMusicSearchHistory());
      try {
        const [songsRes, vidsRes, plsRes] = await Promise.allSettled([
          searchMusic(q),
          searchMusicVideos(q),
          searchMusicPlaylists(q),
        ]);
        if (songsRes.status === 'fulfilled') setSearchSongs(songsRes.value);
        if (vidsRes.status === 'fulfilled') setSearchVideos(vidsRes.value);
        if (plsRes.status === 'fulfilled') setSearchPlaylists(plsRes.value);
      } finally {
        setSearching(false);
      }
    }, 450);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Load Lyrics when Lyrics sheet opens or track changes
  useEffect(() => {
    if (!showLyricsSheet || !playerState.currentTrack) return;
    let cancelled = false;
    setLoadingLyrics(true);
    fetchLyrics(
      playerState.currentTrack.title,
      playerState.currentTrack.artist,
      playerState.duration || playerState.currentTrack.durationSeconds
    )
      .then((res) => {
        if (!cancelled) setLyricsData(res);
      })
      .finally(() => {
        if (!cancelled) setLoadingLyrics(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showLyricsSheet, playerState.currentTrack?.id]);

  // Auto-scroll synced lyrics when user isn't manually scrolling
  useEffect(() => {
    if (!showLyricsSheet || !lyricsData?.synced?.length || userScrolledLyrics.current) return;
    const activeIdx = getActiveLyricIndex(lyricsData.synced, playerState.currentTime);
    if (activeIdx < 0 || !lyricsScrollRef.current) return;
    const activeEl = lyricsScrollRef.current.querySelector(`[data-lyric-idx="${activeIdx}"]`) as HTMLElement | null;
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [playerState.currentTime, showLyricsSheet, lyricsData]);

  const getActiveLyricIndex = (lines: Array<{ timeSec: number; text: string }>, cur: number) => {
    let idx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (cur >= lines[i].timeSec) idx = i;
      else break;
    }
    return idx;
  };

  const triggerQueueToast = (msg: string) => {
    setQueueToast(msg);
    setTimeout(() => setQueueToast(null), 1800);
  };

  const handlePlayTrack = (track: MusicTrack, queue?: MusicTrack[]) => {
    shinziMusicService.playTrack(track, queue);
  };

  const openExternalPlaylist = async (pl: MusicPlaylistResult) => {
    setView({ type: 'playlist', source: 'external', id: pl.id, external: pl });
    setLoadedPlaylist(pl);
    if (!pl.tracks || pl.tracks.length === 0) {
      setLoadingPlaylist(true);
      const full = await fetchMusicPlaylist(pl.id);
      if (full) setLoadedPlaylist(full);
      setLoadingPlaylist(false);
    }
  };

  const openArtistPage = async (name: string, artistId?: string) => {
    if (!name) return;
    shinziMusicService.setExpanded(false);
    setView({ type: 'artist', name, artistId });
    setLoadingArtist(true);
    setLoadedArtist(null);
    setArtistAllSongs([]);
    setArtistAllAlbums([]);
    const data = await fetchArtistProfile(name, artistId);
    setLoadedArtist(data);
    if (data?.allSongs && data.allSongs.length > 0) {
      setArtistAllSongs(data.allSongs);
    }
    setLoadingArtist(false);
  };

  const openArtistAllSongs = async () => {
    if (!loadedArtist) return;
    setView({ type: 'artist_songs', name: loadedArtist.name, artistId: loadedArtist.id });
    if (artistAllSongs.length > 0) return;
    setLoadingArtistSongs(true);
    const tracks = await fetchArtistAllSongs(
      loadedArtist.allSongsBrowseId,
      loadedArtist.allSongsParams,
      loadedArtist.name
    );
    setArtistAllSongs(tracks.length > 0 ? tracks : loadedArtist.topSongs);
    setLoadingArtistSongs(false);
  };

  const openArtistAllAlbums = async () => {
    if (!loadedArtist) return;
    setView({ type: 'artist_albums', name: loadedArtist.name, artistId: loadedArtist.id });
    if (artistAllAlbums.length > 0) return;
    if (loadedArtist.albumsBrowseId) {
      setLoadingArtistAlbums(true);
      const list = await fetchArtistAllAlbums(
        loadedArtist.albumsBrowseId,
        loadedArtist.albumsParams
      );
      setArtistAllAlbums(list.length > 0 ? list : loadedArtist.albums);
      setLoadingArtistAlbums(false);
    } else {
      setArtistAllAlbums(loadedArtist.albums);
    }
  };

  // Swipe-Right to Add to Queue (SoundCloud style)
  const onRowTouchStart = (id: string, e: React.TouchEvent) => {
    swipeStartX.current = e.touches[0].clientX;
    swipeStartY.current = e.touches[0].clientY;
    didSwipeRef.current = false;
    setSwipingId(id);
    setSwipeOffset(0);
  };

  const onRowTouchMove = (id: string, e: React.TouchEvent) => {
    if (swipingId !== id) return;
    const dx = e.touches[0].clientX - swipeStartX.current;
    const dy = Math.abs(e.touches[0].clientY - swipeStartY.current);
    if (dy > 24 && dx < 20) {
      setSwipingId(null);
      setSwipeOffset(0);
      return;
    }
    if (dx > 8) {
      didSwipeRef.current = true;
      setSwipeOffset(Math.min(dx, 92));
    }
  };

  const onRowTouchEnd = (track: MusicTrack) => {
    if (swipeOffset > 48) {
      shinziMusicService.addToQueue(track);
      triggerQueueToast(`Queued "${track.title}"`);
      setTimeout(() => {
        didSwipeRef.current = false;
      }, 150);
    } else {
      didSwipeRef.current = false;
    }
    setSwipingId(null);
    setSwipeOffset(0);
  };

  const handleCreateOrSavePlaylist = () => {
    if (!playlistModal) return;
    const clean = playlistNameInput.trim();
    if (!clean) return;
    if (playlistModal.mode === 'create') {
      shinziMusicService.createPlaylist(clean, playlistModal.pendingTrack);
      if (playlistModal.pendingTrack) {
        triggerQueueToast(`Added to "${clean}"`);
      }
    } else if (playlistModal.playlistId) {
      shinziMusicService.renamePlaylist(playlistModal.playlistId, clean);
    }
    setPlaylistModal(null);
    setPlaylistNameInput('');
  };

  const formatTime = (secs: number) => {
    if (!secs || secs < 0) return '0:00';
    const s = Math.floor(secs);
    const mins = Math.floor(s / 60);
    const rem = s % 60;
    return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
  };

  const currentDuration = playerState.duration || 0;
  const progressRatio = currentDuration > 0
    ? Math.min(1, Math.max(0, playerState.currentTime / currentDuration))
    : 0;

  const handleProgressBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!progressBarRef.current || !currentDuration) return;
    const rect = progressBarRef.current.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    shinziMusicService.seekTo(ratio * currentDuration);
  };

  const favorites = shinziMusicService.getFavorites();
  const userPlaylists = shinziMusicService.getUserPlaylists();
  const savedExternalPlaylists = shinziMusicService.getSavedExternalPlaylists();
  const playHistory = shinziMusicService.getPlayHistory();
  const upNextList = shinziMusicService.getCombinedUpNext();

  const renderPlaylistCollage = (tracks: MusicTrack[]) => {
    if (!tracks || tracks.length === 0) {
      return (
        <div className="sh-pl-empty-cover">
          <Music size={22} color="#ffffff" />
        </div>
      );
    }
    if (tracks.length < 4) {
      return <img src={tracks[0].thumbnail} alt="" className="sh-pl-single-cover" />;
    }
    return (
      <div className="sh-pl-collage-4">
        {tracks.slice(0, 4).map((t, i) => (
          <img key={`${t.id}_${i}`} src={t.thumbnail} alt="" />
        ))}
      </div>
    );
  };

  const renderTrackRow = (track: MusicTrack, queueList: MusicTrack[], indexNum?: number) => {
    const isPlayingThis = playerState.isPlaying && playerState.currentTrack?.id === track.id;
    const isFav = shinziMusicService.isFavorite(track.id);
    const isSwipingThis = swipingId === track.id;

    return (
      <div key={`${track.id}_${indexNum ?? ''}`} className="sh-track-swipe-wrap">
        <div
          className="sh-track-swipe-bg"
          style={{
            opacity: isSwipingThis && swipeOffset > 8 ? Math.min(1, swipeOffset / 50) : 0,
          }}
        >
          <ListPlus size={16} />
          <span>Queue</span>
        </div>
        <div
          className={`sh-music-track-row ${isPlayingThis ? 'playing' : ''}`}
          style={{
            transform: isSwipingThis && swipeOffset > 0 ? `translateX(${swipeOffset}px)` : 'translateX(0)',
            transition: isSwipingThis && swipeOffset > 0 ? 'none' : 'transform 0.22s ease, background-color 0.15s ease',
          }}
          onTouchStart={(e) => onRowTouchStart(track.id, e)}
          onTouchMove={(e) => onRowTouchMove(track.id, e)}
          onTouchEnd={() => onRowTouchEnd(track)}
          onClick={() => {
            if (didSwipeRef.current) return;
            handlePlayTrack(track, queueList);
          }}
        >
          {typeof indexNum === 'number' && (
            <span className="sh-track-rank-num">{indexNum}</span>
          )}
          <div className="sh-track-thumb-box">
            <img src={track.thumbnail} alt={track.title} loading="lazy" />
            <div className="sh-track-play-badge">
              {isPlayingThis ? (
                <div className="sh-music-bars">
                  <span className="sh-bar" />
                  <span className="sh-bar" />
                  <span className="sh-bar" />
                </div>
              ) : (
                <Play size={14} fill="#fff" />
              )}
            </div>
          </div>

          <div className="sh-track-meta">
            <span className="sh-track-title">{track.title}</span>
            <div className="sh-track-sub-row">
              <span className="sh-track-artist">{track.artist}</span>
              {track.isVideo && (
                <span className="sh-track-video-pill">
                  <Tv size={10} />
                  VIDEO
                </span>
              )}
            </div>
          </div>

        <div className="sh-track-actions">
          <button
            type="button"
            className="sh-track-queue-btn"
            title="Add to queue"
            onClick={(e) => {
              e.stopPropagation();
              shinziMusicService.addToQueue(track);
              triggerQueueToast(`Queued "${track.title}"`);
            }}
          >
            <ListPlus size={16} />
          </button>
          <button
            type="button"
            className={`sh-track-heart-btn ${isFav ? 'liked' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              shinziMusicService.toggleFavorite(track);
            }}
          >
            <Heart size={18} fill={isFav ? '#ffffff' : 'none'} />
          </button>
        </div>
        </div>
      </div>
    );
  };

  // --- Sub-views: Playlist Detail, Artist Page, History ---
  const renderSubView = () => {
    if (view.type === 'history') {
      return (
        <div className="sh-music-subpage">
          <div className="sh-subpage-header">
            <button type="button" className="sh-sub-back-btn" onClick={() => setView({ type: 'tabs' })}>
              <ChevronLeft size={24} />
            </button>
            <h3>History</h3>
          </div>
          {playHistory.length === 0 ? (
            <div className="sh-music-empty-state">
              <Clock size={40} opacity={0.35} />
              <p>Songs you listen to will appear here.</p>
            </div>
          ) : (
            <div className="sh-music-results-list">
              {playHistory.map((t) => renderTrackRow(t, playHistory))}
            </div>
          )}
        </div>
      );
    }

    if (view.type === 'artist') {
      const isFollowed = shinziMusicService.isArtistFollowed(view.name);
      return (
        <div className="sh-music-subpage">
          <div className="sh-subpage-header">
            <button type="button" className="sh-sub-back-btn" onClick={() => setView({ type: 'tabs' })}>
              <ChevronLeft size={24} />
            </button>
            <h3>{view.name}</h3>
          </div>

          {loadingArtist ? (
            <div className="sh-music-loading-state">
              <div className="sh-music-loading-spinner" />
              <span>Loading creator profile...</span>
            </div>
          ) : loadedArtist ? (
            <div className="sh-artist-body">
              <div className="sh-artist-hero">
                {loadedArtist.avatar && (
                  <img src={loadedArtist.avatar} alt={loadedArtist.name} className="sh-artist-avatar" />
                )}
                <h2 className="sh-artist-name">{loadedArtist.name}</h2>
                {loadedArtist.subscribers && (
                  <span className="sh-artist-subs">{loadedArtist.subscribers}</span>
                )}
                <div className="sh-artist-actions">
                  <button
                    type="button"
                    className={`sh-artist-follow-btn ${isFollowed ? 'following' : ''}`}
                    onClick={() =>
                      shinziMusicService.toggleFollowArtist({
                        id: loadedArtist.id || loadedArtist.name,
                        name: loadedArtist.name,
                        avatar: loadedArtist.avatar,
                      })
                    }
                  >
                    {isFollowed ? 'Following' : 'Follow'}
                  </button>
                  {loadedArtist.topSongs.length > 0 && (
                    <button
                      type="button"
                      className="sh-white-play-circle"
                      onClick={() => handlePlayTrack(loadedArtist.topSongs[0], loadedArtist.topSongs)}
                    >
                      <Play size={20} fill="#000000" style={{ marginLeft: 2 }} />
                    </button>
                  )}
                </div>
              </div>

              {loadedArtist.topSongs.length > 0 && (
                <div className="sh-artist-section">
                  <button
                    type="button"
                    className="sh-artist-section-header-btn"
                    onClick={() => void openArtistAllSongs()}
                  >
                    <h4>Top songs</h4>
                    <ChevronRight size={20} />
                  </button>
                  <div className="sh-music-results-list">
                    {loadedArtist.topSongs.slice(0, 10).map((t, idx) =>
                      renderTrackRow(t, loadedArtist.topSongs, idx + 1)
                    )}
                  </div>
                </div>
              )}

              {loadedArtist.albums.length > 0 && (
                <div className="sh-artist-section">
                  <button
                    type="button"
                    className="sh-artist-section-header-btn"
                    onClick={() => void openArtistAllAlbums()}
                  >
                    <h4>Albums & Singles</h4>
                    <ChevronRight size={20} />
                  </button>
                  <div className="sh-shelf-cards-row">
                    {loadedArtist.albums.map((alb) => (
                      <div
                        key={alb.id}
                        className="sh-music-card"
                        onClick={() =>
                          void openExternalPlaylist({
                            id: alb.id,
                            title: alb.title,
                            author: loadedArtist.name,
                            trackCount: 0,
                            thumbnail: alb.thumbnail,
                          })
                        }
                      >
                        <div className="sh-card-thumb-wrap">
                          <img src={alb.thumbnail} alt={alb.title} />
                        </div>
                        <div className="sh-card-title">{alb.title}</div>
                        <div className="sh-card-artist">{alb.year}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {loadedArtist.videos && loadedArtist.videos.length > 0 && (
                <div className="sh-artist-section">
                  <h4>Videos</h4>
                  <div className="sh-music-results-list">
                    {loadedArtist.videos.slice(0, 10).map((t) =>
                      renderTrackRow(t, loadedArtist.videos!)
                    )}
                  </div>
                </div>
              )}

              <div className="sh-artist-section">
                <button
                  type="button"
                  className="sh-artist-section-header-btn"
                  onClick={() => void openArtistAllSongs()}
                >
                  <h4>All songs</h4>
                  <ChevronRight size={20} />
                </button>
                <div className="sh-music-results-list">
                  {(artistAllSongs.length > 0 ? artistAllSongs : loadedArtist.topSongs)
                    .slice(0, 8)
                    .map((t) =>
                      renderTrackRow(
                        t,
                        artistAllSongs.length > 0 ? artistAllSongs : loadedArtist.topSongs
                      )
                    )}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      );
    }

    if (view.type === 'artist_songs') {
      return (
        <div className="sh-music-subpage">
          <div className="sh-subpage-header">
            <button
              type="button"
              className="sh-sub-back-btn"
              onClick={() =>
                setView({ type: 'artist', name: view.name, artistId: view.artistId })
              }
            >
              <ChevronLeft size={24} />
            </button>
            <h3>{view.name} • All Songs</h3>
          </div>
          {loadingArtistSongs ? (
            <div className="sh-music-loading-state">
              <div className="sh-music-loading-spinner" />
              <span>Loading all songs...</span>
            </div>
          ) : (
            <div className="sh-music-results-list" style={{ padding: '0 14px 100px' }}>
              {artistAllSongs.map((t, idx) => renderTrackRow(t, artistAllSongs, idx + 1))}
            </div>
          )}
        </div>
      );
    }

    if (view.type === 'artist_albums') {
      return (
        <div className="sh-music-subpage">
          <div className="sh-subpage-header">
            <button
              type="button"
              className="sh-sub-back-btn"
              onClick={() =>
                setView({ type: 'artist', name: view.name, artistId: view.artistId })
              }
            >
              <ChevronLeft size={24} />
            </button>
            <h3>{view.name} • Albums & Singles</h3>
          </div>
          {loadingArtistAlbums ? (
            <div className="sh-music-loading-state">
              <div className="sh-music-loading-spinner" />
              <span>Loading albums...</span>
            </div>
          ) : (
            <div className="sh-albums-grid">
              {artistAllAlbums.map((alb) => (
                <div
                  key={alb.id}
                  className="sh-album-grid-card"
                  onClick={() =>
                    void openExternalPlaylist({
                      id: alb.id,
                      title: alb.title,
                      author: view.name,
                      trackCount: 0,
                      thumbnail: alb.thumbnail,
                    })
                  }
                >
                  <div className="sh-card-thumb-wrap">
                    <img src={alb.thumbnail} alt={alb.title} />
                  </div>
                  <div className="sh-card-title">{alb.title}</div>
                  <div className="sh-card-artist">{alb.year}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    if (view.type === 'playlist') {
      const isFav = view.source === 'favorites';
      const userPl = view.source === 'user' ? userPlaylists.find((p) => p.id === view.id) : null;
      const extPl = view.source === 'external' ? loadedPlaylist || view.external : null;

      const title = isFav ? 'Favorite Music' : userPl ? userPl.name : extPl?.title || 'Playlist';
      const tracks: MusicTrack[] = isFav
        ? favorites
        : userPl
        ? userPl.tracks
        : extPl?.tracks || [];
      const creatorName = isFav ? 'Your Library' : userPl ? 'Created by you' : extPl?.author || '';
      const isExtSaved = extPl ? shinziMusicService.isExternalPlaylistSaved(extPl.id) : false;

      return (
        <div className="sh-music-subpage">
          <div className="sh-subpage-header">
            <button
              type="button"
              className="sh-sub-back-btn"
              onClick={() => {
                setShowPlaylistMenuId(null);
                setView({ type: 'tabs' });
              }}
            >
              <ChevronLeft size={24} />
            </button>
            <div style={{ flex: 1 }} />
            {userPl && (
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  className="sh-sub-back-btn"
                  onClick={() =>
                    setShowPlaylistMenuId((prev) => (prev === userPl.id ? null : userPl.id))
                  }
                >
                  <MoreVertical size={20} />
                </button>
                {showPlaylistMenuId === userPl.id && (
                  <div className="sh-pl-dropdown-menu">
                    <button
                      type="button"
                      onClick={() => {
                        setShowPlaylistMenuId(null);
                        setPlaylistNameInput(userPl.name);
                        setPlaylistModal({
                          mode: 'edit',
                          playlistId: userPl.id,
                          initialName: userPl.name,
                        });
                      }}
                    >
                      <Pencil size={15} />
                      <span>Edit playlist</span>
                    </button>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => {
                        setShowPlaylistMenuId(null);
                        shinziMusicService.deletePlaylist(userPl.id);
                        setView({ type: 'tabs' });
                      }}
                    >
                      <Trash2 size={15} />
                      <span>Delete playlist</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="sh-pl-hero">
            <div className="sh-pl-hero-cover">
              {isFav ? (
                <div className="sh-pl-fav-cover">
                  <Heart size={42} fill="#ffffff" color="#ffffff" />
                </div>
              ) : userPl ? (
                renderPlaylistCollage(userPl.tracks)
              ) : extPl?.thumbnail ? (
                <img src={extPl.thumbnail} alt={title} className="sh-pl-single-cover" />
              ) : (
                renderPlaylistCollage([])
              )}
            </div>

            <h2 className="sh-pl-hero-title">{title}</h2>
            {creatorName && <span className="sh-pl-hero-creator">{creatorName}</span>}
            <span className="sh-pl-hero-count">{tracks.length} songs</span>

            <div className="sh-pl-hero-controls">
              {view.source === 'external' && extPl && (
                <button
                  type="button"
                  className={`sh-ext-save-circle ${isExtSaved ? 'saved' : ''}`}
                  onClick={() => shinziMusicService.toggleSaveExternalPlaylist(extPl)}
                  title={isExtSaved ? 'Remove from library' : 'Add to library'}
                >
                  {isExtSaved ? <Check size={18} color="#000000" /> : <Plus size={18} color="#ffffff" />}
                </button>
              )}

              <button
                type="button"
                className={`sh-pl-shuffle-btn ${playerState.isShuffle ? 'active' : ''}`}
                onClick={() => shinziMusicService.toggleShuffle()}
                title="Toggle shuffle"
              >
                <Shuffle size={20} />
              </button>

              <button
                type="button"
                className="sh-white-play-circle"
                onClick={() => {
                  if (tracks.length > 0) {
                    const startTrack = playerState.isShuffle
                      ? tracks[Math.floor(Math.random() * tracks.length)]
                      : tracks[0];
                    handlePlayTrack(startTrack, tracks);
                  }
                }}
              >
                <Play size={22} fill="#000000" style={{ marginLeft: 2 }} />
              </button>
            </div>
          </div>

          {loadingPlaylist ? (
            <div className="sh-music-loading-state">
              <div className="sh-music-loading-spinner" />
              <span>Loading tracks...</span>
            </div>
          ) : (
            <div className="sh-music-results-list">
              {tracks.map((t) => renderTrackRow(t, tracks))}
            </div>
          )}
        </div>
      );
    }

    return null;
  };

  return (
    <div className="sh-music-modal-backdrop" onClick={onClose}>
      <div className="sh-music-modal-container" onClick={(e) => e.stopPropagation()}>
        {/* Top Header */}
        <header className="sh-music-top-bar">
          <div className="sh-music-brand">
            <span className="sh-music-logo-icon">
              <Headphones size={18} />
            </span>
            <span className="sh-music-title">Shinzi Music</span>
          </div>

          <button type="button" className="sh-music-close-btn" onClick={onClose} aria-label="Close music">
            <X size={20} />
          </button>
        </header>

        {/* Main Scroll Body */}
        <main className="sh-music-scroll-body">
          {view.type !== 'tabs' ? (
            renderSubView()
          ) : (
            <>
              {/* 1. HOME TAB */}
              {activeTab === 'home' && (
                <div className="sh-music-home-content">
                  {/* Top 4 Playlists Grid */}
                  <section className="sh-music-shelf">
                    <div className="sh-shelf-header">
                      <h3>Top Playlists</h3>
                    </div>
                    {loadingFeed && topPlaylists.length === 0 ? (
                      <div className="sh-music-loading-state">
                        <div className="sh-music-loading-spinner" />
                        <span>Loading your feed...</span>
                      </div>
                    ) : (
                      <div className="sh-music-quick-grid">
                        {topPlaylists.map((pl) => (
                          <div
                            key={pl.id}
                            className="sh-music-quick-card"
                            onClick={() => void openExternalPlaylist({
                          ...pl,
                          tracks: pl.tracks?.map((t) => ({ ...t, duration: t.duration || '' })),
                        })}
                          >
                            <img src={pl.thumbnail} alt={pl.title} className="sh-quick-pl-thumb" />
                            <div className="sh-music-quick-info">
                              <h4>{pl.title}</h4>
                              <p>{pl.author}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Followed Creators Feed */}
                  {followedFeedTracks.length > 0 && (
                    <section className="sh-music-shelf">
                      <div className="sh-shelf-header">
                        <h3>From Artists You Follow</h3>
                      </div>
                      <div className="sh-shelf-cards-row">
                        {followedFeedTracks.map((t) => (
                          <div
                            key={`fol_${t.id}`}
                            className="sh-music-card"
                            onClick={() => handlePlayTrack(t, followedFeedTracks)}
                          >
                            <div className="sh-card-thumb-wrap">
                              <img src={t.thumbnail} alt={t.title} loading="lazy" />
                            </div>
                            <div className="sh-card-title">{t.title}</div>
                            <div className="sh-card-artist">{t.artist}</div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Recently Played Shelf */}
                  {playHistory.length > 0 && (
                    <section className="sh-music-shelf">
                      <div className="sh-shelf-header">
                        <h3>Listen Again</h3>
                      </div>
                      <div className="sh-shelf-cards-row">
                        {playHistory.slice(0, 12).map((t) => (
                          <div
                            key={`hist_${t.id}`}
                            className="sh-music-card"
                            onClick={() => handlePlayTrack(t, playHistory)}
                          >
                            <div className="sh-card-thumb-wrap">
                              <img src={t.thumbnail} alt={t.title} loading="lazy" />
                            </div>
                            <div className="sh-card-title">{t.title}</div>
                            <div className="sh-card-artist">{t.artist}</div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              )}

              {/* 2. SEARCH TAB */}
              {activeTab === 'search' && (
                <div className="sh-music-search-content">
                  <div className="sh-music-search-box">
                    <Search size={18} className="sh-music-search-icon" />
                    <input
                      type="text"
                      placeholder="What do you want to listen to?"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      autoFocus
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className="sh-music-search-clear"
                        onClick={() => setSearchQuery('')}
                      >
                        <X size={16} />
                      </button>
                    )}
                  </div>

                  {/* 3 Tabs: Songs / Videos / Playlists when searching */}
                  {searchQuery.trim() ? (
                    <>
                      <div className="sh-search-subtabs">
                        <button
                          type="button"
                          className={`sh-search-subtab ${searchSubTab === 'songs' ? 'active' : ''}`}
                          onClick={() => setSearchSubTab('songs')}
                        >
                          Songs
                        </button>
                        <button
                          type="button"
                          className={`sh-search-subtab ${searchSubTab === 'videos' ? 'active' : ''}`}
                          onClick={() => setSearchSubTab('videos')}
                        >
                          Videos
                        </button>
                        <button
                          type="button"
                          className={`sh-search-subtab ${searchSubTab === 'playlists' ? 'active' : ''}`}
                          onClick={() => setSearchSubTab('playlists')}
                        >
                          Playlists
                        </button>
                      </div>

                      {searching ? (
                        <div className="sh-music-loading-state">
                          <div className="sh-music-loading-spinner" />
                          <span>Searching YouTube Music...</span>
                        </div>
                      ) : searchSubTab === 'songs' ? (
                        <div className="sh-music-results-list">
                          {searchSongs.map((t) => renderTrackRow(t, searchSongs))}
                        </div>
                      ) : searchSubTab === 'videos' ? (
                        <div className="sh-music-results-list">
                          {searchVideos.length === 0 ? (
                            <div className="sh-music-empty-state">
                              <Tv size={36} opacity={0.35} />
                              <p>No music videos found</p>
                            </div>
                          ) : (
                            searchVideos.map((t) => renderTrackRow(t, searchVideos))
                          )}
                        </div>
                      ) : (
                        <div className="sh-music-results-list">
                          {searchPlaylists.map((pl) => (
                            <div
                              key={pl.id}
                              className="sh-music-track-row"
                              onClick={() => void openExternalPlaylist({
                          ...pl,
                          tracks: pl.tracks?.map((t) => ({ ...t, duration: t.duration || '' })),
                        })}
                            >
                              <div className="sh-track-thumb-box">
                                <img src={pl.thumbnail} alt={pl.title} />
                              </div>
                              <div className="sh-track-meta">
                                <span className="sh-track-title">{pl.title}</span>
                                <span className="sh-track-artist">
                                  {pl.author}
                                  {pl.trackCount ? ` • ${pl.trackCount} songs` : ''}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    /* Recent Music Search History (IMG-20261211-WA0019) */
                    <div className="sh-music-history-list">
                      {searchHistory.length === 0 ? (
                        <div className="sh-music-empty-state">
                          <Search size={40} opacity={0.3} />
                          <p>Search songs, artists, or playlists on Shinzi Music.</p>
                        </div>
                      ) : (
                        searchHistory.map((q) => (
                          <div
                            key={q}
                            className="sh-search-history-row"
                            onClick={() => setSearchQuery(q)}
                          >
                            <Clock size={18} className="sh-hist-clock" />
                            <span className="sh-hist-text">{q}</span>
                            <button
                              type="button"
                              className="sh-hist-remove"
                              onClick={(e) => {
                                e.stopPropagation();
                                removeMusicSearchQuery(q);
                                setSearchHistory(getMusicSearchHistory());
                              }}
                              title="Remove"
                            >
                              <ArrowUpLeft size={18} />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 3. LIBRARY TAB (IMG-20261211-WA0023) */}
              {activeTab === 'library' && (
                <div className="sh-music-library-content">
                  <div className="sh-library-top-row">
                    <h2>Your Library</h2>
                    <div className="sh-library-top-actions">
                      <button
                        type="button"
                        className="sh-lib-icon-btn"
                        onClick={() => setView({ type: 'history' })}
                        title="Play History"
                      >
                        <Clock size={20} />
                      </button>
                      <button
                        type="button"
                        className="sh-lib-icon-btn"
                        onClick={() => {
                          setPlaylistNameInput('');
                          setPlaylistModal({ mode: 'create' });
                        }}
                        title="Create playlist"
                      >
                        <Plus size={22} />
                      </button>
                    </div>
                  </div>

                  <div className="sh-library-list">
                    {/* Default Favorite Music category (always present) */}
                    <div
                      className="sh-library-row"
                      onClick={() => setView({ type: 'playlist', source: 'favorites' })}
                    >
                      <div className="sh-lib-cover fav">
                        <Heart size={22} fill="#ffffff" color="#ffffff" />
                      </div>
                      <div className="sh-lib-info">
                        <span className="sh-lib-title">Favorite Music</span>
                        <span className="sh-lib-sub">Auto playlist • {favorites.length} songs</span>
                      </div>
                    </div>

                    {/* User-created playlists */}
                    {userPlaylists.map((pl) => (
                      <div
                        key={pl.id}
                        className="sh-library-row"
                        onClick={() => setView({ type: 'playlist', source: 'user', id: pl.id })}
                      >
                        <div className="sh-lib-cover">
                          {renderPlaylistCollage(pl.tracks)}
                        </div>
                        <div className="sh-lib-info">
                          <span className="sh-lib-title">{pl.name}</span>
                          <span className="sh-lib-sub">Playlist • {pl.tracks.length} songs</span>
                        </div>
                      </div>
                    ))}

                    {/* Saved External Playlists */}
                    {savedExternalPlaylists.map((pl) => (
                      <div
                        key={pl.id}
                        className="sh-library-row"
                        onClick={() => void openExternalPlaylist({
                          ...pl,
                          tracks: pl.tracks?.map((t) => ({ ...t, duration: t.duration || '' })),
                        })}
                      >
                        <div className="sh-lib-cover">
                          <img src={pl.thumbnail} alt={pl.title} className="sh-pl-single-cover" />
                        </div>
                        <div className="sh-lib-info">
                          <span className="sh-lib-title">{pl.title}</span>
                          <span className="sh-lib-sub">
                            {pl.author} • {pl.trackCount || pl.tracks?.length || 0} songs
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </main>

        {/* Queue Toast */}
        {queueToast && <div className="sh-music-toast">{queueToast}</div>}

        {/* Mini Player Bar (Pure Black & White, Heart + Play/Pause ONLY, NO Next button) */}
        {playerState.currentTrack && (
          <div
            className="sh-music-bottom-bar"
            onClick={() => shinziMusicService.setExpanded(true)}
          >
            <div className="sh-music-mini-progress">
              <div className="sh-music-mini-fill" style={{ width: `${progressRatio * 100}%` }} />
            </div>

            <div className="sh-mini-left">
              <div className="sh-mini-artwork">
                <img src={playerState.currentTrack.thumbnail} alt={playerState.currentTrack.title} />
                {playerState.isVideoMode && <div ref={modalMiniVideoRef} className="sh-video-dock-host" />}
              </div>
              <div className="sh-mini-info">
                <span className="sh-mini-title">{playerState.currentTrack.title}</span>
                <span className="sh-mini-artist">{playerState.currentTrack.artist}</span>
              </div>
            </div>

            <div className="sh-mini-actions">
              <button
                type="button"
                className={`sh-mini-btn heart ${
                  shinziMusicService.isFavorite(playerState.currentTrack.id) ? 'liked' : ''
                }`}
                onClick={(e) => {
                  e.stopPropagation();
                  shinziMusicService.toggleFavorite(playerState.currentTrack!);
                }}
              >
                <Heart
                  size={19}
                  fill={
                    shinziMusicService.isFavorite(playerState.currentTrack.id)
                      ? '#ffffff'
                      : 'none'
                  }
                />
              </button>

              <button
                type="button"
                className="sh-mini-btn play"
                onClick={(e) => {
                  e.stopPropagation();
                  shinziMusicService.togglePlay();
                }}
              >
                {playerState.isPlaying ? (
                  <Pause size={18} fill="#000000" color="#000000" />
                ) : (
                  <Play size={18} fill="#000000" color="#000000" style={{ marginLeft: 2 }} />
                )}
              </button>
            </div>
          </div>
        )}

        {/* Bottom Navigation Bar (Home, Search, Library ONLY - copied from Shinzi-Music) */}
        <nav className="sh-music-bottom-nav" aria-label="Music Navigation">
          <button
            type="button"
            className={`sh-music-bnav-btn ${activeTab === 'home' && view.type === 'tabs' ? 'active' : ''}`}
            onClick={() => {
              setView({ type: 'tabs' });
              setActiveTab('home');
            }}
          >
            <Home size={20} />
            <span>Home</span>
          </button>

          <button
            type="button"
            className={`sh-music-bnav-btn ${activeTab === 'search' && view.type === 'tabs' ? 'active' : ''}`}
            onClick={() => {
              setView({ type: 'tabs' });
              setActiveTab('search');
            }}
          >
            <Search size={20} />
            <span>Search</span>
          </button>

          <button
            type="button"
            className={`sh-music-bnav-btn ${activeTab === 'library' && view.type === 'tabs' ? 'active' : ''}`}
            onClick={() => {
              setView({ type: 'tabs' });
              setActiveTab('library');
            }}
          >
            <Library size={20} />
            <span>Library</span>
          </button>
        </nav>

        {/* FULLSCREEN INNER PLAYER */}
        <div className={`sh-inner-player-screen ${isInnerExpanded ? 'active' : ''}`}>
          <div className="sh-inner-header">
            <button
              type="button"
              className="sh-inner-collapse-btn"
              onClick={() => shinziMusicService.setExpanded(false)}
              aria-label="Collapse player"
            >
              <ChevronDown size={28} />
            </button>

            {/* Song / Video Toggle Pill (IMG-20261211-WA0022) */}
            <div className="sh-inner-mode-toggle">
              <button
                type="button"
                className={!playerState.isVideoMode ? 'active' : ''}
                onClick={() => shinziMusicService.setVideoMode(false)}
              >
                <Headphones size={15} />
              </button>
              <button
                type="button"
                className={playerState.isVideoMode ? 'active' : ''}
                onClick={() => shinziMusicService.setVideoMode(true)}
              >
                <Tv size={15} />
              </button>
            </div>

            <div style={{ width: 28 }} />
          </div>

          {playerState.currentTrack && (
            <div className="sh-inner-content">
              {/* Artwork or Live Video Player */}
              <div className="sh-inner-artwork-container">
                {playerState.isVideoMode ? (
                  checkingVideo ? (
                    <div className="sh-video-unavailable-box">
                      <div className="sh-music-loading-spinner" />
                      <span>Finding music video...</span>
                    </div>
                  ) : matchedVideoId ? (
                    <>
                      <img
                        src={playerState.currentTrack.thumbnail}
                        alt={playerState.currentTrack.title}
                      />
                      <div ref={innerVideoHostRef} className="sh-video-dock-host" />
                    </>
                  ) : (
                    <div className="sh-video-unavailable-box">
                      <Tv size={36} opacity={0.65} />
                      <span>Video unavailable</span>
                    </div>
                  )
                ) : (
                  <img
                    src={playerState.currentTrack.thumbnail}
                    alt={playerState.currentTrack.title}
                  />
                )}
              </div>

              {/* Sliding Marquee Title + Heart + Save to Playlist Icon */}
              <div className="sh-inner-meta-row">
                <div className="sh-inner-text">
                  <div className="sh-inner-title-marquee">
                    <span className="sh-inner-title-track">
                      {playerState.currentTrack.title}
                    </span>
                  </div>
                  <p
                    className="sh-inner-artist"
                    onClick={() =>
                      void openArtistPage(
                        playerState.currentTrack!.artist,
                        playerState.currentTrack!.artistId
                      )
                    }
                  >
                    {playerState.currentTrack.artist}
                  </p>
                </div>

                <div className="sh-inner-right-icons">
                  <button
                    type="button"
                    className={`sh-inner-heart-btn ${
                      shinziMusicService.isFavorite(playerState.currentTrack.id) ? 'liked' : ''
                    }`}
                    onClick={() => shinziMusicService.toggleFavorite(playerState.currentTrack!)}
                  >
                    <Heart
                      size={24}
                      fill={
                        shinziMusicService.isFavorite(playerState.currentTrack.id)
                          ? '#ffffff'
                          : 'none'
                      }
                    />
                  </button>

                  <button
                    type="button"
                    className="sh-inner-heart-btn"
                    onClick={() => setShowSaveSheet(true)}
                    title="Add to playlist"
                  >
                    <ListPlus size={24} />
                  </button>
                </div>
              </div>

              {/* Lyrics Pill (No Share button!) */}
              <div className="sh-inner-pills-row">
                <button
                  type="button"
                  className="sh-inner-lyrics-pill"
                  onClick={() => setShowLyricsSheet(true)}
                >
                  <Music size={14} />
                  <span>Lyrics</span>
                </button>
              </div>

              {/* Scrubber Timeline */}
              <div className="sh-inner-timeline">
                <div
                  ref={progressBarRef}
                  className="sh-inner-progress-track"
                  onClick={handleProgressBarClick}
                >
                  <div
                    className="sh-inner-progress-fill"
                    style={{ width: `${progressRatio * 100}%` }}
                  >
                    <div className="sh-inner-scrubber-thumb" />
                  </div>
                </div>

                <div className="sh-inner-time-labels">
                  <span>{formatTime(playerState.currentTime)}</span>
                  <span>{currentDuration > 0 ? formatTime(currentDuration) : '--:--'}</span>
                </div>
              </div>

              {/* Controls Cluster */}
              <div className="sh-inner-controls">
                <button
                  type="button"
                  className={`sh-inner-ctrl-btn ${playerState.isShuffle ? 'active' : ''}`}
                  onClick={() => shinziMusicService.toggleShuffle()}
                >
                  <Shuffle size={20} />
                </button>

                <button
                  type="button"
                  className="sh-inner-ctrl-btn"
                  onClick={() => shinziMusicService.playPrevious()}
                >
                  <SkipBack size={28} />
                </button>

                <button
                  type="button"
                  className={`sh-inner-play-btn ${playerState.isBuffering ? 'buffering' : ''}`}
                  onClick={() => shinziMusicService.togglePlay()}
                >
                  {playerState.isPlaying ? (
                    <Pause size={30} fill="#000" />
                  ) : (
                    <Play size={30} fill="#000" style={{ marginLeft: 3 }} />
                  )}
                </button>

                <button
                  type="button"
                  className="sh-inner-ctrl-btn"
                  onClick={() => shinziMusicService.playNext()}
                >
                  <SkipForward size={28} />
                </button>

                <button
                  type="button"
                  className={`sh-inner-ctrl-btn ${playerState.isRepeat ? 'active' : ''}`}
                  onClick={() => shinziMusicService.toggleRepeat()}
                >
                  <Repeat size={20} />
                </button>
              </div>

              {/* Bottom Up Next Queue Trigger */}
              <button
                type="button"
                className="sh-inner-upnext-trigger"
                onClick={() => setShowQueueDrawer(true)}
              >
                <ListMusic size={16} />
                <span>
                  Up Next{upNextList.length > 0 ? ` (${upNextList.length})` : ''}
                </span>
              </button>
            </div>
          )}

          {/* SAVED IN SHEET (IMG-20261211-WA0010) */}
          {showSaveSheet && playerState.currentTrack && (
            <div className="sh-music-sheet-backdrop" onClick={() => setShowSaveSheet(false)}>
              <div className="sh-music-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="sh-sheet-top">
                  <h4>Saved in</h4>
                  <button
                    type="button"
                    className="sh-sheet-new-pl-btn"
                    onClick={() => {
                      setShowSaveSheet(false);
                      setPlaylistNameInput('');
                      setPlaylistModal({
                        mode: 'create',
                        pendingTrack: playerState.currentTrack,
                      });
                    }}
                  >
                    New playlist
                  </button>
                </div>

                <div className="sh-sheet-list">
                  {/* Liked / Favorite Music */}
                  <div
                    className="sh-sheet-row"
                    onClick={() => shinziMusicService.toggleFavorite(playerState.currentTrack!)}
                  >
                    <div className="sh-sheet-thumb fav">
                      <Heart size={18} fill="#ffffff" color="#ffffff" />
                    </div>
                    <div className="sh-sheet-meta">
                      <span>Favorite Music</span>
                      <small>{favorites.length} songs</small>
                    </div>
                    <div
                      className={`sh-sheet-check ${
                        shinziMusicService.isFavorite(playerState.currentTrack.id) ? 'checked' : ''
                      }`}
                    >
                      {shinziMusicService.isFavorite(playerState.currentTrack.id) ? (
                        <Check size={16} color="#000000" />
                      ) : (
                        <Plus size={16} color="#ffffff" />
                      )}
                    </div>
                  </div>

                  {/* User Playlists */}
                  {userPlaylists.map((pl) => {
                    const saved = shinziMusicService.isTrackInPlaylist(
                      pl.id,
                      playerState.currentTrack!.id
                    );
                    return (
                      <div
                        key={pl.id}
                        className="sh-sheet-row"
                        onClick={() =>
                          shinziMusicService.toggleTrackInPlaylist(
                            pl.id,
                            playerState.currentTrack!
                          )
                        }
                      >
                        <div className="sh-sheet-thumb">{renderPlaylistCollage(pl.tracks)}</div>
                        <div className="sh-sheet-meta">
                          <span>{pl.name}</span>
                          <small>{pl.tracks.length} songs</small>
                        </div>
                        <div className={`sh-sheet-check ${saved ? 'checked' : ''}`}>
                          {saved ? (
                            <Check size={16} color="#000000" />
                          ) : (
                            <Plus size={16} color="#ffffff" />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* LYRICS SHEET (IMG-20261211-WA0011) */}
          {showLyricsSheet && playerState.currentTrack && (
            <div className="sh-lyrics-overlay">
              <div className="sh-lyrics-header">
                <h3>Lyrics</h3>
                <button
                  type="button"
                  className="sh-lyrics-close"
                  onClick={() => setShowLyricsSheet(false)}
                >
                  <X size={22} />
                </button>
              </div>

              <div
                ref={lyricsScrollRef}
                className="sh-lyrics-body"
                onScroll={() => {
                  userScrolledLyrics.current = true;
                  if (userScrollResetTimer.current) clearTimeout(userScrollResetTimer.current);
                  userScrollResetTimer.current = setTimeout(() => {
                    userScrolledLyrics.current = false;
                  }, 4000);
                }}
              >
                {loadingLyrics ? (
                  <div className="sh-music-loading-state">
                    <div className="sh-music-loading-spinner" />
                    <span>Loading lyrics...</span>
                  </div>
                ) : lyricsData?.instrumental || !lyricsData?.found ? (
                  <div className="sh-lyrics-empty">
                    <Music size={48} opacity={0.5} />
                    <p>
                      {lyricsData?.instrumental
                        ? 'Instrumental track'
                        : 'Lyrics not available for this track'}
                    </p>
                  </div>
                ) : lyricsData.synced.length > 0 ? (
                  lyricsData.synced.map((line, i) => {
                    const activeIdx = getActiveLyricIndex(
                      lyricsData.synced,
                      playerState.currentTime
                    );
                    const isActive = i === activeIdx;
                    const isPast = i < activeIdx;
                    return (
                      <p
                        key={i}
                        data-lyric-idx={i}
                        className={`sh-lyric-line ${isActive ? 'active' : isPast ? 'past' : 'upcoming'}`}
                        onClick={() => shinziMusicService.seekTo(line.timeSec)}
                      >
                        {line.text}
                      </p>
                    );
                  })
                ) : (
                  lyricsData.plain.map((line, i) => (
                    <p key={i} className="sh-lyric-line active">
                      {line}
                    </p>
                  ))
                )}
              </div>
            </div>
          )}

          {/* NEXT UP QUEUE DRAWER (VID-20261211-WA0006) */}
          {showQueueDrawer && (
            <div className="sh-music-sheet-backdrop" onClick={() => setShowQueueDrawer(false)}>
              <div className="sh-music-sheet tall" onClick={(e) => e.stopPropagation()}>
                <div className="sh-sheet-top">
                  <h4>Next up</h4>
                  <button
                    type="button"
                    className="sh-lyrics-close"
                    onClick={() => setShowQueueDrawer(false)}
                  >
                    <X size={20} />
                  </button>
                </div>

                <div className="sh-sheet-list">
                  {upNextList.length === 0 ? (
                    <div className="sh-music-empty-state" style={{ padding: '32px 12px' }}>
                      <p>Swipe right on any song to add it to your queue.</p>
                    </div>
                  ) : (
                    upNextList.map((item, idx) => (
                      <div
                        key={`${item.track.id}_${idx}`}
                        className="sh-music-track-row"
                        onClick={() => handlePlayTrack(item.track)}
                      >
                        <div className="sh-track-thumb-box">
                          <img src={item.track.thumbnail} alt="" />
                        </div>
                        <div className="sh-track-meta">
                          <span className="sh-track-title">{item.track.title}</span>
                          <span className="sh-track-artist">
                            {item.track.artist}
                            {item.source === 'queued' ? ' • Queued' : ''}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="sh-track-heart-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            shinziMusicService.removeFromUpNext(item.queueIdx, item.source);
                          }}
                          title="Remove from queue"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* CREATE / EDIT PLAYLIST CENTER MODAL */}
        {playlistModal && (
          <div className="sh-pl-modal-backdrop" onClick={() => setPlaylistModal(null)}>
            <div className="sh-pl-modal-box" onClick={(e) => e.stopPropagation()}>
              <h3>{playlistModal.mode === 'create' ? 'Create playlist' : 'Edit playlist'}</h3>
              <div className="sh-pl-modal-square">
                <Plus size={36} color="#ffffff" />
              </div>
              <input
                type="text"
                className="sh-pl-modal-input"
                placeholder="Playlist name..."
                value={playlistNameInput}
                onChange={(e) => setPlaylistNameInput(e.target.value)}
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateOrSavePlaylist();
                }}
              />
              <button
                type="button"
                className="sh-pl-modal-submit"
                onClick={handleCreateOrSavePlaylist}
              >
                {playlistModal.mode === 'create' ? 'Create' : 'Save'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
