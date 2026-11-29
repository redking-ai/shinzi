export interface MusicSearchResult {
  id: string; // YouTube video ID
  title: string;
  artist: string;
  thumbnail: string;
  duration: string;
  durationSeconds?: number;
}

const DEFAULT_POPULAR_TRACKS: MusicSearchResult[] = [
  {
    id: "gset79KMmt0",
    title: "Sia - Snowman",
    artist: "Sia",
    thumbnail: "https://i.ytimg.com/vi/gset79KMmt0/hqdefault.jpg",
    duration: "2:46",
    durationSeconds: 166,
  },
  {
    id: "UxxajLWwzqY",
    title: "SPECIALZ",
    artist: "King Gnu",
    thumbnail: "https://img.youtube.com/vi/UxxajLWwzqY/0.jpg",
    duration: "3:01",
    durationSeconds: 181,
  },
  {
    id: "7aMOurgDB-o",
    title: "Unravel",
    artist: "TK from Ling tosite sigure",
    thumbnail: "https://img.youtube.com/vi/7aMOurgDB-o/0.jpg",
    duration: "3:58",
    durationSeconds: 238,
  },
  {
    id: "60ItHLz5WEA",
    title: "Faded",
    artist: "Alan Walker",
    thumbnail: "https://img.youtube.com/vi/60ItHLz5WEA/0.jpg",
    duration: "3:32",
    durationSeconds: 212,
  },
  {
    id: "lz157kuOMC8",
    title: "Live Another Day",
    artist: "KORDHELL",
    thumbnail: "https://img.youtube.com/vi/lz157kuOMC8/0.jpg",
    duration: "2:14",
    durationSeconds: 134,
  },
  {
    id: "w-sQRS-Lc9k",
    title: "Murder In My Mind",
    artist: "KORDHELL",
    thumbnail: "https://img.youtube.com/vi/w-sQRS-Lc9k/0.jpg",
    duration: "2:25",
    durationSeconds: 145,
  },
  {
    id: "jfKfPfyJRdk",
    title: "lofi hip hop radio - beats to relax/study to",
    artist: "Lofi Girl",
    thumbnail: "https://img.youtube.com/vi/jfKfPfyJRdk/0.jpg",
    duration: "3:30",
    durationSeconds: 210,
  },
];

export async function searchMusic(query: string): Promise<MusicSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    return DEFAULT_POPULAR_TRACKS;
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

  // 3. Fallback to local default tracks filtered
  return DEFAULT_POPULAR_TRACKS.filter((t) =>
    t.title.toLowerCase().includes(trimmed.toLowerCase()) ||
    t.artist.toLowerCase().includes(trimmed.toLowerCase())
  );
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
