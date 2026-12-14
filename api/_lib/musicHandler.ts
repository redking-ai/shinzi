// Vercel Serverless API: YouTube Music Innertube Scraper (Zero API Key)
// Supports: Songs search (40-45 items), Playlists search, Playlist tracks, Artist profile (#1-#10 + Albums)

const YTM_CONTEXT = {
  client: {
    clientName: 'WEB_REMIX',
    clientVersion: '1.20241127.01.00',
    hl: 'en',
    gl: 'US',
  },
};

const YTM_HEADERS = {
  'Content-Type': 'application/json',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Origin: 'https://music.youtube.com',
  Referer: 'https://music.youtube.com/',
};

function jsonResponse(data: any, status = 200, maxAge = 600): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Cache-Control': `public, max-age=${maxAge}, s-maxage=${maxAge}`,
    },
  });
}

function getText(runsObj: any): string {
  if (!runsObj) return '';
  if (typeof runsObj === 'string') return runsObj;
  if (runsObj.simpleText) return runsObj.simpleText;
  if (Array.isArray(runsObj.runs)) {
    return runsObj.runs.map((r: any) => r.text || '').join('');
  }
  return '';
}

function parseDurationSeconds(durText: string): number {
  const clean = String(durText || '').trim();
  const match = clean.match(/\b(\d{1,2}:)?\d{1,2}:\d{2}\b/);
  if (!match) return 0;
  const parts = match[0].split(':').map(Number);
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function bestThumb(thumbnails: any[]): string {
  if (!Array.isArray(thumbnails) || thumbnails.length === 0) return '';
  const url = thumbnails[thumbnails.length - 1]?.url || thumbnails[0]?.url || '';
  return url.startsWith('//') ? `https:${url}` : url;
}

function extractSongsFromItems(items: any[], forceIsVideo = false): any[] {
  const results: any[] = [];
  for (const item of items) {
    const m = item?.musicResponsiveListItemRenderer;
    if (!m) continue;

    let videoId = m?.playlistItemData?.videoId || '';
    const playNav =
      m?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
        ?.playNavigationEndpoint;
    if (!videoId) {
      videoId = playNav?.watchEndpoint?.videoId || '';
    }
    const flex0 = m?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0];
    if (!videoId) {
      videoId = flex0?.navigationEndpoint?.watchEndpoint?.videoId || '';
    }
    if (!videoId) continue;

    const musicVideoType =
      playNav?.watchEndpoint?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig
        ?.musicVideoType ||
      flex0?.navigationEndpoint?.watchEndpoint?.watchEndpointMusicSupportedConfigs
        ?.watchEndpointMusicConfig?.musicVideoType ||
      '';
    const isVideo =
      forceIsVideo ||
      musicVideoType === 'MUSIC_VIDEO_TYPE_OMV' ||
      musicVideoType === 'MUSIC_VIDEO_TYPE_UGC';

    const title = getText(m?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
    const subRuns = m?.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];

    let artist = '';
    let artistId = '';
    let duration = '';
    let durationSeconds = 0;

    for (const r of subRuns) {
      const text = (r.text || '').trim();
      if (!text || text === '•' || text === '&' || text === ',') continue;
      const dur = parseDurationSeconds(text);
      if (dur > 0) {
        duration = text;
        durationSeconds = dur;
        continue;
      }
      const browseId = r?.navigationEndpoint?.browseEndpoint?.browseId || '';
      if (browseId.startsWith('UC') && !artist) {
        artist = text;
        artistId = browseId;
      } else if (!artist && !/^\d+[\d.,KMB]*\s*(plays|views)/i.test(text) && text !== 'Song' && text !== 'Video') {
        artist = text;
      }
    }

    if (!duration) {
      const fixedDur = getText(m?.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text);
      const parsed = parseDurationSeconds(fixedDur);
      if (parsed > 0) {
        duration = fixedDur.trim();
        durationSeconds = parsed;
      }
    }

    const thumb =
      bestThumb(m?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails) ||
      `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    results.push({
      id: videoId,
      title: title || 'Unknown Track',
      artist: artist || 'Unknown Artist',
      artistId: artistId || undefined,
      thumbnail: thumb,
      duration: duration || '0:00',
      durationSeconds: durationSeconds || undefined,
      isVideo,
    });
  }
  return results;
}

function extractPlaylistsFromItems(items: any[]): any[] {
  const results: any[] = [];
  for (const item of items) {
    const m = item?.musicResponsiveListItemRenderer;
    if (!m) continue;

    const browseId = m?.navigationEndpoint?.browseEndpoint?.browseId || '';
    if (!browseId) continue;

    const title = getText(m?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
    const subRuns = m?.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];

    let author = '';
    let trackCount = 0;
    for (const r of subRuns) {
      const text = (r.text || '').trim();
      if (!text || text === '•' || text === 'Playlist' || text === 'Album') continue;
      const countMatch = text.match(/(\d+)\s*(songs|tracks)/i);
      if (countMatch) {
        trackCount = Number(countMatch[1]);
      } else if (!author) {
        author = text;
      }
    }

    const thumb = bestThumb(m?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
    results.push({
      id: browseId,
      title: title || 'Playlist',
      author: author || 'YouTube Music',
      trackCount,
      thumbnail: thumb,
    });
  }
  return results;
}

async function ytmFetch(endpoint: string, body: any) {
  const res = await fetch(`https://music.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: 'POST',
    headers: YTM_HEADERS,
    body: JSON.stringify({ context: YTM_CONTEXT, ...body }),
  });
  if (!res.ok) throw new Error(`YTM HTTP ${res.status}`);
  return res.json();
}

