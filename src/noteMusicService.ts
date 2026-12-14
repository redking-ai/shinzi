import { getAbsoluteApiUrl } from './apiUtils';

export interface MusicSearchResult {
  id: string; // YouTube video ID
  title: string;
  artist: string;
  artistId?: string;
  thumbnail: string;
  duration: string;
  durationSeconds?: number;
  isVideo?: boolean;
}

export interface MusicPlaylistResult {
  id: string;
  title: string;
  author: string;
  trackCount: number;
  thumbnail: string;
  tracks?: MusicSearchResult[];
}

export interface MusicArtistAlbum {
  id: string;
  title: string;
  year: string;
  thumbnail: string;
}

export interface MusicArtistProfile {
  id: string;
  name: string;
  avatar: string;
  subscribers?: string;
  topSongs: MusicSearchResult[];
  allSongs?: MusicSearchResult[];
  videos?: MusicSearchResult[];
  albums: MusicArtistAlbum[];
  allSongsBrowseId?: string;
  allSongsParams?: string;
  albumsBrowseId?: string;
  albumsParams?: string;
}

const RECENTS_KEY = 'shinzi_music_recents';
const SEARCH_HISTORY_KEY = 'shinzi_music_search_history';

export function getRecentSearches(): MusicSearchResult[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

export function saveRecentSearch(track: MusicSearchResult) {
  if (typeof window === 'undefined' || !track?.id) return;
  try {
    const recents = getRecentSearches().filter((t) => t.id !== track.id);
    recents.unshift(track);
    localStorage.setItem(RECENTS_KEY, JSON.stringify(recents.slice(0, 15)));
  } catch {}
}

export function getMusicSearchHistory(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

export function saveMusicSearchQuery(query: string) {
  const q = query.trim();
  if (typeof window === 'undefined' || !q) return;
  try {
    const list = getMusicSearchHistory().filter((item) => item.toLowerCase() !== q.toLowerCase());
    list.unshift(q);
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(list.slice(0, 20)));
  } catch {}
}

export function removeMusicSearchQuery(query: string) {
  if (typeof window === 'undefined') return;
  try {
    const list = getMusicSearchHistory().filter((item) => item !== query);
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(list));
  } catch {}
}

