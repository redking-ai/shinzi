// Vercel Serverless API: Free Zero-Key Search Handler (Web, Images, Videos, Shorts, News, Suggest)
// Routed through /api/search -> /api/health to stay within Vercel Hobby 12-function limit.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function jsonResponse(data: any, status = 200, maxAge = 300): Response {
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

function decodeHtml(str: string): string {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => {
      try {
        return String.fromCharCode(Number(n));
      } catch {
        return '';
      }
    })
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getDomain(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function unwrapDdgUrl(raw: string): string {
  const clean = decodeHtml(raw);
  if (!clean) return '';
  try {
    if (clean.includes('uddg=')) {
      const full = clean.startsWith('//') ? `https:${clean}` : clean;
      const u = new URL(full);
      const target = u.searchParams.get('uddg');
      if (target) return decodeURIComponent(target);
    }
  } catch {}
  if (clean.startsWith('//')) return `https:${clean}`;
  return clean;
}

function getText(runsObj: any): string {
  if (!runsObj) return '';
  if (typeof runsObj === 'string') return runsObj;
  if (runsObj.simpleText) return runsObj.simpleText;
  if (Array.isArray(runsObj.runs)) return runsObj.runs.map((r: any) => r.text || '').join('');
  return '';
}

function bestThumb(thumbs: any[]): string {
  if (!Array.isArray(thumbs) || thumbs.length === 0) return '';
  const url = thumbs[thumbs.length - 1]?.url || thumbs[0]?.url || '';
  return url.startsWith('//') ? `https:${url}` : url;
}

function parseDurationSeconds(dur: string): number {
  const parts = String(dur || '').trim().split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

async function fetchSuggestions(query: string): Promise<string[]> {
  if (!query.trim()) return [];
  try {
    const res = await fetch(
      `https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(query)}`,
      { headers: { 'User-Agent': UA } }
    );
    if (res.ok) {
      const data: any = await res.json();
      if (Array.isArray(data?.[1])) {
        return data[1].filter((s: any) => typeof s === 'string').slice(0, 10);
      }
    }
  } catch {}
  try {
    const res = await fetch(
      `https://duckduckgo.com/ac/?q=${encodeURIComponent(query)}&type=list`,
      { headers: { 'User-Agent': UA } }
    );
    if (res.ok) {
      const data: any = await res.json();
      if (Array.isArray(data?.[1])) {
        return data[1].filter((s: any) => typeof s === 'string').slice(0, 10);
      }
    }
  } catch {}
  return [];
}

async function fetchWikiSummary(query: string) {
  try {
    const sRes = await fetch(
      `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=1&namespace=0&format=json`,
      { headers: { 'User-Agent': 'ShinziSearch/1.0' } }
    );
    if (!sRes.ok) return null;
    const sData: any = await sRes.json();
    const title = sData?.[1]?.[0];
    if (!title) return null;
    const r = await fetch(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
      { headers: { 'User-Agent': 'ShinziSearch/1.0' } }
    );
    if (!r.ok) return null;
    const sum: any = await r.json();
    if (!sum?.extract || sum.type === 'disambiguation') return null;
    return {
      title: sum.title || title,
      extract: String(sum.extract).slice(0, 320),
      url: sum.content_urls?.mobile?.page || sum.content_urls?.desktop?.page || '',
      thumbnail: sum.thumbnail?.source || '',
      source: 'Wikipedia',
    };
  } catch {
    return null;
  }
}

function unwrapBingUrl(raw: string): string {
  const unescaped = String(raw || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
  if (!unescaped) return '';
  try {
    if (unescaped.includes('/ck/a?') && unescaped.includes('u=a1')) {
      const uMatch = unescaped.match(/[?&]u=a1([^&]+)/);
      if (uMatch?.[1]) {
        let b64 = uMatch[1].replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        const decoded = Buffer.from(b64, 'base64').toString('utf8');
        if (decoded.startsWith('http')) return decoded;
      }
    }
  } catch {}
  return unescaped;
}

async function fetchWebResults(query: string) {
  const results: any[] = [];
  const seen = new Set<string>();

  const parseBingHtml = (html: string) => {
    const blocks = html.split('<li class="b_algo"').slice(1);
    for (const block of blocks) {
      if (results.length >= 32) break;
      const h2Match = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!h2Match) continue;
      const url = unwrapBingUrl(h2Match[1]);
      if (!url || !url.startsWith('http') || url.includes('bing.com/ck/')) continue;
      if (seen.has(url)) continue;
      const title = decodeHtml(h2Match[2]);
      const snipMatch =
        block.match(/<p[^>]*>([\s\S]*?)<\/p>/i) ||
        block.match(/<div[^>]*class="[^"]*b_caption[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
      const snippet = snipMatch ? decodeHtml(snipMatch[1]) : '';
      const domain = getDomain(url);
      if (!title || !domain) continue;
      seen.add(url);
      results.push({
        title,
        url,
        domain,
        snippet,
        favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`,
      });
    }
  };

  // Primary: Bing Web Search HTML with SafeSearch strict (returns clean organic b_algo results)
  try {
    const pages = await Promise.all(
      [1, 11].map((first) =>
        fetch(
          `https://www.bing.com/search?q=${encodeURIComponent(query)}&first=${first}&count=10&adlt=strict&setlang=en`,
          {
            headers: {
              'User-Agent': UA,
              Accept: 'text/html,application/xhtml+xml',
              'Accept-Language': 'en-US,en;q=0.9',
            },
          }
        )
          .then((r) => (r.ok ? r.text() : ''))
          .catch(() => '')
      )
    );
    for (const html of pages) {
      if (html) parseBingHtml(html);
    }
  } catch {}

  // Supplement with Wikipedia Search & Google News RSS so All tab always has 20+ clean, relevant web links
  if (results.length < 22) {
    const [wikiExtra, newsExtra] = await Promise.all([
      fetch(
        `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=6&format=json`,
        { headers: { 'User-Agent': 'ShinziSearch/1.0' } }
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetchNewsResults(query).catch(() => []),
    ]);

    const wikiHits = (wikiExtra as any)?.query?.search || [];
    for (const hit of wikiHits) {
      if (results.length >= 26) break;
      const title = decodeHtml(hit?.title || '');
      if (!title) continue;
      const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
      if (seen.has(url)) continue;
      seen.add(url);
      results.push({
        title: `${title} - Wikipedia`,
        url,
        domain: 'en.wikipedia.org',
        snippet: decodeHtml(hit?.snippet || ''),
        favicon: 'https://www.google.com/s2/favicons?domain=en.wikipedia.org&sz=64',
      });
    }

    for (const n of newsExtra.slice(0, 6)) {
      if (results.length >= 28) break;
      if (!n?.url || seen.has(n.url)) continue;
      seen.add(n.url);
      results.push({
        title: n.title,
        url: n.url,
        domain: n.source || getDomain(n.url) || 'News',
        snippet: n.published ? `Published ${n.published}` : '',
        favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(getDomain(n.url) || 'news.google.com')}&sz=64`,
      });
    }
  }

  // Fallback: DuckDuckGo HTML if Bing returned empty
  if (results.length === 0) {
    try {
      const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      if (res.ok) {
        const html = await res.text();
        const blocks = html.split(/<div[^>]*class="[^"]*result\b[^"]*"[^>]*>/i).slice(1);
        for (const block of blocks) {
          if (results.length >= 24) break;
          const linkMatch = block.match(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
          if (!linkMatch) continue;
          const url = unwrapDdgUrl(linkMatch[1]);
          if (!url || !url.startsWith('http') || seen.has(url)) continue;
          const title = decodeHtml(linkMatch[2]);
          const snipMatch = block.match(/<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i)
            || block.match(/<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
          const snippet = snipMatch ? decodeHtml(snipMatch[1]) : '';
          const domain = getDomain(url);
          if (!title || domain.includes('duckduckgo.com')) continue;
          seen.add(url);
          results.push({
            title,
            url,
            domain,
            snippet,
            favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`,
          });
        }
      }
    } catch {}
  }

  return results;
}

async function fetchImageResults(query: string) {
  const images: any[] = [];
  const seen = new Set<string>();

  const parseBingImages = (html: string) => {
    const attrRe = /m="(\{[^"]+\})"/g;
    let m: RegExpExecArray | null;
    while ((m = attrRe.exec(html)) && images.length < 64) {
      try {
        const jsonStr = m[1]
          .replace(/&quot;/g, '"')
          .replace(/&amp;/g, '&')
          .replace(/&#39;/g, "'");
        const obj = JSON.parse(jsonStr);
        const imageUrl = obj?.murl || '';
        const thumbUrl = obj?.turl || imageUrl;
        const pageUrl = obj?.purl || imageUrl;
        const title = decodeHtml(obj?.t || query);
        if (!thumbUrl || !imageUrl) continue;
        if (seen.has(imageUrl)) continue;
        seen.add(imageUrl);
        const domain = getDomain(pageUrl);
        images.push({
          id: `img_${images.length}_${Date.now()}`,
          title,
          imageUrl,
          thumbUrl,
          pageUrl,
          domain: domain || 'Web',
        });
      } catch {}
    }
  };

  // Primary: Bing Images async scrape — 2 pages in parallel for 50-64 real images
  try {
    const pages = await Promise.all(
      [0, 35].map((first) =>
        fetch(
          `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=${first}&count=35&mmasync=1`,
          {
            headers: {
              'User-Agent': UA,
              Accept: 'text/html',
              'Accept-Language': 'en-US,en;q=0.9',
            },
          }
        )
          .then((r) => (r.ok ? r.text() : ''))
          .catch(() => '')
      )
    );
    for (const html of pages) {
      if (html) parseBingImages(html);
    }
  } catch {}

  // Fallback: DuckDuckGo vqd image search
  if (images.length < 4) {
    try {
      const pageRes = await fetch(`https://duckduckgo.com/?q=${encodeURIComponent(query)}&iax=images&ia=images`, {
        headers: { 'User-Agent': UA },
      });
      if (pageRes.ok) {
        const html = await pageRes.text();
        const vqdMatch = html.match(/vqd=([\d-]+)/) || html.match(/vqd='([^']+)'/) || html.match(/vqd="([^"]+)"/);
        if (vqdMatch?.[1]) {
          const iRes = await fetch(
            `https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(query)}&vqd=${encodeURIComponent(vqdMatch[1])}&f=,,,,,&p=1`,
            { headers: { 'User-Agent': UA, Referer: 'https://duckduckgo.com/' } }
          );
          if (iRes.ok) {
            const data: any = await iRes.json();
            for (const item of data?.results || []) {
              if (images.length >= 28) break;
              if (!item?.thumbnail && !item?.image) continue;
              images.push({
                id: `ddg_${images.length}`,
                title: item.title || query,
                imageUrl: item.image || item.thumbnail,
                thumbUrl: item.thumbnail || item.image,
                pageUrl: item.url || item.image,
                domain: getDomain(item.url || '') || item.source || 'Web',
              });
            }
          }
        }
      }
    } catch {}
  }

  // Last fallback: Wikimedia Commons API
  if (images.length < 4) {
    try {
      const res = await fetch(
        `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrnamespace=6&gsrlimit=20&prop=imageinfo&iiprop=url|mime&iiurlwidth=500&format=json`,
        { headers: { 'User-Agent': 'ShinziSearch/1.0' } }
      );
      if (res.ok) {
        const data: any = await res.json();
        const pages = Object.values(data?.query?.pages || {}) as any[];
        for (const p of pages) {
          const info = p?.imageinfo?.[0];
          if (!info?.url || !String(info?.mime || '').startsWith('image/')) continue;
          images.push({
            id: `wiki_${p.pageid}`,
            title: String(p.title || '').replace(/^File:/, ''),
            imageUrl: info.url,
            thumbUrl: info.thumburl || info.url,
            pageUrl: info.descriptionurl || info.url,
            domain: 'commons.wikimedia.org',
          });
        }
      }
    } catch {}
  }

  return images;
}

