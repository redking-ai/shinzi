import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpLeft,
  Bookmark,
  BookmarkCheck,
  Clock,
  ExternalLink,
  FolderPlus,
  Globe,
  History,
  Home,
  Image as ImageIcon,
  LayoutGrid,
  Mic,
  MoreVertical,
  Play,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { pickNextWallpaper } from '../HubHome';
import { useDriveStore } from '../driveStore';
import {
  getDomainLabel,
  getFaviconForUrl,
  looksLikeUrl,
  makeId,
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

// Persistent storage keys (Shinzi Hide tabs are NEVER stored here!)
const TABS_KEY = 'shinzi_search_tabs_v1';
const GROUPS_KEY = 'shinzi_search_groups_v1';
const HISTORY_KEY = 'shinzi_search_history_v1';
const BOOKMARKS_KEY = 'shinzi_search_bookmarks_v1';

const DEFAULT_SHORTCUT_SITES = [
  { title: 'Shinzi', url: 'https://www.shinzi.online', isShinzi: true },
  { title: 'YouTube', url: 'https://m.youtube.com' },
  { title: 'Instagram', url: 'https://www.instagram.com' },
  { title: 'GitHub', url: 'https://github.com' },
  { title: 'Wikipedia', url: 'https://en.m.wikipedia.org' },
];

function createEmptyTab(isHide = false): SearchTab {
  return {
    id: makeId(isHide ? 'hide' : 'tab'),
    title: isHide ? 'Shinzi Hide' : 'New tab',
    mode: 'home',
    resultTab: 'all',
    isHide,
    groupId: null,
    updatedAt: Date.now(),
  };
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed as T;
  } catch {
    return fallback;
  }
}