export async function searchMusic(query: string): Promise<MusicSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    return getRecentSearches();
  }

  // 1. Primary: YouTube Music Innertube API (/api/music) — pure music, 40-45 songs, real durations
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(
      getAbsoluteApiUrl(`/api/music?action=search&type=songs&q=${encodeURIComponent(trimmed)}`),
      { signal: controller.signal }
    );
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.results) && data.results.length > 0) {
        return data.results.map((item: any) => ({
          id: String(item.id || ''),
          title: cleanMusicTitle(String(item.title || 'Unknown Track')),
          artist: String(item.artist || 'Unknown Artist'),
          artistId: item.artistId ? String(item.artistId) : undefined,
          thumbnail: String(item.thumbnail || `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`),
          duration: String(item.duration || '0:00'),
          durationSeconds: item.durationSeconds ? Number(item.durationSeconds) : undefined,
        })).filter((t: MusicSearchResult) => Boolean(t.id));
      }
    }
  } catch (err) {
    console.warn('YTM /api/music search failed, trying fallback:', err);
  }

  // 2. Fallback: Render backend
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(
      `https://shinzi-music-backend-mqry.onrender.com/search?q=${encodeURIComponent(trimmed)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      const list = data.results || data.items || data;
      if (Array.isArray(list) && list.length > 0) {
        return list.map((item: any) => {
          let durationSeconds = 0;
          if (item.duration && typeof item.duration === 'string') {
            const parts = item.duration.split(':').map(Number);
            if (parts.length === 2) durationSeconds = parts[0] * 60 + parts[1];
            else if (parts.length === 3) durationSeconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
          } else if (item.durationSeconds) {
            durationSeconds = Number(item.durationSeconds);
          }
          return {
            id: String(item.id?.videoId || item.id || ''),
            title: cleanMusicTitle(String(item.title || item.snippet?.title || 'Unknown Track')),
            artist: String(item.artist || item.channel || item.snippet?.channelTitle || 'Unknown Artist'),
            thumbnail: String(
              item.thumbnail ||
              item.thumb ||
              item.snippet?.thumbnails?.high?.url ||
              item.snippet?.thumbnails?.default?.url ||
              `https://img.youtube.com/vi/${item.id?.videoId || item.id}/hqdefault.jpg`
            ),
            duration: String(item.duration || ''),
            durationSeconds: durationSeconds || undefined,
          };
        }).filter((t: MusicSearchResult) => Boolean(t.id));
      }
    }
  } catch (err) {
    console.warn('Render music search failed, trying fallback:', err);
  }

  // 3. Fallback: Vercel proxy
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(
      `https://shinzi-proxy.vercel.app/music/search?q=${encodeURIComponent(trimmed)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      const items = data.items || [];
      if (Array.isArray(items) && items.length > 0) {
        return items.map((item: any) => {
          const videoId = String(item.id?.videoId || item.id || '');
          return {
            id: videoId,
            title: cleanMusicTitle(String(item.snippet?.title || 'Unknown Track')),
            artist: String(item.snippet?.channelTitle || 'Artist'),
            thumbnail: String(
              item.snippet?.thumbnails?.high?.url ||
              `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`
            ),
            duration: '',
          };
        }).filter((t: MusicSearchResult) => Boolean(t.id));
      }
    }
  } catch (err) {
    console.warn('Vercel proxy music search failed:', err);
  }

  return [];
}

export async function searchMusicVideos(query: string): Promise<MusicSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  try {
    const res = await fetch(
      getAbsoluteApiUrl(`/api/music?action=search&type=videos&q=${encodeURIComponent(trimmed)}`)
    );
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.results)) return data.results;
    }
  } catch {}
  return [];
}

export async function searchMusicPlaylists(query: string): Promise<MusicPlaylistResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  try {
    const res = await fetch(
      getAbsoluteApiUrl(`/api/music?action=search&type=playlists&q=${encodeURIComponent(trimmed)}`)
    );
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.results)) return data.results;
    }
  } catch {}
  return [];
}

export async function fetchMusicPlaylist(id: string): Promise<MusicPlaylistResult | null> {
  try {
    const res = await fetch(
      getAbsoluteApiUrl(`/api/music?action=playlist&id=${encodeURIComponent(id)}`)
    );
    if (res.ok) {
      const data = await res.json();
      return data?.playlist || null;
    }
  } catch {}
  return null;
}

export async function fetchArtistProfile(artistName: string, artistId?: string): Promise<MusicArtistProfile | null> {
  try {
    const res = await fetch(
      getAbsoluteApiUrl(
        `/api/music?action=artist&name=${encodeURIComponent(artistName)}${
          artistId ? `&id=${encodeURIComponent(artistId)}` : ''
        }`
      )
    );
    if (res.ok) {
      const data = await res.json();
      return data?.artist || null;
    }
  } catch {}
  return null;
}

export async function fetchArtistAllSongs(
  browseId: string | undefined,
  params: string | undefined,
  artistName: string
): Promise<MusicSearchResult[]> {
  try {
    const qs = new URLSearchParams({ action: 'artist_songs', name: artistName });
    if (browseId) qs.set('browseId', browseId);
    if (params) qs.set('params', params);
    const res = await fetch(getAbsoluteApiUrl(`/api/music?${qs.toString()}`));
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.tracks)) return data.tracks;
    }
  } catch {}
  return [];
}

export async function fetchArtistAllAlbums(
  browseId: string | undefined,
  params: string | undefined
): Promise<MusicArtistAlbum[]> {
  if (!browseId) return [];
  try {
    const qs = new URLSearchParams({ action: 'artist_albums', browseId });
    if (params) qs.set('params', params);
    const res = await fetch(getAbsoluteApiUrl(`/api/music?${qs.toString()}`));
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.albums)) return data.albums;
    }
  } catch {}
  return [];
}

export async function findMatchingVideoId(title: string, artist: string): Promise<string | null> {
  if (!title) return null;
  try {
    const qs = new URLSearchParams({ action: 'video_match', title, artist });
    const res = await fetch(getAbsoluteApiUrl(`/api/music?${qs.toString()}`));
    if (res.ok) {
      const data = await res.json();
      return data?.videoId || null;
    }
  } catch {}
  return null;
}

export async function fetchMusicFeed(): Promise<MusicPlaylistResult[]> {
  try {
    const res = await fetch(getAbsoluteApiUrl(`/api/music?action=feed`));
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.playlists)) return data.playlists;
    }
  } catch {}
  return [];
}

function cleanMusicTitle(raw: string): string {
  return raw
    .replace(/\s*\[Official.*?\]/gi, '')
    .replace(/\s*\(Official.*?\)/gi, '')
    .replace(/\s*\[Lyrics.*?\]/gi, '')
    .replace(/\s*\(Lyrics.*?\)/gi, '')
    .replace(/\s*\[MV\]/gi, '')
    .replace(/\s*\(MV\)/gi, '')
    .trim();
}
