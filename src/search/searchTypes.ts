export type SearchResultTab = 'ai' | 'all' | 'images' | 'videos' | 'shorts' | 'news';
export type SearchViewMode = 'home' | 'results' | 'webpage' | 'tabs' | 'history' | 'bookmarks';
export type TabSwitcherSection = 'normal' | 'groups' | 'hide';

export const TAB_GROUP_COLORS = [
  '#dadce0', // grey
  '#8ab4f8', // blue
  '#f28b82', // red
  '#fdd663', // yellow
  '#81c995', // green
  '#ff8bcb', // pink
  '#c58af9', // purple
  '#78d9ec', // cyan
  '#fcad70', // orange
];

export interface AiAttachment {
  id: string;
  name: string;
  kind: 'image' | 'file';
  mimeType: string;
  previewUrl?: string;
  base64?: string;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: WebResult[];
  provider?: string;
  attachments?: AiAttachment[];
}

export interface AiThread {
  id: string;
  title: string;
  messages: AiChatMessage[];
  thumb?: string;
  updatedAt: number;
}

export interface SearchTab {
  id: string;
  title: string;
  mode: 'home' | 'results' | 'webpage';
  query?: string;
  resultTab?: SearchResultTab;
  url?: string;
  favicon?: string;
  preview?: string;
  isHide?: boolean;
  groupId?: string | null;
  updatedAt: number;
}

export interface SearchTabGroup {
  id: string;
  name: string;
  color: string;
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

// Major sites that send X-Frame-Options / frame-ancestors blocking iframes
const IFRAME_BLOCKED_DOMAINS = [
  'youtube.com',
  'youtu.be',
  'instagram.com',
  'discord.com',
  'discordapp.com',
  'facebook.com',
  'fb.com',
  'x.com',
  'twitter.com',
  'google.com',
  'github.com',
  'reddit.com',
  'netflix.com',
  'twitch.tv',
  'tiktok.com',
  'threads.net',
  'whatsapp.com',
  'linkedin.com',
  'spotify.com',
  'store.steampowered.com',
  'amazon.in',
  'amazon.com',
  'flipkart.com',
  'merriam-webster.com',
  'dictionary.cambridge.org',
  'cambridge.org',
  'wa.gov',
  'apple.com',
  'microsoft.com',
  'google.co.in',
  'play.google.com',
  'quora.com',
  'medium.com',
  'pinterest.com',
  'roblox.com',
  'fandom.com',
  'deviantart.com',
  'toyhou.se',
];

export function isLikelyIframeBlocked(urlStr?: string): boolean {
  const domain = getDomainLabel(urlStr).toLowerCase();
  if (!domain) return false;
  return IFRAME_BLOCKED_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}
