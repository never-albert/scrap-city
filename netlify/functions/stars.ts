const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });

export default async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const token = process.env.BOT_TOKEN;
  if (!token) return json({ error: 'BOT_TOKEN is not configured' }, 500);
  const tgApi = (method: string, body: unknown) =>
    fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(r => r.json());

  if (req.method === 'GET') {
    const u = new URL(req.url);
    const count = Math.floor(Number(u.searchParams.get('count') || 1));
    if (!Number.isFinite(count) || count < 1 || count > 1000) {
      return json({ error: 'Invalid count (1..1000)' }, 400);
    }
    const res = await tgApi('createInvoiceLink', {
      title: `Бокс с ломом ×${count}`,
      description: `Набор из ${count} боксов для Scrap City`,
      payload: JSON.stringify({ count, ts: Date.now() }),
      provider_token: '',
      currency: 'XTR',
      prices: [{ label: `Боксы ×${count}`, amount: count }],
    });
    if (!res?.ok || !res?.result) {
      return json({ error: res?.description || 'Failed to create invoice' }, 502);
    }
    return json({ url: res.result });
  }

  if (req.method === 'POST') {
    try {
      const update = await req.json();
      if (update?.pre_checkout_query?.id) {
        await tgApi('answerPreCheckoutQuery', {
          pre_checkout_query_id: update.pre_checkout_query.id,
          ok: true,
        });
      } else if (update?.message?.text?.startsWith('/start') && update?.message?.chat?.id) {
        await tgApi('sendMessage', {
          chat_id: update.message.chat.id,
          text: 'Добро пожаловать в Scrap City! Собирай металлолом, прокачивайся и строй свою империю.',
          reply_markup: {
            inline_keyboard: [[
              { text: '🎮 Играть в Scrap City', web_app: { url: 'https://never-albert.github.io/scrap-city/' } },
            ]],
          },
        });
      }
    } catch { /* ignore */ }
    return json({ ok: true });
  }

  return json({ error: 'Method not allowed' }, 405);
};
