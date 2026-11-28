type AnyRecord = Record<string, any>;

const inMemoryProfileCache = new Map<string, AnyRecord>();
const inMemoryAssetCache = new Map<string, AnyRecord>();

/**
 * Cache Fix #1: Aggressive Client Caching (LocalStorage + Memory)
 * Protects Firebase read quota (50,000 free daily reads) from exhausting
 * across thousands of active users by serving previously loaded profiles instantly.
 */

/**
 * Retrieve cached user profile document (memory or localStorage).
 */
export function getCachedProfile(uid: string): AnyRecord | null {
  if (!uid) return null;
  const mem = inMemoryProfileCache.get(uid);
  if (mem) return mem;

  if (typeof window !== 'undefined') {
    try {
      const raw =
        window.localStorage?.getItem(`shinzi_profile_${uid}`) ||
        window.sessionStorage?.getItem(`shinzi_profile_${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        inMemoryProfileCache.set(uid, parsed);
        return parsed;
      }
    } catch {}
  }
  return null;
}

/**
 * Cache user profile document in memory and localStorage (Aggressive Client Cache - Fix #1).
 */
export function setCachedProfile(uid: string, data: AnyRecord): void {
  if (!uid || !data) return;
  inMemoryProfileCache.set(uid, data);

  if (typeof window !== 'undefined') {
    try {
      const serialized = JSON.stringify(data);
      window.localStorage?.setItem(`shinzi_profile_${uid}`, serialized);
      window.sessionStorage?.setItem(`shinzi_profile_${uid}`, serialized);
      if (data.photoURL && typeof data.photoURL === 'string') {
        window.localStorage?.setItem(`shinzi_avatar_${uid}`, data.photoURL);
      }
    } catch {}
  }
}

/**
 * Invalidate cached profile (e.g. after profile edit).
 */
export function invalidateCachedProfile(uid: string): void {
  if (!uid) return;
  inMemoryProfileCache.delete(uid);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.removeItem(`shinzi_profile_${uid}`);
      window.sessionStorage?.removeItem(`shinzi_profile_${uid}`);
      window.localStorage?.removeItem(`shinzi_avatar_${uid}`);
    } catch {}
  }
}

/**
 * Retrieve cached asset metadata document (providerFileId, mimeType, status).
 */
export function getCachedAssetMeta(assetId: string): AnyRecord | null {
  if (!assetId) return null;
  const trimmed = assetId.trim();
  const mem = inMemoryAssetCache.get(trimmed);
  if (mem) return mem;

  if (typeof window !== 'undefined') {
    try {
      const raw =
        window.localStorage?.getItem(`shinzi_asset_${trimmed}`) ||
        window.sessionStorage?.getItem(`shinzi_asset_${trimmed}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        inMemoryAssetCache.set(trimmed, parsed);
        return parsed;
      }
    } catch {}
  }
  return null;
}

/**
 * Cache asset metadata document in memory and localStorage.
 */
export function setCachedAssetMeta(assetId: string, data: AnyRecord): void {
  if (!assetId || !data) return;
  const trimmed = assetId.trim();
  inMemoryAssetCache.set(trimmed, data);

  if (typeof window !== 'undefined') {
    try {
      const serialized = JSON.stringify(data);
      window.localStorage?.setItem(`shinzi_asset_${trimmed}`, serialized);
      window.sessionStorage?.setItem(`shinzi_asset_${trimmed}`, serialized);
    } catch {}
  }
}

/**
 * Client-side SPA navigation helper to prevent full page reloads.
 */
export function navigateTo(url: string): void {
  if (typeof window === 'undefined') return;

  const current = window.location.pathname + window.location.search;
  if (current === url) return;

  window.history.pushState({}, '', url);
  window.dispatchEvent(new PopStateEvent('popstate'));
}