async function fetchYouTubeVideos(query: string, shortsOnly = false) {
  const results: any[] = [];
  try {
    const searchQuery = shortsOnly ? `${query} #shorts` : query;
    const res = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': UA,
        Origin: 'https://www.youtube.com',
        Referer: 'https://www.youtube.com/',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20241126.01.00',
            hl: 'en',
            gl: 'IN',
          },
        },
        query: searchQuery,
      }),
    });
    if (!res.ok) return results;
    const data: any = await res.json();
    const sections =
      data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];

    const pushVideo = (v: any) => {
      const videoId = v?.videoId;
      if (!videoId) return;
      const title = getText(v.title);
      const duration = getText(v.lengthText);
      const durSec = parseDurationSeconds(duration);
      if (shortsOnly && durSec > 180) return;
      const channel = getText(v.ownerText || v.shortBylineText);
      const published = getText(v.publishedTimeText);
      const views = getText(v.shortViewCountText || v.viewCountText);
      const thumb = bestThumb(v.thumbnail?.thumbnails) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      if (!title) return;
      if (results.some((r) => r.videoId === videoId)) return;
      results.push({
        videoId,
        title,
        channel: channel || 'YouTube',
        duration: duration || (shortsOnly ? 'Short' : ''),
        published,
        views,
        thumb,
        url: shortsOnly
          ? `https://www.youtube.com/shorts/${videoId}`
          : `https://www.youtube.com/watch?v=${videoId}`,
        isShort: shortsOnly || (durSec > 0 && durSec <= 65),
      });
    };

    const walk = (node: any) => {
      if (!node || typeof node !== 'object' || results.length >= 24) return;
      if (node.videoRenderer) {
        pushVideo(node.videoRenderer);
      }
      if (node.reelItemRenderer) {
        const r = node.reelItemRenderer;
        const vid = r?.videoId;
        if (vid && !results.some((x) => x.videoId === vid)) {
          results.push({
            videoId: vid,
            title: getText(r.headline) || query,
            channel: 'YouTube Shorts',
            duration: 'Short',
            published: '',
            views: getText(r.viewCountText),
            thumb: bestThumb(r.thumbnail?.thumbnails) || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
            url: `https://www.youtube.com/shorts/${vid}`,
            isShort: true,
          });
        }
      }
      if (node.shortsLockupViewModel) {
        const s = node.shortsLockupViewModel;
        const vid =
          s?.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId ||
          String(s?.entityId || '').replace(/^shorts-shelf-item-/, '');
        if (vid && vid.length >= 6 && !results.some((x) => x.videoId === vid)) {
          const accessTitle = String(s?.accessibilityText || '').split(',')[0].trim();
          const title =
            s?.overlayMetadata?.primaryText?.content || accessTitle || query;
          const views = s?.overlayMetadata?.secondaryText?.content || '';
          const thumb =
            s?.thumbnail?.sources?.[0]?.url ||
            s?.onTap?.innertubeCommand?.reelWatchEndpoint?.thumbnail?.thumbnails?.[0]?.url ||
            `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
          results.push({
            videoId: vid,
            title,
            channel: 'YouTube Shorts',
            duration: 'Short',
            published: '',
            views,
            thumb: thumb.startsWith('//') ? `https:${thumb}` : thumb,
            url: `https://www.youtube.com/shorts/${vid}`,
            isShort: true,
          });
        }
      }
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
      } else {
        for (const k of Object.keys(node)) {
          if (k === 'thumbnail') continue;
          walk(node[k]);
        }
      }
    };

    walk(sections);
  } catch {}
  return results;
}

