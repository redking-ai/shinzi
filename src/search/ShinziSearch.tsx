import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpLeft,
  Bookmark,
  BookmarkCheck,
  Camera,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FolderPlus,
  Globe,
  History,
  Home,
  Image as ImageIcon,
  Languages,
  LayoutGrid,
  Menu,
  Mic,
  Monitor,
  MoreVertical,
  Paperclip,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Share2,
  Sparkles,
  SquarePen,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebaseConfig';
import { pickNextWallpaper } from '../HubHome';
import { useDriveStore } from '../driveStore';
import { downloadToDevice } from '../downloadHelper';
import {
  getDomainLabel,
  getFaviconForUrl,
  isLikelyIframeBlocked,
  looksLikeUrl,
  makeId,
  TAB_GROUP_COLORS,
  type AiAttachment,
  type AiChatMessage,
  type AiThread,
  type ImageResult,
  type NewsResult,
  type SearchBookmark,
  type SearchHistoryEntry,
  type SearchResultTab,
  type SearchTab,
  type SearchTabGroup,
  type SearchViewMode,
  type TabSwitcherSection,
  type VideoResult,
  type WebApiPayload,
  type WebResult,
} from './searchTypes';
import './ShinziSearch.css';

// Spy / Incognito Icon for Shinzi Hide
function SpyIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 11h18" />
      <path d="M6 11l1.6-5.2A2 2 0 0 1 9.5 4.4h5a2 2 0 0 1 1.9 1.4L18 11" />
      <circle cx="8.5" cy="16.2" r="2.6" />
      <circle cx="15.5" cy="16.2" r="2.6" />
      <path d="M11.1 16.2h1.8" />
    </svg>
  );
}

// Render lightweight markdown (**bold**, bullet lines, paragraphs) cleanly
function renderAiText(raw: string) {
  const lines = String(raw || '').split('\n');
  const blocks: JSX.Element[] = [];
  let bullets: string[] = [];

  const renderInline = (text: string) => {
    const parts = text.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((p, i) =>
      p.startsWith('**') && p.endsWith('**') ? (
        <strong key={i}>{p.slice(2, -2)}</strong>
      ) : (
        <span key={i}>{p}</span>
      )
    );
  };

  const flushBullets = () => {
    if (bullets.length > 0) {
      blocks.push(
        <ul key={`ul_${blocks.length}`}>
          {bullets.map((b, i) => (
            <li key={i}>{renderInline(b)}</li>
          ))}
        </ul>
      );
      bullets = [];
    }
  };

  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      flushBullets();
      return;
    }
    if (/^[-*•]\s+/.test(trimmed)) {
      bullets.push(trimmed.replace(/^[-*•]\s+/, ''));
    } else if (/^\d+\.\s+/.test(trimmed)) {
      bullets.push(trimmed.replace(/^\d+\.\s+/, ''));
    } else {
      flushBullets();
      blocks.push(<p key={`p_${blocks.length}`}>{renderInline(trimmed)}</p>);
    }
  });
  flushBullets();
  return blocks;
}

// Persistent storage keys (Shinzi Hide tabs are NEVER stored here!)
const TABS_KEY = 'shinzi_search_tabs_v1';
const GROUPS_KEY = 'shinzi_search_groups_v1';
const HISTORY_KEY = 'shinzi_search_history_v1';
const BOOKMARKS_KEY = 'shinzi_search_bookmarks_v1';
const AI_THREADS_KEY = 'shinzi_ai_threads_v1';

const DEFAULT_SHORTCUT_SITES = [
  { title: 'Shinzi', url: 'https://www.shinzi.online', isShinzi: true },
  { title: 'YouTube', url: 'https://m.youtube.com' },
  { title: 'Instagram', url: 'https://www.instagram.com' },
  { title: 'GitHub', url: 'https://github.com' },
  { title: 'Wikipedia', url: 'https://en.m.wikipedia.org' },
];