export default function ShinziSearch() {
  const drive = useDriveStore();
  const [wallpaperUrl] = useState<string>(() => pickNextWallpaper());

  // Tabs (normal persisted, hide tabs in-memory ONLY)
  const [normalTabs, setNormalTabs] = useState<SearchTab[]>(() => {
    const saved = readJson<SearchTab[]>(TABS_KEY, []);
    if (Array.isArray(saved) && saved.length > 0) return saved;
    return [createEmptyTab(false)];
  });
  const [hideTabs, setHideTabs] = useState<SearchTab[]>([]);
  const [groups, setGroups] = useState<SearchTabGroup[]>(() =>
    readJson<SearchTabGroup[]>(GROUPS_KEY, [])
  );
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

  // Detail sheets
  const [selectedImage, setSelectedImage] = useState<ImageResult | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<VideoResult | null>(null);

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

  // Drag-and-drop tabs state
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);
  const dragStartRef = useRef<{ id: string; x: number; y: number } | null>(null);
  const didDragTabRef = useRef(false);

  // Snackbar with Undo
  const [snackbar, setSnackbar] = useState<{ text: string; undo?: () => void } | null>(null);
  const snackTimerRef = useRef<any>(null);

  const showSnack = (text: string, undo?: () => void) => {
    if (snackTimerRef.current) clearTimeout(snackTimerRef.current);
    setSnackbar({ text, undo });
    snackTimerRef.current = setTimeout(() => setSnackbar(null), undo ? 4000 : 2400);
  };

  // Persist normal state (NEVER persist hideTabs!)
  useEffect(() => {
    try {
      localStorage.setItem(TABS_KEY, JSON.stringify(normalTabs));
    } catch {}
  }, [normalTabs]);

  useEffect(() => {
    try {
      localStorage.setItem(GROUPS_KEY, JSON.stringify(groups));
    } catch {}
  }, [groups]);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 120)));
    } catch {}
  }, [history]);

  useEffect(() => {
    try {
      localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(bookmarks.slice(0, 150)));
    } catch {}
  }, [bookmarks]);

  const activeTabs = isHideMode ? hideTabs : normalTabs;
  const activeTabId = isHideMode ? activeHideTabId : activeNormalTabId;
  const activeTab =
    activeTabs.find((t) => t.id === activeTabId) || activeTabs[0] || null;

  // Notify App.tsx when HubSwitcherPill should show (ONLY on main New Tab screen!)
  useEffect(() => {
    const isMain =
      view === 'home' &&
      !showTyping &&
      !showMenu &&
      !showTabsMenu &&
      !showVoice &&
      !lensPreview &&
      !selectedImage &&
      !selectedVideo;
    window.dispatchEvent(
      new CustomEvent('shinzi:switcherContext', {
        detail: { area: 'search', isMain },
      })
    );
  }, [view, showTyping, showMenu, showTabsMenu, showVoice, lensPreview, selectedImage, selectedVideo]);

  const updateTab = (id: string, patch: Partial<SearchTab>, hide = isHideMode) => {
    if (hide) {
      setHideTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch, updatedAt: Date.now() } : t)));
    } else {
      setNormalTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch, updatedAt: Date.now() } : t)));
    }
  };

  const recordHistory = (entry: Omit<SearchHistoryEntry, 'id' | 'timestamp'>, hide = isHideMode) => {
    // Strictly never record history in Shinzi Hide mode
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

  const fetchSearchMode = async (q: string, tab: SearchResultTab, force = false) => {
    const clean = q.trim();
    if (!clean) return;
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
        if (Array.isArray(data.images)) setImagesData(data.images);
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

  // Run autocomplete suggestions when typing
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
          if (Array.isArray(data?.suggestions)) {
            setSuggestions(data.suggestions);
          }
        }
      } catch {}
    }, 180);
    return () => clearTimeout(timer);
  }, [inputValue, showTyping]);

  useEffect(() => {
    if (showTyping) {
      setTimeout(() => typingInputRef.current?.focus(), 60);
    }
  }, [showTyping]);

  const executeQueryOrUrl = (raw: string, targetTab: SearchResultTab = 'all') => {
    const clean = raw.trim();
    if (!clean) return;
    setShowTyping(false);
    setShowMenu(false);

    const directUrl = looksLikeUrl(clean);
    if (directUrl) {
      openUrlInTab(directUrl, getDomainLabel(directUrl));
      return;
    }

    // Ensure an active tab exists
    let tabId = activeTab?.id;
    let hide = isHideMode;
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

    // Reset results cache for new query
    if ((activeTab?.query || '').toLowerCase() !== clean.toLowerCase()) {
      setWebPayload(null);
      setImagesData([]);
      setVideosData([]);
      setShortsData([]);
      setNewsData([]);
      setLoadedModes({});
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

  const openUrlInTab = (url: string, title?: string) => {
    const safeUrl = url.startsWith('http') ? url : `https://${url}`;
    const domain = getDomainLabel(safeUrl);
    const fav = getFaviconForUrl(safeUrl);
    const displayTitle = title || domain || safeUrl;

    setShowTyping(false);
    setShowMenu(false);
    setSelectedImage(null);
    setSelectedVideo(null);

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

    updateTab(
      tabId,
      {
        title: displayTitle,
        mode: 'webpage',
        url: safeUrl,
        favicon: fav,
      },
      hide
    );
    recordHistory({ type: 'site', title: displayTitle, url: safeUrl, domain, favicon: fav }, hide);
    setView('webpage');
    setIframeKey((k) => k + 1);
  };

  const switchToResultTab = (tab: SearchResultTab) => {
    if (!activeTab?.query) return;
    updateTab(activeTab.id, { resultTab: tab });
    void fetchSearchMode(activeTab.query, tab);
  };

  const createNewTab = (hide = false, openNow = true) => {
    const nt = createEmptyTab(hide);
    setShowMenu(false);
    setShowTabsMenu(false);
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
    setView(tab.mode);
    if (tab.mode === 'results' && tab.query) {
      void fetchSearchMode(tab.query, tab.resultTab || 'all');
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
      if (activeHideTabId === tab.id) {
        setActiveHideTabId(remaining[0]?.id || '');
      }
    } else {
      const next = remaining.length > 0 ? remaining : [createEmptyTab(false)];
      setNormalTabs(next);
      if (activeNormalTabId === tab.id) {
        setActiveNormalTabId(next[0].id);
      }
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

  const createGroupFromTabs = (tabAId: string, tabBId: string) => {
    if (tabAId === tabBId) return;
    const tabA = normalTabs.find((t) => t.id === tabAId);
    const tabB = normalTabs.find((t) => t.id === tabBId);
    if (!tabA || !tabB) return;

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

    const gId = makeId('grp');
    const newGroup: SearchTabGroup = {
      id: gId,
      name: `Group ${groups.length + 1}`,
      createdAt: Date.now(),
    };
    setGroups((prev) => [newGroup, ...prev]);
    setNormalTabs((prev) =>
      prev.map((t) => (t.id === tabAId || t.id === tabBId ? { ...t, groupId: gId } : t))
    );
    showSnack(`Created "${newGroup.name}"`);
  };

  const addActiveTabToNewGroup = () => {
    setShowMenu(false);
    setShowTabsMenu(false);
    if (!activeTab || isHideMode) {
      showSnack('Switch to a normal tab to group');
      return;
    }
    const gId = makeId('grp');
    const newGroup: SearchTabGroup = {
      id: gId,
      name: `Group ${groups.length + 1}`,
      createdAt: Date.now(),
    };
    setGroups((prev) => [newGroup, ...prev]);
    updateTab(activeTab.id, { groupId: gId }, false);
    showSnack(`Added to "${newGroup.name}"`);
  };

  const deleteBrowsingData = () => {
    setShowMenu(false);
    setShowTabsMenu(false);
    setHistory([]);
    setSuggestions([]);
    showSnack('Cleared browsing history');
  };

  const isBookmarked = (url?: string) =>
    Boolean(url && bookmarks.some((b) => b.url === url));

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
      showSnack('Link copied');
    } catch {}
  };

  // ========== VOICE SEARCH (205300 & 205243) ==========
  const stopVoice = () => {
    try {
      recognitionRef.current?.stop();
    } catch {}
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
        const combined = (finalText || interim).trim();
        setVoiceTranscript(combined);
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

  // ========== LENS IMAGE SEARCH (WA0010) ==========
  const openLensPicker = () => {
    setShowTyping(false);
    setShowMenu(false);
    lensInputRef.current?.click();
  };

  const closeLens = () => {
    if (lensPreview) {
      try {
        URL.revokeObjectURL(lensPreview);
      } catch {}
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

  // ========== RECENT SITES & TABS ==========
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

  // Filtered tabs for Tab Switcher
  const filteredNormalTabs = useMemo(() => {
    const q = tabSearch.trim().toLowerCase();
    return normalTabs.filter((t) => {
      if (expandedGroupId && t.groupId !== expandedGroupId) return false;
      if (!q) return true;
      return (
        (t.title || '').toLowerCase().includes(q) ||
        (t.query || '').toLowerCase().includes(q) ||
        (t.url || '').toLowerCase().includes(q)
      );
    });
  }, [normalTabs, tabSearch, expandedGroupId]);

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

  // Pointer drag handlers for Tab Cards (drag onto another tab to group, or reorder!)
  const handleTabPointerDown = (e: React.PointerEvent, tab: SearchTab) => {
    if (tab.isHide || (e.target as HTMLElement).closest('button')) return;
    dragStartRef.current = { id: tab.id, x: e.clientX, y: e.clientY };
    didDragTabRef.current = false;
  };

  useEffect(() => {
    if (view !== 'tabs') return;
    const onMove = (e: PointerEvent) => {
      if (!dragStartRef.current) return;
      const dist = Math.hypot(
        e.clientX - dragStartRef.current.x,
        e.clientY - dragStartRef.current.y
      );
      if (dist > 18) {
        didDragTabRef.current = true;
        setDragTabId(dragStartRef.current.id);
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const card = el?.closest('[data-tab-id]') as HTMLElement | null;
        const targetId = card?.getAttribute('data-tab-id') || null;
        setDragOverTabId(targetId && targetId !== dragStartRef.current.id ? targetId : null);
      }
    };
    const onUp = () => {
      if (dragStartRef.current && didDragTabRef.current && dragOverTabId) {
        createGroupFromTabs(dragStartRef.current.id, dragOverTabId);
      }
      dragStartRef.current = null;
      setDragTabId(null);
      setDragOverTabId(null);
      setTimeout(() => {
        didDragTabRef.current = false;
      }, 60);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [view, dragOverTabId, normalTabs, groups]);

  const currentResultTab: SearchResultTab = activeTab?.resultTab || 'all';
  const totalBadgeCount = isHideMode ? hideTabs.length : normalTabs.length;

  return (
    <div className={`shs-root ${isHideMode ? 'hide-mode' : ''}`}>
      {/* Hidden native image picker for Lens */}
      <input
        ref={lensInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          if (lensPreview) {
            try { URL.revokeObjectURL(lensPreview); } catch {}
          }
          setLensFile(f);
          setLensPreview(URL.createObjectURL(f));
        }}
      />

      {/* ========== 1. NEW TAB HOME (WA0002) ========== */}
      {view === 'home' && (
        <div
          className="shs-home"
          style={
            isHideMode
              ? undefined
              : { backgroundImage: `url(${wallpaperUrl})` }
          }
        >
          {!isHideMode && <div className="shs-home-scrim" />}
          <div className="shs-home-inner">
            <h1 className="shs-wordmark">{isHideMode ? 'Shinzi Hide' : 'Shinzi'}</h1>

            {isHideMode && (
              <div style={{ textAlign: 'center', color: '#9ca3af', fontSize: 13, marginTop: -12 }}>
                Private tab • History & searches are never saved
              </div>
            )}

            {/* White Rounded Search Bar */}
            <div
              className="shs-home-pill"
              role="button"
              tabIndex={0}
              onClick={() => {
                setInputValue('');
                setShowTyping(true);
              }}
            >
              <img
                src="/shinzi-mark.png"
                alt="Shinzi"
                className="shs-home-pill-logo"
              />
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

            {/* Recent Sites Card */}
            {!isHideMode && (
              <div className="shs-sites-card">
                {recentSites.map((site) => (
                  <button
                    key={site.url}
                    type="button"
                    className="shs-site-chip"
                    onClick={() => openUrlInTab(site.url, site.title)}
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

            {/* Recent Tabs Line-by-Line (NO random news feed) */}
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

      {/* ========== 2. SEARCH RESULTS (WA0006/WA0007/WA0009) ========== */}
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
            <button
              type="button"
              className="shs-icon-btn"
              aria-label="Voice search"
              onClick={startVoice}
            >
              <Mic size={19} />
            </button>
          </div>

          {/* Tabs Strip — NO AI Mode, NO Maps */}
          <div className="shs-tabs-strip">
            {(
              [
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
            {loadingResults && (
              <div className="shs-loading">
                <div className="shs-spin" />
                <span>Searching Shinzi…</span>
              </div>
            )}

            {!loadingResults && searchError && (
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

            {/* ALL TAB */}
            {!loadingResults && !searchError && currentResultTab === 'all' && (
              <>
                {webPayload?.wiki && (
                  <button
                    type="button"
                    className="shs-wiki-card"
                    onClick={() =>
                      webPayload.wiki?.url &&
                      openUrlInTab(webPayload.wiki.url, webPayload.wiki.title)
                    }
                  >
                    {webPayload.wiki.thumbnail && (
                      <img src={webPayload.wiki.thumbnail} alt="" />
                    )}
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
                      {imagesData.slice(0, 6).map((img) => (
                        <button
                          key={img.id}
                          type="button"
                          className="shs-inline-img-card"
                          onClick={() => setSelectedImage(img)}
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
                    onClick={() => openUrlInTab(item.url, item.title)}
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
                      {videosData.slice(0, 4).map((v) => (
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

            {/* IMAGES TAB (WA0006) */}
            {!loadingResults && !searchError && currentResultTab === 'images' && (
              <div className="shs-img-grid">
                {imagesData.map((img) => {
                  const saved = isBookmarked(img.pageUrl || img.imageUrl);
                  return (
                    <button
                      key={img.id}
                      type="button"
                      className="shs-img-card"
                      onClick={() => setSelectedImage(img)}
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

            {/* VIDEOS TAB (WA0007) */}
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

            {/* SHORT VIDEOS TAB (WA0009) */}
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
                    onClick={() => openUrlInTab(n.url, n.title)}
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

      {/* ========== 3. IN-APP WEBPAGE VIEWER ========== */}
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
        </div>
      )}

      {/* ========== 4. TABS SWITCHER + GROUPS + SHINZI HIDE (WA0003/WA0004) ========== */}
      {view === 'tabs' && (
        <div className="shs-tabs-view">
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

          <div className="shs-tabs-search-input">
            <Search size={18} color="#9ca3af" />
            <input
              placeholder="Search your tabs"
              value={tabSearch}
              onChange={(e) => setTabSearch(e.target.value)}
            />
            {tabSearch && (
              <button type="button" className="shs-icon-btn" onClick={() => setTabSearch('')}>
                <X size={16} />
              </button>
            )}
          </div>

          {/* Groups View (WA0004) */}
          {tabSection === 'groups' ? (
            <div className="shs-groups-list">
              {groups.length === 0 ? (
                <div className="shs-empty-state">
                  <LayoutGrid size={38} />
                  <h3>No tab groups yet</h3>
                  <p>Drag one tab onto another tab in the tabs grid to create a group.</p>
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
                            {gTabs[i] && (
                              <img
                                src={gTabs[i].favicon || '/shinzi-mark.png'}
                                alt=""
                              />
                            )}
                          </div>
                        ))}
                      </div>
                      <div className="shs-group-card-info">
                        <strong>{grp.name}</strong>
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
            <div className="shs-tabs-grid">
              {expandedGroupId && (
                <div className="shs-tab-drag-hint" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 4px 4px' }}>
                  <span>
                    Showing group: <strong>{groups.find((g) => g.id === expandedGroupId)?.name}</strong>
                  </span>
                  <button
                    type="button"
                    style={{ background: 'none', border: 'none', color: '#93c5fd', fontWeight: 700, cursor: 'pointer' }}
                    onClick={() => setExpandedGroupId(null)}
                  >
                    Show all
                  </button>
                </div>
              )}

              {(tabSection === 'hide' ? filteredHideTabs : filteredNormalTabs).map((tab) => {
                const isActive = tab.id === activeTabId && Boolean(tab.isHide) === isHideMode;
                return (
                  <div
                    key={tab.id}
                    data-tab-id={tab.id}
                    className={`shs-tab-card ${isActive ? 'active' : ''} ${tab.isHide ? 'hide-card' : ''} ${dragTabId === tab.id ? 'dragging' : ''} ${dragOverTabId === tab.id ? 'drag-over' : ''}`}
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
                    <div className="shs-tab-card-body">
                      {tab.mode === 'home' ? (
                        <>
                          <img src="/shinzi-mark.png" alt="" style={{ width: 34, height: 34, opacity: 0.85 }} />
                          <strong>{tab.isHide ? 'Shinzi Hide' : 'Shinzi'}</strong>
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

              {tabSection === 'normal' && filteredNormalTabs.length > 1 && (
                <div className="shs-tab-drag-hint">
                  Tip: Drag a tab onto another tab to group them.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ========== 5. HISTORY VIEW ========== */}
      {view === 'history' && (
        <div className="shs-list-view">
          <div className="shs-list-head">
            <button type="button" className="shs-icon-btn" onClick={() => setView(activeTab?.mode || 'home')}>
              <ArrowLeft size={20} />
            </button>
            <h2>History</h2>
            {history.length > 0 && (
              <button
                type="button"
                className="shs-icon-btn"
                aria-label="Clear history"
                onClick={deleteBrowsingData}
              >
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
                <div key={h.id} className="shs-suggest-row" onClick={() => {
                  if (h.type === 'site' && h.url) openUrlInTab(h.url, h.title);
                  else executeQueryOrUrl(h.query || h.title);
                }}>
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
            <button type="button" className="shs-icon-btn" onClick={() => setView(activeTab?.mode || 'home')}>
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
                <div key={b.id} className="shs-suggest-row" onClick={() => openUrlInTab(b.url, b.title)}>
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

      {/* ========== BOTTOM BAR (WA0002 / WA0000) ========== */}
      {view !== 'tabs' && (
        <div className="shs-bottom-bar">
          <button
            type="button"
            className="shs-bottom-btn"
            aria-label="Search home"
            onClick={() => {
              if (activeTab) updateTab(activeTab.id, { mode: 'home', title: isHideMode ? 'Shinzi Hide' : 'New tab' });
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

      {/* ========== TYPING / HISTORY OVERLAY (WA0011) — NO + on left ========== */}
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
              <button
                type="button"
                className="shs-icon-btn"
                aria-label="Clear"
                onClick={() => setInputValue('')}
              >
                <X size={18} />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="shs-icon-btn"
                  aria-label="Voice search"
                  onClick={startVoice}
                >
                  <Mic size={19} />
                </button>
                <button
                  type="button"
                  className="shs-icon-btn"
                  aria-label="Image search"
                  onClick={openLensPicker}
                >
                  <ImageIcon size={19} />
                </button>
              </>
            )}
            <button
              type="button"
              className="shs-icon-btn"
              aria-label="Cancel"
              onClick={() => setShowTyping(false)}
            >
              <X size={19} />
            </button>
          </form>

          <div className="shs-suggest-list">
            {inputValue.trim() && (
              <button
                type="button"
                className="shs-suggest-row"
                onClick={() => executeQueryOrUrl(inputValue)}
              >
                <div className="shs-suggest-lead">
                  <Search size={16} />
                </div>
                <div className="shs-suggest-main">
                  <strong>{inputValue.trim()}</strong>
                </div>
              </button>
            )}

            {suggestions.map((s) => (
              <div key={s} className="shs-suggest-row" onClick={() => executeQueryOrUrl(s)}>
                <div className="shs-suggest-lead">
                  <Search size={16} />
                </div>
                <div className="shs-suggest-main">
                  <strong>{s}</strong>
                </div>
                <button
                  type="button"
                  className="shs-suggest-fill"
                  aria-label="Insert suggestion"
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
                inputValue.trim()
                  ? h.title.toLowerCase().includes(inputValue.trim().toLowerCase())
                  : true
              )
              .slice(0, 14)
              .map((h) => (
                <div
                  key={h.id}
                  className="shs-suggest-row"
                  onClick={() => {
                    if (h.type === 'site' && h.url) openUrlInTab(h.url, h.title);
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
                    aria-label="Insert into search bar"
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

      {/* ========== THREE-DOT MENU (WA0000) ========== */}
      {showMenu && (
        <div className="shs-menu-backdrop" onClick={() => setShowMenu(false)}>
          <div className="shs-menu-card" onClick={(e) => e.stopPropagation()}>
            <div className="shs-menu-quick-row">
              <button
                type="button"
                className="shs-icon-btn"
                aria-label="Back"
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
              <button
                type="button"
                className="shs-icon-btn"
                aria-label="Forward"
                onClick={() => setShowMenu(false)}
              >
                <ArrowRight size={19} />
              </button>
              <button
                type="button"
                className="shs-icon-btn"
                aria-label="Bookmark"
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
                aria-label="Reload"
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
              <Plus size={19} />
              New tab
            </button>
            <button type="button" className="shs-menu-item" onClick={() => createNewTab(true, true)}>
              <SpyIcon size={19} />
              New Hide tab
            </button>
            <button type="button" className="shs-menu-item" onClick={addActiveTabToNewGroup}>
              <FolderPlus size={19} />
              Add tab to new group
            </button>
            <button
              type="button"
              className="shs-menu-item"
              onClick={() => {
                setShowMenu(false);
                setView('history');
              }}
            >
              <History size={19} />
              History
            </button>
            <button type="button" className="shs-menu-item" onClick={deleteBrowsingData}>
              <Trash2 size={19} />
              Delete browsing data
            </button>
            <button
              type="button"
              className="shs-menu-item"
              onClick={() => {
                setShowMenu(false);
                setView('bookmarks');
              }}
            >
              <Star size={19} />
              Bookmarks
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
              <LayoutGrid size={19} />
              Recent tabs
            </button>
          </div>
        </div>
      )}

      {/* ========== TABS VIEW THREE-DOT MENU (WA0001) ========== */}
      {showTabsMenu && (
        <div className="shs-menu-backdrop" onClick={() => setShowTabsMenu(false)}>
          <div
            className="shs-menu-card"
            style={{ top: 'calc(env(safe-area-inset-top, 10px) + 54px)', bottom: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <button type="button" className="shs-menu-item" onClick={() => createNewTab(false, true)}>
              <Plus size={19} />
              New tab
            </button>
            <button type="button" className="shs-menu-item" onClick={() => createNewTab(true, true)}>
              <SpyIcon size={19} />
              New Hide tab
            </button>
            <button
              type="button"
              className="shs-menu-item"
              onClick={() => {
                setShowTabsMenu(false);
                const gId = makeId('grp');
                setGroups((prev) => [{ id: gId, name: `Group ${prev.length + 1}`, createdAt: Date.now() }, ...prev]);
                setTabSection('groups');
              }}
            >
              <FolderPlus size={19} />
              New tab group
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
                }
                showSnack('Closed all tabs');
              }}
            >
              <X size={19} />
              Close all tabs
            </button>
            <button type="button" className="shs-menu-item" onClick={deleteBrowsingData}>
              <Trash2 size={19} />
              Delete browsing data
            </button>
          </div>
        </div>
      )}

      {/* ========== IMAGE DETAIL SHEET (WA0005) ========== */}
      {selectedImage && (
        <div className="shs-detail-backdrop" onClick={() => setSelectedImage(null)}>
          <div className="shs-detail-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="shs-detail-head">
              <div className="shs-detail-head-text">
                <strong>{selectedImage.domain}</strong>
                <span>Image preview</span>
              </div>
              <button type="button" className="shs-icon-btn" onClick={() => setSelectedImage(null)}>
                <X size={20} />
              </button>
            </div>
            <div className="shs-detail-body">
              <img
                src={selectedImage.imageUrl}
                alt={selectedImage.title}
                className="shs-detail-hero-img"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src = selectedImage.thumbUrl;
                }}
              />
              <div className="shs-detail-title-row">
                <h3>{selectedImage.title}</h3>
                <button
                  type="button"
                  className="shs-visit-btn"
                  onClick={() => openUrlInTab(selectedImage.pageUrl || selectedImage.imageUrl, selectedImage.title)}
                >
                  Visit &gt;
                </button>
              </div>
              <div className="shs-detail-actions">
                <button
                  type="button"
                  onClick={() => void shareItem(selectedImage.title, selectedImage.pageUrl || selectedImage.imageUrl)}
                >
                  <Share2 size={17} />
                  Share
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
                      .slice(0, 6)
                      .map((rel) => (
                        <button
                          key={rel.id}
                          type="button"
                          className="shs-img-card"
                          onClick={() => setSelectedImage(rel)}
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

      {/* ========== VIDEO PREVIEW SHEET (WA0008) ========== */}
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
                  <Share2 size={17} />
                  Share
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
                  {webPayload!.related!.slice(0, 6).map((rq) => (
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

      {/* ========== VOICE SEARCH OVERLAY (205300 & 205243) ========== */}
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
                <div className="shs-voice-dots">
                  <i />
                  <i />
                  <i />
                </div>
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

      {/* ========== SHINZI LENS IMAGE SEARCH OVERLAY (WA0010) ========== */}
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
                if (q) executeQueryOrUrl(q, 'images');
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
              <button
                type="button"
                disabled={lensSaving}
                onClick={() => void handleSaveLensToDrive()}
              >
                <Upload size={15} />
                {lensSaving ? 'Saving…' : 'Save to Drive'}
              </button>
            </div>
          </div>
        </div>
      )}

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