async function fetchNewsResults(query: string) {
  const articles: any[] = [];
  try {
    const res = await fetch(
      `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-IN&gl=IN&ceid=IN:en`,
      { headers: { 'User-Agent': UA } }
    );
    if (!res.ok) return articles;
    const xml = await res.text();
    const items = xml.split('<item>').slice(1);
    for (const raw of items) {
      if (articles.length >= 18) break;
      const titleMatch = raw.match(/<title>([\s\S]*?)<\/title>/);
      const linkMatch = raw.match(/<link>([\s\S]*?)<\/link>/);
      const dateMatch = raw.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
      const srcMatch = raw.match(/<source[^>]*>([\s\S]*?)<\/source>/);
      const title = decodeHtml(titleMatch?.[1]?.replace(/^<!\[CDATA\[|\]\]>$/g, '') || '');
      const url = decodeHtml(linkMatch?.[1] || '');
      const source = decodeHtml(srcMatch?.[1] || getDomain(url) || 'News');
      const pubRaw = decodeHtml(dateMatch?.[1] || '');
      let published = pubRaw;
      try {
        const d = new Date(pubRaw);
        if (!Number.isNaN(d.getTime())) {
          published = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
        }
      } catch {}
      if (!title || !url) continue;
      articles.push({ title, url, source, published });
    }
  } catch {}
  return articles;
}

