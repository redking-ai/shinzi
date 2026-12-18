import { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  MessageCircle,
  Headphones,
  Search,
  CloudSun,
  Gamepad2,
  X,
  Check,
  Smartphone,
} from 'lucide-react';
import './HubHome.css';

export type HubDestination = 'home' | 'chat' | 'music' | 'weather' | 'search';

export interface InstalledAppInfo {
  packageName: string;
  name: string;
  isGame: boolean;
  icon: string;
}

interface HubHomeProps {
  userName: string;
  onNavigate: (dest: HubDestination) => void;
}

const WALLPAPERS = [
  '/wallpapers/wp1.jpg',
  '/wallpapers/wp2.jpg',
  '/wallpapers/wp3.jpg',
  '/wallpapers/wp4.jpg',
  '/wallpapers/wp5.jpg',
  '/wallpapers/wp6.jpg',
];

const WP_BAG_KEY = 'shinzi_hub_wp_bag_v1';
const SHORTCUTS_KEY = 'shinzi_hub_app_shortcuts_v1';
const MANUAL_GAMES_KEY = 'shinzi_hub_manual_games_v1';

function pickNextWallpaper(): string {
  try {
    let bag: number[] = [];
    const raw = localStorage.getItem(WP_BAG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) bag = parsed.filter((n) => typeof n === 'number' && n >= 0 && n < WALLPAPERS.length);
    }
    if (bag.length === 0) {
      bag = [0, 1, 2, 3, 4, 5];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
    }
    const idx = bag.pop()!;
    localStorage.setItem(WP_BAG_KEY, JSON.stringify(bag));
    return WALLPAPERS[idx] || WALLPAPERS[0];
  } catch {
    return WALLPAPERS[Math.floor(Math.random() * WALLPAPERS.length)];
  }
}

