// Vercel Serverless API: Official Instagram Messaging Webhook -> Shinzi AI Auto-Reply
// Routed via /api/health?action=ig_webhook (stays within Vercel Hobby 12-function limit).
import { adminDb } from "./firebaseAdmin.js";

const BOT_COLLECTION = "ig_bot_state";
const OWNER_PAUSE_MS = 15 * 60 * 1000;
const VIP_GREET_COOLDOWN_MS = 2 * 60 * 60 * 1000;

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// In-memory cache (backed by Firestore ig_bot_state so state survives Vercel cold starts & splits)
const senderUsernameCache = new Map<string, string>();
const lastVipGreetAt = new Map<string, number>();
const lastOwnerEchoByThread = new Map<string, number>();
const recentBotTexts = new Map<string, number>(); // text -> timestamp, so bot's own echoes don't pause it
const savedOwnerNotes: Array<{ at: string; from: string; text: string }> = [];

interface ThreadState {
  lastOwnerEchoAt: number;
  lastVipGreetAt: number;
  recentBotTexts: Array<{ text: string; at: number }>;
}

function safeDocId(id: string): string {
  return `thread_${id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120)}`;
}

async function getThreadState(threadId: string): Promise<ThreadState> {
  const localEcho = lastOwnerEchoByThread.get(threadId) || 0;
  const localGreet = lastVipGreetAt.get(threadId) || 0;
  try {
    const snap = await adminDb.collection(BOT_COLLECTION).doc(safeDocId(threadId)).get();
    if (snap.exists) {
      const d = snap.data() || {};
      const lastOwnerEchoAt = Math.max(localEcho, Number(d.lastOwnerEchoAt) || 0);
      const greet = Math.max(localGreet, Number(d.lastVipGreetAt) || 0);
      lastOwnerEchoByThread.set(threadId, lastOwnerEchoAt);
      lastVipGreetAt.set(threadId, greet);
      const botTexts = Array.isArray(d.recentBotTexts) ? d.recentBotTexts : [];
      return { lastOwnerEchoAt, lastVipGreetAt: greet, recentBotTexts: botTexts };
    }
  } catch {}
  return { lastOwnerEchoAt: localEcho, lastVipGreetAt: localGreet, recentBotTexts: [] };
}

async function saveThreadPatch(threadId: string, patch: Record<string, any>): Promise<void> {
  if (typeof patch.lastOwnerEchoAt === "number") {
    lastOwnerEchoByThread.set(threadId, patch.lastOwnerEchoAt);
  }
  if (typeof patch.lastVipGreetAt === "number") {
    lastVipGreetAt.set(threadId, patch.lastVipGreetAt);
  }
  try {
    await adminDb
      .collection(BOT_COLLECTION)
      .doc(safeDocId(threadId))
      .set({ ...patch, updatedAt: new Date().toISOString() }, { merge: true });
  } catch {}
}

async function recordBotText(threadId: string, text: string): Promise<void> {
  const now = Date.now();
  const key = text.trim();
  recentBotTexts.set(key, now);
  if (recentBotTexts.size > 40) {
    for (const [k, ts] of recentBotTexts) {
      if (now - ts > 120_000) recentBotTexts.delete(k);
    }
  }
  try {
    const ref = adminDb.collection(BOT_COLLECTION).doc(safeDocId(threadId));
    const snap = await ref.get();
    const existing: Array<{ text: string; at: number }> = Array.isArray(snap.data()?.recentBotTexts)
      ? snap.data()!.recentBotTexts
      : [];
    const pruned = existing.filter((x) => x && now - Number(x.at || 0) < 120_000).slice(-12);
    pruned.push({ text: key, at: now });
    await ref.set({ recentBotTexts: pruned, updatedAt: new Date().toISOString() }, { merge: true });
  } catch {}
}

