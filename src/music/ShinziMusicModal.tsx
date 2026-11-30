import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Search,
  Home,
  Heart,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  ChevronDown,
  Music,
  Flame,
  Radio,
  Headphones,
} from 'lucide-react';
import {
  shinziMusicService,
  MusicTrack,
  MusicPlayerState,
} from './shinziMusicService';
import { searchMusic } from '../noteMusicService';
import './ShinziMusicModal.css';

interface ShinziMusicModalProps {
  onClose: () => void;
}

type TabKey = 'home' | 'search' | 'favorites';

export default function ShinziMusicModal({ onClose }: ShinziMusicModalProps) {
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [playerState, setPlayerState] = useState<MusicPlayerState>(shinziMusicService.getState());

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MusicTrack[]>([]);
  const [searching, setSearching] = useState(false);

  // Home Shelves state
  const [trendingTracks, setTrendingTracks] = useState<MusicTrack[]>([]);
  const [phonkTracks, setPhonkTracks] = useState<MusicTrack[]>([]);
  const [lofiTracks, setLofiTracks] = useState<MusicTrack[]>([]);
  const [animeTracks, setAnimeTracks] = useState<MusicTrack[]>([]);
  const [loadingShelves, setLoadingShelves] = useState(false);

  // Inner player expanded state
  const [isInnerExpanded, setIsInnerExpanded] = useState(playerState.isExpanded);
  const progressBarRef = useRef<HTMLDivElement>(null);

  // Subscribe to service state
  useEffect(() => {
    const unsub = shinziMusicService.subscribe((state) => {
      setPlayerState(state);
      setIsInnerExpanded(state.isExpanded);
    });
    return () => unsub();
  }, []);

  // Load home shelves on mount
  useEffect(() => {
    let cancelled = false;

    async function loadShelves() {
      setLoadingShelves(true);
      try {
        const [trending, phonk, lofi, anime] = await Promise.allSettled([
          searchMusic('Popular trending hits 2024'),
          searchMusic('Phonk mix drift'),
          searchMusic('Lofi hip hop beats to relax/study to'),
          searchMusic('Anime opening top hits'),
        ]);

        if (cancelled) return;

        if (trending.status === 'fulfilled') {
          setTrendingTracks(trending.value);
        }
        if (phonk.status === 'fulfilled') {
          setPhonkTracks(phonk.value);
        }
        if (lofi.status === 'fulfilled') {
          setLofiTracks(lofi.value);
        }
        if (anime.status === 'fulfilled') {
          setAnimeTracks(anime.value);
        }
      } catch (err) {
        console.warn('Failed to load music shelves:', err);
      } finally {
        if (!cancelled) setLoadingShelves(false);
      }
    }

    void loadShelves();
    return () => {
      cancelled = true;
    };
  }, []);

  // Search debouncing
  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await searchMusic(searchQuery.trim());
        setSearchResults(res);
      } catch (err) {
        console.warn('Search failed:', err);
      } finally {
        setSearching(false);
      }
    }, 450);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  const handlePlayTrack = (track: MusicTrack, queue?: MusicTrack[]) => {
    shinziMusicService.playTrack(track, queue);
  };

  const handleTogglePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    shinziMusicService.togglePlay();
  };

  const handleNext = (e: React.MouseEvent) => {
    e.stopPropagation();
    shinziMusicService.playNext();
  };

  const handlePrev = (e: React.MouseEvent) => {
    e.stopPropagation();
    shinziMusicService.playPrevious();
  };

  const handleToggleFavorite = (track: MusicTrack, e: React.MouseEvent) => {
    e.stopPropagation();
    shinziMusicService.toggleFavorite(track);
  };

  const handleToggleShuffle = (e: React.MouseEvent) => {
    e.stopPropagation();
    shinziMusicService.toggleShuffle();
  };

  const handleToggleRepeat = (e: React.MouseEvent) => {
    e.stopPropagation();
    shinziMusicService.toggleRepeat();
  };

  const openInnerPlayer = () => {
    shinziMusicService.setExpanded(true);
    setIsInnerExpanded(true);
  };

  const closeInnerPlayer = () => {
    shinziMusicService.setExpanded(false);
    setIsInnerExpanded(false);
  };

  // Timeline Scrubber helpers
  const formatTime = (secs: number) => {
    const s = Math.max(0, Math.floor(secs));
    const mins = Math.floor(s / 60);
    const remaining = s % 60;
    return `${mins}:${remaining < 10 ? '0' : ''}${remaining}`;
  };

  const currentDuration = playerState.duration || playerState.currentTrack?.durationSeconds || 180;
  const currentElapsed = playerState.currentTime;
  const progressRatio = currentDuration > 0
    ? Math.min(1, Math.max(0, currentElapsed / currentDuration))
    : 0;

  const handleProgressBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!progressBarRef.current || !currentDuration) return;
    const rect = progressBarRef.current.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const ratio = Math.min(1, Math.max(0, clickX / rect.width));
    const targetSeconds = ratio * currentDuration;
    shinziMusicService.seekTo(targetSeconds);
  };

  const handleQuickCardClick = async (query: string) => {
    setActiveTab('search');
    setSearchQuery(query);
  };

  const favorites = shinziMusicService.getFavorites();

  return (
    <div className="sh-music-modal-backdrop" onClick={onClose}>
      <div className="sh-music-modal-container" onClick={(e) => e.stopPropagation()}>
        {/* Top Header */}
        <header className="sh-music-top-bar">
          <div className="sh-music-brand">
            <span className="sh-music-logo-icon">
              <Headphones size={20} />
            </span>
            <span className="sh-music-title">Shinzi Music</span>
          </div>

          <button
            type="button"
            className="sh-music-close-btn"
            onClick={onClose}
            aria-label="Close music"
          >
            <X size={20} />
          </button>
        </header>

        {/* Tab Navigation */}
        <nav className="sh-music-tabs" aria-label="Music Sections">
          <button
            type="button"
            className={`sh-music-tab-btn ${activeTab === 'home' ? 'active' : ''}`}
            onClick={() => setActiveTab('home')}
          >
            <Home size={16} />
            <span>Home</span>
          </button>

          <button
            type="button"
            className={`sh-music-tab-btn ${activeTab === 'search' ? 'active' : ''}`}
            onClick={() => setActiveTab('search')}
          >
            <Search size={16} />
            <span>Search</span>
          </button>

          <button
            type="button"
            className={`sh-music-tab-btn ${activeTab === 'favorites' ? 'active' : ''}`}
            onClick={() => setActiveTab('favorites')}
          >
            <Heart size={16} />
            <span>Favorites ({favorites.length})</span>
          </button>
        </nav>

        {/* Main Content Area */}
        <main className="sh-music-scroll-body">
          {/* 1. HOME TAB */}
          {activeTab === 'home' && (
            <div className="sh-music-home-content">
              {/* Quick Mix Cards */}
              <div className="sh-music-quick-grid">
                <div
                  className="sh-music-quick-card"
                  onClick={() => handleQuickCardClick('Phonk mix drift')}
                >
                  <div className="sh-music-quick-icon phonk">
                    <Flame size={24} color="#ff4e50" />
                  </div>
                  <div className="sh-music-quick-info">
                    <h4>Phonk Vibes</h4>
                    <p>Aggressive & Drift</p>
                  </div>
                </div>

                <div
                  className="sh-music-quick-card"
                  onClick={() => handleQuickCardClick('Lofi coding beats to focus')}
                >
                  <div className="sh-music-quick-icon lofi">
                    <Radio size={24} color="#6a11cb" />
                  </div>
                  <div className="sh-music-quick-info">
                    <h4>Lofi Coding</h4>
                    <p>Focus & Chill</p>
                  </div>
                </div>

                <div
                  className="sh-music-quick-card"
                  onClick={() => handleQuickCardClick('Anime opening top hits')}
                >
                  <div className="sh-music-quick-icon anime">
                    <Music size={24} color="#00c6ff" />
                  </div>
                  <div className="sh-music-quick-info">
                    <h4>Anime Openings</h4>
                    <p>J-Pop & Openings</p>
                  </div>
                </div>

                <div
                  className="sh-music-quick-card"
                  onClick={() => handleQuickCardClick('Top trending hits')}
                >
                  <div className="sh-music-quick-icon trending">
                    <Flame size={24} color="#f9d423" />
                  </div>
                  <div className="sh-music-quick-info">
                    <h4>Trending Hits</h4>
                    <p>Most Played</p>
                  </div>
                </div>
              </div>

              {/* Shelf: Trending Now */}
              <section className="sh-music-shelf">
                <div className="sh-shelf-header">
                  <h3>Trending Now</h3>
                  <span className="sh-shelf-tag">Hot</span>
                </div>
                <div className="sh-shelf-cards-row">
                  {trendingTracks.map((t) => (
                    <div
                      key={t.id}
                      className="sh-music-card"
                      onClick={() => handlePlayTrack(t, trendingTracks)}
                    >
                      <div className="sh-card-thumb-wrap">
                        <img src={t.thumbnail} alt={t.title} loading="lazy" />
                        <div className="sh-card-play-overlay">
                          <Play size={20} fill="#fff" />
                        </div>
                      </div>
                      <div className="sh-card-title">{t.title}</div>
                      <div className="sh-card-artist">{t.artist}</div>
                    </div>
                  ))}
                  {loadingShelves && trendingTracks.length === 0 && (
                    <div className="sh-music-loading-spinner" />
                  )}
                </div>
              </section>

              {/* Shelf: Phonk Vibes */}
              {phonkTracks.length > 0 && (
                <section className="sh-music-shelf">
                  <div className="sh-shelf-header">
                    <h3>Phonk & Drift</h3>
                  </div>
                  <div className="sh-shelf-cards-row">
                    {phonkTracks.map((t) => (
                      <div
                        key={t.id}
                        className="sh-music-card"
                        onClick={() => handlePlayTrack(t, phonkTracks)}
                      >
                        <div className="sh-card-thumb-wrap">
                          <img src={t.thumbnail} alt={t.title} loading="lazy" />
                          <div className="sh-card-play-overlay">
                            <Play size={20} fill="#fff" />
                          </div>
                        </div>
                        <div className="sh-card-title">{t.title}</div>
                        <div className="sh-card-artist">{t.artist}</div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Shelf: Lofi Beats */}
              {lofiTracks.length > 0 && (
                <section className="sh-music-shelf">
                  <div className="sh-shelf-header">
                    <h3>Chill & Lofi</h3>
                  </div>
                  <div className="sh-shelf-cards-row">
                    {lofiTracks.map((t) => (
                      <div
                        key={t.id}
                        className="sh-music-card"
                        onClick={() => handlePlayTrack(t, lofiTracks)}
                      >
                        <div className="sh-card-thumb-wrap">
                          <img src={t.thumbnail} alt={t.title} loading="lazy" />
                          <div className="sh-card-play-overlay">
                            <Play size={20} fill="#fff" />
                          </div>
                        </div>
                        <div className="sh-card-title">{t.title}</div>
                        <div className="sh-card-artist">{t.artist}</div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Shelf: Anime Openings */}
              {animeTracks.length > 0 && (
                <section className="sh-music-shelf">
                  <div className="sh-shelf-header">
                    <h3>Anime Anthems</h3>
                  </div>
                  <div className="sh-shelf-cards-row">
                    {animeTracks.map((t) => (
                      <div
                        key={t.id}
                        className="sh-music-card"
                        onClick={() => handlePlayTrack(t, animeTracks)}
                      >
                        <div className="sh-card-thumb-wrap">
                          <img src={t.thumbnail} alt={t.title} loading="lazy" />
                          <div className="sh-card-play-overlay">
                            <Play size={20} fill="#fff" />
                          </div>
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

              {searching && (
                <div className="sh-music-loading-state">
                  <div className="sh-music-loading-spinner" />
                  <span>Searching music...</span>
                </div>
              )}

              {!searching && searchResults.length > 0 && (
                <div className="sh-music-results-list">
                  {searchResults.map((t) => {
                    const isTrackPlaying =
                      playerState.isPlaying && playerState.currentTrack?.id === t.id;
                    const isFav = shinziMusicService.isFavorite(t.id);

                    return (
                      <div
                        key={t.id}
                        className={`sh-music-track-row ${isTrackPlaying ? 'playing' : ''}`}
                        onClick={() => handlePlayTrack(t, searchResults)}
                      >
                        <div className="sh-track-thumb-box">
                          <img src={t.thumbnail} alt={t.title} />
                          <div className="sh-track-play-badge">
                            {isTrackPlaying ? (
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
                          <span className="sh-track-title">{t.title}</span>
                          <span className="sh-track-artist">{t.artist}</span>
                        </div>

                        <div className="sh-track-actions">
                          <button
                            type="button"
                            className={`sh-track-heart-btn ${isFav ? 'liked' : ''}`}
                            onClick={(e) => handleToggleFavorite(t, e)}
                            title={isFav ? 'Remove favorite' : 'Add to favorites'}
                          >
                            <Heart size={18} fill={isFav ? '#ff4e50' : 'none'} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {!searching && !searchQuery.trim() && (
                <div className="sh-music-empty-state">
                  <Search size={40} opacity={0.3} />
                  <p>Type an artist, song name, or genre to search millions of tracks.</p>
                </div>
              )}
            </div>
          )}

          {/* 3. FAVORITES TAB */}
          {activeTab === 'favorites' && (
            <div className="sh-music-favorites-content">
              {favorites.length === 0 ? (
                <div className="sh-music-empty-state">
                  <Heart size={44} opacity={0.3} />
                  <h4>No favorites yet</h4>
                  <p>Tap the heart icon on any song to save it here for fast access!</p>
                </div>
              ) : (
                <div className="sh-music-results-list">
                  {favorites.map((t) => {
                    const isTrackPlaying =
                      playerState.isPlaying && playerState.currentTrack?.id === t.id;

                    return (
                      <div
                        key={t.id}
                        className={`sh-music-track-row ${isTrackPlaying ? 'playing' : ''}`}
                        onClick={() => handlePlayTrack(t, favorites)}
                      >
                        <div className="sh-track-thumb-box">
                          <img src={t.thumbnail} alt={t.title} />
                          <div className="sh-track-play-badge">
                            {isTrackPlaying ? (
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
                          <span className="sh-track-title">{t.title}</span>
                          <span className="sh-track-artist">{t.artist}</span>
                        </div>

                        <div className="sh-track-actions">
                          <button
                            type="button"
                            className="sh-track-heart-btn liked"
                            onClick={(e) => handleToggleFavorite(t, e)}
                            title="Remove from favorites"
                          >
                            <Heart size={18} fill="#ff4e50" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </main>

        {/* Persistent Bottom Player Console Bar */}
        {playerState.currentTrack && (
          <div className="sh-music-bottom-bar" onClick={openInnerPlayer}>
            {/* Top Micro Progress line */}
            <div className="sh-music-mini-progress">
              <div
                className="sh-music-mini-fill"
                style={{ width: `${progressRatio * 100}%` }}
              />
            </div>

            <div className="sh-mini-left">
              <div className="sh-mini-artwork">
                <img
                  src={playerState.currentTrack.thumbnail}
                  alt={playerState.currentTrack.title}
                />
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
                onClick={(e) => handleToggleFavorite(playerState.currentTrack!, e)}
                title="Like"
              >
                <Heart
                  size={18}
                  fill={
                    shinziMusicService.isFavorite(playerState.currentTrack.id)
                      ? '#ff4e50'
                      : 'none'
                  }
                />
              </button>

              <button
                type="button"
                className="sh-mini-btn play"
                onClick={handleTogglePlay}
                title={playerState.isPlaying ? 'Pause' : 'Play'}
              >
                {playerState.isPlaying ? (
                  <Pause size={18} fill="#fff" />
                ) : (
                  <Play size={18} fill="#fff" />
                )}
              </button>

              <button
                type="button"
                className="sh-mini-btn"
                onClick={handleNext}
                title="Next"
              >
                <SkipForward size={18} />
              </button>
            </div>
          </div>
        )}

        {/* Inner Fullscreen Player Screen (Copied from Shinzi-Music layout) */}
        <div className={`sh-inner-player-screen ${isInnerExpanded ? 'active' : ''}`}>
          <div className="sh-inner-header">
            <button
              type="button"
              className="sh-inner-collapse-btn"
              onClick={closeInnerPlayer}
              aria-label="Collapse player"
            >
              <ChevronDown size={28} />
            </button>

            <span className="sh-inner-header-title">PLAYING FROM SHINZI MUSIC</span>

            <div style={{ width: 28 }} />
          </div>

          {playerState.currentTrack && (
            <div className="sh-inner-content">
              {/* Large Artwork */}
              <div className="sh-inner-artwork-container">
                <img
                  src={playerState.currentTrack.thumbnail}
                  alt={playerState.currentTrack.title}
                />
              </div>

              {/* Title & Heart Row */}
              <div className="sh-inner-meta-row">
                <div className="sh-inner-text">
                  <h2 className="sh-inner-title">{playerState.currentTrack.title}</h2>
                  <p className="sh-inner-artist">{playerState.currentTrack.artist}</p>
                </div>

                <button
                  type="button"
                  className={`sh-inner-heart-btn ${
                    shinziMusicService.isFavorite(playerState.currentTrack.id) ? 'liked' : ''
                  }`}
                  onClick={(e) => handleToggleFavorite(playerState.currentTrack!, e)}
                  title="Favorite"
                >
                  <Heart
                    size={26}
                    fill={
                      shinziMusicService.isFavorite(playerState.currentTrack.id)
                        ? '#ff4e50'
                        : 'none'
                    }
                  />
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
                  <span>{formatTime(currentElapsed)}</span>
                  <span>{formatTime(currentDuration)}</span>
                </div>
              </div>

              {/* Controls Cluster */}
              <div className="sh-inner-controls">
                <button
                  type="button"
                  className={`sh-inner-ctrl-btn ${playerState.isShuffle ? 'active' : ''}`}
                  onClick={handleToggleShuffle}
                  title="Shuffle"
                >
                  <Shuffle size={20} />
                </button>

                <button
                  type="button"
                  className="sh-inner-ctrl-btn"
                  onClick={handlePrev}
                  title="Previous"
                >
                  <SkipBack size={28} />
                </button>

                <button
                  type="button"
                  className="sh-inner-play-btn"
                  onClick={handleTogglePlay}
                  title={playerState.isPlaying ? 'Pause' : 'Play'}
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
                  onClick={handleNext}
                  title="Next"
                >
                  <SkipForward size={28} />
                </button>

                <button
                  type="button"
                  className={`sh-inner-ctrl-btn ${playerState.isRepeat ? 'active' : ''}`}
                  onClick={handleToggleRepeat}
                  title="Repeat"
                >
                  <Repeat size={20} />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
