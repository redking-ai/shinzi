export interface MusicSearchResult {
  id: string; // YouTube video ID
  title: string;
  artist: string;
  thumbnail: string;
  duration: string;
  durationSeconds?: number;
}

const RECENTS_KEY = 'shinzi_music_recents';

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

export async function searchMusic(query: string): Promise<MusicSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    // Return recent searches when query is empty (no hardcoded tracks)
    return getRecentSearches();
  }

  // 1. Try Render backend first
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
          let durationSeconds = 180;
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
            duration: String(item.duration || '3:00'),
            durationSeconds,
          };
        }).filter(t => Boolean(t.id));
      }
    }
  } catch (err) {
    console.warn('Render music search failed, trying fallback:', err);
  }

  // 2. Try Vercel proxy fallback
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
            duration: '3:00',
            durationSeconds: 180,
          };
        }).filter(t => Boolean(t.id));
      }
    }
  } catch (err) {
    console.warn('Vercel proxy music search failed:', err);
  }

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
