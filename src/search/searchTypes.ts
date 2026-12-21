export type SearchResultTab = 'all' | 'images' | 'videos' | 'shorts' | 'news';
export type SearchViewMode = 'home' | 'results' | 'webpage' | 'tabs' | 'history' | 'bookmarks';
export type TabSwitcherSection = 'normal' | 'groups' | 'hide';

export interface SearchTab {
  id: string;
  title: string;
  mode: 'home' | 'results' | 'webpage';
  query?: string;
  resultTab?: SearchResultTab;
  url?: string;
  favicon?: string;
  isHide?: boolean;
  groupId?: string | null;
  updatedAt: number;
}

export interface SearchTabGroup {
  id: string;
  name: string;
  createdAt: number;
}

export interface SearchHistoryEntry {
  id: string;
  type: 'query' | 'site';
  title: string;
  query?: string;
  url?: string;
  domain?: string;
  favicon?: string;
  timestamp: number;
}

export interface SearchBookmark {
  id: string;
  title: string;
  url: string;
  domain?: string;
  favicon?: string;
  thumbUrl?: string;
  kind?: 'site' | 'image' | 'video';
  savedAt: number;
}

export interface WebResult {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  favicon?: string;
}

export interface WikiSummary {
  title: string;
  extract: string;
  url: string;
  thumbnail?: string;
  source: string;
}

export interface ImageResult {
  id: string;
  title: string;
  imageUrl: string;
  thumbUrl: string;
  pageUrl: string;
  domain: string;
}

export interface VideoResult {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  published: string;
  views: string;
  thumb: string;
  url: string;
  isShort?: boolean;
}

export interface NewsResult {
  title: string;
  url: string;
  source: string;
  published: string;
}

export interface WebApiPayload {
  ok: boolean;
  wiki?: WikiSummary | null;
  web?: WebResult[];
  images?: ImageResult[];
  videos?: VideoResult[];
  related?: string[];
}

export function looksLikeUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw || /\s/.test(raw)) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(raw)) {
    return `https://${raw}`;
  }
  return null;
}

export function getDomainLabel(urlStr?: string): string {
  if (!urlStr) return '';
  try {
    return new URL(urlStr).hostname.replace(/^www\./, '');
  } catch {
    return urlStr;
  }
}

export function getFaviconForUrl(urlStr?: string): string {
  const d = getDomainLabel(urlStr);
  if (!d) return '';
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(d)}&sz=64`;
}

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}