function findShelves(node: any, out: any[] = []): any[] {
  if (!node || typeof node !== 'object') return out;
  if (node.musicShelfRenderer) out.push(node.musicShelfRenderer);
  if (node.musicPlaylistShelfRenderer) out.push(node.musicPlaylistShelfRenderer);
  if (node.musicCarouselShelfRenderer) out.push(node.musicCarouselShelfRenderer);
  if (Array.isArray(node)) {
    for (const item of node) findShelves(item, out);
  } else {
    for (const val of Object.values(node)) {
      if (val && typeof val === 'object') findShelves(val, out);
    }
  }
  return out;
}

async function handleSearch(query: string, type: string) {
  if (type === 'playlists') {
    const param = 'EgWKAQIoAWoKEAMQBBAJEAoQBQ%3D%3D';
    const data = await ytmFetch('search', { query, params: decodeURIComponent(param) });
    const shelves = findShelves(data);
    let allItems: any[] = [];
    let continuation = '';
    for (const s of shelves) {
      if (Array.isArray(s.contents)) allItems.push(...s.contents);
      const cont = s?.continuations?.[0]?.nextContinuationData?.continuation;
      if (cont && !continuation) continuation = cont;
    }
    let parsed = extractPlaylistsFromItems(allItems);
    if (continuation && parsed.length < 40) {
      try {
        const nextData = await ytmFetch('search', { continuation });
        const contItems = nextData?.continuationContents?.musicShelfContinuation?.contents || [];
        const more = extractPlaylistsFromItems(contItems);
        const seen = new Set(parsed.map((x: any) => x.id));
        for (const m of more) {
          if (!seen.has(m.id)) {
            seen.add(m.id);
            parsed.push(m);
          }
        }
      } catch {}
    }
    return parsed.slice(0, 45);
  }

  if (type === 'videos') {
    const videosParam = decodeURIComponent('EgWKAQIQAWoKEAMQBBAJEAoQBQ%3D%3D');
    const data = await ytmFetch('search', { query, params: videosParam });
    const shelves = findShelves(data);
    let allItems: any[] = [];
    let continuation = '';
    for (const s of shelves) {
      if (Array.isArray(s.contents)) allItems.push(...s.contents);
      const cont = s?.continuations?.[0]?.nextContinuationData?.continuation;
      if (cont && !continuation) continuation = cont;
    }
    let parsed = extractSongsFromItems(allItems, true);
    if (continuation && parsed.length < 40) {
      try {
        const nextData = await ytmFetch('search', { continuation });
        const contItems = nextData?.continuationContents?.musicShelfContinuation?.contents || [];
        const more = extractSongsFromItems(contItems, true);
        const seen = new Set(parsed.map((x: any) => x.id));
        for (const m of more) {
          if (!seen.has(m.id)) {
            seen.add(m.id);
            parsed.push(m);
          }
        }
      } catch {}
    }
    return parsed.slice(0, 45);
  }

  // Search BOTH Songs & Videos on YouTube Music so music videos appear too!
  const songsParam = decodeURIComponent('EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D');
  const videosParam = decodeURIComponent('EgWKAQIQAWoKEAMQBBAJEAoQBQ%3D%3D');

  const [songsRes, videosRes] = await Promise.allSettled([
    ytmFetch('search', { query, params: songsParam }),
    ytmFetch('search', { query, params: videosParam }),
  ]);

  let songsList: any[] = [];
  let continuation = '';
  if (songsRes.status === 'fulfilled') {
    const shelves = findShelves(songsRes.value);
    const items: any[] = [];
    for (const s of shelves) {
      if (Array.isArray(s.contents)) items.push(...s.contents);
      const cont = s?.continuations?.[0]?.nextContinuationData?.continuation;
      if (cont && !continuation) continuation = cont;
    }
    songsList = extractSongsFromItems(items, false);
  }

  let videosList: any[] = [];
  if (videosRes.status === 'fulfilled') {
    const shelves = findShelves(videosRes.value);
    const items: any[] = [];
    for (const s of shelves) {
      if (Array.isArray(s.contents)) items.push(...s.contents);
    }
    videosList = extractSongsFromItems(items, true);
  }

  const videoIds = new Set<string>(videosList.map((v: any) => v.id));

  // If a song ID also exists in YouTube Music Videos, ensure isVideo = true
  songsList = songsList.map((s: any) =>
    videoIds.has(s.id) ? { ...s, isVideo: true } : s
  );

  // Interleave top videos with songs so both music and music videos appear naturally
  const combined: any[] = [];
  const seen = new Set<string>();
  const maxLen = Math.max(songsList.length, videosList.length);
  for (let i = 0; i < maxLen && combined.length < 45; i++) {
    if (i < songsList.length && !seen.has(songsList[i].id)) {
      seen.add(songsList[i].id);
      combined.push(songsList[i]);
    }
    if (i < videosList.length && i < 15 && !seen.has(videosList[i].id)) {
      seen.add(videosList[i].id);
      combined.push(videosList[i]);
    }
  }

  // Fetch 1 continuation page of songs if still under 40 items
  if (continuation && combined.length < 40) {
    try {
      const nextData = await ytmFetch('search', { continuation });
      const contItems = nextData?.continuationContents?.musicShelfContinuation?.contents || [];
      const more = extractSongsFromItems(contItems, false).map((s: any) =>
        videoIds.has(s.id) ? { ...s, isVideo: true } : s
      );
      for (const m of more) {
        if (!seen.has(m.id) && combined.length < 45) {
          seen.add(m.id);
          combined.push(m);
        }
      }
    } catch {}
  }

  return combined.slice(0, 45);
}

