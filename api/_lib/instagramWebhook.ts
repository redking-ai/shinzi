// Vercel Serverless API: Official Instagram Messaging Webhook -> Shinzi AI Auto-Reply
// Routed via /api/health?action=ig_webhook (stays within Vercel Hobby 12-function limit).

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function generateShinziReply(userText: string): Promise<string> {
  const systemPrompt =
    'You are Shinzi AI, replying to a DM on Instagram on behalf of Shinzi (https://www.shinzi.online). ' +
    'Keep replies short, friendly, natural, and crisp (1-4 short sentences, no heavy markdown). ' +
    'If asked about Shinzi: it is a lightweight ~9.9 MB all-in-one app (Android APK, Windows .exe, and web at www.shinzi.online) with Chat & Groups (Google Drive media storage), Community Servers, HD Music, fast web Search + native browser, Shinzi AI, live Weather, and custom profiles. ' +
    'Never mention voice/video calls or screen sharing, and never confuse Shinzi with WhatsApp or Shinzo.';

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
    return 'Hey! Thanks for messaging Shinzi. Visit www.shinzi.online to check it out!';
  }
}

// Non-secret in-memory diagnostic status (reset on cold start)
let lastDebug: Record<string, any> = {
  note: 'No webhook POST received yet on this instance',
};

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
      return Response.json({
        ok: true,
        hasToken: Boolean((process.env.IG_ACCESS_TOKEN || '').trim()),
        hasVerifyToken: Boolean((process.env.IG_VERIFY_TOKEN || '').trim()),
        lastDebug,
      });
    }

    // 0b. One-click subscribe IG Business account to messages webhook (GET ?action=ig_webhook&subscribe=1&igId=...)
    if (request.method === 'GET' && url.searchParams.get('subscribe') === '1') {
      const token = (process.env.IG_ACCESS_TOKEN || '').trim();
      const igId = (url.searchParams.get('igId') || '17841465690050284').trim();
      if (!token) return Response.json({ ok: false, error: 'missing_token' }, { status: 400 });

      const attempts: any[] = [];
      for (const base of ['https://graph.instagram.com/v21.0', 'https://graph.facebook.com/v21.0']) {
        for (const target of [igId, 'me']) {
          try {
            const subUrl = `${base}/${target}/subscribed_apps?subscribed_fields=messages&access_token=${encodeURIComponent(token)}`;
            const r = await fetchWithTimeout(subUrl, { method: 'POST' }, 5000);
            const txt = (await r.text()).slice(0, 240);
            attempts.push({ base, target, status: r.status, body: txt });
            if (r.ok) {
              return Response.json({ ok: true, subscribed: { base, target, status: r.status, body: txt }, attempts });
            }
          } catch (e) {
            attempts.push({ base, target, error: e instanceof Error ? e.message : 'err' });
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
            if (event?.message?.is_echo) {
              lastDebug.skipped = 'echo';
              continue;
            }
            const senderId = String(event?.sender?.id || '');
            const text = String(event?.message?.text || '').trim();
            if (!senderId || !text) {
              lastDebug.skipped = 'no_sender_or_text';
              continue;
            }

            handled++;
            const reply = await generateShinziReply(text);
            const sent = await sendInstagramReply(senderId, igAccountId, reply);
            lastDebug.sendResult = sent;
          }

          // Also support newer Instagram webhook format (entry[].changes[].value)
          const changes = Array.isArray(entry?.changes) ? entry.changes : [];
          for (const ch of changes) {
            if (ch?.field !== 'messages') continue;
            const val = ch?.value || {};
            if (val?.message?.is_echo) continue;
            const senderId = String(val?.sender?.id || '');
            const text = String(val?.message?.text || '').trim();
            if (!senderId || !text) continue;

            handled++;
            const reply = await generateShinziReply(text);
            const sent = await sendInstagramReply(senderId, igAccountId, reply);
            lastDebug.sendResult = sent;
          }
        }
        lastDebug.handled = handled;
      } catch (err) {
        lastDebug = { at: new Date().toISOString(), parseErr: err instanceof Error ? err.message : 'err' };
      }

      // Always return 200 OK to Meta
      return Response.json({ ok: true });
    }

    return new Response('Method not allowed', { status: 405 });
  },
};
