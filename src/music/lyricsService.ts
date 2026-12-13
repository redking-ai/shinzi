// Lyrics service powered by LRCLIB (free, open-source, synced LRC + instrumental detection)

export interface LyricLine {
  timeSec: number;
  text: string;
}

export interface LyricsResult {
  synced: LyricLine[];
  plain: string[];
  instrumental: boolean;
  found: boolean;
}

const lyricsCache = new Map<string, LyricsResult>();

function parseLrc(lrcText: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const rawLines = lrcText.split(/\r?\n/);
  const tagRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const raw of rawLines) {
    const text = raw.replace(tagRegex, '').trim();
    let match: RegExpExecArray | null;
    tagRegex.lastIndex = 0;
    while ((match = tagRegex.exec(raw)) !== null) {
      const mins = parseInt(match[1], 10);
      const secs = parseInt(match[2], 10);
      const msStr = match[3] || '0';
      const ms = parseInt(msStr.padEnd(3, '0').slice(0, 3), 10);
      const timeSec = mins * 60 + secs + ms / 1000;
      if (text) {
        lines.push({ timeSec, text });
      }
    }
  }

  lines.sort((a, b) => a.timeSec - b.timeSec);
  return lines;
}

function cleanTrackTitle(title: string): string {
  return title
    .replace(/\([^)]*(slowed|reverb|tiktok|loop|1 hour|official|video|audio|lyrics|bass boosted|remix|nightcore)[^)]*\)/gi, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function fetchLyrics(
  title: string,
  artist: string,
  durationSeconds?: number
): Promise<LyricsResult> {
  const durKey = durationSeconds ? `::${Math.round(durationSeconds)}` : '';
  const key = `${title}::${artist}${durKey}`.toLowerCase();
  if (lyricsCache.has(key)) {
    return lyricsCache.get(key)!;
  }

  const cleanedTitle = cleanTrackTitle(title);
  const emptyResult: LyricsResult = { synced: [], plain: [], instrumental: false, found: false };

  try {
    const searchUrl = `https://lrclib.net/api/search?track_name=${encodeURIComponent(
      cleanedTitle
    )}&artist_name=${encodeURIComponent(artist)}`;

    const res = await fetch(searchUrl, {
      headers: { 'User-Agent': 'ShinziMusic/1.0 (https://shinzi.online)' },
    });

    if (res.ok) {
      let list = await res.json();
      if (!Array.isArray(list) || list.length === 0) {
        // Retry with title-only query
        const fallbackRes = await fetch(
          `https://lrclib.net/api/search?q=${encodeURIComponent(cleanedTitle)}`,
          { headers: { 'User-Agent': 'ShinziMusic/1.0 (https://shinzi.online)' } }
        );
        if (fallbackRes.ok) {
          list = await fallbackRes.json();
        }
      }

      if (Array.isArray(list) && list.length > 0) {
        let best = list[0];
        if (durationSeconds && durationSeconds > 10) {
          // Match closest duration to avoid picking sped-up / nightcore / 2x-fast edits!
          const sorted = [...list].sort((a: any, b: any) => {
            const diffA = Math.abs((Number(a?.duration) || 0) - durationSeconds);
            const diffB = Math.abs((Number(b?.duration) || 0) - durationSeconds);
            const syncedPenaltyA = a?.syncedLyrics ? 0 : 15;
            const syncedPenaltyB = b?.syncedLyrics ? 0 : 15;
            return diffA + syncedPenaltyA - (diffB + syncedPenaltyB);
          });
          best = sorted[0];
        } else {
          best = list.find((item: any) => item.syncedLyrics) || list[0];
        }
        if (best?.instrumental) {
          const resObj: LyricsResult = { synced: [], plain: [], instrumental: true, found: true };
          lyricsCache.set(key, resObj);
          return resObj;
        }
        const synced = best?.syncedLyrics ? parseLrc(best.syncedLyrics) : [];
        const plain = best?.plainLyrics
          ? String(best.plainLyrics)
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean)
          : [];
        const resObj: LyricsResult = {
          synced,
          plain,
          instrumental: false,
          found: synced.length > 0 || plain.length > 0,
        };
        lyricsCache.set(key, resObj);
        return resObj;
      }
    }
  } catch (err) {
    console.warn('Lyrics fetch error:', err);
  }

  lyricsCache.set(key, emptyResult);
  return emptyResult;
}