async function handlePlaylistBrowse(browseId: string) {
  const id = browseId.startsWith('VL') || browseId.startsWith('MPRE') ? browseId : `VL${browseId}`;
  const data = await ytmFetch('browse', { browseId: id });
  const header =
    data?.header?.musicDetailHeaderRenderer ||
    data?.header?.musicResponsiveHeaderRenderer ||
    data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents?.[0]?.musicResponsiveHeaderRenderer;

  const title = getText(header?.title) || 'Playlist';
  const author =
    getText(header?.subtitle) ||
    getText(header?.straplineTextOne) ||
    'Creator';
  const thumbnail = bestThumb(
    header?.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails ||
      header?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails
  );

  const shelves = findShelves(data);
  const items: any[] = [];
  for (const s of shelves) {
    if (Array.isArray(s.contents)) items.push(...s.contents);
  }
  const tracks = extractSongsFromItems(items);
  return { id, title, author, thumbnail, tracks };
}

async function handleArtistBrowse(artistId: string, artistName: string) {
  let targetId = artistId;
  if (!targetId && artistName) {
    const sData = await ytmFetch('search', {
      query: artistName,
      params: decodeURIComponent('EgWKAQIgAWoKEAMQBBAJEAoQBQ%3D%3D'),
    });
    const shelves = findShelves(sData);
    for (const s of shelves) {
      for (const c of s.contents || []) {
        const bid = c?.musicResponsiveListItemRenderer?.navigationEndpoint?.browseEndpoint?.browseId;
        if (bid && bid.startsWith('UC')) {
          targetId = bid;
          break;
        }
      }
      if (targetId) break;
    }
  }

  if (!targetId) {
    // Fallback: search songs by third-party creator name (return full ~45 songs, not just 10!)
    const songs = await handleSearch(artistName, 'songs');
    return {
      id: '',
      name: artistName,
      avatar: songs[0]?.thumbnail || '',
      subscribers: '',
      topSongs: songs.slice(0, 10),
      allSongs: songs,
      videos: songs.filter((s: any) => s.isVideo),
      albums: [],
    };
  }

  const data = await ytmFetch('browse', { browseId: targetId });
  const header = data?.header?.musicImmersiveHeaderRenderer || data?.header?.musicVisualHeaderRenderer;
  const name = getText(header?.title) || artistName || 'Artist';
  const avatar = bestThumb(header?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
  const subscribers = getText(header?.subscriptionButton?.subscribeButtonRenderer?.subscriberCountText);

  const shelves = findShelves(data);
  let topSongs: any[] = [];
  let videos: any[] = [];
  const albums: any[] = [];
  let allSongsBrowseId = '';
  let allSongsParams = '';
  let albumsBrowseId = '';
  let albumsParams = '';

  for (const s of shelves) {
    const shelfTitle = getText(s?.title || s?.header?.musicCarouselShelfBasicHeaderRenderer?.title).toLowerCase();
    const moreEp =
      s?.bottomEndpoint?.browseEndpoint ||
      s?.header?.musicCarouselShelfBasicHeaderRenderer?.moreContentButton?.buttonRenderer
        ?.navigationEndpoint?.browseEndpoint;

    if (shelfTitle.includes('video')) {
      if (s.contents) {
        const extractedVids = extractSongsFromItems(s.contents, true);
        if (extractedVids.length > 0 && videos.length === 0) {
          videos = extractedVids;
        }
      }
    } else if (s.contents && (shelfTitle.includes('song') || topSongs.length === 0)) {
      const extracted = extractSongsFromItems(s.contents);
      if (extracted.length > 0 && topSongs.length === 0) {
        topSongs = extracted.slice(0, 10);
        if (moreEp?.browseId) {
          allSongsBrowseId = moreEp.browseId;
          allSongsParams = moreEp.params || '';
        }
      }
    }

    if (s.contents && (shelfTitle.includes('album') || shelfTitle.includes('single'))) {
      if (moreEp?.browseId && !albumsBrowseId) {
        albumsBrowseId = moreEp.browseId;
        albumsParams = moreEp.params || '';
      }
      for (const item of s.contents) {
        const twoRow = item?.musicTwoRowItemRenderer;
        if (!twoRow) continue;
        const bid = twoRow?.navigationEndpoint?.browseEndpoint?.browseId || '';
        if (!bid) continue;
        albums.push({
          id: bid,
          title: getText(twoRow?.title),
          year: getText(twoRow?.subtitle),
          thumbnail: bestThumb(twoRow?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails),
        });
      }
    }
  }

  let allSongs: any[] = [];
  if (topSongs.length === 0) {
    allSongs = await handleSearch(name, 'songs');
    topSongs = allSongs.slice(0, 10);
  }

  return {
    id: targetId,
    name,
    avatar,
    subscribers,
    topSongs,
    allSongs: allSongs.length > 0 ? allSongs : undefined,
    videos,
    albums,
    allSongsBrowseId: allSongsBrowseId || undefined,
    allSongsParams: allSongsParams || undefined,
    albumsBrowseId: albumsBrowseId || undefined,
    albumsParams: albumsParams || undefined,
  };
}

async function handleArtistSongsBrowse(browseId: string, params: string, artistName: string) {
  if (browseId) {
    const body: any = { browseId };
    if (params) body.params = params;
    const data = await ytmFetch('browse', body);
    const shelves = findShelves(data);
    const items: any[] = [];
    for (const s of shelves) {
      if (Array.isArray(s.contents)) items.push(...s.contents);
    }
    const tracks = extractSongsFromItems(items);
    if (tracks.length > 0) return tracks;
  }
  if (artistName) {
    return handleSearch(artistName, 'songs');
  }
  return [];
}

async function handleArtistAlbumsBrowse(browseId: string, params: string) {
  if (!browseId) return [];
  const body: any = { browseId };
  if (params) body.params = params;
  const data = await ytmFetch('browse', body);
  const albums: any[] = [];

  const collectTwoRow = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.musicTwoRowItemRenderer) {
      const twoRow = node.musicTwoRowItemRenderer;
      const bid = twoRow?.navigationEndpoint?.browseEndpoint?.browseId || '';
      if (bid) {
        albums.push({
          id: bid,
          title: getText(twoRow?.title),
          year: getText(twoRow?.subtitle),
          thumbnail: bestThumb(twoRow?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails),
        });
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) collectTwoRow(item);
    } else {
      for (const val of Object.values(node)) {
        if (val && typeof val === 'object') collectTwoRow(val);
      }
    }
  };
  collectTwoRow(data);
  return albums;
}

