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

  // Songs search (~40-45 items via continuation)
  const songsParam = decodeURIComponent('EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D');
  const data = await ytmFetch('search', { query, params: songsParam });
  const shelves = findShelves(data);
  let allItems: any[] = [];
  let continuation = '';
  for (const s of shelves) {
    if (Array.isArray(s.contents)) allItems.push(...s.contents);
    const cont = s?.continuations?.[0]?.nextContinuationData?.continuation;
    if (cont && !continuation) continuation = cont;
  }

  let parsed = extractSongsFromItems(allItems);
  if (continuation && parsed.length < 40) {
    try {
      const nextData = await ytmFetch('search', { continuation });
      const contItems = nextData?.continuationContents?.musicShelfContinuation?.contents || [];
      const more = extractSongsFromItems(contItems);
      const seen = new Set(parsed.map((x: any) => x.id));
      for (const m of more) {
        if (!seen.has(m.id) && parsed.length < 45) {
          seen.add(m.id);
          parsed.push(m);
        }
      }
    } catch {}
  }

  return parsed.slice(0, 45);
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

async function searchJioSaavnBest(q: string) {
  if (!q) return null;
  try {
    const res = await fetch(
      `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&q=${encodeURIComponent(q)}`
    );
    if (!res.ok) return null;
    const json: any = await res.json();
    const results = Array.isArray(json?.results) ? json.results : [];
    return results.find((r: any) => r?.encrypted_media_url) || null;
  } catch {
    return null;
  }
}

async function handleDownloadAudio(title: string, artist: string): Promise<Response> {
  const cleanTitle = title
    .replace(/\([^)]*(slowed|reverb|tiktok|loop|1 hour|official|video|audio|lyrics|bass boosted)[^)]*\)/gi, '')
    .replace(/\[[^\]]*\]/g, '')
    .trim();

  // 1. Try JioSaavn with multiple queries (full title+artist -> raw title -> cleaned title)
  const queries = Array.from(
    new Set(
      [
        `${cleanTitle || title} ${artist}`.trim(),
        title.trim(),
        cleanTitle,
      ].filter(Boolean)
    )
  );

  let best: any = null;
  for (const q of queries) {
    best = await searchJioSaavnBest(q);
    if (best) break;
  }

  if (best?.encrypted_media_url) {
    const authRes = await fetch(
      `https://www.jiosaavn.com/api.php?__call=song.generateAuthToken&url=${encodeURIComponent(
        best.encrypted_media_url
      )}&bitrate=160&api_version=4&_format=json&ctx=web6dot0&_marker=0`
    );
    const authJson: any = await authRes.json();
    const rawAuthUrl = authJson?.auth_url;
    if (rawAuthUrl) {
      const cleanUrl = rawAuthUrl
        .split('?')[0]
        .replace('https://web.saavncdn.com/', 'https://aac.saavncdn.com/');

      const audioRes = await fetch(cleanUrl);
      if (audioRes.ok && audioRes.body) {
        const headers = new Headers({
          'Content-Type': audioRes.headers.get('content-type') || 'audio/mp4',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=86400',
        });
        const len = audioRes.headers.get('content-length');
        if (len) headers.set('Content-Length', len);
        return new Response(audioRes.body, { status: 200, headers });
      }
    }
  }

  // 2. Fallback: Audius (for indie / phonk / unofficial remixes not on JioSaavn)
  try {
    const audRes = await fetch(
      `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(
        cleanTitle || title
      )}&app_name=ShinziMusic`
    );
    if (audRes.ok) {
      const audJson: any = await audRes.json();
      const track = Array.isArray(audJson?.data) ? audJson.data[0] : null;
      if (track?.id) {
        const streamRes = await fetch(
          `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(
            track.id
          )}/stream?app_name=ShinziMusic`
        );
        if (streamRes.ok && streamRes.body) {
          const headers = new Headers({
            'Content-Type': streamRes.headers.get('content-type') || 'audio/mpeg',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, max-age=86400',
          });
          const len = streamRes.headers.get('content-length');
          if (len) headers.set('Content-Length', len);
          return new Response(streamRes.body, { status: 200, headers });
        }
      }
    }
  } catch {}

  return jsonResponse({ error: 'Offline download unavailable for this track' }, 404, 0);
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

      if (action === 'download_audio') {
        const title = (url.searchParams.get('title') || '').trim();
        const artist = (url.searchParams.get('artist') || '').trim();
        return handleDownloadAudio(title, artist);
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