function readStoredPackages(key: string): InstalledAppInfo[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function HubHome({ userName, onNavigate }: HubHomeProps) {
  const [wallpaperUrl] = useState<string>(() => pickNextWallpaper());
  const [installedApps, setInstalledApps] = useState<InstalledAppInfo[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);

  const [savedShortcuts, setSavedShortcuts] = useState<InstalledAppInfo[]>(() =>
    readStoredPackages(SHORTCUTS_KEY)
  );
  const [manualGames, setManualGames] = useState<InstalledAppInfo[]>(() =>
    readStoredPackages(MANUAL_GAMES_KEY)
  );

  const [pickerMode, setPickerMode] = useState<'shortcut' | 'game' | null>(null);
  const [pickerSearch, setPickerSearch] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 2000);
  };

  const scanInstalledApps = async () => {
    const plugin = (window as any).Capacitor?.Plugins?.ShinziNotification;
    if (!plugin?.getInstalledApps) return;
    setLoadingApps(true);
    try {
      const res = await plugin.getInstalledApps();
      const list: InstalledAppInfo[] = Array.isArray(res?.apps) ? res.apps : [];
      setInstalledApps(list);

      // Sync saved shortcuts & manual games with current installed list (auto-remove uninstalled, refresh icons)
      const pkgMap = new Map(list.map((a) => [a.packageName, a]));
      setSavedShortcuts((prev) => {
        const next = prev.map((s) => pkgMap.get(s.packageName)).filter(Boolean) as InstalledAppInfo[];
        try { localStorage.setItem(SHORTCUTS_KEY, JSON.stringify(next)); } catch {}
        return next;
      });
      setManualGames((prev) => {
        const next = prev.map((g) => pkgMap.get(g.packageName)).filter(Boolean) as InstalledAppInfo[];
        try { localStorage.setItem(MANUAL_GAMES_KEY, JSON.stringify(next)); } catch {}
        return next;
      });
    } catch {}
    setLoadingApps(false);
  };

  useEffect(() => {
    void scanInstalledApps();
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        void scanInstalledApps();
      }
    };
    document.addEventListener('visibilitychange', onResume);
    return () => document.removeEventListener('visibilitychange', onResume);
  }, []);

  const autoDetectedGames = useMemo(() => {
    const auto = installedApps.filter((a) => a.isGame);
    const map = new Map<string, InstalledAppInfo>();
    auto.forEach((g) => map.set(g.packageName, g));
    manualGames.forEach((g) => map.set(g.packageName, g));
    return Array.from(map.values());
  }, [installedApps, manualGames]);

  const handleLaunchApp = async (app: InstalledAppInfo) => {
    const plugin = (window as any).Capacitor?.Plugins?.ShinziNotification;
    if (!plugin?.launchApp) {
      showToast('App launching requires the Shinzi Android App');
      return;
    }
    try {
      await plugin.launchApp({ packageName: app.packageName });
    } catch {
      showToast(`Could not open ${app.name}`);
    }
  };

  const toggleShortcut = (app: InstalledAppInfo) => {
    setSavedShortcuts((prev) => {
      const exists = prev.some((s) => s.packageName === app.packageName);
      const next = exists
        ? prev.filter((s) => s.packageName !== app.packageName)
        : [...prev, app];
      try { localStorage.setItem(SHORTCUTS_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const toggleManualGame = (app: InstalledAppInfo) => {
    setManualGames((prev) => {
      const exists = prev.some((g) => g.packageName === app.packageName);
      const next = exists
        ? prev.filter((g) => g.packageName !== app.packageName)
        : [...prev, app];
      try { localStorage.setItem(MANUAL_GAMES_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const filteredPickerApps = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    const base =
      pickerMode === 'shortcut'
        ? installedApps.filter((a) => !a.isGame)
        : installedApps;
    if (!q) return base;
    return base.filter((a) => a.name.toLowerCase().includes(q));
  }, [installedApps, pickerMode, pickerSearch]);

  return (
    <div className="sh-hub-root">
      <div
        className="sh-hub-bg"
        style={{ backgroundImage: `url("${wallpaperUrl}")` }}
      />
      <div className="sh-hub-scrim" />

      <div className="sh-hub-scroll">
        {/* Greeting Header */}
        <header className="sh-hub-header">
          <h1 className="sh-hub-greeting">Welcome back, {userName || 'user'}</h1>
        </header>

        {/* 1. App Shortcuts */}
        <section className="sh-hub-section">
          <h2 className="sh-hub-section-title">App Shortcuts</h2>
          <div className="sh-hub-grid">
            {savedShortcuts.map((app) => (
              <button
                key={app.packageName}
                type="button"
                className="sh-hub-item-btn"
                onClick={() => void handleLaunchApp(app)}
              >
                <div className="sh-hub-glass-circle">
                  {app.icon ? (
                    <img src={app.icon} alt={app.name} className="sh-hub-app-icon" />
                  ) : (
                    <Smartphone size={24} />
                  )}
                </div>
                <span className="sh-hub-item-label">{app.name}</span>
              </button>
            ))}

            <button
              type="button"
              className="sh-hub-item-btn"
              onClick={() => {
                setPickerSearch('');
                setPickerMode('shortcut');
                if (installedApps.length === 0) void scanInstalledApps();
              }}
            >
              <div className="sh-hub-glass-circle add">
                <Plus size={24} />
              </div>
              <span className="sh-hub-item-label">Add App Shortcut</span>
            </button>
          </div>
        </section>

        {/* 2. Tools (Chat, Music, Search, Weather) */}
        <section className="sh-hub-section">
          <h2 className="sh-hub-section-title">Tools</h2>
          <div className="sh-hub-tools-row">
            <button
              type="button"
              className="sh-hub-item-btn"
              onClick={() => onNavigate('chat')}
            >
              <div className="sh-hub-glass-circle tool">
                <MessageCircle size={24} />
              </div>
              <span className="sh-hub-item-label">Chat</span>
            </button>

            <button
              type="button"
              className="sh-hub-item-btn"
              onClick={() => onNavigate('music')}
            >
              <div className="sh-hub-glass-circle tool">
                <Headphones size={24} />
              </div>
              <span className="sh-hub-item-label">Music</span>
            </button>

            <button
              type="button"
              className="sh-hub-item-btn"
              onClick={() => showToast('Search tool coming soon')}
            >
              <div className="sh-hub-glass-circle tool">
                <Search size={24} />
              </div>
              <span className="sh-hub-item-label">Search</span>
            </button>

            <button
              type="button"
              className="sh-hub-item-btn"
              onClick={() => onNavigate('weather')}
            >
              <div className="sh-hub-glass-circle tool">
                <CloudSun size={24} />
              </div>
              <span className="sh-hub-item-label">Weather</span>
            </button>
          </div>
        </section>

        {/* 3. Games (Auto-detected + Manual + Add Games) */}
        <section className="sh-hub-section">
          <h2 className="sh-hub-section-title">Games</h2>
          <div className="sh-hub-grid">
            {autoDetectedGames.map((game) => (
              <button
                key={game.packageName}
                type="button"
                className="sh-hub-item-btn"
                onClick={() => void handleLaunchApp(game)}
              >
                <div className="sh-hub-glass-circle">
                  {game.icon ? (
                    <img src={game.icon} alt={game.name} className="sh-hub-app-icon" />
                  ) : (
                    <Gamepad2 size={24} />
                  )}
                </div>
                <span className="sh-hub-item-label">{game.name}</span>
              </button>
            ))}

            <button
              type="button"
              className="sh-hub-item-btn"
              onClick={() => {
                setPickerSearch('');
                setPickerMode('game');
                if (installedApps.length === 0) void scanInstalledApps();
              }}
            >
              <div className="sh-hub-glass-circle add">
                <Plus size={24} />
              </div>
              <span className="sh-hub-item-label">Add Games</span>
            </button>
          </div>
        </section>
      </div>

      {/* Installed Apps / Games Picker Modal */}
      {pickerMode && (
        <div className="sh-hub-picker-backdrop" onClick={() => setPickerMode(null)}>
          <div className="sh-hub-picker-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sh-hub-picker-header">
              <h3>{pickerMode === 'shortcut' ? 'Add App Shortcut' : 'Add Games'}</h3>
              <button
                type="button"
                className="sh-hub-picker-close"
                onClick={() => setPickerMode(null)}
              >
                <X size={20} />
              </button>
            </div>

            <div className="sh-hub-picker-search-wrap">
              <Search size={16} />
              <input
                type="text"
                placeholder="Search installed apps..."
                value={pickerSearch}
                onChange={(e) => setPickerSearch(e.target.value)}
              />
            </div>

            <div className="sh-hub-picker-list">
              {loadingApps ? (
                <div className="sh-hub-picker-empty">Scanning installed apps...</div>
              ) : filteredPickerApps.length === 0 ? (
                <div className="sh-hub-picker-empty">
                  {(window as any).Capacitor?.Plugins?.ShinziNotification?.getInstalledApps
                    ? 'No matching apps found'
                    : 'Installed app scanning is available on the Shinzi Android App'}
                </div>
              ) : (
                filteredPickerApps.map((app) => {
                  const selected =
                    pickerMode === 'shortcut'
                      ? savedShortcuts.some((s) => s.packageName === app.packageName)
                      : autoDetectedGames.some((g) => g.packageName === app.packageName);
                  return (
                    <button
                      key={app.packageName}
                      type="button"
                      className={`sh-hub-picker-row ${selected ? 'selected' : ''}`}
                      onClick={() =>
                        pickerMode === 'shortcut'
                          ? toggleShortcut(app)
                          : toggleManualGame(app)
                      }
                    >
                      <div className="sh-hub-picker-icon-wrap">
                        {app.icon ? (
                          <img src={app.icon} alt={app.name} />
                        ) : (
                          <Smartphone size={20} />
                        )}
                      </div>
                      <span className="sh-hub-picker-name">{app.name}</span>
                      <div className={`sh-hub-picker-check ${selected ? 'checked' : ''}`}>
                        {selected ? <Check size={16} /> : <Plus size={16} />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {toastMsg && <div className="sh-hub-toast">{toastMsg}</div>}
    </div>
  );
}