function isBotEchoLocalOrRemote(text: string, remoteList: Array<{ text: string; at: number }>): boolean {
  const key = text.trim();
  const now = Date.now();
  const ts = recentBotTexts.get(key);
  if (ts && now - ts < 120_000) {
    recentBotTexts.delete(key);
    return true;
  }
  return remoteList.some((x) => x && String(x.text || "").trim() === key && now - Number(x.at || 0) < 120_000);
}

async function persistGlobalDiag(patch: Record<string, any>): Promise<void> {
  try {
    await adminDb
      .collection(BOT_COLLECTION)
      .doc("global")
      .set({ ...patch, updatedAt: new Date().toISOString() }, { merge: true });
  } catch {}
}

async function appendOwnerNote(note: { at: string; from: string; text: string }): Promise<void> {
  savedOwnerNotes.unshift(note);
  if (savedOwnerNotes.length > 50) savedOwnerNotes.pop();
  try {
    const ref = adminDb.collection(BOT_COLLECTION).doc("notes");
    const snap = await ref.get();
    const existing: Array<{ at: string; from: string; text: string }> = Array.isArray(snap.data()?.items)
      ? snap.data()!.items
      : [];
    const updated = [note, ...existing].slice(0, 50);
    await ref.set({ items: updated, updatedAt: new Date().toISOString() }, { merge: true });
  } catch {}
}

// Non-secret in-memory diagnostic status (reset on cold start)
let lastDebug: Record<string, any> = {
  note: 'No webhook POST received yet on this instance',
};

// Protected diagnostic info (only visible via ?notes=1&token=...)
let lastSenderDiag: Record<string, any> = {};

function parseCsvEnv(name: string): string[] {
  return (process.env[name] || '')
    .split(',')
    .map((s) => s.trim().replace(/^@/, '').toLowerCase())
    .filter(Boolean);
}