async function handleVideoMatch(title: string, artist: string): Promise<string | null> {
  const cleanTitle = title
    .replace(/\([^)]*(slowed|reverb|tiktok|loop|1 hour|official|video|audio|lyrics|bass boosted)[^)]*\)/gi, '')
    .replace(/\[[^\]]*\]/g, '')
    .trim();
  const query = `${cleanTitle || title} ${artist}`.trim();
  if (!query) return null;

  const videosParam = decodeURIComponent('EgWKAQIQAWoKEAMQBBAJEAoQBQ%3D%3D');
  const data = await ytmFetch('search', { query, params: videosParam });
  const shelves = findShelves(data);
  const items: any[] = [];
  for (const s of shelves) {
    if (Array.isArray(s.contents)) items.push(...s.contents);
  }
  const videos = extractSongsFromItems(items, true);
  if (videos.length === 0) return null;

  const titleTokens = (cleanTitle || title)
    .toLowerCase()
    .split(/[^a-z0-9\u00c0-\u024f]+/i)
    .filter((w) => w.length >= 2);

  if (titleTokens.length === 0) return videos[0].id;

  const matched = videos.find((v: any) => {
    const cand = `${v.title} ${v.artist}`.toLowerCase();
    const hits = titleTokens.filter((w) => cand.includes(w));
    return hits.length >= Math.min(2, titleTokens.length);
  });

  return matched ? matched.id : null;
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: YTM_HEADERS });
    }
    try {
      const url = new URL(request.url);
      const action = url.searchParams.get('action') || 'search';

      if (action === 'search') {
        const q = (url.searchParams.get('q') || '').trim();
        const type = url.searchParams.get('type') || 'songs';
        if (!q) return jsonResponse({ results: [] });
        const results = await handleSearch(q, type);
        return jsonResponse({ results }, 200, 900);
      }

      if (action === 'playlist') {
        const id = (url.searchParams.get('id') || '').trim();
        if (!id) return jsonResponse({ error: 'Missing playlist id' }, 400);
        const playlist = await handlePlaylistBrowse(id);
        return jsonResponse({ playlist }, 200, 900);
      }

      if (action === 'artist') {
        const id = (url.searchParams.get('id') || '').trim();
        const name = (url.searchParams.get('name') || '').trim();
        if (!id && !name) return jsonResponse({ error: 'Missing artist id or name' }, 400);
        const artist = await handleArtistBrowse(id, name);
        return jsonResponse({ artist }, 200, 900);
      }

      if (action === 'artist_songs') {
        const browseId = (url.searchParams.get('browseId') || '').trim();
        const params = (url.searchParams.get('params') || '').trim();
        const name = (url.searchParams.get('name') || '').trim();
        const tracks = await handleArtistSongsBrowse(browseId, params, name);
        return jsonResponse({ tracks }, 200, 900);
      }

      if (action === 'artist_albums') {
        const browseId = (url.searchParams.get('browseId') || '').trim();
        const params = (url.searchParams.get('params') || '').trim();
        const albums = await handleArtistAlbumsBrowse(browseId, params);
        return jsonResponse({ albums }, 200, 900);
      }

      if (action === 'video_match') {
        const title = (url.searchParams.get('title') || '').trim();
        const artist = (url.searchParams.get('artist') || '').trim();
        const videoId = await handleVideoMatch(title, artist);
        return jsonResponse({ videoId }, 200, 1800);
      }

      if (action === 'feed') {
        const queries = ['phonk top hits', 'chill lofi beats', 'trending viral hits', 'anime openings hits'];
        const results = await Promise.allSettled(queries.map((q) => handleSearch(q, 'playlists')));
        const playlists = results
          .filter((r): r is PromiseFulfilledResult<any[]> => r.status === 'fulfilled')
          .map((r) => r.value?.[0])
          .filter(Boolean);
        return jsonResponse({ playlists }, 200, 1800);
      }

      return jsonResponse({ error: 'Unknown action' }, 400);
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Music API error' }, 500, 0);
    }
  },
};
