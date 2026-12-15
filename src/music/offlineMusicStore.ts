import { getDownloadAudioUrl } from '../noteMusicService';
import type { MusicTrack } from './shinziMusicService';

const DB_NAME = 'shinzi_offline_music_db';
const STORE_NAME = 'audio_blobs';
const META_KEY = 'shinzi_offline_downloads_v1';

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function getDownloadedTracks(): MusicTrack[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch {}
  return [];
}

function saveDownloadedMeta(list: MusicTrack[]) {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(list));
  } catch {}
}

export function isTrackDownloaded(id: string): boolean {
  return getDownloadedTracks().some((t) => t.id === id);
}

export async function getOfflineAudioBlob(id: string): Promise<Blob | null> {
  try {
    const db = await openOfflineDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => resolve((req.result as Blob) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function putOfflineAudioBlob(id: string, blob: Blob): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(blob, id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function removeDownloadedTrack(id: string): Promise<void> {
  const filtered = getDownloadedTracks().filter((t) => t.id !== id);
  saveDownloadedMeta(filtered);
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {}
}

export async function downloadTrackOffline(
  track: MusicTrack,
  onProgress: (pct: number) => void
): Promise<void> {
  onProgress(5);
  const url = getDownloadAudioUrl(track.title, track.artist);
  const res = await fetch(url);
  if (!res.ok) {
    let errMsg = 'Offline download unavailable for this track';
    try {
      const j = await res.json();
      if (j?.error) errMsg = j.error;
    } catch {}
    throw new Error(errMsg);
  }

  const contentLength = Number(res.headers.get('content-length') || '0');
  const contentType = res.headers.get('content-type') || 'audio/mp4';

  let blob: Blob;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.length;
        if (contentLength > 0) {
          onProgress(Math.min(98, Math.max(8, Math.round((received / contentLength) * 100))));
        } else {
          onProgress(Math.min(92, Math.max(15, Math.round(received / 30000))));
        }
      }
    }
    blob = new Blob(chunks as BlobPart[], { type: contentType });
  } else {
    blob = await res.blob();
    onProgress(95);
  }

  if (blob.size < 1024) {
    throw new Error('Downloaded audio file was empty');
  }

  await putOfflineAudioBlob(track.id, blob);

  const existing = getDownloadedTracks().filter((t) => t.id !== track.id);
  saveDownloadedMeta([{ ...track }, ...existing]);
  onProgress(100);
}