async function getSenderUsername(senderId: string): Promise<string> {
  if (!senderId) return '';
  const cached = senderUsernameCache.get(senderId);
  if (cached !== undefined && cached !== '') return cached;

  const token = (process.env.IG_ACCESS_TOKEN || '').trim();
  if (!token) return '';

  const errors: string[] = [];
  for (const base of ['https://graph.facebook.com/v21.0', 'https://graph.instagram.com/v21.0']) {
    try {
      const res = await fetchWithTimeout(
        `${base}/${encodeURIComponent(senderId)}?fields=username,name&access_token=${encodeURIComponent(token)}`,
        { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
        3500
      );
      if (res.ok) {
        const data: any = await res.json();
        const uname = String(data?.username || '').trim().replace(/^@/, '').toLowerCase();
        if (uname) {
          senderUsernameCache.set(senderId, uname);
          lastSenderDiag = { ...lastSenderDiag, lookupOk: true, base, username: uname, name: data?.name || '' };
          return uname;
        }
        errors.push(`${base}:empty_username(${JSON.stringify(data).slice(0, 80)})`);
      } else {
        const body = (await res.text().catch(() => '')).slice(0, 120);
        errors.push(`${base}:${res.status}:${body}`);
      }
    } catch (e) {
      errors.push(`${base}:err:${e instanceof Error ? e.message : 'fetch'}`);
    }
  }
  lastSenderDiag = { ...lastSenderDiag, lookupOk: false, lookupErrors: errors };
  return '';
}

async function isVipSender(senderId: string): Promise<{ isVip: boolean; username: string }> {
  const vipIds = parseCsvEnv('IG_VIP_ID');
  const vipUsernames = parseCsvEnv('IG_VIP_USERNAME');
  if (vipIds.includes(senderId.toLowerCase())) {
    lastSenderDiag = { at: new Date().toISOString(), senderId, matchedBy: 'IG_VIP_ID', isVip: true };
    return { isVip: true, username: senderUsernameCache.get(senderId) || senderId };
  }
  if (vipUsernames.length === 0) {
    lastSenderDiag = { at: new Date().toISOString(), senderId, matchedBy: 'none_no_vip_env', isVip: false };
    return { isVip: false, username: '' };
  }

  const username = await getSenderUsername(senderId);
  const isVip = Boolean(username && vipUsernames.includes(username));
  lastSenderDiag = { ...lastSenderDiag, at: new Date().toISOString(), senderId, matchedBy: isVip ? 'IG_VIP_USERNAME' : 'miss', username, isVip };
  return { isVip, username };
}

function isReelMessage(messageObj: any): boolean {
  const attachments = Array.isArray(messageObj?.attachments) ? messageObj.attachments : [];
  return attachments.some((att: any) => {
    const type = String(att?.type || '').toLowerCase();
    const url = String(att?.payload?.url || '').toLowerCase();
    return (
      type === 'ig_reel' ||
      type === 'reel' ||
      type === 'share' ||
      (type === 'video' && (url.includes('reel') || url.includes('instagram'))) ||
      url.includes('/reel/')
    );
  });
}

function extractOwnerNote(text: string): string | null {
  const m = text.match(/(?:ask|tell)\s+(?:your|ur)\s+owner\s+(?:that\s+)?["“']?(.+?)["”']?\s*$/i);
  return m?.[1]?.trim() || null;
}

function isSimpleGreeting(text: string): boolean {
  return /^(hi+|hey+|hello+|hlo+|yo+|sup|hii+|heyy+|good\s*(?:morning|afternoon|evening|night))[\s!.?]*$/i.test(text.trim());
}

async function generateShinziReply(
  userText: string,
  opts?: { isVip?: boolean; includeAwayIntro?: boolean }
): Promise<string> {
  const isVip = Boolean(opts?.isVip);
  const baseSystemPrompt = isVip
    ? 'You are replying to Aditya\'s girlfriend on Instagram DM while Aditya is away. ' +
      'Always be super warm, sweet, caring, and natural — never dry or robotic. ' +
      'Keep replies short (1-3 short sentences, no heavy markdown). ' +
      'IMPORTANT: Always end your reply with "babe" (for example: "ok babe", "yes babe", "done babe", "when babe?"). ' +
      'Rules: ' +
      '(1) If she asks "what is shinzi" or about Shinzi, explain it warmly & clearly: a lightweight ~9.9 MB all-in-one app (Android APK, Windows .exe, and web at www.shinzi.online) with Chat & Groups (Google Drive media storage), Community Servers, HD Music, fast web Search + native browser, Shinzi AI, live Weather, and custom profiles. Never mention voice/video calls or screen sharing, and never confuse Shinzi with WhatsApp or Shinzo. ' +
      '(2) If she asks when you are gonna play / when will you play, ask "when babe?". ' +
      '(3) If she asks about the time, say "schedules babe". ' +
      '(4) If she says she is back (like "I am back" or "I\'m backk"), make her feel super welcome and loved like you are always here for her, ending with "babe". ' +
      (opts?.includeAwayIntro
        ? '(5) Start your reply naturally with: "Currently Aditya is away, I\'m replying you babe." before answering her.'
        : '')
    : 'You are Shinzi AI, replying to a DM on Instagram on behalf of Shinzi (https://www.shinzi.online). ' +
      'Keep replies short, friendly, natural, and crisp (1-4 short sentences, no heavy markdown). ' +
      'If asked about Shinzi: it is a lightweight ~9.9 MB all-in-one app (Android APK, Windows .exe, and web at www.shinzi.online) with Chat & Groups (Google Drive media storage), Community Servers, HD Music, fast web Search + native browser, Shinzi AI, live Weather, and custom profiles. ' +
      'Never mention voice/video calls or screen sharing, and never confuse Shinzi with WhatsApp or Shinzo.';

  const systemPrompt = baseSystemPrompt;

  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  const orKey = (process.env.OPENROUTER_API_KEY || '').trim();

  const callGemini = async (): Promise<string> => {
    if (!geminiKey) throw new Error('no_gemini');
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userText }] }],
          generationConfig: { temperature: 0.5, maxOutputTokens: 220 },
        }),
      },
      5500
    );
    if (!res.ok) throw new Error(`gemini_${res.status}`);
    const data: any = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text || '').join('').trim();
    if (!text) throw new Error('gemini_empty');
    return text;
  };

  const callGroq = async (): Promise<string> => {
    if (!groqKey) throw new Error('no_groq');
    const res = await fetchWithTimeout(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${groqKey}` },
        body: JSON.stringify({
          model: 'llama-3.1-8b-instant',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userText },
          ],
          temperature: 0.5,
          max_tokens: 220,
        }),
      },
      5000
    );
    if (!res.ok) throw new Error(`groq_${res.status}`);
    const data: any = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('groq_empty');
    return text;
  };

  const callOpenRouter = async (): Promise<string> => {
    if (!orKey) throw new Error('no_or');
    const res = await fetchWithTimeout(
      'https://openrouter.ai/api/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${orKey}`,
          'HTTP-Referer': 'https://www.shinzi.online',
          'X-Title': 'Shinzi IG Bot',
        },
        body: JSON.stringify({
          model: 'openrouter/free',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userText },
          ],
          temperature: 0.5,
          max_tokens: 220,
        }),
      },
      6000
    );
    if (!res.ok) throw new Error(`or_${res.status}`);
    const data: any = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('or_empty');
    return text;
  };

  try {
    return await Promise.any([callGemini(), callGroq(), callOpenRouter()]);
  } catch {
    if (isVip) {
      return opts?.includeAwayIntro
        ? "Currently Aditya is away, I'm replying you babe."
        : "I'm right here for you babe.";
    }
    return 'Hey! Thanks for messaging Shinzi. Visit www.shinzi.online to check it out!';
  }
}

