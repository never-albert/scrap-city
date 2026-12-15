import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';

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

interface Entry {
  id: string;
  name: string;
  money: number;
  level: number;
  updatedAt: number;
}

const cleanName = (raw: unknown): string => {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t<>]/g, '').trim().slice(0, 24);
};

function verifyTelegramInitData(initData: string, botToken: string): { id: string; name: string } | null {
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    if (!hash) return null;
    params.delete('hash');
    const checkStr = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const expected = crypto.createHmac('sha256', secret).update(checkStr).digest('hex');
    if (expected.length !== hash.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(hash))) return null;
    const userRaw = params.get('user');
    if (!userRaw) return null;
    const u = JSON.parse(userRaw) as { id?: number; username?: string; first_name?: string; last_name?: string };
    if (!u?.id) return null;
    const name = u.username
      ? `@${cleanName(u.username)}`
      : cleanName(`${u.first_name || ''} ${u.last_name || ''}`) || `Игрок #${String(u.id).slice(-4)}`;
    return { id: `tg_${u.id}`, name };
  } catch {
    return null;
  }
}

async function loadBoard(): Promise<Record<string, Entry>> {
  const store = getStore('leaderboard');
  const raw = await store.get('scores', { type: 'json' });
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, Entry>;
  return {};
}

function buildView(board: Record<string, Entry>, myId: string) {
  const sorted = Object.values(board).sort((a, b) => b.money - a.money || b.level - a.level);
  const top = sorted.slice(0, 50).map((e, i) => ({
    rank: i + 1,
    id: e.id,
    name: e.name,
    money: e.money,
    level: e.level,
  }));
  let me: { rank: number; id: string; name: string; money: number; level: number } | null = null;
  if (myId) {
    const idx = sorted.findIndex(e => e.id === myId);
    if (idx >= 0) {
      const e = sorted[idx];
      me = { rank: idx + 1, id: e.id, name: e.name, money: e.money, level: e.level };
    }
  }
  return { top, me, total: sorted.length };
}

export default async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  try {
    if (req.method === 'GET') {
      const u = new URL(req.url);
      const myId = (u.searchParams.get('id') || '').slice(0, 64);
      const board = await loadBoard();
      return json(buildView(board, myId));
    }

    if (req.method === 'POST') {
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== 'object') return json({ error: 'Invalid body' }, 400);

      const rawMoney = Number(body.money);
      const rawLevel = Number(body.level);
      const money = Number.isFinite(rawMoney) ? Math.max(0, Math.min(1e12, Math.floor(rawMoney))) : 0;
      const level = Number.isFinite(rawLevel) ? Math.max(1, Math.min(10000, Math.floor(rawLevel))) : 1;

      let id = '';
      let name = '';
      const token = process.env.BOT_TOKEN;

      if (typeof body.initData === 'string' && body.initData.length > 0 && token) {
        const verified = verifyTelegramInitData(body.initData, token);
        if (!verified) return json({ error: 'Invalid Telegram initData' }, 403);
        id = verified.id;
        name = verified.name;
      } else {
        const rawId = typeof body.id === 'string' ? body.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) : '';
        if (!rawId || rawId.startsWith('tg_')) return json({ error: 'Invalid player id' }, 400);
        id = rawId;
        name = cleanName(body.name);
        if (name.length < 2) name = `Игрок ${id.slice(-4)}`;
      }

      const board = await loadBoard();
      board[id] = { id, name, money, level, updatedAt: Date.now() };

      // Храним до 500 лучших записей, чтобы JSON оставался компактным и быстрым
      const entries = Object.values(board).sort((a, b) => b.money - a.money || b.updatedAt - a.updatedAt).slice(0, 500);
      const next: Record<string, Entry> = {};
      for (const e of entries) next[e.id] = e;

      const store = getStore('leaderboard');
      await store.setJSON('scores', next);

      return json({ ok: true, ...buildView(next, id) });
    }

    return json({ error: 'Method not allowed' }, 405);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'Server error' }, 500);
  }
};