async function generateAiAnswer(
  query: string,
  history: { role: 'user' | 'assistant'; content: string }[] = []
): Promise<{ answer: string; provider: string; sources: any[] }> {
  // Grab quick web context so Shinzi AI gives grounded, up-to-date answers with source chips
  const [web, wiki] = await Promise.all([
    fetchWebResults(query).catch(() => []),
    fetchWikiSummary(query).catch(() => null),
  ]);
  const topSources = web.slice(0, 5);
  const contextLines: string[] = [];
  if (wiki?.extract) {
    contextLines.push(`Wikipedia (${wiki.title}): ${wiki.extract}`);
  }
  for (const s of topSources) {
    contextLines.push(`- ${s.title} (${s.domain}): ${s.snippet}`);
  }

  const systemPrompt =
    'You are Shinzi AI, a helpful, crisp search assistant built into Shinzi Search (similar to Google AI Overview / AI Mode). ' +
    'Answer clearly using short paragraphs and clean bullet points with **bold** highlights for key terms. ' +
    'Be accurate and concise (usually 3-8 lines unless the user asks for depth). Never mention being Groq, OpenRouter, or Gemini unless asked. ' +
    (contextLines.length
      ? `\n\nLive web context for "${query}":\n${contextLines.join('\n')}`
      : '');

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-6).map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '').slice(0, 1000),
    })),
    { role: 'user', content: query },
  ];

  // 1. Groq (ultra fast, primary — try live model discovery + reliable defaults)
  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  const providerErrors: string[] = [];
  if (groqKey) {
    let groqModels = ['llama-3.3-70b-versatile', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant'];
    try {
      const mRes = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${groqKey}` },
      });
      if (mRes.ok) {
        const mData: any = await mRes.json();
        const available = (mData?.data || [])
          .map((m: any) => String(m?.id || ''))
          .filter((id: string) => id && !id.includes('whisper') && !id.includes('guard') && !id.includes('tts'));
        if (available.length > 0) {
          const preferred = available.filter((id: string) =>
            /llama-3\.3|gpt-oss|llama-4|qwen|gemma|llama-3\.1/i.test(id)
          );
          groqModels = Array.from(new Set([...preferred, ...available])).slice(0, 4);
        }
      } else {
        providerErrors.push(`groq_models:${mRes.status}`);
      }
    } catch {}
    for (const model of groqModels) {
      try {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${groqKey}`,
          },
          body: JSON.stringify({
            model,
            messages,
            temperature: 0.4,
            max_tokens: 700,
          }),
        });
        if (res.ok) {
          const data: any = await res.json();
          const text = data?.choices?.[0]?.message?.content?.trim();
          if (text) return { answer: text, provider: `groq:${model}`, sources: topSources };
        } else {
          providerErrors.push(`groq:${res.status}`);
        }
      } catch (e) {
        providerErrors.push(`groq_err`);
      }
    }
  }

  // 2. Google Gemini API (fallback #1 — live model list + current Flash models)
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (geminiKey) {
    let geminiModels = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest'];
    try {
      const mRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(geminiKey)}`
      );
      if (mRes.ok) {
        const mData: any = await mRes.json();
        const found = (mData?.models || [])
          .filter((m: any) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
          .map((m: any) => String(m?.name || '').replace(/^models\//, ''))
          .filter((n: string) => n && /flash/i.test(n) && !/image|tts|audio|exp/i.test(n));
        if (found.length > 0) geminiModels = found.slice(0, 3);
      } else {
        providerErrors.push(`gemini_models:${mRes.status}`);
      }
    } catch {}
    for (const model of geminiModels) {
      try {
        const contents = [
          ...history.slice(-6).map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: String(m.content || '').slice(0, 1000) }],
          })),
          { role: 'user', parts: [{ text: query }] },
        ];
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents,
              generationConfig: { temperature: 0.4, maxOutputTokens: 700 },
            }),
          }
        );
        if (res.ok) {
          const data: any = await res.json();
          const text = data?.candidates?.[0]?.content?.parts
            ?.map((p: any) => p?.text || '')
            .join('')
            .trim();
          if (text) return { answer: text, provider: `gemini:${model}`, sources: topSources };
        } else {
          providerErrors.push(`gemini:${res.status}`);
        }
      } catch {
        providerErrors.push('gemini_err');
      }
    }
  }

  // 3. OpenRouter :free models (fallback #2 — live 2026 free models + openrouter/free router)
  const orKey = (process.env.OPENROUTER_API_KEY || '').trim();
  if (orKey) {
    const orModels = [
      'openrouter/free',
      'google/gemma-4-31b-it:free',
      'google/gemma-4-26b-a4b-it:free',
      'nvidia/nemotron-3.5-lightning:free',
      'z-ai/glm-5.3:free',
    ];
    for (const model of orModels) {
      try {
        const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${orKey}`,
            'HTTP-Referer': 'https://www.shinzi.online',
            'X-Title': 'Shinzi Search',
          },
          body: JSON.stringify({
            model,
            messages,
            temperature: 0.4,
            max_tokens: 700,
          }),
        });
        if (res.ok) {
          const data: any = await res.json();
          const text = data?.choices?.[0]?.message?.content?.trim();
          if (text) return { answer: text, provider: `openrouter:${model}`, sources: topSources };
        } else {
          providerErrors.push(`or:${res.status}`);
        }
      } catch {
        providerErrors.push('or_err');
      }
    }
  }

  throw new Error(
    groqKey || geminiKey || orKey
      ? `Shinzi AI is busy right now (${providerErrors.slice(0, 4).join(', ')}). Please try again.`
      : 'No AI API key configured on server.'
  );
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        },
      });
    }

    const url = new URL(request.url);
    const mode = (url.searchParams.get('mode') || 'web').toLowerCase();
    let q = (url.searchParams.get('q') || '').trim();
    let history: { role: 'user' | 'assistant'; content: string }[] = [];

    if (request.method === 'POST') {
      try {
        const body: any = await request.json();
        if (!q && typeof body?.q === 'string') q = body.q.trim();
        if (Array.isArray(body?.history)) history = body.history;
      } catch {}
    }

    if (!q) {
      return jsonResponse({ ok: true, mode, q: '', results: [] }, 200, 60);
    }

    try {
      if (mode === 'ai') {
        const ai = await generateAiAnswer(q, history);
        return jsonResponse({ ok: true, mode: 'ai', q, ...ai }, 200, 0);
      }
      if (mode === 'suggest') {
        const suggestions = await fetchSuggestions(q);
        return jsonResponse({ ok: true, mode, q, suggestions }, 200, 300);
      }
      if (mode === 'images') {
        const images = await fetchImageResults(q);
        return jsonResponse({ ok: true, mode, q, images }, 200, 300);
      }
      if (mode === 'videos') {
        const videos = await fetchYouTubeVideos(q, false);
        return jsonResponse({ ok: true, mode, q, videos }, 200, 300);
      }
      if (mode === 'shorts') {
        const shorts = await fetchYouTubeVideos(q, true);
        return jsonResponse({ ok: true, mode, q, shorts }, 200, 300);
      }
      if (mode === 'news') {
        const news = await fetchNewsResults(q);
        return jsonResponse({ ok: true, mode, q, news }, 200, 180);
      }

      // Default 'web' (All tab): run Web (3 pages) + Wiki + Images + Videos + Related in parallel
      const [web, wiki, images, videos, related] = await Promise.all([
        fetchWebResults(q),
        fetchWikiSummary(q),
        fetchImageResults(q),
        fetchYouTubeVideos(q, false),
        fetchSuggestions(q),
      ]);

      return jsonResponse(
        {
          ok: true,
          mode: 'web',
          q,
          wiki,
          web,
          images: images.slice(0, 12),
          videos: videos.slice(0, 6),
          related: related.filter((s) => s.toLowerCase() !== q.toLowerCase()).slice(0, 8),
        },
        200,
        300
      );
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : 'Search failed' },
        500,
        0
      );
    }
  },
};