async function sendInstagramReaction(
  recipientId: string,
  igAccountId: string,
  messageId: string,
  reaction: string = 'love'
): Promise<{ ok: boolean; status: number; endpoint: string; error?: string }> {
  const token = (process.env.IG_ACCESS_TOKEN || '').trim();
  if (!token || !recipientId || !messageId) {
    return { ok: false, status: 0, endpoint: 'none', error: 'missing_params' };
  }

  const payload = JSON.stringify({
    recipient: { id: recipientId },
    sender_action: 'react',
    payload: {
      message_id: messageId,
      reaction,
    },
  });

  const endpoints = [
    igAccountId ? `https://graph.facebook.com/v21.0/${igAccountId}/messages` : '',
    `https://graph.facebook.com/v21.0/me/messages`,
    igAccountId ? `https://graph.instagram.com/v21.0/${igAccountId}/messages` : '',
    `https://graph.instagram.com/v21.0/me/messages`,
  ].filter(Boolean);

  let lastStatus = 0;
  let lastErr = '';
  let lastEp = '';

  for (const endpoint of endpoints) {
    lastEp = endpoint;
    try {
      const res = await fetchWithTimeout(
        `${endpoint}?access_token=${encodeURIComponent(token)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: payload,
        },
        5000
      );
      lastStatus = res.status;
      if (res.ok) return { ok: true, status: res.status, endpoint };
      try {
        lastErr = (await res.text()).slice(0, 220);
      } catch {}
    } catch (e) {
      lastErr = e instanceof Error ? e.message : 'fetch_failed';
    }
  }
  return { ok: false, status: lastStatus, endpoint: lastEp, error: lastErr };
}

async function processIncomingMessage(
  igAccountId: string,
  senderId: string,
  recipientId: string,
  messageObj: any
): Promise<{ handled: boolean; skipped?: string; sendResult?: any; reactResult?: any }> {
  if (messageObj?.is_echo) {
    const echoText = String(messageObj?.text || '').trim();
    // On echo events, Meta sets sender=our IG account and recipient=the person we replied to
    const threadId = recipientId || senderId || 'global';
    const state = await getThreadState(threadId);
    if (isBotEchoLocalOrRemote(echoText, state.recentBotTexts)) {
      return { handled: false, skipped: 'bot_echo' };
    }
    // Quick manual toggle typed by owner from Instagram app
    if (/^\/?(?:bot\s*on|resume)$/i.test(echoText)) {
      await saveThreadPatch(threadId, { lastOwnerEchoAt: 0 });
      return { handled: false, skipped: 'owner_resumed_bot' };
    }
    // Real manual message typed by Aditya -> pause bot for 15 minutes in this chat
    await saveThreadPatch(threadId, { lastOwnerEchoAt: Date.now() });
    return { handled: false, skipped: 'owner_echo_paused' };
  }
  if (!senderId) return { handled: false, skipped: 'no_sender' };

  const messageId = String(messageObj?.mid || '').trim();
  const text = String(messageObj?.text || '').trim();
  const [{ isVip, username }, threadState] = await Promise.all([
    isVipSender(senderId),
    getThreadState(senderId),
  ]);

  await persistGlobalDiag({ lastSenderDiag });

  // Apply 15-minute auto-pause to ALL chats whenever Aditya manually replied recently
  const now = Date.now();
  const isOwnerAway = threadState.lastOwnerEchoAt === 0 || now - threadState.lastOwnerEchoAt > OWNER_PAUSE_MS;
  if (!isOwnerAway) {
    return { handled: false, skipped: 'owner_active' };
  }

  // 1. If VIP sends a Reel -> react with heart
  if (isVip && isReelMessage(messageObj)) {
    const reactResult = messageId
      ? await sendInstagramReaction(senderId, igAccountId, messageId, 'love')
      : { ok: false, status: 0, endpoint: 'none', error: 'no_mid' };
    // If there is also no text, we're done (just heart-reacted the Reel)
    if (!text) return { handled: true, reactResult };
  }

  if (!text) return { handled: false, skipped: 'no_text' };

  // 2. VIP "ask/tell your owner that ..." -> save note and confirm
  if (isVip) {
    const note = extractOwnerNote(text);
    if (note) {
      await appendOwnerNote({ at: new Date().toISOString(), from: username || senderId, text: note });
      const confirmMsg = "ok babe, I saved it!";
      await recordBotText(senderId, confirmMsg);
      const sendResult = await sendInstagramReply(senderId, igAccountId, confirmMsg);
      return { handled: true, sendResult };
    }
  }

  // 3. Determine if we should show the "Aditya is away" first-message intro
  const includeAwayIntro = isVip && isOwnerAway && now - threadState.lastVipGreetAt > VIP_GREET_COOLDOWN_MS;
  if (includeAwayIntro) {
    await saveThreadPatch(senderId, { lastVipGreetAt: now });
    if (isSimpleGreeting(text)) {
      const introMsg = "Currently Aditya is away, I'm replying you babe.";
      await recordBotText(senderId, introMsg);
      const sendResult = await sendInstagramReply(senderId, igAccountId, introMsg);
      return { handled: true, sendResult };
    }
  }

  // 4. Generate AI reply (VIP persona or standard Shinzi AI)
  const reply = await generateShinziReply(text, { isVip, includeAwayIntro });
  await recordBotText(senderId, reply);
  const sendResult = await sendInstagramReply(senderId, igAccountId, reply);
  return { handled: true, sendResult };
}

async function sendInstagramReply(
  recipientId: string,
  igAccountId: string,
  text: string
): Promise<{ ok: boolean; status: number; endpoint: string; error?: string }> {
  const token = (process.env.IG_ACCESS_TOKEN || '').trim();
  if (!token || !recipientId || !text) {
    return { ok: false, status: 0, endpoint: 'none', error: !token ? 'missing_IG_ACCESS_TOKEN' : 'missing_recipient_or_text' };
  }

  const payload = JSON.stringify({
    recipient: { id: recipientId },
    message: { text: text.slice(0, 950) },
  });

  const endpoints = [
    igAccountId ? `https://graph.instagram.com/v21.0/${igAccountId}/messages` : '',
    `https://graph.instagram.com/v21.0/me/messages`,
    igAccountId ? `https://graph.facebook.com/v21.0/${igAccountId}/messages` : '',
    `https://graph.facebook.com/v21.0/me/messages`,
  ].filter(Boolean);

  let lastStatus = 0;
  let lastErr = '';
  let lastEp = '';

  for (const endpoint of endpoints) {
    lastEp = endpoint;
    try {
      const res = await fetchWithTimeout(
        `${endpoint}?access_token=${encodeURIComponent(token)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: payload,
        },
        5000
      );
      lastStatus = res.status;
      if (res.ok) return { ok: true, status: res.status, endpoint };
      try {
        const errBody = await res.text();
        lastErr = errBody.slice(0, 220);
      } catch {}
    } catch (e) {
      lastErr = e instanceof Error ? e.message : 'fetch_failed';
    }
  }
  return { ok: false, status: lastStatus, endpoint: lastEp, error: lastErr };
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // 0. Safe non-secret status check (GET ?action=ig_webhook&status=1)
    if (request.method === 'GET' && url.searchParams.get('status') === '1') {
      let persistedDebug = lastDebug;
      let notesCount = savedOwnerNotes.length;
      try {
        const [gSnap, nSnap] = await Promise.all([
          adminDb.collection(BOT_COLLECTION).doc('global').get(),
          adminDb.collection(BOT_COLLECTION).doc('notes').get(),
        ]);
        if (gSnap.exists && gSnap.data()?.lastDebug) persistedDebug = gSnap.data()!.lastDebug;
        if (nSnap.exists && Array.isArray(nSnap.data()?.items)) notesCount = nSnap.data()!.items.length;
      } catch {}
      return Response.json({
        ok: true,
        hasToken: Boolean((process.env.IG_ACCESS_TOKEN || '').trim()),
        hasVerifyToken: Boolean((process.env.IG_VERIFY_TOKEN || '').trim()),
        hasVipConfig: Boolean(parseCsvEnv('IG_VIP_ID').length || parseCsvEnv('IG_VIP_USERNAME').length),
        notesCount,
        lastDebug: persistedDebug,
      });
    }

    // 0a. Protected saved notes & sender diagnostics viewer (GET ?action=ig_webhook&notes=1&token=<IG_VERIFY_TOKEN>)
    if (request.method === 'GET' && url.searchParams.get('notes') === '1') {
      const provided = (url.searchParams.get('token') || '').trim();
      const expected = (process.env.IG_VERIFY_TOKEN || '').trim();
      if (!expected || provided !== expected) {
        return new Response('Forbidden', { status: 403 });
      }
      let notes = savedOwnerNotes;
      let diag = lastSenderDiag;
      try {
        const [gSnap, nSnap] = await Promise.all([
          adminDb.collection(BOT_COLLECTION).doc('global').get(),
          adminDb.collection(BOT_COLLECTION).doc('notes').get(),
        ]);
        if (gSnap.exists && gSnap.data()?.lastSenderDiag) diag = gSnap.data()!.lastSenderDiag;
        if (nSnap.exists && Array.isArray(nSnap.data()?.items)) notes = nSnap.data()!.items;
      } catch {}
      return Response.json({ ok: true, notes, lastSenderDiag: diag });
    }

    // 0b. One-click subscribe IG Business account to messages + message_echoes webhook
    if (request.method === 'GET' && url.searchParams.get('subscribe') === '1') {
      const token = (process.env.IG_ACCESS_TOKEN || '').trim();
      const igId = (url.searchParams.get('igId') || '17841465690050284').trim();
      if (!token) return Response.json({ ok: false, error: 'missing_token' }, { status: 400 });

      const attempts: any[] = [];
      for (const fields of ['messages,message_echoes', 'messages']) {
        for (const base of ['https://graph.facebook.com/v21.0', 'https://graph.instagram.com/v21.0']) {
          for (const target of [igId, 'me']) {
            try {
              const subUrl = `${base}/${target}/subscribed_apps?subscribed_fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(token)}`;
              const r = await fetchWithTimeout(subUrl, { method: 'POST' }, 5000);
              const txt = (await r.text()).slice(0, 240);
              attempts.push({ base, target, fields, status: r.status, body: txt });
              if (r.ok) {
                return Response.json({ ok: true, subscribed: { base, target, fields, status: r.status, body: txt }, attempts });
              }
            } catch (e) {
              attempts.push({ base, target, fields, error: e instanceof Error ? e.message : 'err' });
            }
          }
        }
      }
      return Response.json({ ok: false, attempts }, { status: 400 });
    }

    // 1. Meta Webhook Verification (GET)
    if (request.method === 'GET') {
      const mode = url.searchParams.get('hub.mode');
      const verifyToken = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge') || '';
      const expected = (process.env.IG_VERIFY_TOKEN || '').trim();

      if (mode === 'subscribe' && expected && verifyToken === expected) {
        return new Response(challenge, {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        });
      }
      return new Response('Forbidden', { status: 403 });
    }

    // 2. Incoming Instagram DM Webhook (POST)
    if (request.method === 'POST') {
      try {
        const body: any = await request.json();
        const entries = Array.isArray(body?.entry) ? body.entry : [];
        let handled = 0;

        lastDebug = {
          at: new Date().toISOString(),
          object: body?.object || '',
          entryCount: entries.length,
          hasMessaging: Boolean(entries[0]?.messaging?.length),
          hasChanges: Boolean(entries[0]?.changes?.length),
          changeField: entries[0]?.changes?.[0]?.field || '',
        };

        for (const entry of entries) {
          const igAccountId = String(entry?.id || '');
          const messaging = Array.isArray(entry?.messaging) ? entry.messaging : [];
          for (const event of messaging) {
            const senderId = String(event?.sender?.id || '');
            const recipientId = String(event?.recipient?.id || '');
            const result = await processIncomingMessage(igAccountId, senderId, recipientId, event?.message);
            if (result.handled) handled++;
            if (result.skipped) lastDebug.skipped = result.skipped;
            if (result.sendResult) lastDebug.sendResult = result.sendResult;
            if (result.reactResult) lastDebug.reactResult = result.reactResult;
          }

          // Also support newer Instagram webhook format (entry[].changes[].value)
          const changes = Array.isArray(entry?.changes) ? entry.changes : [];
          for (const ch of changes) {
            if (ch?.field !== 'messages' && ch?.field !== 'message_echoes') continue;
            const val = ch?.value || {};
            const senderId = String(val?.sender?.id || '');
            const recipientId = String(val?.recipient?.id || '');
            const result = await processIncomingMessage(igAccountId, senderId, recipientId, val?.message);
            if (result.handled) handled++;
            if (result.skipped) lastDebug.skipped = result.skipped;
            if (result.sendResult) lastDebug.sendResult = result.sendResult;
            if (result.reactResult) lastDebug.reactResult = result.reactResult;
          }
        }
        lastDebug.handled = handled;
        await persistGlobalDiag({ lastDebug });
      } catch (err) {
        lastDebug = { at: new Date().toISOString(), parseErr: err instanceof Error ? err.message : 'err' };
        await persistGlobalDiag({ lastDebug });
      }

      // Always return 200 OK to Meta
      return Response.json({ ok: true });
    }

    return new Response('Method not allowed', { status: 405 });
  },
};