function createEmptyTab(isHide = false, groupId: string | null = null): SearchTab {
  return {
    id: makeId(isHide ? 'hide' : 'tab'),
    title: isHide ? 'Shinzi Hide' : 'New tab',
    mode: 'home',
    resultTab: 'all',
    isHide,
    groupId,
    updatedAt: Date.now(),
  };
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function ShinziSearch() {
  const drive = useDriveStore();
  const [wallpaperUrl, setWallpaperUrl] = useState<string>(() => pickNextWallpaper());
  const detailBodyRef = useRef<HTMLDivElement | null>(null);
  const aiReqIdRef = useRef(0);

  const [normalTabs, setNormalTabs] = useState<SearchTab[]>(() => {
    const saved = readJson<SearchTab[]>(TABS_KEY, []);
    if (Array.isArray(saved) && saved.length > 0) return saved;
    return [createEmptyTab(false)];
  });
  const [hideTabs, setHideTabs] = useState<SearchTab[]>([]);
  const [groups, setGroups] = useState<SearchTabGroup[]>(() => {
    const saved = readJson<any[]>(GROUPS_KEY, []);
    return Array.isArray(saved)
      ? saved.map((g, i) => ({
          ...g,
          color: g.color || TAB_GROUP_COLORS[i % TAB_GROUP_COLORS.length],
        }))
      : [];
  });
  const [history, setHistory] = useState<SearchHistoryEntry[]>(() =>
    readJson<SearchHistoryEntry[]>(HISTORY_KEY, [])
  );
  const [bookmarks, setBookmarks] = useState<SearchBookmark[]>(() =>
    readJson<SearchBookmark[]>(BOOKMARKS_KEY, [])
  );

  const [isHideMode, setIsHideMode] = useState(false);
  const [activeNormalTabId, setActiveNormalTabId] = useState<string>(() => normalTabs[0]?.id || '');
  const [activeHideTabId, setActiveHideTabId] = useState<string>('');
  const [view, setView] = useState<SearchViewMode>('home');
  const [tabSection, setTabSection] = useState<TabSwitcherSection>('normal');
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const [tabSearch, setTabSearch] = useState('');
  const [showTabSearchOverlay, setShowTabSearchOverlay] = useState(false);
  const tabSearchOverlayInputRef = useRef<HTMLInputElement | null>(null);

  // Typing & Suggestions
  const [showTyping, setShowTyping] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const typingInputRef = useRef<HTMLInputElement | null>(null);

  // Results cache
  const [loadingResults, setLoadingResults] = useState(false);
  const [webPayload, setWebPayload] = useState<WebApiPayload | null>(null);
  const [imagesData, setImagesData] = useState<ImageResult[]>([]);
  const [videosData, setVideosData] = useState<VideoResult[]>([]);
  const [shortsData, setShortsData] = useState<VideoResult[]>([]);
  const [newsData, setNewsData] = useState<NewsResult[]>([]);
  const [loadedModes, setLoadedModes] = useState<Record<string, boolean>>({});
  const [searchError, setSearchError] = useState<string | null>(null);

  // AI Overview & AI Mode state
  const [aiOverviewLoading, setAiOverviewLoading] = useState(false);
  const [aiOverviewText, setAiOverviewText] = useState('');
  const [aiOverviewSources, setAiOverviewSources] = useState<WebResult[]>([]);
  const [aiOverviewExpanded, setAiOverviewExpanded] = useState(false);
  const [aiOverviewError, setAiOverviewError] = useState<string | null>(null);
  const [aiOverviewQuery, setAiOverviewQuery] = useState('');

  const [aiMessages, setAiMessages] = useState<AiChatMessage[]>([]);
  const [aiSending, setAiSending] = useState(false);
  const [aiFollowup, setAiFollowup] = useState('');
  const [aiThreads, setAiThreads] = useState<AiThread[]>(() =>
    readJson<AiThread[]>(AI_THREADS_KEY, [])
  );
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [showAiDrawer, setShowAiDrawer] = useState(false);
  const [aiDrawerSearch, setAiDrawerSearch] = useState('');
  const [showAiAttach, setShowAiAttach] = useState(false);
  const [aiAttachments, setAiAttachments] = useState<AiAttachment[]>([]);
  const [desktopSitePref, setDesktopSitePref] = useState(false);
  const aiGalleryRef = useRef<HTMLInputElement | null>(null);
  const aiCameraRef = useRef<HTMLInputElement | null>(null);
  const aiFileRef = useRef<HTMLInputElement | null>(null);

  // Detail sheets & Chrome-style Image Long-Press Menu (VID-20261222-WA0001)
  const [selectedImage, setSelectedImage] = useState<ImageResult | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<VideoResult | null>(null);
  const [ctxImage, setCtxImage] = useState<ImageResult | null>(null);
  const imgHoldTimerRef = useRef<any>(null);
  const imgHeldRef = useRef(false);

  // New Tab Group Modal (VID-20261222-WA0002)
  const [groupModal, setGroupModal] = useState<{
    tabIds: string[];
    title: string;
    color: string;
  } | null>(null);

  // Three-dot menu & Voice & Lens
  const [showMenu, setShowMenu] = useState(false);
  const [showTabsMenu, setShowTabsMenu] = useState(false);
  const [showVoice, setShowVoice] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<'listening' | 'error'>('listening');
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [voiceErrorMsg, setVoiceErrorMsg] = useState('');
  const recognitionRef = useRef<any>(null);

  const lensInputRef = useRef<HTMLInputElement | null>(null);
  const [lensFile, setLensFile] = useState<File | null>(null);
  const [lensPreview, setLensPreview] = useState<string | null>(null);
  const [lensQuestion, setLensQuestion] = useState('');
  const [lensSaving, setLensSaving] = useState(false);

  // Web viewer iframe reload key
  const [iframeKey, setIframeKey] = useState(0);

  // Smooth drag-and-drop tabs state (quick drop = reorder, hold ~1.2s over another tab = group!)
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);
  const [groupReadyTabId, setGroupReadyTabId] = useState<string | null>(null);
  const [dragGhostPos, setDragGhostPos] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const dragStartRef = useRef<{ id: string; x: number; y: number; w: number; h: number; timer: any } | null>(null);
  const groupHoverTimerRef = useRef<any>(null);
  const lastHoverTargetRef = useRef<string | null>(null);
  const didDragTabRef = useRef(false);

  // Snackbar with Undo
  const [snackbar, setSnackbar] = useState<{ text: string; undo?: () => void } | null>(null);
  const snackTimerRef = useRef<any>(null);

  const showSnack = (text: string, undo?: () => void) => {
    if (snackTimerRef.current) clearTimeout(snackTimerRef.current);
    setSnackbar({ text, undo });
    snackTimerRef.current = setTimeout(() => setSnackbar(null), undo ? 4000 : 2400);
  };

  useEffect(() => {
    try { localStorage.setItem(TABS_KEY, JSON.stringify(normalTabs)); } catch {}
  }, [normalTabs]);

  useEffect(() => {
    try { localStorage.setItem(GROUPS_KEY, JSON.stringify(groups)); } catch {}
  }, [groups]);

  useEffect(() => {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 120))); } catch {}
  }, [history]);

  useEffect(() => {
    try { localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(bookmarks.slice(0, 150))); } catch {}
  }, [bookmarks]);

  // Cloud backup/restore via Firestore (users/{uid}/sync/browser) — never syncs private Hide tabs
  const cloudUidRef = useRef<string | null>(null);
  const cloudHydratedRef = useRef(false);
  const cloudSaveTimerRef = useRef<any>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      const uid = user?.uid || null;
      if (uid === cloudUidRef.current) return;
      cloudUidRef.current = uid;
      cloudHydratedRef.current = false;
      if (!uid) return;

      (async () => {
        try {
          const snap = await getDoc(doc(db, 'users', uid, 'sync', 'browser'));
          if (cloudUidRef.current !== uid) return;
          if (snap.exists()) {
            const data: any = snap.data() || {};
            if (Array.isArray(data.tabs) && data.tabs.length > 0) {
              setNormalTabs((prev) => {
                const isOnlyEmpty = prev.length <= 1 && !prev[0]?.url && !prev[0]?.query;
                if (isOnlyEmpty) {
                  setActiveNormalTabId(data.tabs[0].id);
                  return data.tabs;
                }
                const seen = new Set(prev.map((t) => t.id));
                return [...prev, ...data.tabs.filter((t: SearchTab) => t?.id && !seen.has(t.id))].slice(0, 40);
              });
            }
            if (Array.isArray(data.groups) && data.groups.length > 0) {
              setGroups((prev) => (prev.length === 0 ? data.groups : prev));
            }
            if (Array.isArray(data.history) && data.history.length > 0) {
              setHistory((prev) => {
                const seen = new Set(prev.map((h) => h.url || h.query || h.id));
                return [...prev, ...data.history.filter((h: SearchHistoryEntry) => !seen.has(h.url || h.query || h.id))].slice(0, 120);
              });
            }
            if (Array.isArray(data.bookmarks) && data.bookmarks.length > 0) {
              setBookmarks((prev) => {
                const seen = new Set(prev.map((b) => b.url));
                return [...prev, ...data.bookmarks.filter((b: SearchBookmark) => b?.url && !seen.has(b.url))].slice(0, 150);
              });
            }
            if (Array.isArray(data.aiThreads) && data.aiThreads.length > 0) {
              setAiThreads((prev) => (prev.length === 0 ? data.aiThreads.slice(0, 40) : prev));
            }
          }
        } catch {} finally {
          if (cloudUidRef.current === uid) cloudHydratedRef.current = true;
        }
      })();
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const uid = cloudUidRef.current || auth.currentUser?.uid;
    if (!uid || !cloudHydratedRef.current) return;
    if (cloudSaveTimerRef.current) clearTimeout(cloudSaveTimerRef.current);
    cloudSaveTimerRef.current = setTimeout(() => {
      const compactTabs = normalTabs.slice(0, 40).map(({ preview: _p, ...rest }) => rest);
      const compactThreads = aiThreads.slice(0, 30).map((th) => ({
        ...th,
        messages: (th.messages || []).slice(-30).map(({ attachments: _a, ...m }) => m),
      }));
      setDoc(
        doc(db, 'users', uid, 'sync', 'browser'),
        {
          tabs: compactTabs,
          groups: groups.slice(0, 30),
          history: history.slice(0, 120),
          bookmarks: bookmarks.slice(0, 150),
          aiThreads: compactThreads,
          updatedAt: Date.now(),
        },
        { merge: true }
      ).catch(() => {});
    }, 1500);
    return () => {
      if (cloudSaveTimerRef.current) clearTimeout(cloudSaveTimerRef.current);
    };
  }, [normalTabs, groups, history, bookmarks, aiThreads]);

  const activeTabs = isHideMode ? hideTabs : normalTabs;
  const activeTabId = isHideMode ? activeHideTabId : activeNormalTabId;
  const activeTab =
    activeTabs.find((t) => t.id === activeTabId) || activeTabs[0] || null;

  useEffect(() => {
    const isMain =
      view === 'home' &&
      !showTyping &&
      !showMenu &&
      !showTabsMenu &&
      !showVoice &&
      !lensPreview &&
      !selectedImage &&
      !selectedVideo &&
      !ctxImage &&
      !groupModal;
    window.dispatchEvent(
      new CustomEvent('shinzi:switcherContext', {
        detail: { area: 'search', isMain },
      })
    );
  }, [view, showTyping, showMenu, showTabsMenu, showVoice, lensPreview, selectedImage, selectedVideo, ctxImage, groupModal]);

  const updateTab = (id: string, patch: Partial<SearchTab>, hide = isHideMode) => {
    if (hide) {
      setHideTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch, updatedAt: Date.now() } : t)));
    } else {
      setNormalTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch, updatedAt: Date.now() } : t)));
    }
  };

  const recordHistory = (entry: Omit<SearchHistoryEntry, 'id' | 'timestamp'>, hide = isHideMode) => {
    if (hide) return;
    setHistory((prev) => {
      const key = entry.type === 'query' ? (entry.query || '').toLowerCase() : entry.url || '';
      const filtered = prev.filter((item) =>
        entry.type === 'query'
          ? !(item.type === 'query' && (item.query || '').toLowerCase() === key)
          : !(item.type === 'site' && item.url === key)
      );
      return [{ ...entry, id: makeId('hist'), timestamp: Date.now() }, ...filtered].slice(0, 120);
    });
  };

  // Call Shinzi AI backend with 15s AbortController + stale-request guard (NEVER hangs on Generating...)
  const fetchAiOverview = async (q: string) => {
    const clean = q.trim();
    if (!clean) return;
    const reqId = ++aiReqIdRef.current;
    setAiOverviewQuery(clean);
    setAiOverviewLoading(true);
    setAiOverviewError(null);
    setAiOverviewText('');
    setAiOverviewSources([]);
    setAiOverviewExpanded(false);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16000);
    try {
      const res = await fetch('/api/search?mode=ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: clean }),
        signal: controller.signal,
      });
      const data = await res.json();
      if (reqId !== aiReqIdRef.current) return;
      if (!res.ok || !data?.ok || !data?.answer) {
        throw new Error(data?.error || 'Could not generate AI summary');
      }
      setAiOverviewText(data.answer);
      setAiOverviewSources(Array.isArray(data.sources) ? data.sources : []);
      const msgs: AiChatMessage[] = [
        { id: makeId('aiu'), role: 'user', content: clean },
        {
          id: makeId('aia'),
          role: 'assistant',
          content: data.answer,
          sources: Array.isArray(data.sources) ? data.sources : [],
          provider: data.provider,
        },
      ];
      setAiMessages(msgs);
      if (!isHideMode) {
        const tId = makeId('thr');
        setActiveThreadId(tId);
        setAiThreads((prev) => {
          const next = [{ id: tId, title: clean.slice(0, 48), messages: msgs, updatedAt: Date.now() }, ...prev].slice(0, 60);
          try { localStorage.setItem(AI_THREADS_KEY, JSON.stringify(next)); } catch {}
          return next;
        });
      }
    } catch (err) {
      if (reqId !== aiReqIdRef.current) return;
      setAiOverviewError(
        err instanceof Error && err.name === 'AbortError'
          ? 'AI took too long to respond. Tap Try again.'
          : err instanceof Error
          ? err.message
          : 'AI unavailable right now'
      );
    } finally {
      clearTimeout(timer);
      if (reqId === aiReqIdRef.current) {
        setAiOverviewLoading(false);
      }
    }
  };

  const sendAiFollowup = async (rawPrompt: string) => {
    const prompt = rawPrompt.trim();
    const staged = [...aiAttachments];
    if ((!prompt && staged.length === 0) || aiSending) return;
    const displayPrompt = prompt || (staged[0]?.kind === 'image' ? 'Analyze this image' : `Explain ${staged[0]?.name || 'this file'}`);
    const userMsg: AiChatMessage = {
      id: makeId('aiu'),
      role: 'user',
      content: displayPrompt,
      attachments: staged.length > 0 ? staged : undefined,
    };
    const nextHistory = [...aiMessages, userMsg];
    setAiMessages(nextHistory);
    setAiFollowup('');
    setAiAttachments([]);
    setAiSending(true);
    const imgAtt = staged.find((a) => a.kind === 'image' && a.base64);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18000);
    try {
      const res = await fetch('/api/search?mode=ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          q: displayPrompt,
          history: aiMessages.map((m) => ({ role: m.role, content: m.content })),
          ...(imgAtt?.base64 ? { imageData: { base64: imgAtt.base64, mimeType: imgAtt.mimeType } } : {}),
        }),
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok || !data?.ok || !data?.answer) {
        throw new Error(data?.error || 'Could not generate reply');
      }
      const replyMsg: AiChatMessage = {
        id: makeId('aia'),
        role: 'assistant',
        content: data.answer,
        sources: Array.isArray(data.sources) ? data.sources : [],
        provider: data.provider,
      };
      const updatedMsgs = [...nextHistory, replyMsg];
      setAiMessages(updatedMsgs);
      // Sync into AI Overview if same query
      setAiOverviewText(data.answer);
      setAiOverviewSources(Array.isArray(data.sources) ? data.sources : []);
      setAiOverviewError(null);

      // Save / update persistent AI conversation thread!
      if (!isHideMode) {
        const tId = activeThreadId || makeId('thr');
        setActiveThreadId(tId);
        setAiThreads((prev) => {
          const exists = prev.some((t) => t.id === tId);
          const thumb = imgAtt?.previewUrl || prev.find((t) => t.id === tId)?.thumb;
          const updated: AiThread = {
            id: tId,
            title: exists ? prev.find((t) => t.id === tId)!.title : displayPrompt.slice(0, 48),
            messages: updatedMsgs.map((m) => ({ ...m, attachments: m.attachments?.map((a) => ({ ...a, base64: undefined })) })),
            thumb,
            updatedAt: Date.now(),
          };
          const next = exists ? prev.map((t) => (t.id === tId ? updated : t)) : [updated, ...prev];
          const trimmed = next.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 60);
          try { localStorage.setItem(AI_THREADS_KEY, JSON.stringify(trimmed)); } catch {}
          return trimmed;
        });
      }
    } catch (err) {
      setAiMessages((prev) => [
        ...prev,
        {
          id: makeId('aie'),
          role: 'assistant',
          content:
            err instanceof Error && err.name === 'AbortError'
              ? 'AI took too long to respond. Please try again.'
              : err instanceof Error
              ? err.message
              : 'Shinzi AI is busy right now. Try again.',
        },
      ]);
    } finally {
      clearTimeout(timer);
      setAiSending(false);
    }
  };

  const handleStageAiFile = (file: File | undefined, kind: 'image' | 'file') => {
    if (!file) return;
    const isImg = kind === 'image' || file.type.startsWith('image/');
    if (isImg) {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
        setAiAttachments((prev) => [
          ...prev,
          { id: makeId('att'), name: file.name, kind: 'image', mimeType: file.type || 'image/jpeg', previewUrl: dataUrl, base64 },
        ]);
      };
      reader.readAsDataURL(file);
    } else {
      setAiAttachments((prev) => [
        ...prev,
        { id: makeId('att'), name: file.name, kind: 'file', mimeType: file.type || 'application/octet-stream' },
      ]);
    }
  };

  // Native ShinziBrowserActivity events (live preview snapshot + Bottom Nav actions!)
  useEffect(() => {
    const cap = (window as any).Capacitor;
    const plugin = cap?.Plugins?.ShinziNotification;
    if (!plugin?.addListener) return;
    let handle: any = null;
    try {
      handle = plugin.addListener('onBrowserAction', (ev: any) => {
        const { action, tabId: evTabId, url: evUrl, title: evTitle, preview } = ev || {};
        if (evTabId && (evUrl || preview)) {
          setNormalTabs((prev) =>
            prev.map((t) =>
              t.id === evTabId
                ? {
                    ...t,
                    mode: 'webpage',
                    url: evUrl || t.url,
                    title: evTitle || t.title,
                    favicon: evUrl ? getFaviconForUrl(evUrl) : t.favicon,
                    preview: preview || t.preview,
                    updatedAt: Date.now(),
                  }
                : t
            )
          );
        }
        if (action === 'home') {
          if (!isHideMode) setWallpaperUrl(pickNextWallpaper());
          setView('home');
        } else if (action === 'history') {
          setView('history');
        } else if (action === 'newTab') {
          const nt = createEmptyTab(false);
          setNormalTabs((prev) => [...prev, nt]);
          setIsHideMode(false);
          setActiveNormalTabId(nt.id);
          setWallpaperUrl(pickNextWallpaper());
          setView('home');
        } else if (action === 'tabs') {
          setTabSection('normal');
          setExpandedGroupId(null);
          setView('tabs');
        } else if (action === 'search' && evUrl) {
          executeQueryOrUrl(evUrl, 'all');
        } else if (action === 'bookmark' && evUrl) {
          setBookmarks((prev) =>
            prev.some((b) => b.url === evUrl)
              ? prev
              : [{ id: makeId('bm'), title: evTitle || getDomainLabel(evUrl), url: evUrl, domain: getDomainLabel(evUrl), favicon: getFaviconForUrl(evUrl), kind: 'site', savedAt: Date.now() }, ...prev]
          );
        }
      });
    } catch {}
    return () => {
      try { handle?.remove?.(); } catch {}
    };
  }, [isHideMode]);

  // Android Hardware Back handler — step back cleanly inside Shinzi Search instead of closing the app!
  useEffect(() => {
    const onBack = (e: Event) => {
      if (showTabSearchOverlay) { e.preventDefault(); setShowTabSearchOverlay(false); return; }
      if (showAiAttach) { e.preventDefault(); setShowAiAttach(false); return; }
      if (showAiDrawer) { e.preventDefault(); setShowAiDrawer(false); return; }
      if (groupModal) { e.preventDefault(); setGroupModal(null); return; }
      if (ctxImage) { e.preventDefault(); setCtxImage(null); return; }
      if (selectedImage) { e.preventDefault(); setSelectedImage(null); return; }
      if (selectedVideo) { e.preventDefault(); setSelectedVideo(null); return; }
      if (lensPreview) { e.preventDefault(); closeLens(); return; }
      if (showVoice) { e.preventDefault(); stopVoice(); return; }
      if (showMenu) { e.preventDefault(); setShowMenu(false); return; }
      if (showTabsMenu) { e.preventDefault(); setShowTabsMenu(false); return; }
      if (showTyping) { e.preventDefault(); setShowTyping(false); return; }
      if (view === 'tabs' && expandedGroupId) { e.preventDefault(); setExpandedGroupId(null); return; }
      if (view === 'webpage') {
        e.preventDefault();
        if (activeTab?.query) {
          updateTab(activeTab.id, { mode: 'results' });
          setView('results');
        } else {
          setView('home');
        }
        return;
      }
      if (view === 'results') {
        e.preventDefault();
        if (!isHideMode) setWallpaperUrl(pickNextWallpaper());
        setView('home');
        return;
      }
      if (view === 'tabs' || view === 'history' || view === 'bookmarks') {
        e.preventDefault();
        if (activeTab) openExistingTab(activeTab);
        else setView('home');
      }
    };
    window.addEventListener('shinzi:hardwareBack', onBack);
    return () => window.removeEventListener('shinzi:hardwareBack', onBack);
  }, [showAiAttach, showAiDrawer, groupModal, ctxImage, selectedImage, selectedVideo, lensPreview, showVoice, showMenu, showTabsMenu, showTyping, view, expandedGroupId, activeTab, isHideMode]);

  const fetchSearchMode = async (q: string, tab: SearchResultTab, force = false) => {
    const clean = q.trim();
    if (!clean) return;
    if (tab === 'ai') {
      if (force || aiOverviewQuery.toLowerCase() !== clean.toLowerCase() || (!aiOverviewText && !aiOverviewLoading)) {
        void fetchAiOverview(clean);
      }
      return;
    }

    const cacheKey = `${clean.toLowerCase()}__${tab}`;
    if (!force && loadedModes[cacheKey]) return;

    setLoadingResults(true);
    setSearchError(null);
    try {
      const modeParam = tab === 'all' ? 'web' : tab;
      const res = await fetch(
        `/api/search?mode=${encodeURIComponent(modeParam)}&q=${encodeURIComponent(clean)}`
      );
      if (!res.ok) throw new Error('Search request failed');
      const data = await res.json();
      if (tab === 'all') {
        setWebPayload(data);
        if (Array.isArray(data.images) && imagesData.length < data.images.length) {
          setImagesData(data.images);
        }
        if (Array.isArray(data.videos)) setVideosData(data.videos);
      } else if (tab === 'images') {
        setImagesData(Array.isArray(data.images) ? data.images : []);
      } else if (tab === 'videos') {
        setVideosData(Array.isArray(data.videos) ? data.videos : []);
      } else if (tab === 'shorts') {
        setShortsData(Array.isArray(data.shorts) ? data.shorts : []);
      } else if (tab === 'news') {
        setNewsData(Array.isArray(data.news) ? data.news : []);
      }
      setLoadedModes((prev) => ({ ...prev, [cacheKey]: true }));
    } catch {
      setSearchError(
        typeof navigator !== 'undefined' && !navigator.onLine
          ? 'Network not connected'
          : 'Could not load results right now. Try again.'
      );
    } finally {
      setLoadingResults(false);
    }
  };

  useEffect(() => {
    if (!showTyping) return;
    const trimmed = inputValue.trim();
    if (!trimmed) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?mode=suggest&q=${encodeURIComponent(trimmed)}`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data?.suggestions)) setSuggestions(data.suggestions);
        }
      } catch {}
    }, 180);
    return () => clearTimeout(timer);
  }, [inputValue, showTyping]);

  useEffect(() => {
    if (showTyping) setTimeout(() => typingInputRef.current?.focus(), 60);
  }, [showTyping]);

  // Reset scroll to TOP cleanly every time a new image is opened inside Image Detail Sheet!
  useEffect(() => {
    if (selectedImage && detailBodyRef.current) {
      detailBodyRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [selectedImage?.id]);

  // Open website via Chrome Custom Tabs on Android APK (fixes ALL ERR_BLOCKED_BY_RESPONSE!), or in-app/clean card on Web
  const openUrlInTab = async (url: string, title?: string) => {
    const safeUrl = url.startsWith('http') ? url : `https://${url}`;
    const domain = getDomainLabel(safeUrl);
    const fav = getFaviconForUrl(safeUrl);
    const displayTitle = title || domain || safeUrl;

    setShowTyping(false);
    setShowMenu(false);
    setSelectedImage(null);
    setSelectedVideo(null);
    setCtxImage(null);

    recordHistory({ type: 'site', title: displayTitle, url: safeUrl, domain, favicon: fav }, isHideMode);

    // On native Android APK, open inside Shinzi's OWN native WebView browser (ShinziBrowserActivity)
    // — ZERO Chrome UI, and X-Frame-Options NEVER blocks YouTube/Instagram/Discord/Cambridge/etc.!
    const cap = (window as any).Capacitor;
    const isAndroidApp =
      Capacitor.isNativePlatform() ||
      cap?.getPlatform?.() === 'android' ||
      cap?.getPlatform?.() === 'ios' ||
      /; wv\)/i.test(navigator.userAgent);

    if (isAndroidApp) {
      try {
        if (cap?.Plugins?.ShinziNotification?.openInShinziBrowser) {
          let targetId = activeTab?.id;
          if (!targetId) {
            const nt = createEmptyTab(isHideMode);
            targetId = nt.id;
            if (isHideMode) { setHideTabs([nt]); setActiveHideTabId(nt.id); }
            else { setNormalTabs([nt]); setActiveNormalTabId(nt.id); }
          }
          updateTab(targetId, { title: displayTitle, mode: 'webpage', url: safeUrl, favicon: fav }, isHideMode);
          await cap.Plugins.ShinziNotification.openInShinziBrowser({
            url: safeUrl,
            title: displayTitle,
            tabId: targetId,
            tabCount: isHideMode ? hideTabs.length : normalTabs.length,
          });
          return;
        }
      } catch (nativeErr) {
        console.warn('[ShinziSearch] openInShinziBrowser failed, falling back:', nativeErr);
      }
      try {
        await Browser.open({
          url: safeUrl,
          toolbarColor: '#141517',
          presentationStyle: 'popover',
        });
        return;
      } catch (e) {
        window.open(safeUrl, '_blank', 'noopener,noreferrer');
        return;
      }
    }

    let tabId = activeTab?.id;
    const hide = isHideMode;
    if (!tabId) {
      const nt = createEmptyTab(hide);
      tabId = nt.id;
      if (hide) {
        setHideTabs([nt]);
        setActiveHideTabId(nt.id);
      } else {
        setNormalTabs([nt]);
        setActiveNormalTabId(nt.id);
      }
    }

    updateTab(tabId, { title: displayTitle, mode: 'webpage', url: safeUrl, favicon: fav }, hide);
    setView('webpage');
    setIframeKey((k) => k + 1);
  };

  const executeQueryOrUrl = (raw: string, targetTab: SearchResultTab = 'all') => {
    const clean = raw.trim();
    if (!clean) return;
    setShowTyping(false);
    setShowMenu(false);

    const directUrl = looksLikeUrl(clean);
    if (directUrl) {
      void openUrlInTab(directUrl, getDomainLabel(directUrl));
      return;
    }

    let tabId = activeTab?.id;
    const hide = isHideMode;
    if (!tabId) {
      const nt = createEmptyTab(hide);
      tabId = nt.id;
      if (hide) {
        setHideTabs([nt]);
        setActiveHideTabId(nt.id);
      } else {
        setNormalTabs([nt]);
        setActiveNormalTabId(nt.id);
      }
    }

    if ((activeTab?.query || '').toLowerCase() !== clean.toLowerCase()) {
      setWebPayload(null);
      setImagesData([]);
      setVideosData([]);
      setShortsData([]);
      setNewsData([]);
      setLoadedModes({});
      setAiMessages([]);
      void fetchAiOverview(clean);
    }

    updateTab(
      tabId,
      {
        title: clean,
        mode: 'results',
        query: clean,
        resultTab: targetTab,
        url: undefined,
        favicon: undefined,
      },
      hide
    );
    recordHistory({ type: 'query', title: clean, query: clean }, hide);
    setView('results');
    void fetchSearchMode(clean, targetTab, true);
  };

  const switchToResultTab = (tab: SearchResultTab) => {
    if (!activeTab?.query) return;
    updateTab(activeTab.id, { resultTab: tab });
    void fetchSearchMode(activeTab.query, tab);
  };

  const createNewTab = (hide = false, openNow = true, groupId: string | null = null) => {
    const nt = createEmptyTab(hide, groupId);
    setShowMenu(false);
    setShowTabsMenu(false);
    if (openNow && !hide) {
      setWallpaperUrl(pickNextWallpaper());
    }
    if (hide) {
      setHideTabs((prev) => [...prev, nt]);
      if (openNow) {
        setIsHideMode(true);
        setActiveHideTabId(nt.id);
        setView('home');
      }
    } else {
      setNormalTabs((prev) => [...prev, nt]);
      if (openNow) {
        setIsHideMode(false);
        setActiveNormalTabId(nt.id);
        setView('home');
      }
    }
  };

  const openExistingTab = (tab: SearchTab) => {
    const hide = Boolean(tab.isHide);
    setIsHideMode(hide);
    if (hide) setActiveHideTabId(tab.id);
    else setActiveNormalTabId(tab.id);
    if (tab.mode === 'home' && !hide) {
      setWallpaperUrl(pickNextWallpaper());
    }
    // On Android APK, reopen webpage tabs directly inside native ShinziBrowserActivity (never show iframe blocked card!)
    if (tab.mode === 'webpage' && tab.url) {
      const cap = (window as any).Capacitor;
      const isAndroidApp =
        Capacitor.isNativePlatform() ||
        cap?.getPlatform?.() === 'android' ||
        cap?.getPlatform?.() === 'ios' ||
        /; wv\)/i.test(navigator.userAgent);
      if (isAndroidApp && cap?.Plugins?.ShinziNotification?.openInShinziBrowser) {
        void cap.Plugins.ShinziNotification.openInShinziBrowser({
          url: tab.url,
          title: tab.title || getDomainLabel(tab.url),
          tabId: tab.id,
          tabCount: hide ? hideTabs.length : normalTabs.length,
        });
        return;
      }
    }
    setView(tab.mode);
    if (tab.mode === 'results' && tab.query) {
      void fetchSearchMode(tab.query, tab.resultTab || 'all');
      if (aiOverviewQuery.toLowerCase() !== tab.query.toLowerCase()) {
        void fetchAiOverview(tab.query);
      }
    }
  };

  const closeTab = (tab: SearchTab) => {
    const hide = Boolean(tab.isHide);
    const list = hide ? hideTabs : normalTabs;
    const idx = list.findIndex((t) => t.id === tab.id);
    if (idx === -1) return;

    const remaining = list.filter((t) => t.id !== tab.id);
    if (hide) {
      setHideTabs(remaining);
      if (activeHideTabId === tab.id) setActiveHideTabId(remaining[0]?.id || '');
    } else {
      const next = remaining.length > 0 ? remaining : [createEmptyTab(false)];
      setNormalTabs(next);
      if (activeNormalTabId === tab.id) setActiveNormalTabId(next[0].id);
    }

    showSnack(`Closed ${tab.title || 'tab'}`, () => {
      if (hide) {
        setHideTabs((prev) => {
          const copy = [...prev];
          copy.splice(Math.min(idx, copy.length), 0, tab);
          return copy;
        });
      } else {
        setNormalTabs((prev) => {
          const copy = [...prev];
          copy.splice(Math.min(idx, copy.length), 0, tab);
          return copy;
        });
      }
    });
  };

  // Prompt New Tab Group modal when dropping one tab onto another (VID-20261222-WA0002)
  const promptGroupForTabs = (tabAId: string, tabBId: string) => {
    if (tabAId === tabBId) return;
    const tabA = normalTabs.find((t) => t.id === tabAId);
    const tabB = normalTabs.find((t) => t.id === tabBId);
    if (!tabA || !tabB) return;

    // If either already belongs to a group, add directly!
    const existingGroupId = tabB.groupId || tabA.groupId;
    if (existingGroupId) {
      setNormalTabs((prev) =>
        prev.map((t) =>
          t.id === tabAId || t.id === tabBId ? { ...t, groupId: existingGroupId } : t
        )
      );
      showSnack('Added tab to group');
      return;
    }

    setGroupModal({
      tabIds: [tabAId, tabBId],
      title: '2 tabs',
      color: TAB_GROUP_COLORS[groups.length % TAB_GROUP_COLORS.length],
    });
  };

  const confirmCreateGroupModal = () => {
    if (!groupModal) return;
    const name = groupModal.title.trim() || `${groupModal.tabIds.length} tabs`;
    const gId = makeId('grp');
    const newGroup: SearchTabGroup = {
      id: gId,
      name,
      color: groupModal.color,
      createdAt: Date.now(),
    };
    setGroups((prev) => [newGroup, ...prev]);
    if (groupModal.tabIds.length > 0) {
      setNormalTabs((prev) =>
        prev.map((t) => (groupModal.tabIds.includes(t.id) ? { ...t, groupId: gId } : t))
      );
    }
    setGroupModal(null);
    showSnack(`Created "${name}"`);
  };

  const addActiveTabToNewGroup = () => {
    setShowMenu(false);
    setShowTabsMenu(false);
    if (!activeTab || isHideMode) {
      showSnack('Switch to a normal tab to group');
      return;
    }
    setGroupModal({
      tabIds: [activeTab.id],
      title: `Group ${groups.length + 1}`,
      color: TAB_GROUP_COLORS[groups.length % TAB_GROUP_COLORS.length],
    });
  };

  const deleteBrowsingData = () => {
    setShowMenu(false);
    setShowTabsMenu(false);
    setHistory([]);
    setSuggestions([]);
    showSnack('Cleared browsing history');
  };

  const isBookmarked = (url?: string) => Boolean(url && bookmarks.some((b) => b.url === url));

  const toggleBookmark = (item: {
    title: string;
    url: string;
    domain?: string;
    favicon?: string;
    thumbUrl?: string;
    kind?: 'site' | 'image' | 'video';
  }) => {
    if (!item.url) return;
    if (isHideMode) {
      showSnack('Bookmarks disabled in Shinzi Hide');
      return;
    }
    setBookmarks((prev) => {
      const exists = prev.some((b) => b.url === item.url);
      if (exists) {
        showSnack('Removed from bookmarks');
        return prev.filter((b) => b.url !== item.url);
      }
      showSnack('Saved to bookmarks');
      return [{ ...item, id: makeId('bm'), savedAt: Date.now() }, ...prev];
    });
  };

  const shareItem = async (title: string, url: string) => {
    try {
      if (navigator.share) {
        await navigator.share({ title, url });
        return;
      }
      await navigator.clipboard?.writeText(url);
      showSnack('Copied');
    } catch {}
  };

  // Image long-press helpers (VID-20261222-WA0001)
  const startImageHold = (img: ImageResult) => {
    imgHeldRef.current = false;
    if (imgHoldTimerRef.current) clearTimeout(imgHoldTimerRef.current);
    imgHoldTimerRef.current = setTimeout(() => {
      imgHeldRef.current = true;
      setCtxImage(img);
    }, 420);
  };

  const cancelImageHold = () => {
    if (imgHoldTimerRef.current) {
      clearTimeout(imgHoldTimerRef.current);
      imgHoldTimerRef.current = null;
    }
  };

  const openImageInNewBgTab = (img: ImageResult) => {
    const nt: SearchTab = {
      id: makeId('tab'),
      title: img.title || 'Image',
      mode: 'webpage',
      url: img.imageUrl,
      favicon: img.thumbUrl,
      isHide: isHideMode,
      groupId: null,
      updatedAt: Date.now(),
    };
    if (isHideMode) setHideTabs((prev) => [...prev, nt]);
    else setNormalTabs((prev) => [...prev, nt]);
    setCtxImage(null);
    showSnack('Tab opened in background.');
  };

  const handleCopyImage = async (img: ImageResult) => {
    setCtxImage(null);
    try {
      if (navigator.clipboard && 'ClipboardItem' in window) {
        const res = await fetch(img.thumbUrl);
        const blob = await res.blob();
        if (blob.type.startsWith('image/')) {
          await navigator.clipboard.write([new (window as any).ClipboardItem({ [blob.type]: blob })]);
          showSnack('Copied');
          return;
        }
      }
    } catch {}
    try {
      await navigator.clipboard?.writeText(img.imageUrl);
      showSnack('Copied');
    } catch {
      showSnack('Could not copy image');
    }
  };

  const handleDownloadImage = async (img: ImageResult) => {
    setCtxImage(null);
    showSnack('Downloading image…');
    const safeName = (img.title || 'shinzi_image')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .slice(0, 42);
    const ok = await downloadToDevice(img.imageUrl, `${safeName}.jpg`);
    showSnack(ok ? 'Image download started' : 'Could not download image');
  };

  const openImageInShinziLens = (img: ImageResult) => {
    setCtxImage(null);
    setLensFile(null);
    setLensPreview(img.imageUrl);
    setLensQuestion('');
  };

  // Voice Search
  const stopVoice = () => {
    try { recognitionRef.current?.stop(); } catch {}
    recognitionRef.current = null;
    setShowVoice(false);
  };

  const startVoice = () => {
    setShowTyping(false);
    setShowMenu(false);
    setShowVoice(true);
    setVoiceTranscript('');

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setVoiceStatus('error');
      setVoiceErrorMsg('Network not connected');
      return;
    }

    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setVoiceStatus('error');
      setVoiceErrorMsg("Voice search isn't supported on this device.");
      return;
    }

    setVoiceStatus('listening');
    setVoiceErrorMsg('');
    try {
      const rec = new SR();
      recognitionRef.current = rec;
      rec.lang = navigator.language || 'en-US';
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      let finalText = '';
      rec.onresult = (event: any) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const piece = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) finalText += piece;
          else interim += piece;
        }
        setVoiceTranscript((finalText || interim).trim());
      };
      rec.onerror = (event: any) => {
        setVoiceStatus('error');
        if (event?.error === 'network' || !navigator.onLine) {
          setVoiceErrorMsg('Network not connected');
        } else if (event?.error === 'not-allowed') {
          setVoiceErrorMsg('Microphone permission denied');
        } else {
          setVoiceErrorMsg("Didn't catch that. Try again.");
        }
      };
      rec.onend = () => {
        const resultText = finalText.trim();
        if (resultText) {
          setShowVoice(false);
          executeQueryOrUrl(resultText);
        } else {
          setVoiceStatus((prev) => {
            if (prev === 'listening') {
              setVoiceErrorMsg("Didn't catch that. Try again.");
              return 'error';
            }
            return prev;
          });
        }
      };
      rec.start();
    } catch {
      setVoiceStatus('error');
      setVoiceErrorMsg("Didn't catch that. Try again.");
    }
  };

  // Lens image picker
  const openLensPicker = () => {
    setShowTyping(false);
    setShowMenu(false);
    lensInputRef.current?.click();
  };

  const closeLens = () => {
    if (lensPreview && lensPreview.startsWith('blob:')) {
      try { URL.revokeObjectURL(lensPreview); } catch {}
    }
    setLensFile(null);
    setLensPreview(null);
    setLensQuestion('');
  };

  const handleSaveLensToDrive = async () => {
    if (!lensFile || lensSaving) return;
    setLensSaving(true);
    try {
      if (!drive.hasActiveSession) await drive.connectDrive();
      await drive.uploadFile({
        file: lensFile,
        fileName: lensFile.name || `shinzi_lens_${Date.now()}.jpg`,
        mimeType: lensFile.type || 'image/jpeg',
        folderType: 'photos',
      });
      showSnack('Saved image to your Google Drive');
    } catch {
      showSnack('Could not save to Google Drive');
    } finally {
      setLensSaving(false);
    }
  };

  const recentSites = useMemo(() => {
    const sites = history.filter((h) => h.type === 'site' && h.url);
    const seen = new Set<string>();
    const unique: { title: string; url: string; favicon?: string; isShinzi?: boolean }[] = [];
    for (const s of sites) {
      const dom = getDomainLabel(s.url);
      if (!dom || seen.has(dom)) continue;
      seen.add(dom);
      unique.push({ title: s.title || dom, url: s.url!, favicon: s.favicon });
      if (unique.length >= 6) break;
    }
    if (unique.length < 4) {
      for (const d of DEFAULT_SHORTCUT_SITES) {
        const dom = getDomainLabel(d.url);
        if (seen.has(dom)) continue;
        seen.add(dom);
        unique.push(d);
        if (unique.length >= 6) break;
      }
    }
    return unique;
  }, [history]);

  const recentOpenedTabs = useMemo(
    () =>
      [...normalTabs]
        .filter((t) => t.mode !== 'home')
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 8),
    [normalTabs]
  );

  // Build main Tabs Grid items (ungrouped tabs + colored Group cards right inside main grid!)
  const mainGridEntries = useMemo(() => {
    const q = tabSearch.trim().toLowerCase();
    const matchTab = (t: SearchTab) =>
      !q ||
      (t.title || '').toLowerCase().includes(q) ||
      (t.query || '').toLowerCase().includes(q) ||
      (t.url || '').toLowerCase().includes(q);

    if (expandedGroupId) {
      return normalTabs
        .filter((t) => t.groupId === expandedGroupId && matchTab(t))
        .map((t) => ({ kind: 'tab' as const, tab: t }));
    }

    const entries: ({ kind: 'tab'; tab: SearchTab } | { kind: 'group'; group: SearchTabGroup; tabs: SearchTab[] })[] = [];
    const seenGroups = new Set<string>();
    for (const tab of normalTabs) {
      if (tab.groupId) {
        if (seenGroups.has(tab.groupId)) continue;
        const grp = groups.find((g) => g.id === tab.groupId);
        if (grp) {
          seenGroups.add(grp.id);
          const gTabs = normalTabs.filter((x) => x.groupId === grp.id);
          if (!q || grp.name.toLowerCase().includes(q) || gTabs.some(matchTab)) {
            entries.push({ kind: 'group', group: grp, tabs: gTabs });
          }
          continue;
        }
      }
      if (matchTab(tab)) entries.push({ kind: 'tab', tab });
    }
    return entries;
  }, [normalTabs, groups, tabSearch, expandedGroupId]);

  const filteredHideTabs = useMemo(() => {
    const q = tabSearch.trim().toLowerCase();
    if (!q) return hideTabs;
    return hideTabs.filter(
      (t) =>
        (t.title || '').toLowerCase().includes(q) ||
        (t.query || '').toLowerCase().includes(q) ||
        (t.url || '').toLowerCase().includes(q)
    );
  }, [hideTabs, tabSearch]);

  // Smooth pointer drag & drop for Tab Cards (long-press 220ms lifts ghost card, drop on another tab -> New tab group modal!)
  const handleTabPointerDown = (e: React.PointerEvent, tab: SearchTab) => {
    if (tab.isHide || (e.target as HTMLElement).closest('button')) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const timer = setTimeout(() => {
      didDragTabRef.current = true;
      setDragTabId(tab.id);
      setDragGhostPos({ x: e.clientX, y: e.clientY, w: rect.width, h: rect.height });
    }, 220);
    dragStartRef.current = { id: tab.id, x: e.clientX, y: e.clientY, w: rect.width, h: rect.height, timer };
    didDragTabRef.current = false;
  };

  useEffect(() => {
    if (view !== 'tabs') return;
    const onMove = (e: PointerEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      if (!dragTabId && dist > 16) {
        // User is scrolling vertically, cancel drag timer
        clearTimeout(start.timer);
        dragStartRef.current = null;
        return;
      }
      if (dragTabId) {
        e.preventDefault();
        setDragGhostPos({ x: e.clientX, y: e.clientY, w: start.w, h: start.h });
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const card = el?.closest('[data-tab-id]') as HTMLElement | null;
        const rawTarget = card?.getAttribute('data-tab-id') || null;
        const targetId = rawTarget && rawTarget !== dragTabId ? rawTarget : null;
        setDragOverTabId(targetId);

        // Check if finger is in the CENTER zone (inner 50%) vs EDGE zone (reorder immediately!)
        let isCenterZone = false;
        if (card && targetId) {
          const r = card.getBoundingClientRect();
          const relX = (e.clientX - r.left) / Math.max(1, r.width);
          const relY = (e.clientY - r.top) / Math.max(1, r.height);
          isCenterZone = relX > 0.25 && relX < 0.75 && relY > 0.2 && relY < 0.8;
        }

        if (!targetId || !isCenterZone) {
          // Outer edge or moved away -> cancel group timer immediately!
          setGroupReadyTabId(null);
          if (groupHoverTimerRef.current) {
            clearTimeout(groupHoverTimerRef.current);
            groupHoverTimerRef.current = null;
          }
          if (targetId && !targetId.startsWith('group:') && targetId !== lastHoverTargetRef.current) {
            // Instant live reorder so the tab slides right where the user puts it!
            setNormalTabs((prev) => {
              const fromIdx = prev.findIndex((t) => t.id === dragTabId);
              const toIdx = prev.findIndex((t) => t.id === targetId);
              if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return prev;
              const next = [...prev];
              const [moved] = next.splice(fromIdx, 1);
              next.splice(toIdx, 0, moved);
              return next;
            });
          }
          lastHoverTargetRef.current = targetId;
        } else if (targetId !== lastHoverTargetRef.current) {
          lastHoverTargetRef.current = targetId;
          setGroupReadyTabId(null);
          if (groupHoverTimerRef.current) {
            clearTimeout(groupHoverTimerRef.current);
            groupHoverTimerRef.current = null;
          }
          // Hold dead-center for 1.5s to switch into Group mode!
          groupHoverTimerRef.current = setTimeout(() => {
            setGroupReadyTabId(targetId);
          }, 1500);
        }
      }
    };
    const onUp = () => {
      const start = dragStartRef.current;
      if (start?.timer) clearTimeout(start.timer);
      if (groupHoverTimerRef.current) {
        clearTimeout(groupHoverTimerRef.current);
        groupHoverTimerRef.current = null;
      }
      if (dragTabId && dragOverTabId) {
        if (dragOverTabId.startsWith('group:')) {
          if (groupReadyTabId === dragOverTabId) {
            const gId = dragOverTabId.replace('group:', '');
            setNormalTabs((prev) => prev.map((t) => (t.id === dragTabId ? { ...t, groupId: gId } : t)));
            showSnack('Added tab to group');
          } else {
            // Quick drag past/onto a group -> reorder near its first tab
            const gId = dragOverTabId.replace('group:', '');
            setNormalTabs((prev) => {
              const fromIdx = prev.findIndex((t) => t.id === dragTabId);
              const toIdx = prev.findIndex((t) => t.groupId === gId);
              if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return prev;
              const next = [...prev];
              const [moved] = next.splice(fromIdx, 1);
              next.splice(toIdx, 0, moved);
              return next;
            });
          }
        } else if (groupReadyTabId === dragOverTabId) {
          // Held >= 1.2s over target tab -> create/add colored group!
          promptGroupForTabs(dragTabId, dragOverTabId);
        } else {
          // Quick drop -> smoothly reorder tab to the target position (Chrome-style!)
          setNormalTabs((prev) => {
            const fromIdx = prev.findIndex((t) => t.id === dragTabId);
            const toIdx = prev.findIndex((t) => t.id === dragOverTabId);
            if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return prev;
            const next = [...prev];
            const [moved] = next.splice(fromIdx, 1);
            next.splice(toIdx, 0, moved);
            return next;
          });
        }
      }
      dragStartRef.current = null;
      lastHoverTargetRef.current = null;
      setDragTabId(null);
      setDragOverTabId(null);
      setGroupReadyTabId(null);
      setDragGhostPos(null);
      setTimeout(() => { didDragTabRef.current = false; }, 60);
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [view, dragTabId, dragOverTabId, groupReadyTabId, normalTabs, groups]);

  const draggedTabObj = dragTabId ? normalTabs.find((t) => t.id === dragTabId) : null;
  const activeGroupObj = expandedGroupId ? groups.find((g) => g.id === expandedGroupId) : null;
  const currentResultTab: SearchResultTab = activeTab?.resultTab || 'all';
  const totalBadgeCount = isHideMode ? hideTabs.length : normalTabs.length;

  return (
    <div className={`shs-root ${isHideMode ? 'hide-mode' : ''}`}>
      <input
        ref={lensInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          if (lensPreview && lensPreview.startsWith('blob:')) {
            try { URL.revokeObjectURL(lensPreview); } catch {}
          }
          setLensFile(f);
          setLensPreview(URL.createObjectURL(f));
        }}
      />

      {/* ========== 1. NEW TAB HOME ========== */}
      {view === 'home' && (
        <div
          className="shs-home"
          style={{ backgroundImage: `url(${wallpaperUrl})` }}
        >
          <div className={`shs-home-scrim ${isHideMode ? 'hide-scrim' : ''}`} />
          {/* AI Conversations Hamburger Button (ONLY on Home & AI Mode!) */}
          <button
            type="button"
            className="shs-ai-menu-btn"
            aria-label="AI conversations"
            onClick={() => setShowAiDrawer(true)}
          >
            <Menu size={20} />
          </button>
          <div className="shs-home-inner">
            <h1 className="shs-wordmark">{isHideMode ? 'Shinzi Hide' : 'Shinzi'}</h1>
            {isHideMode && (
              <div style={{ textAlign: 'center', color: '#9ca3af', fontSize: 13, marginTop: -12 }}>
                Private tab • History &amp; searches are never saved
              </div>
            )}

            <div
              className="shs-home-pill"
              role="button"
              tabIndex={0}
              onClick={() => {
                setInputValue('');
                setShowTyping(true);
              }}
            >
              <img src="/shinzi-mark.png" alt="Shinzi" className="shs-home-pill-logo" />
              <span className="shs-home-pill-text">Search Shinzi or type URL</span>
              <button
                type="button"
                className="shs-home-pill-icon"
                aria-label="Voice search"
                onClick={(e) => {
                  e.stopPropagation();
                  startVoice();
                }}
              >
                <Mic size={21} />
              </button>
              <button
                type="button"
                className="shs-home-pill-icon"
                aria-label="Search with image"
                onClick={(e) => {
                  e.stopPropagation();
                  openLensPicker();
                }}
              >
                <ImageIcon size={21} />
              </button>
            </div>

            {!isHideMode && (
              <div className="shs-sites-card">
                {recentSites.map((site) => (
                  <button
                    key={site.url}
                    type="button"
                    className="shs-site-chip"
                    onClick={() => void openUrlInTab(site.url, site.title)}
                  >
                    <div className={`shs-site-chip-circle ${site.isShinzi ? 'shinzi-logo' : ''}`}>
                      <img
                        src={site.isShinzi ? '/shinzi-mark.png' : site.favicon || getFaviconForUrl(site.url)}
                        alt=""
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).src = '/shinzi-mark.png';
                        }}
                      />
                    </div>
                    <span>{site.title}</span>
                  </button>
                ))}
              </div>
            )}

            {!isHideMode && recentOpenedTabs.length > 0 && (
              <div className="shs-recent-tabs-card">
                <div className="shs-section-head">
                  <h3>Recent tabs</h3>
                  <button
                    type="button"
                    onClick={() => {
                      setTabSection('normal');
                      setExpandedGroupId(null);
                      setView('tabs');
                    }}
                  >
                    See all
                  </button>
                </div>
                {recentOpenedTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className="shs-recent-tab-row"
                    onClick={() => openExistingTab(tab)}
                  >
                    <div className="shs-recent-tab-icon">
                      {tab.favicon ? (
                        <img
                          src={tab.favicon}
                          alt=""
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).src = '/shinzi-mark.png';
                          }}
                        />
                      ) : (
                        <Search size={16} />
                      )}
                    </div>
                    <div className="shs-recent-tab-text">
                      <strong>{tab.title}</strong>
                      <span>
                        {tab.mode === 'webpage'
                          ? getDomainLabel(tab.url)
                          : `Shinzi Search • ${tab.query}`}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========== 2. SEARCH RESULTS + AI MODE ========== */}
      {view === 'results' && activeTab && (
        <div className="shs-results-wrap">
          <div className="shs-results-brand-row">
            <button
              type="button"
              className="shs-icon-btn shs-results-brand-left"
              aria-label="Back to home"
              onClick={() => {
                updateTab(activeTab.id, { mode: 'home', title: 'New tab' });
                setView('home');
              }}
            >
              <ArrowLeft size={20} />
            </button>
            <button
              type="button"
              className="shs-results-brand"
              onClick={() => {
                updateTab(activeTab.id, { mode: 'home', title: 'New tab' });
                setView('home');
              }}
            >
              Shinzi
            </button>
          </div>

          <div className="shs-results-search-pill">
            <Search size={18} color="#9ca3af" />
            <button
              type="button"
              className="shs-results-query-btn"
              onClick={() => {
                setInputValue(activeTab.query || '');
                setShowTyping(true);
              }}
            >
              {activeTab.query}
            </button>
            <button
              type="button"
              className="shs-icon-btn"
              aria-label="Clear search"
              onClick={() => {
                setInputValue('');
                setShowTyping(true);
              }}
            >
              <X size={18} />
            </button>
            <button type="button" className="shs-icon-btn" aria-label="Voice search" onClick={startVoice}>
              <Mic size={19} />
            </button>
          </div>

          {/* Category Tabs — AI Mode + All + Images + Videos + Short videos + News (no Maps) */}
          <div className="shs-tabs-strip">
            {(
              [
                ['ai', 'AI Mode'],
                ['all', 'All'],
                ['images', 'Images'],
                ['videos', 'Videos'],
                ['shorts', 'Short videos'],
                ['news', 'News'],
              ] as [SearchResultTab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`shs-tab-pill ${currentResultTab === id ? 'active' : ''}`}
                onClick={() => switchToResultTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="shs-results-scroll">
            {/* AI MODE TAB */}
            {currentResultTab === 'ai' && (
              <div className="shs-ai-mode-wrap">
                {/* Top-left AI History Drawer Trigger (ONLY in AI Mode + Home!) */}
                <button
                  type="button"
                  className="shs-ai-menu-btn"
                  aria-label="AI conversations"
                  onClick={() => setShowAiDrawer(true)}
                >
                  <Menu size={20} />
                </button>

                {/* Hidden inputs for Gallery / Camera / Files (+ menu) */}
                <input ref={aiGalleryRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => { handleStageAiFile(e.target.files?.[0], 'image'); e.target.value = ''; }} />
                <input ref={aiCameraRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={(e) => { handleStageAiFile(e.target.files?.[0], 'image'); e.target.value = ''; }} />
                <input ref={aiFileRef} type="file" accept="*/*" style={{ display: 'none' }} onChange={(e) => { handleStageAiFile(e.target.files?.[0], 'file'); e.target.value = ''; }} />
                {aiMessages.length === 0 && aiOverviewLoading && (
                  <>
                    <div className="shs-ai-user-bubble">{activeTab.query}</div>
                    <div className="shs-ai-overview">
                      <div className="shs-ai-head">
                        <div className="shs-ai-head-left">
                          <span className="shs-ai-spark"><Sparkles size={17} /></span>
                          <span>Shinzi AI</span>
                        </div>
                        <span className="shs-ai-gen-label">Generating…</span>
                      </div>
                      <div className="shs-ai-shimmer"><i /><i /><i /></div>
                    </div>
                  </>
                )}

                {aiMessages.map((msg) =>
                  msg.role === 'user' ? (
                    <div key={msg.id} className="shs-ai-user-bubble">{msg.content}</div>
                  ) : (
                    <div key={msg.id} className="shs-ai-overview">
                      <div className="shs-ai-head">
                        <div className="shs-ai-head-left">
                          <span className="shs-ai-spark"><Sparkles size={17} /></span>
                          <span>Shinzi AI</span>
                        </div>
                        <button
                          type="button"
                          className="shs-ai-foot-btn"
                          onClick={() => {
                            void navigator.clipboard?.writeText(msg.content);
                            showSnack('Copied');
                          }}
                        >
                          <Copy size={13} />
                          Copy
                        </button>
                      </div>
                      <div className="shs-ai-body">{renderAiText(msg.content)}</div>
                      {msg.sources && msg.sources.length > 0 && (
                        <div className="shs-ai-sources">
                          {msg.sources.map((s) => (
                            <button
                              key={s.url}
                              type="button"
                              className="shs-ai-source-chip"
                              onClick={() => void openUrlInTab(s.url, s.title)}
                            >
                              <img src={s.favicon || getFaviconForUrl(s.url)} alt="" />
                              <span>{s.domain}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                )}

                {aiSending && (
                  <div className="shs-ai-overview">
                    <div className="shs-ai-head">
                      <div className="shs-ai-head-left">
                        <span className="shs-ai-spark"><Sparkles size={17} /></span>
                        <span>Shinzi AI</span>
                      </div>
                      <span className="shs-ai-gen-label">Generating…</span>
                    </div>
                    <div className="shs-ai-shimmer"><i /><i /><i /></div>
                  </div>
                )}

                {!aiOverviewLoading && aiMessages.length === 0 && aiOverviewError && (
                  <div className="shs-empty-state">
                    <Sparkles size={34} color="#8ab4f8" />
                    <h3>{aiOverviewError}</h3>
                    <button
                      type="button"
                      className="shs-empty-btn"
                      onClick={() => void fetchAiOverview(activeTab.query || '')}
                    >
                      Try again
                    </button>
                  </div>
                )}

                {aiAttachments.length > 0 && (
                  <div className="shs-ai-staged-tray">
                    {aiAttachments.map((att) => (
                      <div key={att.id} className={`shs-ai-staged-chip ${att.kind === 'image' ? 'img-only' : ''}`}>
                        {att.kind === 'image' && att.previewUrl ? (
                          <img src={att.previewUrl} alt={att.name} />
                        ) : (
                          <>
                            <Paperclip size={15} />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{att.name}</span>
                          </>
                        )}
                        <button
                          type="button"
                          className="shs-ai-staged-x"
                          aria-label="Remove attachment"
                          onClick={() => setAiAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <form
                  className="shs-ai-followup-bar"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendAiFollowup(aiFollowup);
                  }}
                >
                  <button
                    type="button"
                    className="shs-ai-plus-btn"
                    aria-label="Attach image, camera, or file"
                    onClick={() => setShowAiAttach(true)}
                  >
                    <Plus size={19} />
                  </button>
                  <input
                    value={aiFollowup}
                    placeholder="Ask a follow-up…"
                    onChange={(e) => setAiFollowup(e.target.value)}
                  />
                  <button type="button" className="shs-icon-btn" onClick={startVoice} aria-label="Voice">
                    <Mic size={18} />
                  </button>
                  <button
                    type="submit"
                    className="shs-ai-send-btn"
                    disabled={aiSending || (!aiFollowup.trim() && aiAttachments.length === 0)}
                    aria-label="Send"
                  >
                    <Send size={16} />
                  </button>
                </form>
              </div>
            )}

            {currentResultTab !== 'ai' && loadingResults && (
              <div className="shs-loading">
                <div className="shs-spin" />
                <span>Searching Shinzi…</span>
              </div>
            )}

            {currentResultTab !== 'ai' && !loadingResults && searchError && (
              <div className="shs-empty-state">
                <Globe size={36} />
                <h3>{searchError}</h3>
                <button
                  type="button"
                  className="shs-empty-btn"
                  onClick={() => void fetchSearchMode(activeTab.query || '', currentResultTab, true)}
                >
                  Try again
                </button>
              </div>
            )}

            {/* ALL TAB (with persistent AI Overview card — never disappears silently!) */}
            {!loadingResults && !searchError && currentResultTab === 'all' && (
              <>
                {(aiOverviewLoading || aiOverviewText || aiOverviewError) && (
                  <div className="shs-ai-overview">
                    <div className="shs-ai-head">
                      <div className="shs-ai-head-left">
                        <span className="shs-ai-spark"><Sparkles size={17} /></span>
                        <span>AI Overview</span>
                      </div>
                      {aiOverviewLoading ? (
                        <span className="shs-ai-gen-label">Generating…</span>
                      ) : aiOverviewText ? (
                        <button
                          type="button"
                          className="shs-ai-foot-btn"
                          onClick={() => {
                            void navigator.clipboard?.writeText(aiOverviewText);
                            showSnack('Copied');
                          }}
                        >
                          <Copy size={12} />
                          Copy
                        </button>
                      ) : null}
                    </div>

                    {aiOverviewLoading ? (
                      <div className="shs-ai-shimmer"><i /><i /><i /></div>
                    ) : aiOverviewError && !aiOverviewText ? (
                      <div className="shs-ai-foot" style={{ justifyContent: 'space-between' }}>
                        <span style={{ fontSize: 13, color: '#9ca3af' }}>{aiOverviewError}</span>
                        <button
                          type="button"
                          className="shs-ai-foot-btn"
                          onClick={() => void fetchAiOverview(activeTab.query || '')}
                        >
                          Try again
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className={`shs-ai-body ${aiOverviewExpanded ? '' : 'collapsed'}`}>
                          {renderAiText(aiOverviewText)}
                        </div>
                        {aiOverviewSources.length > 0 && (
                          <div className="shs-ai-sources">
                            {aiOverviewSources.map((s) => (
                              <button
                                key={s.url}
                                type="button"
                                className="shs-ai-source-chip"
                                onClick={() => void openUrlInTab(s.url, s.title)}
                              >
                                <img src={s.favicon || getFaviconForUrl(s.url)} alt="" />
                                <span>{s.domain}</span>
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="shs-ai-foot">
                          <button
                            type="button"
                            className="shs-ai-expand-btn"
                            onClick={() => setAiOverviewExpanded((v) => !v)}
                          >
                            {aiOverviewExpanded ? 'Show less' : 'Show more'}
                          </button>
                          <button
                            type="button"
                            className="shs-ai-foot-btn"
                            onClick={() => switchToResultTab('ai')}
                          >
                            <Sparkles size={13} />
                            AI Mode
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {webPayload?.wiki && (
                  <button
                    type="button"
                    className="shs-wiki-card"
                    onClick={() =>
                      webPayload.wiki?.url && void openUrlInTab(webPayload.wiki.url, webPayload.wiki.title)
                    }
                  >
                    {webPayload.wiki.thumbnail && <img src={webPayload.wiki.thumbnail} alt="" />}
                    <div className="shs-wiki-body">
                      <h4>{webPayload.wiki.title}</h4>
                      <p>{webPayload.wiki.extract}</p>
                      <span>{webPayload.wiki.source}</span>
                    </div>
                  </button>
                )}

                {imagesData.length > 0 && (
                  <>
                    <div className="shs-inline-head">
                      <h4>Images</h4>
                      <button type="button" onClick={() => switchToResultTab('images')}>
                        View all
                      </button>
                    </div>
                    <div className="shs-inline-images">
                      {imagesData.slice(0, 10).map((img) => (
                        <button
                          key={img.id}
                          type="button"
                          className="shs-inline-img-card"
                          onPointerDown={() => startImageHold(img)}
                          onPointerUp={cancelImageHold}
                          onPointerLeave={cancelImageHold}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setCtxImage(img);
                          }}
                          onClick={() => {
                            if (imgHeldRef.current) return;
                            setSelectedImage(img);
                          }}
                        >
                          <img src={img.thumbUrl} alt="" loading="lazy" />
                          <span>{img.title}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {(webPayload?.web || []).map((item, idx) => (
                  <button
                    key={`${item.url}_${idx}`}
                    type="button"
                    className="shs-web-card"
                    onClick={() => void openUrlInTab(item.url, item.title)}
                  >
                    <div className="shs-web-source">
                      <img
                        src={item.favicon || getFaviconForUrl(item.url)}
                        alt=""
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).src = '/shinzi-mark.png';
                        }}
                      />
                      <div className="shs-web-source-meta">
                        <strong>{item.domain}</strong>
                        <span>{item.url}</span>
                      </div>
                    </div>
                    <div className="shs-web-title">{item.title}</div>
                    {item.snippet && <div className="shs-web-snippet">{item.snippet}</div>}
                  </button>
                ))}

                {videosData.length > 0 && (
                  <>
                    <div className="shs-inline-head">
                      <h4>Videos</h4>
                      <button type="button" onClick={() => switchToResultTab('videos')}>
                        View all
                      </button>
                    </div>
                    <div className="shs-video-list">
                      {videosData.slice(0, 5).map((v) => (
                        <button
                          key={v.videoId}
                          type="button"
                          className="shs-video-row"
                          onClick={() => setSelectedVideo(v)}
                        >
                          <div className="shs-video-thumb">
                            <img src={v.thumb} alt="" loading="lazy" />
                            {v.duration && <span className="shs-video-dur">{v.duration}</span>}
                          </div>
                          <div className="shs-video-info">
                            <strong>{v.title}</strong>
                            <span>YouTube · {v.channel}</span>
                            {(v.published || v.views) && (
                              <span>{[v.published, v.views].filter(Boolean).join(' · ')}</span>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {(webPayload?.related || []).length > 0 && (
                  <div className="shs-related-list">
                    <h4>Related searches</h4>
                    {webPayload!.related!.map((rq) => (
                      <button
                        key={rq}
                        type="button"
                        className="shs-related-row"
                        onClick={() => executeQueryOrUrl(rq)}
                      >
                        <Search size={16} color="#9ca3af" />
                        <span>{rq}</span>
                      </button>
                    ))}
                  </div>
                )}

                {(webPayload?.web || []).length === 0 &&
                  !webPayload?.wiki &&
                  imagesData.length === 0 &&
                  videosData.length === 0 && (
                    <div className="shs-empty-state">
                      <Search size={36} />
                      <h3>No results found</h3>
                      <p>Try a different keyword or check your connection.</p>
                    </div>
                  )}
              </>
            )}

            {/* IMAGES TAB (50-64 results + Long-press Chrome menu!) */}
            {!loadingResults && !searchError && currentResultTab === 'images' && (
              <div className="shs-img-grid">
                {imagesData.map((img) => {
                  const saved = isBookmarked(img.pageUrl || img.imageUrl);
                  return (
                    <button
                      key={img.id}
                      type="button"
                      className="shs-img-card"
                      onPointerDown={() => startImageHold(img)}
                      onPointerUp={cancelImageHold}
                      onPointerLeave={cancelImageHold}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setCtxImage(img);
                      }}
                      onClick={() => {
                        if (imgHeldRef.current) return;
                        setSelectedImage(img);
                      }}
                    >
                      <div className="shs-img-card-thumb">
                        <img src={img.thumbUrl} alt="" loading="lazy" />
                      </div>
                      <div className="shs-img-card-meta">
                        <div className="shs-img-card-text">
                          <strong>{img.title}</strong>
                          <span>{img.domain}</span>
                        </div>
                        <span
                          role="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleBookmark({
                              title: img.title,
                              url: img.pageUrl || img.imageUrl,
                              domain: img.domain,
                              thumbUrl: img.thumbUrl,
                              kind: 'image',
                            });
                          }}
                          style={{ padding: 4, color: saved ? '#a8c7fa' : '#9ca3af' }}
                        >
                          {saved ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* VIDEOS TAB */}
            {!loadingResults && !searchError && currentResultTab === 'videos' && (
              <div className="shs-video-list">
                {videosData.map((v) => (
                  <button
                    key={v.videoId}
                    type="button"
                    className="shs-video-row"
                    onClick={() => setSelectedVideo(v)}
                  >
                    <div className="shs-video-thumb">
                      <img src={v.thumb} alt="" loading="lazy" />
                      {v.duration && <span className="shs-video-dur">{v.duration}</span>}
                    </div>
                    <div className="shs-video-info">
                      <strong>{v.title}</strong>
                      <span>YouTube · {v.channel}</span>
                      {(v.published || v.views) && (
                        <span>{[v.published, v.views].filter(Boolean).join(' · ')}</span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* SHORT VIDEOS TAB */}
            {!loadingResults && !searchError && currentResultTab === 'shorts' && (
              <div className="shs-shorts-grid">
                {shortsData.map((v) => (
                  <button
                    key={v.videoId}
                    type="button"
                    className="shs-short-card"
                    onClick={() => setSelectedVideo(v)}
                  >
                    <div className="shs-short-thumb">
                      <img src={v.thumb} alt="" loading="lazy" />
                      <span className="shs-video-dur">
                        <Play size={10} style={{ display: 'inline', marginRight: 3 }} />
                        {v.duration || 'Short'}
                      </span>
                    </div>
                    <strong>{v.title}</strong>
                    <span>YouTube · {v.channel}</span>
                  </button>
                ))}
              </div>
            )}

            {/* NEWS TAB */}
            {!loadingResults && !searchError && currentResultTab === 'news' && (
              <>
                {newsData.map((n, idx) => (
                  <button
                    key={`${n.url}_${idx}`}
                    type="button"
                    className="shs-web-card"
                    onClick={() => void openUrlInTab(n.url, n.title)}
                  >
                    <div className="shs-web-source">
                      <div className="shs-web-source-meta">
                        <strong>{n.source}</strong>
                        <span>{n.published}</span>
                      </div>
                    </div>
                    <div className="shs-web-title" style={{ color: '#f3f4f6' }}>
                      {n.title}
                    </div>
                  </button>
                ))}
              </>
            )}
          </div>
        </div>
      )}

      {/* ========== 3. IN-APP WEBPAGE VIEWER (with clean dark card for blocked sites!) ========== */}
      {view === 'webpage' && activeTab?.url && (
        <div className="shs-web-viewer">
          <div className="shs-address-bar">
            <button
              type="button"
              className="shs-icon-btn"
              aria-label="Back"
              onClick={() => {
                if (activeTab.query) {
                  updateTab(activeTab.id, { mode: 'results' });
                  setView('results');
                } else {
                  updateTab(activeTab.id, { mode: 'home', title: 'New tab' });
                  setView('home');
                }
              }}
            >
              <ArrowLeft size={20} />
            </button>
            <button
              type="button"
              className="shs-address-pill"
              onClick={() => {
                setInputValue(activeTab.url || '');
                setShowTyping(true);
              }}
            >
              <Globe size={15} />
              <span>{getDomainLabel(activeTab.url)}</span>
            </button>
            <button
              type="button"
              className="shs-icon-btn"
              aria-label="Bookmark"
              onClick={() =>
                toggleBookmark({
                  title: activeTab.title,
                  url: activeTab.url!,
                  domain: getDomainLabel(activeTab.url),
                  favicon: activeTab.favicon,
                  kind: 'site',
                })
              }
            >
              <Star
                size={19}
                fill={isBookmarked(activeTab.url) ? '#facc15' : 'none'}
                color={isBookmarked(activeTab.url) ? '#facc15' : '#e5e7eb'}
              />
            </button>
            <button
              type="button"
              className="shs-icon-btn"
              aria-label="Open external"
              onClick={() => window.open(activeTab.url, '_blank', 'noopener,noreferrer')}
            >
              <ExternalLink size={19} />
            </button>
          </div>

          {isLikelyIframeBlocked(activeTab.url) ? (
            <div className="shs-blocked-card-wrap">
              <div className="shs-blocked-card-icon">
                <img
                  src={activeTab.favicon || getFaviconForUrl(activeTab.url)}
                  alt=""
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).src = '/shinzi-mark.png';
                  }}
                />
              </div>
              <h3>{activeTab.title || getDomainLabel(activeTab.url)}</h3>
              <p>
                {getDomainLabel(activeTab.url)} blocks embedded browser previews for security. Open it directly in your browser (or inside Chrome Custom Tabs on the latest Shinzi APK).
              </p>
              <button
                type="button"
                className="shs-empty-btn"
                onClick={() => window.open(activeTab.url, '_blank', 'noopener,noreferrer')}
              >
                <ExternalLink size={17} />
                Open Website
              </button>
            </div>
          ) : (
            <div className="shs-iframe-wrap">
              <iframe
                key={iframeKey}
                src={activeTab.url}
                title={activeTab.title}
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
              />
              <div className="shs-iframe-fallback">
                <span>If this website blocks in-app view, open it directly:</span>
                <button
                  type="button"
                  onClick={() => window.open(activeTab.url, '_blank', 'noopener,noreferrer')}
                >
                  Open
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========== 4. TABS SWITCHER + COLORED GROUP CARDS + SHINZI HIDE (VID-20261222-WA0002) ========== */}
      {view === 'tabs' && (
        <div className="shs-tabs-view">
          {expandedGroupId && activeGroupObj ? (
            <div className="shs-group-detail-header">
              <button
                type="button"
                className="shs-icon-btn"
                aria-label="Back to all tabs"
                onClick={() => setExpandedGroupId(null)}
              >
                <ArrowLeft size={21} />
              </button>
              <span className="shs-group-dot" style={{ background: activeGroupObj.color }} />
              <strong>{activeGroupObj.name}</strong>
              <button
                type="button"
                className="shs-icon-btn"
                aria-label="New tab in group"
                onClick={() => createNewTab(false, true, activeGroupObj.id)}
              >
                <Plus size={21} />
              </button>
              <button
                type="button"
                className="shs-icon-btn"
                aria-label="Ungroup"
                onClick={() => {
                  setNormalTabs((prev) =>
                    prev.map((t) =>
                      t.groupId === activeGroupObj.id ? { ...t, groupId: null } : t
                    )
                  );
                  setGroups((prev) => prev.filter((g) => g.id !== activeGroupObj.id));
                  setExpandedGroupId(null);
                  showSnack('Ungrouped tabs');
                }}
              >
                <Trash2 size={18} />
              </button>
            </div>
          ) : (
            <div className="shs-tabs-topbar">
              <button
                type="button"
                className="shs-tabs-plus-btn"
                aria-label="New tab"
                onClick={() => createNewTab(tabSection === 'hide', true)}
              >
                <Plus size={22} />
              </button>

              <div className="shs-tabs-switcher-pill">
                <button
                  type="button"
                  className={`shs-tabs-seg ${tabSection === 'normal' ? 'active' : ''}`}
                  aria-label="Open tabs"
                  onClick={() => {
                    setTabSection('normal');
                    setExpandedGroupId(null);
                  }}
                >
                  <span className="shs-tab-count-box">{normalTabs.length}</span>
                </button>
                <button
                  type="button"
                  className={`shs-tabs-seg ${tabSection === 'groups' ? 'active' : ''}`}
                  aria-label="Tab groups"
                  onClick={() => {
                    setTabSection('groups');
                    setExpandedGroupId(null);
                  }}
                >
                  <LayoutGrid size={20} />
                </button>
                <button
                  type="button"
                  className={`shs-tabs-seg ${tabSection === 'hide' ? 'active' : ''}`}
                  aria-label="Shinzi Hide"
                  onClick={() => {
                    setTabSection('hide');
                    setExpandedGroupId(null);
                  }}
                >
                  <SpyIcon size={20} />
                </button>
              </div>

              <button
                type="button"
                className="shs-icon-btn"
                aria-label="Tab options"
                onClick={() => setShowTabsMenu(true)}
              >
                <MoreVertical size={20} />
              </button>
            </div>
          )}

          <div
            className="shs-tabs-search-input"
            onClick={() => {
              setShowTabSearchOverlay(true);
              setTimeout(() => tabSearchOverlayInputRef.current?.focus(), 60);
            }}
          >
            <Search size={18} color="#9ca3af" />
            <input
              placeholder="Search your tabs"
              value={tabSearch}
              readOnly
              onFocus={() => {
                setShowTabSearchOverlay(true);
                setTimeout(() => tabSearchOverlayInputRef.current?.focus(), 60);
              }}
            />
            {tabSearch && (
              <button
                type="button"
                className="shs-icon-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setTabSearch('');
                }}
              >
                <X size={16} />
              </button>
            )}
          </div>

          {tabSection === 'groups' ? (
            <div className="shs-groups-list">
              {groups.length === 0 ? (
                <div className="shs-empty-state">
                  <LayoutGrid size={38} />
                  <h3>No tab groups yet</h3>
                  <p>Hold &amp; drag one tab onto another tab to create a colored group.</p>
                </div>
              ) : (
                groups.map((grp) => {
                  const gTabs = normalTabs.filter((t) => t.groupId === grp.id);
                  return (
                    <div
                      key={grp.id}
                      className="shs-group-card"
                      onClick={() => {
                        setExpandedGroupId(grp.id);
                        setTabSection('normal');
                      }}
                    >
                      <div className="shs-group-mosaic">
                        {[0, 1, 2, 3].map((i) => (
                          <div key={i} className="shs-group-mosaic-cell">
                            {gTabs[i] && <img src={gTabs[i].favicon || '/shinzi-mark.png'} alt="" />}
                          </div>
                        ))}
                      </div>
                      <div className="shs-group-card-info">
                        <strong style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                          <span className="shs-group-dot" style={{ background: grp.color }} />
                          {grp.name}
                        </strong>
                        <span>{gTabs.length} tab{gTabs.length === 1 ? '' : 's'}</span>
                      </div>
                      <button
                        type="button"
                        className="shs-icon-btn"
                        aria-label="Delete group"
                        onClick={(e) => {
                          e.stopPropagation();
                          setNormalTabs((prev) =>
                            prev.map((t) => (t.groupId === grp.id ? { ...t, groupId: null } : t))
                          );
                          setGroups((prev) => prev.filter((g) => g.id !== grp.id));
                          showSnack('Ungrouped tabs');
                        }}
                      >
                        <Trash2 size={18} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          ) : tabSection === 'hide' && filteredHideTabs.length === 0 ? (
            <div className="shs-empty-state">
              <SpyIcon size={46} />
              <h3>Shinzi Hide</h3>
              <p>Private tabs aren&apos;t saved to history, recent tabs, or bookmarks.</p>
              <button
                type="button"
                className="shs-empty-btn"
                onClick={() => createNewTab(true, true)}
              >
                <Plus size={18} />
                New Hide tab
              </button>
            </div>
          ) : (
            <div className={`shs-tabs-grid ${dragTabId ? 'is-dragging' : ''}`}>
              {tabSection === 'hide'
                ? filteredHideTabs.map((tab) => {
                    const isActive = tab.id === activeTabId && isHideMode;
                    return (
                      <div
                        key={tab.id}
                        className={`shs-tab-card hide-card ${isActive ? 'active' : ''}`}
                        onClick={() => openExistingTab(tab)}
                      >
                        <div className="shs-tab-card-head">
                          <img
                            src={tab.favicon || '/shinzi-mark.png'}
                            alt=""
                            className={!tab.favicon ? 'shinzi-tab-ico' : undefined}
                          />
                          <span>{tab.title}</span>
                          <button
                            type="button"
                            className="shs-tab-close"
                            aria-label="Close tab"
                            onClick={(e) => {
                              e.stopPropagation();
                              closeTab(tab);
                            }}
                          >
                            <X size={15} />
                          </button>
                        </div>
                        <div className="shs-tab-card-body">
                          <img src="/shinzi-mark.png" alt="" style={{ width: 32, height: 32, opacity: 0.8 }} />
                          <strong>{tab.title}</strong>
                        </div>
                      </div>
                    );
                  })
                : mainGridEntries.map((entry) => {
                    if (entry.kind === 'group') {
                      const { group, tabs: gTabs } = entry;
                      return (
                        <div
                          key={`grp_${group.id}`}
                          data-tab-id={`group:${group.id}`}
                          className={`shs-tab-card group-grid-card ${
                            dragOverTabId === `group:${group.id}` ? 'drag-over' : ''
                          } ${groupReadyTabId === `group:${group.id}` ? 'group-ready' : ''}`}
                          style={{ background: group.color }}
                          onClick={() => {
                            if (didDragTabRef.current) return;
                            setExpandedGroupId(group.id);
                          }}
                        >
                          <div className="shs-tab-card-head">
                            <span className="shs-group-dot" style={{ background: '#111310' }} />
                            <span>{group.name}</span>
                            <button
                              type="button"
                              className="shs-tab-close"
                              aria-label="Group options"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedGroupId(group.id);
                              }}
                            >
                              <MoreVertical size={14} />
                            </button>
                          </div>
                          <div className="shs-group-grid-preview">
                            {[0, 1, 2, 3].map((i) => (
                              <div key={i} className="shs-group-grid-cell">
                                {gTabs[i] && (
                                  <>
                                    <img src={gTabs[i].favicon || '/shinzi-mark.png'} alt="" />
                                    <span>{gTabs[i].title}</span>
                                  </>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    }

                    const tab = entry.tab;
                    const isActive = tab.id === activeTabId && !isHideMode;
                    return (
                      <div
                        key={tab.id}
                        data-tab-id={tab.id}
                        className={`shs-tab-card ${isActive ? 'active' : ''} ${
                          dragTabId === tab.id ? 'dragging' : ''
                        } ${dragOverTabId === tab.id ? 'drag-over' : ''} ${
                          groupReadyTabId === tab.id ? 'group-ready' : ''
                        }`}
                        onPointerDown={(e) => handleTabPointerDown(e, tab)}
                        onClick={() => {
                          if (didDragTabRef.current) return;
                          openExistingTab(tab);
                        }}
                      >
                        <div className="shs-tab-card-head">
                          <img
                            src={tab.favicon || '/shinzi-mark.png'}
                            alt=""
                            className={!tab.favicon ? 'shinzi-tab-ico' : undefined}
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).src = '/shinzi-mark.png';
                            }}
                          />
                          <span>{tab.title}</span>
                          <button
                            type="button"
                            className="shs-tab-close"
                            aria-label="Close tab"
                            onClick={(e) => {
                              e.stopPropagation();
                              closeTab(tab);
                            }}
                          >
                            <X size={15} />
                          </button>
                        </div>
                        <div className="shs-tab-card-body" style={tab.preview ? { padding: 0 } : undefined}>
                          {tab.preview ? (
                            <img src={tab.preview} alt={tab.title} className="shs-tab-snapshot" />
                          ) : tab.mode === 'home' ? (
                            <>
                              <img src="/shinzi-mark.png" alt="" style={{ width: 34, height: 34, opacity: 0.85 }} />
                              <strong>Shinzi</strong>
                            </>
                          ) : tab.mode === 'results' ? (
                            <>
                              <Search size={24} color="#93c5fd" />
                              <strong>{tab.query}</strong>
                              <small>Shinzi Search</small>
                            </>
                          ) : (
                            <>
                              <img
                                src={tab.favicon || '/shinzi-mark.png'}
                                alt=""
                                style={{ width: 28, height: 28, borderRadius: 6 }}
                              />
                              <strong>{tab.title}</strong>
                              <small>{getDomainLabel(tab.url)}</small>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}

              {tabSection === 'normal' && !expandedGroupId && normalTabs.length > 1 && (
                <div className="shs-tab-drag-hint">
                  Hold &amp; drag a tab onto another tab to create a colored group.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Floating ghost card while dragging a tab */}
      {draggedTabObj && dragGhostPos && (
        <div
          className="shs-tab-card shs-tab-drag-ghost"
          style={{
            left: dragGhostPos.x,
            top: dragGhostPos.y,
            width: dragGhostPos.w,
            height: dragGhostPos.h,
          }}
        >
          <div className="shs-tab-card-head" style={{ background: '#b5df82', color: '#14220a' }}>
            <img src={draggedTabObj.favicon || '/shinzi-mark.png'} alt="" />
            <span>{draggedTabObj.title}</span>
          </div>
          <div className="shs-tab-card-body">
            <strong>{draggedTabObj.title}</strong>
          </div>
        </div>
      )}

      {/* ========== 5. HISTORY VIEW ========== */}
      {view === 'history' && (
        <div className="shs-list-view">
          <div className="shs-list-head">
            <button type="button" className="shs-icon-btn" onClick={() => { if (activeTab) openExistingTab(activeTab); else setView('home'); }}>
              <ArrowLeft size={20} />
            </button>
            <h2>History</h2>
            {history.length > 0 && (
              <button type="button" className="shs-icon-btn" aria-label="Clear history" onClick={deleteBrowsingData}>
                <Trash2 size={19} />
              </button>
            )}
          </div>
          <div className="shs-list-scroll">
            {history.length === 0 ? (
              <div className="shs-empty-state">
                <History size={38} />
                <h3>No history yet</h3>
                <p>Your searches and visited pages appear here.</p>
              </div>
            ) : (
              history.map((h) => (
                <div
                  key={h.id}
                  className="shs-suggest-row"
                  onClick={() => {
                    if (h.type === 'site' && h.url) void openUrlInTab(h.url, h.title);
                    else executeQueryOrUrl(h.query || h.title);
                  }}
                >
                  <div className="shs-suggest-lead">
                    {h.favicon ? <img src={h.favicon} alt="" /> : <Clock size={16} />}
                  </div>
                  <div className="shs-suggest-main">
                    <strong>{h.title}</strong>
                    <span>{h.type === 'site' ? h.domain || h.url : 'Search'}</span>
                  </div>
                  <button
                    type="button"
                    className="shs-suggest-fill"
                    onClick={(e) => {
                      e.stopPropagation();
                      setHistory((prev) => prev.filter((x) => x.id !== h.id));
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ========== 6. BOOKMARKS VIEW ========== */}
      {view === 'bookmarks' && (
        <div className="shs-list-view">
          <div className="shs-list-head">
            <button type="button" className="shs-icon-btn" onClick={() => { if (activeTab) openExistingTab(activeTab); else setView('home'); }}>
              <ArrowLeft size={20} />
            </button>
            <h2>Bookmarks</h2>
          </div>
          <div className="shs-list-scroll">
            {bookmarks.length === 0 ? (
              <div className="shs-empty-state">
                <Star size={38} />
                <h3>No bookmarks yet</h3>
                <p>Tap Save or Star on any site, image, or video to keep it here.</p>
              </div>
            ) : (
              bookmarks.map((b) => (
                <div key={b.id} className="shs-suggest-row" onClick={() => void openUrlInTab(b.url, b.title)}>
                  <div className="shs-suggest-lead">
                    <img src={b.thumbUrl || b.favicon || getFaviconForUrl(b.url)} alt="" />
                  </div>
                  <div className="shs-suggest-main">
                    <strong>{b.title}</strong>
                    <span>{b.domain || getDomainLabel(b.url)}</span>
                  </div>
                  <button
                    type="button"
                    className="shs-suggest-fill"
                    onClick={(e) => {
                      e.stopPropagation();
                      setBookmarks((prev) => prev.filter((x) => x.id !== b.id));
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ========== BOTTOM BAR ========== */}
      {view !== 'tabs' && (
        <div className="shs-bottom-bar">
          <button
            type="button"
            className="shs-bottom-btn"
            aria-label="Search home"
            onClick={() => {
              if (activeTab) updateTab(activeTab.id, { mode: 'home', title: isHideMode ? 'Shinzi Hide' : 'New tab' });
              if (!isHideMode) setWallpaperUrl(pickNextWallpaper());
              setView('home');
            }}
          >
            <Home size={22} />
          </button>
          <button
            type="button"
            className="shs-bottom-btn"
            aria-label="History"
            onClick={() => setView('history')}
          >
            <Clock size={21} />
          </button>
          <button
            type="button"
            className="shs-bottom-btn plus-btn"
            aria-label="New tab"
            onClick={() => createNewTab(isHideMode, true)}
          >
            <Plus size={22} />
          </button>
          <button
            type="button"
            className="shs-bottom-btn"
            aria-label="Switch tabs"
            onClick={() => {
              setTabSection(isHideMode ? 'hide' : 'normal');
              setExpandedGroupId(null);
              setView('tabs');
            }}
          >
            <span className="shs-tab-count-box">{totalBadgeCount}</span>
          </button>
          <button
            type="button"
            className="shs-bottom-btn"
            aria-label="More options"
            onClick={() => setShowMenu(true)}
          >
            <MoreVertical size={22} />
          </button>
        </div>
      )}

      {/* ========== TYPING / HISTORY OVERLAY (NO + on left) ========== */}
      {showTyping && (
        <div className="shs-typing-overlay">
          <form
            className="shs-typing-bar"
            onSubmit={(e) => {
              e.preventDefault();
              executeQueryOrUrl(inputValue);
            }}
          >
            <input
              ref={typingInputRef}
              value={inputValue}
              placeholder="Search Shinzi or type URL"
              onChange={(e) => setInputValue(e.target.value)}
              enterKeyHint="search"
            />
            {inputValue ? (
              <button type="button" className="shs-icon-btn" aria-label="Clear" onClick={() => setInputValue('')}>
                <X size={18} />
              </button>
            ) : (
              <>
                <button type="button" className="shs-icon-btn" aria-label="Voice search" onClick={startVoice}>
                  <Mic size={19} />
                </button>
                <button type="button" className="shs-icon-btn" aria-label="Image search" onClick={openLensPicker}>
                  <ImageIcon size={19} />
                </button>
              </>
            )}
            <button type="button" className="shs-icon-btn" aria-label="Cancel" onClick={() => setShowTyping(false)}>
              <X size={19} />
            </button>
          </form>

          <div className="shs-suggest-list">
            {inputValue.trim() && (
              <button type="button" className="shs-suggest-row" onClick={() => executeQueryOrUrl(inputValue)}>
                <div className="shs-suggest-lead"><Search size={16} /></div>
                <div className="shs-suggest-main"><strong>{inputValue.trim()}</strong></div>
              </button>
            )}
            {suggestions.map((s) => (
              <div key={s} className="shs-suggest-row" onClick={() => executeQueryOrUrl(s)}>
                <div className="shs-suggest-lead"><Search size={16} /></div>
                <div className="shs-suggest-main"><strong>{s}</strong></div>
                <button
                  type="button"
                  className="shs-suggest-fill"
                  onClick={(e) => {
                    e.stopPropagation();
                    setInputValue(s);
                    typingInputRef.current?.focus();
                  }}
                >
                  <ArrowUpLeft size={18} />
                </button>
              </div>
            ))}
            {history
              .filter((h) =>
                inputValue.trim() ? h.title.toLowerCase().includes(inputValue.trim().toLowerCase()) : true
              )
              .slice(0, 14)
              .map((h) => (
                <div
                  key={h.id}
                  className="shs-suggest-row"
                  onClick={() => {
                    if (h.type === 'site' && h.url) void openUrlInTab(h.url, h.title);
                    else executeQueryOrUrl(h.query || h.title);
                  }}
                >
                  <div className="shs-suggest-lead">
                    {h.favicon ? <img src={h.favicon} alt="" /> : <Clock size={16} />}
                  </div>
                  <div className="shs-suggest-main">
                    <strong>{h.title}</strong>
                    {h.type === 'site' && <span>{h.domain}</span>}
                  </div>
                  <button
                    type="button"
                    className="shs-suggest-fill"
                    onClick={(e) => {
                      e.stopPropagation();
                      setInputValue(h.query || h.title);
                      typingInputRef.current?.focus();
                    }}
                  >
                    <ArrowUpLeft size={18} />
                  </button>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* ========== THREE-DOT MENU ========== */}
      {showMenu && (
        <div className="shs-menu-backdrop" onClick={() => setShowMenu(false)}>
          <div className="shs-menu-card" onClick={(e) => e.stopPropagation()}>
            <div className="shs-menu-quick-row">
              <button
                type="button"
                className="shs-icon-btn"
                onClick={() => {
                  setShowMenu(false);
                  if (view === 'webpage' && activeTab?.query) {
                    updateTab(activeTab.id, { mode: 'results' });
                    setView('results');
                  } else if (view !== 'home') {
                    setView('home');
                  }
                }}
              >
                <ArrowLeft size={19} />
              </button>
              <button type="button" className="shs-icon-btn" onClick={() => setShowMenu(false)}>
                <ArrowRight size={19} />
              </button>
              <button
                type="button"
                className="shs-icon-btn"
                onClick={() => {
                  if (activeTab?.url) {
                    toggleBookmark({
                      title: activeTab.title,
                      url: activeTab.url,
                      domain: getDomainLabel(activeTab.url),
                      favicon: activeTab.favicon,
                      kind: 'site',
                    });
                  }
                  setShowMenu(false);
                }}
              >
                <Star size={19} />
              </button>
              <button
                type="button"
                className="shs-icon-btn"
                onClick={() => {
                  setShowMenu(false);
                  if (view === 'results' && activeTab?.query) {
                    void fetchSearchMode(activeTab.query, currentResultTab, true);
                  } else if (view === 'webpage') {
                    setIframeKey((k) => k + 1);
                  }
                }}
              >
                <RefreshCw size={18} />
              </button>
            </div>
            <button type="button" className="shs-menu-item" onClick={() => createNewTab(false, true)}>
              <Plus size={19} /> New tab
            </button>
            <button type="button" className="shs-menu-item" onClick={() => createNewTab(true, true)}>
              <SpyIcon size={19} /> New Hide tab
            </button>
            <button type="button" className="shs-menu-item" onClick={addActiveTabToNewGroup}>
              <FolderPlus size={19} /> Add tab to new group
            </button>
            <button type="button" className="shs-menu-item" onClick={() => { setShowMenu(false); setView('history'); }}>
              <History size={19} /> History
            </button>
            <button
              type="button"
              className="shs-menu-item"
              onClick={() => {
                setShowMenu(false);
                const plugin = (window as any).Capacitor?.Plugins?.ShinziNotification;
                if (plugin?.openDownloads) {
                  void plugin.openDownloads();
                } else {
                  showSnack('Downloads available in Android app');
                }
              }}
            >
              <Download size={19} /> Downloads
            </button>
            <button
              type="button"
              className="shs-menu-item"
              onClick={() => {
                setShowMenu(false);
                if (activeTab?.url) {
                  void openUrlInTab(
                    `https://translate.google.com/translate?sl=auto&tl=en&u=${encodeURIComponent(activeTab.url)}`,
                    `Translated • ${activeTab.title}`
                  );
                } else {
                  showSnack('Open a webpage first to translate');
                }
              }}
            >
              <Languages size={19} /> Translate to English
            </button>
            <button
              type="button"
              className="shs-menu-item shs-menu-check-row"
              onClick={() => {
                const next = !desktopSitePref;
                setDesktopSitePref(next);
                showSnack(next ? 'Desktop site preference ON' : 'Desktop site preference OFF');
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <Monitor size={19} /> Desktop site
              </span>
              <span className={`shs-menu-check-box ${desktopSitePref ? 'on' : ''}`}>
                {desktopSitePref && <Check size={12} />}
              </span>
            </button>
            <button type="button" className="shs-menu-item" onClick={deleteBrowsingData}>
              <Trash2 size={19} /> Delete browsing data
            </button>
            <button type="button" className="shs-menu-item" onClick={() => { setShowMenu(false); setView('bookmarks'); }}>
              <Star size={19} /> Bookmarks
            </button>
            <button
              type="button"
              className="shs-menu-item"
              onClick={() => {
                setShowMenu(false);
                setTabSection('normal');
                setExpandedGroupId(null);
                setView('tabs');
              }}
            >
              <LayoutGrid size={19} /> Recent tabs
            </button>
          </div>
        </div>
      )}

      {/* ========== TABS VIEW THREE-DOT MENU ========== */}
      {showTabsMenu && (
        <div className="shs-menu-backdrop" onClick={() => setShowTabsMenu(false)}>
          <div
            className="shs-menu-card"
            style={{ top: 'calc(env(safe-area-inset-top, 10px) + 54px)', bottom: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <button type="button" className="shs-menu-item" onClick={() => createNewTab(false, true)}>
              <Plus size={19} /> New tab
            </button>
            <button type="button" className="shs-menu-item" onClick={() => createNewTab(true, true)}>
              <SpyIcon size={19} /> New Hide tab
            </button>
            <button
              type="button"
              className="shs-menu-item"
              onClick={() => {
                setShowTabsMenu(false);
                setGroupModal({
                  tabIds: activeTab && !isHideMode ? [activeTab.id] : [],
                  title: `Group ${groups.length + 1}`,
                  color: TAB_GROUP_COLORS[groups.length % TAB_GROUP_COLORS.length],
                });
              }}
            >
              <FolderPlus size={19} /> New tab group
            </button>
            <button
              type="button"
              className="shs-menu-item"
              onClick={() => {
                setShowTabsMenu(false);
                if (tabSection === 'hide') {
                  setHideTabs([]);
                  setActiveHideTabId('');
                } else {
                  const fresh = createEmptyTab(false);
                  setNormalTabs([fresh]);
                  setActiveNormalTabId(fresh.id);
                  setGroups([]);
                }
                showSnack('Closed all tabs');
              }}
            >
              <X size={19} /> Close all tabs
            </button>
            <button type="button" className="shs-menu-item" onClick={deleteBrowsingData}>
              <Trash2 size={19} /> Delete browsing data
            </button>
          </div>
        </div>
      )}

      {/* ========== NEW TAB GROUP MODAL (VID-20261222-WA0002) ========== */}
      {groupModal && (
        <div className="shs-group-modal-backdrop" onClick={() => setGroupModal(null)}>
          <div className="shs-group-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>New tab group</h3>
            <p>Organize related tabs into a colored group.</p>
            <input
              className="shs-group-modal-input"
              placeholder="Title"
              value={groupModal.title}
              maxLength={40}
              autoFocus
              onChange={(e) => setGroupModal({ ...groupModal, title: e.target.value })}
            />
            <div className="shs-group-color-grid">
              {TAB_GROUP_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={`Select color ${color}`}
                  className={`shs-group-color-dot ${groupModal.color === color ? 'selected' : ''}`}
                  style={{ background: color }}
                  onClick={() => setGroupModal({ ...groupModal, color })}
                />
              ))}
            </div>
            <button
              type="button"
              className="shs-group-modal-done"
              onClick={confirmCreateGroupModal}
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* ========== CHROME-STYLE IMAGE LONG-PRESS MENU (VID-20261222-WA0001) ========== */}
      {ctxImage && (
        <div className="shs-ctx-backdrop" onClick={() => setCtxImage(null)}>
          <div className="shs-ctx-card" onClick={(e) => e.stopPropagation()}>
            <div className="shs-ctx-head">
              <img src={ctxImage.thumbUrl} alt="" />
              <div className="shs-ctx-head-text">
                <strong>{ctxImage.title}</strong>
                <span>{ctxImage.domain}</span>
              </div>
            </div>
            <button type="button" className="shs-ctx-item" onClick={() => openImageInNewBgTab(ctxImage)}>
              Open image in new tab
            </button>
            <button
              type="button"
              className="shs-ctx-item"
              onClick={() => {
                const img = ctxImage;
                setCtxImage(null);
                setSelectedImage(img);
              }}
            >
              Preview image
            </button>
            <button type="button" className="shs-ctx-item" onClick={() => void handleCopyImage(ctxImage)}>
              Copy image
            </button>
            <button type="button" className="shs-ctx-item" onClick={() => void handleDownloadImage(ctxImage)}>
              Download image
            </button>
            <button type="button" className="shs-ctx-item" onClick={() => openImageInShinziLens(ctxImage)}>
              Search image with Shinzi Lens
            </button>
            <button
              type="button"
              className="shs-ctx-item"
              onClick={() => {
                const img = ctxImage;
                setCtxImage(null);
                void shareItem(img.title, img.pageUrl || img.imageUrl);
              }}
            >
              Share image
            </button>
          </div>
        </div>
      )}

      {/* ========== IMAGE DETAIL SHEET (24+ related images + long-press!) ========== */}
      {selectedImage && (
        <div className="shs-detail-backdrop" onClick={() => setSelectedImage(null)}>
          <div className="shs-detail-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="shs-detail-head">
              <div className="shs-detail-head-text">
                <strong>{selectedImage.domain}</strong>
                <span>Hold image for download &amp; more</span>
              </div>
              <button type="button" className="shs-icon-btn" onClick={() => setSelectedImage(null)}>
                <X size={20} />
              </button>
            </div>
            <div className="shs-detail-body" ref={detailBodyRef}>
              <img
                src={selectedImage.imageUrl}
                alt={selectedImage.title}
                className="shs-detail-hero-img"
                onPointerDown={() => startImageHold(selectedImage)}
                onPointerUp={cancelImageHold}
                onPointerLeave={cancelImageHold}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setCtxImage(selectedImage);
                }}
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src = selectedImage.thumbUrl;
                }}
              />
              <div className="shs-detail-title-row">
                <h3>{selectedImage.title}</h3>
                <button
                  type="button"
                  className="shs-visit-btn"
                  onClick={() => void openUrlInTab(selectedImage.pageUrl || selectedImage.imageUrl, selectedImage.title)}
                >
                  Visit &gt;
                </button>
              </div>
              <div className="shs-detail-actions">
                <button
                  type="button"
                  onClick={() => void shareItem(selectedImage.title, selectedImage.pageUrl || selectedImage.imageUrl)}
                >
                  <Share2 size={17} /> Share
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleBookmark({
                      title: selectedImage.title,
                      url: selectedImage.pageUrl || selectedImage.imageUrl,
                      domain: selectedImage.domain,
                      thumbUrl: selectedImage.thumbUrl,
                      kind: 'image',
                    })
                  }
                >
                  <Bookmark size={17} />
                  {isBookmarked(selectedImage.pageUrl || selectedImage.imageUrl) ? 'Saved' : 'Save'}
                </button>
              </div>

              {imagesData.length > 1 && (
                <div style={{ padding: '0 12px' }}>
                  <div className="shs-img-grid">
                    {imagesData
                      .filter((x) => x.id !== selectedImage.id)
                      .slice(0, 28)
                      .map((rel) => (
                        <button
                          key={rel.id}
                          type="button"
                          className="shs-img-card"
                          onPointerDown={() => startImageHold(rel)}
                          onPointerUp={cancelImageHold}
                          onPointerLeave={cancelImageHold}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setCtxImage(rel);
                          }}
                          onClick={() => {
                            if (imgHeldRef.current) return;
                            setSelectedImage(rel);
                          }}
                        >
                          <div className="shs-img-card-thumb">
                            <img src={rel.thumbUrl} alt="" loading="lazy" />
                          </div>
                          <div className="shs-img-card-text">
                            <strong>{rel.title}</strong>
                            <span>{rel.domain}</span>
                          </div>
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========== VIDEO PREVIEW SHEET ========== */}
      {selectedVideo && (
        <div className="shs-detail-backdrop" onClick={() => setSelectedVideo(null)}>
          <div className="shs-detail-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="shs-detail-head">
              <div className="shs-detail-head-text">
                <strong>{selectedVideo.channel}</strong>
                <span>YouTube {selectedVideo.published ? `· ${selectedVideo.published}` : ''}</span>
              </div>
              <button type="button" className="shs-icon-btn" onClick={() => setSelectedVideo(null)}>
                <X size={20} />
              </button>
            </div>
            <div className="shs-detail-body">
              <iframe
                className="shs-detail-video-frame"
                src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(selectedVideo.videoId)}?autoplay=1`}
                title={selectedVideo.title}
                allow="autoplay; encrypted-media; picture-in-picture"
                allowFullScreen
              />
              <div className="shs-detail-title-row">
                <h3>{selectedVideo.title}</h3>
                <button
                  type="button"
                  className="shs-visit-btn"
                  onClick={() => window.open(selectedVideo.url, '_blank', 'noopener,noreferrer')}
                >
                  Visit
                </button>
              </div>
              <div className="shs-detail-actions">
                <button type="button" onClick={() => void shareItem(selectedVideo.title, selectedVideo.url)}>
                  <Share2 size={17} /> Share
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleBookmark({
                      title: selectedVideo.title,
                      url: selectedVideo.url,
                      domain: 'youtube.com',
                      thumbUrl: selectedVideo.thumb,
                      kind: 'video',
                    })
                  }
                >
                  <Bookmark size={17} />
                  {isBookmarked(selectedVideo.url) ? 'Saved' : 'Save'}
                </button>
              </div>

              {(webPayload?.related || []).length > 0 && (
                <div className="shs-related-list" style={{ padding: '0 14px' }}>
                  <h4>Related topics</h4>
                  {webPayload!.related!.slice(0, 8).map((rq) => (
                    <button
                      key={rq}
                      type="button"
                      className="shs-related-row"
                      onClick={() => {
                        setSelectedVideo(null);
                        executeQueryOrUrl(rq);
                      }}
                    >
                      <Search size={16} color="#9ca3af" />
                      <span>{rq}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========== VOICE SEARCH OVERLAY ========== */}
      {showVoice && (
        <div className="shs-voice-backdrop" onClick={stopVoice}>
          <div className="shs-voice-card" onClick={(e) => e.stopPropagation()}>
            <div className="shs-voice-brand">Shinzi</div>
            <div className={`shs-voice-circle ${voiceStatus === 'error' ? 'error' : ''}`}>
              <Mic size={36} />
            </div>
            {voiceStatus === 'listening' ? (
              voiceTranscript ? (
                <div className="shs-voice-transcript">{voiceTranscript}</div>
              ) : (
                <div className="shs-voice-dots"><i /><i /><i /></div>
              )
            ) : (
              <>
                <div className="shs-voice-transcript">{voiceErrorMsg}</div>
                <button type="button" className="shs-voice-retry" onClick={startVoice}>
                  Try again
                </button>
              </>
            )}
            <div className="shs-voice-lang">{navigator.language || 'English'}</div>
          </div>
        </div>
      )}

      {/* ========== SHINZI LENS OVERLAY ========== */}
      {lensPreview && (
        <div className="shs-lens-overlay">
          <div className="shs-lens-topbar">
            <button type="button" className="shs-icon-btn" onClick={closeLens}>
              <ArrowLeft size={22} />
            </button>
            <strong>Shinzi Lens</strong>
            <button type="button" className="shs-icon-btn" onClick={closeLens}>
              <X size={22} />
            </button>
          </div>
          <div className="shs-lens-image-area">
            <img src={lensPreview} alt="Selected for visual search" />
          </div>
          <div className="shs-lens-sheet">
            <div className="shs-lens-handle" />
            <form
              className="shs-lens-ask-pill"
              onSubmit={(e) => {
                e.preventDefault();
                const q = lensQuestion.trim();
                closeLens();
                if (q) executeQueryOrUrl(q, 'ai');
              }}
            >
              <img src="/shinzi-mark.png" alt="" />
              <input
                placeholder="Ask about this image"
                value={lensQuestion}
                onChange={(e) => setLensQuestion(e.target.value)}
              />
              <button
                type="button"
                className="shs-icon-btn"
                onClick={() => {
                  closeLens();
                  startVoice();
                }}
              >
                <Mic size={19} />
              </button>
            </form>
            <div className="shs-lens-actions">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  window.open('https://lens.google.com/', '_blank', 'noopener,noreferrer');
                  closeLens();
                }}
              >
                <ExternalLink size={15} />
                Open Google Lens
              </button>
              {lensFile && (
                <button type="button" disabled={lensSaving} onClick={() => void handleSaveLensToDrive()}>
                  <Upload size={15} />
                  {lensSaving ? 'Saving…' : 'Save to Drive'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========== AI THREADS SIDEBAR DRAWER (IMG-20261223-WA0002) ========== */}
      {showAiDrawer && (
        <div className="shs-ai-drawer-backdrop" onClick={() => setShowAiDrawer(false)}>
          <div className="shs-ai-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="shs-ai-drawer-search">
              <Search size={16} color="#9ca3af" />
              <input
                placeholder="Search threads"
                value={aiDrawerSearch}
                onChange={(e) => setAiDrawerSearch(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="shs-ai-new-thread-btn"
              onClick={() => {
                setShowAiDrawer(false);
                setActiveThreadId(null);
                setAiMessages([]);
                setAiOverviewText('');
                setAiOverviewSources([]);
                setAiOverviewError(null);
                setInputValue('');
                setShowTyping(true);
              }}
            >
              <SquarePen size={18} />
              New thread
            </button>
            <div className="shs-ai-drawer-label">Recent</div>
            <div className="shs-ai-drawer-list">
              {aiThreads.filter((t) =>
                aiDrawerSearch.trim()
                  ? t.title.toLowerCase().includes(aiDrawerSearch.trim().toLowerCase())
                  : true
              ).length === 0 ? (
                <div style={{ padding: '16px 12px', fontSize: 13, color: '#9ca3af' }}>
                  Your AI conversations will be saved here.
                </div>
              ) : (
                aiThreads
                  .filter((t) =>
                    aiDrawerSearch.trim()
                      ? t.title.toLowerCase().includes(aiDrawerSearch.trim().toLowerCase())
                      : true
                  )
                  .map((thr) => (
                    <div
                      key={thr.id}
                      className={`shs-ai-thread-row ${activeThreadId === thr.id ? 'active' : ''}`}
                      onClick={() => {
                        setShowAiDrawer(false);
                        setActiveThreadId(thr.id);
                        setAiMessages(thr.messages);
                        setAiOverviewQuery(thr.title);
                        const lastAi = [...thr.messages].reverse().find((m) => m.role === 'assistant');
                        setAiOverviewText(lastAi?.content || '');
                        setAiOverviewSources(lastAi?.sources || []);
                        let targetId = activeTab?.id;
                        if (!targetId) {
                          const nt = createEmptyTab(false);
                          targetId = nt.id;
                          setNormalTabs([nt]);
                          setActiveNormalTabId(nt.id);
                        }
                        updateTab(targetId, { title: thr.title, mode: 'results', query: thr.title, resultTab: 'ai' }, false);
                        setView('results');
                      }}
                    >
                      <span>{thr.title}</span>
                      {thr.thumb && <img src={thr.thumb} alt="" />}
                      <button
                        type="button"
                        className="shs-icon-btn"
                        style={{ width: 28, height: 28 }}
                        aria-label="Delete thread"
                        onClick={(e) => {
                          e.stopPropagation();
                          setAiThreads((prev) => {
                            const next = prev.filter((x) => x.id !== thr.id);
                            try { localStorage.setItem(AI_THREADS_KEY, JSON.stringify(next)); } catch {}
                            return next;
                          });
                        }}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========== AI MODE + ATTACHMENT SHEET (Gallery / Camera / Files — Beta) ========== */}
      {showAiAttach && (
        <div className="shs-detail-backdrop" onClick={() => setShowAiAttach(false)}>
          <div className="shs-ai-attach-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="shs-lens-handle" />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px' }}>
              <strong style={{ color: '#fff', fontSize: 15 }}>Add to Shinzi AI</strong>
              <span className="shs-beta-pill">Beta</span>
            </div>
            <div className="shs-ai-attach-row">
              <button
                type="button"
                className="shs-ai-attach-tile"
                onClick={() => { setShowAiAttach(false); aiGalleryRef.current?.click(); }}
              >
                <ImageIcon size={24} />
                <span>Gallery</span>
              </button>
              <button
                type="button"
                className="shs-ai-attach-tile"
                onClick={() => { setShowAiAttach(false); aiCameraRef.current?.click(); }}
              >
                <Camera size={24} />
                <span>Camera</span>
              </button>
              <button
                type="button"
                className="shs-ai-attach-tile"
                onClick={() => { setShowAiAttach(false); aiFileRef.current?.click(); }}
              >
                <Paperclip size={24} />
                <span>Files</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========== CHROME-STYLE "SEARCH YOUR TABS" OVERLAY ========== */}
      {showTabSearchOverlay && (() => {
        const q = tabSearch.trim().toLowerCase();
        const openMatches = normalTabs
          .filter((t) => t.mode !== 'home' || t.url || t.query)
          .filter(
            (t) =>
              !q ||
              (t.title || '').toLowerCase().includes(q) ||
              (t.url || '').toLowerCase().includes(q) ||
              (t.query || '').toLowerCase().includes(q)
          )
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

        const seenUrls = new Set(openMatches.map((t) => (t.url || '').toLowerCase()).filter(Boolean));
        const histMatches = q
          ? history
              .filter((h) => h.url && !seenUrls.has(h.url.toLowerCase()))
              .filter(
                (h) =>
                  (h.title || '').toLowerCase().includes(q) ||
                  (h.url || '').toLowerCase().includes(q) ||
                  (h.query || '').toLowerCase().includes(q)
              )
              .slice(0, 12)
          : [];

        const displayUrl = (u?: string) => (u || '').replace(/^https?:\/\/(www\.)?/i, '');

        return (
          <div className="shs-tab-search-overlay">
            <div className="shs-tab-search-overlay-top">
              <button
                type="button"
                className="shs-icon-btn"
                onClick={() => setShowTabSearchOverlay(false)}
                aria-label="Back"
              >
                <ArrowLeft size={20} />
              </button>
              <input
                ref={tabSearchOverlayInputRef}
                autoFocus
                placeholder="Search your tabs"
                value={tabSearch}
                onChange={(e) => setTabSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && tabSearch.trim()) {
                    const query = tabSearch.trim();
                    setShowTabSearchOverlay(false);
                    setTabSearch('');
                    executeQueryOrUrl(query, 'all');
                  }
                }}
              />
              {tabSearch && (
                <button
                  type="button"
                  className="shs-icon-btn"
                  onClick={() => setTabSearch('')}
                  aria-label="Clear"
                >
                  <X size={18} />
                </button>
              )}
            </div>

            <div className="shs-tab-search-section-label">
              {q ? 'Matching tabs & history' : 'Last open tabs'}
            </div>

            <div className="shs-tab-search-list">
              {openMatches.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className="shs-tab-search-row"
                  onClick={() => {
                    setShowTabSearchOverlay(false);
                    openExistingTab(tab);
                  }}
                >
                  <img src={tab.favicon || (tab.url ? getFaviconForUrl(tab.url) : '/shinzi-mark.png')} alt="" />
                  <div className="shs-tab-search-row-text">
                    <span className="shs-tab-search-row-title">
                      {tab.title || tab.query || (tab.url ? getDomainLabel(tab.url) : 'New tab')}
                    </span>
                    {tab.url && (
                      <span className="shs-tab-search-row-url">{displayUrl(tab.url)}</span>
                    )}
                  </div>
                </button>
              ))}

              {histMatches.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  className="shs-tab-search-row"
                  onClick={() => {
                    setShowTabSearchOverlay(false);
                    setTabSearch('');
                    executeQueryOrUrl(h.url || h.query || '', 'all');
                  }}
                >
                  <img src={h.favicon || (h.url ? getFaviconForUrl(h.url) : '/shinzi-mark.png')} alt="" />
                  <div className="shs-tab-search-row-text">
                    <span className="shs-tab-search-row-title">
                      {h.title || h.query || getDomainLabel(h.url || '')}
                    </span>
                    {h.url && (
                      <span className="shs-tab-search-row-url">{displayUrl(h.url)}</span>
                    )}
                  </div>
                </button>
              ))}

              {/* If user typed something they never opened (e.g. "vercel"): search icon + only the text, no URL */}
              {q && openMatches.length === 0 && histMatches.length === 0 && (
                <button
                  type="button"
                  className="shs-tab-search-row"
                  onClick={() => {
                    const query = tabSearch.trim();
                    setShowTabSearchOverlay(false);
                    setTabSearch('');
                    executeQueryOrUrl(query, 'all');
                  }}
                >
                  <Search size={20} color="#9ca3af" style={{ flexShrink: 0 }} />
                  <div className="shs-tab-search-row-text">
                    <span className="shs-tab-search-row-title">{tabSearch.trim()}</span>
                  </div>
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* ========== SNACKBAR ========== */}
      {snackbar && (
        <div className="shs-snackbar">
          <span>{snackbar.text}</span>
          {snackbar.undo && (
            <button
              type="button"
              onClick={() => {
                snackbar.undo?.();
                setSnackbar(null);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
