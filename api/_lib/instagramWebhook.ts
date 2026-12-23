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

async function sendInstagramReply(recipientId: string, text: string): Promise<boolean> {
  const token = (process.env.IG_ACCESS_TOKEN || '').trim();
  if (!token || !recipientId || !text) return false;

  const payload = JSON.stringify({
    recipient: { id: recipientId },
    message: { text: text.slice(0, 950) },
  });

  // Support both Instagram Login tokens (graph.instagram.com) and Facebook Login tokens (graph.facebook.com)
  const endpoints = [
    `https://graph.instagram.com/v21.0/me/messages?access_token=${encodeURIComponent(token)}`,
    `https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(token)}`,
  ];

  for (const endpoint of endpoints) {
    try {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
        },
        5000
      );
      if (res.ok) return true;
    } catch {}
  }
  return false;
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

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

        for (const entry of entries) {
          const messaging = Array.isArray(entry?.messaging) ? entry.messaging : [];
          for (const event of messaging) {
            if (event?.message?.is_echo) continue;
            const senderId = String(event?.sender?.id || '');
            const text = String(event?.message?.text || '').trim();
            if (!senderId || !text) continue;

            const reply = await generateShinziReply(text);
            await sendInstagramReply(senderId, reply);
          }
        }
      } catch {}

      // Always return 200 OK to Meta
      return Response.json({ ok: true });
    }

    return new Response('Method not allowed', { status: 405 });
  },
};
