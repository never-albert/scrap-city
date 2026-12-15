import { createClient, type RealtimeChannel } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://wiyeqnvgiuljodeshlmr.supabase.co';
const SUPABASE_KEY = 'sb_publishable_L4uL4vXUgqmZdO40BnmY8g_tWdseDol';

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  realtime: { params: { eventsPerSecond: 20 } },
});

export interface MpPlayer {
  id: string;
  name: string;
  x: number;
  y: number;
  place: 'city' | 'forest';
  dir: 'down' | 'up' | 'left' | 'right';
  level: number;
  updatedAt: number;
}

export class MultiplayerClient {
  private channel: RealtimeChannel | null = null;
  private players = new Map<string, MpPlayer>();
  private myId = '';
  private subscribed = false;
  private lastTracked: MpPlayer | null = null;
  private onUpdate: (players: MpPlayer[]) => void;

  constructor(onUpdate: (players: MpPlayer[]) => void) {
    this.onUpdate = onUpdate;
  }

  private emit() {
    this.onUpdate(Array.from(this.players.values()));
  }

  connect(myId: string) {
    const safeId = myId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    if (!safeId) return;
    if (this.channel && this.myId === safeId) return;
    this.disconnect();
    this.myId = safeId;
    this.subscribed = false;

    const ch = supabase.channel('scrap-city-world', {
      config: {
        broadcast: { self: false, ack: false },
        presence: { key: safeId },
      },
    });

    ch.on('presence', { event: 'sync' }, () => {
      const state = ch.presenceState<Record<string, unknown>>();
      const activeKeys = new Set<string>();
      const now = Date.now();
      Object.entries(state).forEach(([key, metas]) => {
        if (!key || key === this.myId || !Array.isArray(metas) || !metas.length) return;
        const m = metas[metas.length - 1];
        if (!m || typeof m.x !== 'number' || typeof m.y !== 'number') return;
        if (m.place !== 'city' && m.place !== 'forest') return;
        activeKeys.add(key);
        const prev = this.players.get(key);
        // Если уже есть более свежие broadcast-координаты, не откатываем позицию назад
        if (prev && now - prev.updatedAt < 4000) {
          prev.name = typeof m.name === 'string' ? m.name : prev.name;
          prev.level = typeof m.level === 'number' ? m.level : prev.level;
          return;
        }
        const dir = (m.dir === 'up' || m.dir === 'left' || m.dir === 'right') ? m.dir : 'down';
        this.players.set(key, {
          id: key,
          name: typeof m.name === 'string' ? m.name : 'Игрок',
          x: m.x,
          y: m.y,
          place: m.place,
          dir,
          level: typeof m.level === 'number' ? m.level : 1,
          updatedAt: now,
        });
      });
      // Удаляем тех, кто пропал из presence (закрыл вкладку / отвалился интернет)
      this.players.forEach((_, key) => {
        if (!activeKeys.has(key)) this.players.delete(key);
      });
      this.emit();
    });

    ch.on('presence', { event: 'leave' }, ({ key }) => {
      if (key && this.players.delete(key)) this.emit();
    });

    ch.on('broadcast', { event: 'pos' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return;
      const p = payload as Record<string, unknown>;
      const id = typeof p.id === 'string' ? p.id : '';
      if (!id || id === this.myId) return;
      if (p.leave) {
        if (this.players.delete(id)) this.emit();
        return;
      }
      if (typeof p.x !== 'number' || typeof p.y !== 'number') return;
      if (p.place !== 'city' && p.place !== 'forest') return;
      const dir = (p.dir === 'up' || p.dir === 'left' || p.dir === 'right') ? p.dir : 'down';
      this.players.set(id, {
        id,
        name: typeof p.name === 'string' ? p.name : 'Игрок',
        x: p.x,
        y: p.y,
        place: p.place,
        dir,
        level: typeof p.level === 'number' ? p.level : 1,
        updatedAt: Date.now(),
      });
      this.emit();
    });

    ch.subscribe(status => {
      if (status === 'SUBSCRIBED') {
        this.subscribed = true;
        if (this.lastTracked) {
          void ch.track(this.lastTracked);
        }
      }
    });

    this.channel = ch;
  }

  sendPos(data: MpPlayer, trackPresence = false) {
    const safeId = data.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    if (!safeId) return;
    if (!this.channel || this.myId !== safeId) this.connect(safeId);
    const payload: MpPlayer = {
      id: safeId,
      name: String(data.name || 'Игрок').slice(0, 24),
      x: Math.round(data.x),
      y: Math.round(data.y),
      place: data.place,
      dir: data.dir,
      level: Math.max(1, Math.floor(data.level || 1)),
      updatedAt: Date.now(),
    };
    this.lastTracked = payload;
    if (!this.channel || !this.subscribed) return;
    void this.channel.send({ type: 'broadcast', event: 'pos', payload });
    if (trackPresence) {
      void this.channel.track(payload);
    }
  }

  leaveWorld() {
    this.lastTracked = null;
    if (!this.channel || !this.subscribed) return;
    if (this.myId) {
      void this.channel.send({ type: 'broadcast', event: 'pos', payload: { id: this.myId, leave: true } });
    }
    void this.channel.untrack();
  }

  disconnect() {
    this.subscribed = false;
    this.lastTracked = null;
    if (this.channel) {
      void supabase.removeChannel(this.channel);
      this.channel = null;
    }
    this.players.clear();
  }
}
