import { createClient, type RealtimeChannel } from '@supabase/supabase-js';
import { joinRoom, type Room, type MessageAction } from '@trystero-p2p/supabase';

const SUPABASE_URL = 'https://wiyeqnvgiuljodeshlmr.supabase.co';
const SUPABASE_KEY = 'sb_publishable_L4uL4vXUgqmZdO40BnmY8g_tWdseDol';

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  realtime: { params: { eventsPerSecond: 10 } },
});

export type MpMode = 'trystero' | 'supabase';
export type MpStatus = 'connecting' | 'trystero' | 'supabase' | 'supabase-fallback';
export type MpPlace = 'city' | 'forest';

export interface MpPlayer {
  id: string;
  name: string;
  x: number;
  y: number;
  place: MpPlace;
  dir: 'down' | 'up' | 'left' | 'right';
  level: number;
  vehicle?: string | null;
  updatedAt: number;
}

// Пакет позиции. s — сессия отправителя, q — порядковый номер (для отсева дублей P2P + Supabase и старых пакетов)
type PosPacket = {
  id: string;
  s?: string;
  q?: number;
  name?: string;
  x?: number;
  y?: number;
  place?: MpPlace;
  dir?: 'down' | 'up' | 'left' | 'right';
  level?: number;
  v?: string | null;
  leave?: boolean;
};

const HEARTBEAT_MS = 5000;      // P2P-keepalive (бесплатно) и очистка устаревших игроков
const STALE_MS = 30000;         // игрок без пакетов и без presence дольше — удаляется
const RELAY_MIN_MS = 150;       // минимальный интервал Supabase Broadcast (только для тех, кто недоступен по P2P)
const RELAY_IDLE_LEAVE_MS = 45000; // гибридный канал закрывается, если все снова доступны по P2P
const P2P_FRESH_MS = 15000;     // игрок считается доступным по P2P, если от него был P2P-пакет за это время

const safeIdOf = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
const isPlace = (p: unknown): p is MpPlace => p === 'city' || p === 'forest';
const dirOf = (d: unknown): MpPlayer['dir'] => (d === 'up' || d === 'left' || d === 'right') ? d : 'down';
const vehicleOf = (v: unknown): string | null => (typeof v === 'string' && /^[a-z]{2,16}$/.test(v)) ? v : null;

export class MultiplayerClient {
  private mode: MpMode = 'trystero';
  private status: MpStatus = 'connecting';
  private myId = '';
  private session = Math.random().toString(36).slice(2, 10);
  private seq = 0;
  private place: MpPlace | null = null;
  private inWorld = false;
  private players = new Map<string, MpPlayer>();
  private lastSeq = new Map<string, { s: string; q: number }>();
  private lastPayload: PosPacket | null = null;
  private lastTrackKey = '';
  private onUpdate: (players: MpPlayer[]) => void;
  private onStatus?: (status: MpStatus) => void;
  private heartbeat?: number;

  // Supabase: канал места с Presence (кто здесь) и Broadcast (координаты только для недоступных по P2P)
  private channel: RealtimeChannel | null = null;
  private sbSubscribed = false;
  private sbMembers = new Set<string>();
  private sbReconnectTimer?: number;
  private sbReconnectDelay = 1000;
  private lastRelayAt = 0;
  private relayIdleSince = 0;

  // Trystero (WebRTC P2P, сигналинг через наш Supabase)
  private room: Room | null = null;
  private trPosAction: MessageAction<PosPacket> | null = null;
  private peerToPlayerId = new Map<string, string>();
  private p2pHeardAt = new Map<string, number>();
  private rtcFailed = false;

  constructor(onUpdate: (players: MpPlayer[]) => void, onStatus?: (status: MpStatus) => void) {
    this.onUpdate = onUpdate;
    this.onStatus = onStatus;
  }

  getStatus(): MpStatus {
    return this.status;
  }

  // P2P можно слать часто (квота не тратится). Через Supabase — реже.
  sendIntervalMs(): number {
    return this.status === 'trystero' ? 60 : RELAY_MIN_MS;
  }

  private setStatus(s: MpStatus) {
    if (this.status === s) return;
    this.status = s;
    this.onStatus?.(s);
  }

  private emit() {
    this.onUpdate(Array.from(this.players.values()));
  }

  connect(myId: string, mode: MpMode) {
    const safeId = safeIdOf(myId);
    if (!safeId) return;
    if (this.myId === safeId && this.mode === mode && this.heartbeat) return;
    this.disconnect();
    this.myId = safeId;
    this.mode = mode;
    this.rtcFailed = mode === 'trystero' && typeof RTCPeerConnection === 'undefined';
    this.setStatus('connecting');
    this.heartbeat = window.setInterval(() => this.tick(), HEARTBEAT_MS);
    if (this.place) this.joinPlace(this.place);
  }

  /** true — координаты должны идти через Supabase Broadcast всем (режим Supabase или P2P недоступен совсем) */
  private relayAll(): boolean {
    return this.mode === 'supabase' || this.rtcFailed;
  }

  private reachableP2P(id: string): boolean {
    const t = this.p2pHeardAt.get(id);
    return t !== undefined && Date.now() - t < P2P_FRESH_MS;
  }

  /** Есть ли в Presence игроки, до которых не доходят P2P-пакеты */
  private hasUnreachable(): boolean {
    for (const id of this.sbMembers) if (!this.reachableP2P(id)) return true;
    return false;
  }

  private joinPlace(place: MpPlace) {
    this.leavePlace();
    this.place = place;
    if (!this.myId) return;
    if (this.relayAll()) {
      this.openChannel();
      return;
    }
    this.connectTrystero(place);
  }

  private leavePlace() {
    this.cleanupTrystero();
    this.closeChannel();
    this.players.clear();
    this.lastSeq.clear();
    this.lastTrackKey = '';
  }

  private connectTrystero(place: MpPlace) {
    try {
      // Сигналинг идёт через Supabase только при рукопожатии, все координаты — напрямую по WebRTC DataChannel
      const room = joinRoom({ appId: SUPABASE_URL, relayConfig: { supabaseKey: SUPABASE_KEY } }, `scrap-city-${place}`);
      const posAction = room.makeAction<PosPacket>('pos');
      this.room = room;
      this.trPosAction = posAction;

      posAction.onMessage((data, ctx) => {
        if (!data || typeof data !== 'object') return;
        const id = typeof data.id === 'string' ? safeIdOf(data.id) : '';
        if (!id || id === this.myId) return;
        this.peerToPlayerId.set(ctx.peerId, id);
        this.p2pHeardAt.set(id, Date.now());
        this.receive(data, id);
      });

      room.onPeerJoin(ctx => {
        if (this.inWorld && this.lastPayload && this.trPosAction) {
          void this.trPosAction.send(this.lastPayload, { target: ctx.peerId }).catch(() => {});
        }
      });

      room.onPeerLeave(ctx => {
        const id = this.peerToPlayerId.get(ctx.peerId);
        this.peerToPlayerId.delete(ctx.peerId);
        if (!id) return;
        this.p2pHeardAt.delete(id);
        // Игрок может остаться доступным через Supabase-канал — тогда его не удаляем
        if (!this.sbMembers.has(id) && this.players.delete(id)) this.emit();
      });

      room.onError(err => {
        if (this.room !== room) return;
        if (err.code === 'relay-failed') {
          // Сигналинг недоступен: P2P невозможен — все координаты через Supabase Broadcast
          this.rtcFailed = true;
          this.cleanupTrystero();
          this.openChannel();
          return;
        }
        if (err.code === 'peer-connect-failed' || err.code === 'handshake-failed') {
          // Конкретный пир не пробился через NAT: подключаем Presence-канал и шлём Broadcast
          // только пока в нём есть игроки, недоступные по P2P
          this.openChannel();
        }
      });

      this.setStatus('trystero');
    } catch {
      this.rtcFailed = true;
      this.cleanupTrystero();
      this.openChannel();
    }
  }

  private cleanupTrystero() {
    if (this.room) {
      const room = this.room;
      this.room = null;
      try { void room.leave(); } catch { /* ignore */ }
    }
    this.trPosAction = null;
    this.peerToPlayerId.clear();
    this.p2pHeardAt.clear();
  }

  private openChannel() {
    if (this.channel || !this.place || !this.myId) return;
    if (this.sbReconnectTimer) { window.clearTimeout(this.sbReconnectTimer); this.sbReconnectTimer = undefined; }
    this.sbSubscribed = false;
    this.sbMembers.clear();
    this.relayIdleSince = 0;
    const place = this.place;
    const ch = supabase.channel(`scrap-city-${place}`, {
      config: { broadcast: { self: false, ack: false }, presence: { key: this.myId } },
    });

    ch.on('presence', { event: 'sync' }, () => {
      if (this.channel !== ch) return;
      const st = ch.presenceState<Record<string, unknown>>();
      const members = new Set<string>();
      const now = Date.now();
      let changed = false;
      Object.entries(st).forEach(([key, metas]) => {
        const id = safeIdOf(key);
        if (!id || id === this.myId || !Array.isArray(metas) || !metas.length) return;
        const m = metas[metas.length - 1] as Record<string, unknown>;
        if (!m || m.place !== place) return;
        members.add(id);
        const prev = this.players.get(id);
        if (prev) {
          if (typeof m.name === 'string') prev.name = m.name.slice(0, 24);
          if (typeof m.level === 'number') prev.level = m.level;
          prev.vehicle = vehicleOf(m.v);
          prev.updatedAt = now;
          changed = true;
        } else if (typeof m.x === 'number' && typeof m.y === 'number') {
          this.players.set(id, {
            id, name: typeof m.name === 'string' ? m.name.slice(0, 24) : 'Игрок',
            x: m.x, y: m.y, place, dir: dirOf(m.dir),
            level: typeof m.level === 'number' ? m.level : 1,
            vehicle: vehicleOf(m.v), updatedAt: now,
          });
          changed = true;
        }
      });
      this.sbMembers.forEach(id => {
        if (!members.has(id) && !this.reachableP2P(id) && this.players.delete(id)) changed = true;
      });
      this.sbMembers = members;
      if (changed) this.emit();
    });

    ch.on('presence', { event: 'leave' }, ({ key }) => {
      if (this.channel !== ch || !key) return;
      const id = safeIdOf(key);
      this.sbMembers.delete(id);
      if (!this.reachableP2P(id) && this.players.delete(id)) this.emit();
    });

    ch.on('broadcast', { event: 'pos' }, ({ payload }) => {
      if (this.channel !== ch || !payload || typeof payload !== 'object') return;
      const p = payload as PosPacket;
      const id = typeof p.id === 'string' ? safeIdOf(p.id) : '';
      if (!id || id === this.myId) return;
      this.receive(p, id);
    });

    ch.subscribe(status => {
      if (this.channel !== ch) return;
      if (status === 'SUBSCRIBED') {
        this.sbSubscribed = true;
        this.sbReconnectDelay = 1000;
        if (this.relayAll()) this.setStatus(this.mode === 'supabase' ? 'supabase' : 'supabase-fallback');
        this.lastTrackKey = '';
        this.trackPresence();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        // Переподключение с экспоненциальной задержкой
        this.closeChannel();
        const delay = this.sbReconnectDelay;
        this.sbReconnectDelay = Math.min(30000, this.sbReconnectDelay * 2);
        this.sbReconnectTimer = window.setTimeout(() => {
          this.sbReconnectTimer = undefined;
          if (this.place === place && this.myId && (this.relayAll() || this.room)) this.openChannel();
        }, delay + Math.random() * 500);
      }
    });
    this.channel = ch;
  }

  private closeChannel() {
    const ch = this.channel;
    this.channel = null;
    this.sbSubscribed = false;
    this.sbMembers.clear();
    if (ch) {
      try { void ch.untrack(); } catch { /* ignore */ }
      void supabase.removeChannel(ch);
    }
  }

  /** Presence отправляется только при входе, смене места или транспорта — без периодических обновлений */
  private trackPresence() {
    if (!this.channel || !this.sbSubscribed) return;
    const p = this.lastPayload;
    if (!this.inWorld || !p) {
      if (this.lastTrackKey !== 'off') { this.lastTrackKey = 'off'; void this.channel.untrack(); }
      return;
    }
    const key = `${p.place}|${p.v ?? ''}|${p.name}|${p.level}`;
    if (key === this.lastTrackKey) return;
    this.lastTrackKey = key;
    void this.channel.track({ id: p.id, name: p.name, level: p.level, place: p.place, x: p.x, y: p.y, dir: p.dir, v: p.v ?? null });
  }

  private receive(data: PosPacket, id: string) {
    // Отсев дублей (один пакет мог прийти и по P2P, и через Supabase) и устаревших пакетов
    if (typeof data.s === 'string' && typeof data.q === 'number') {
      const last = this.lastSeq.get(id);
      if (last && last.s === data.s && data.q <= last.q) return;
      this.lastSeq.set(id, { s: data.s, q: data.q });
    }
    if (data.leave || (data.place !== undefined && data.place !== this.place)) {
      if (this.players.delete(id)) this.emit();
      return;
    }
    if (typeof data.x !== 'number' || typeof data.y !== 'number' || !Number.isFinite(data.x) || !Number.isFinite(data.y)) return;
    if (!isPlace(data.place)) return;
    const prev = this.players.get(id);
    this.players.set(id, {
      id,
      name: typeof data.name === 'string' ? data.name.slice(0, 24) : prev?.name ?? 'Игрок',
      x: data.x,
      y: data.y,
      place: data.place,
      dir: dirOf(data.dir),
      level: typeof data.level === 'number' ? data.level : prev?.level ?? 1,
      vehicle: vehicleOf(data.v),
      updatedAt: Date.now(),
    });
    this.emit();
  }

  private tick() {
    const now = Date.now();
    // P2P keepalive: стоящий на месте игрок не пропадает у других (по WebRTC — без расхода квоты)
    if (this.inWorld && this.lastPayload && this.trPosAction) {
      this.lastPayload = { ...this.lastPayload, q: ++this.seq };
      void this.trPosAction.send(this.lastPayload).catch(() => {});
    }
    // Гибридный канал больше не нужен, если все снова доступны по P2P
    if (!this.relayAll() && this.channel && this.room) {
      if (this.hasUnreachable()) this.relayIdleSince = 0;
      else if (!this.relayIdleSince) this.relayIdleSince = now;
      else if (now - this.relayIdleSince > RELAY_IDLE_LEAVE_MS) this.closeChannel();
    }
    // Очистка устаревших игроков (кто есть в Presence или на связи по P2P — остаётся)
    let changed = false;
    this.players.forEach((p, id) => {
      if (this.sbMembers.has(id) || this.reachableP2P(id)) {
        if (now - p.updatedAt > HEARTBEAT_MS) { p.updatedAt = now; changed = true; }
        return;
      }
      if (now - p.updatedAt > STALE_MS) { this.players.delete(id); this.lastSeq.delete(id); changed = true; }
    });
    if (changed) this.emit();
  }

  sendPos(data: MpPlayer, _trackPresence = false) {
    const safeId = safeIdOf(data.id);
    if (!safeId || !isPlace(data.place)) return;
    if (this.myId !== safeId || !this.heartbeat) this.connect(safeId, this.mode);
    if (this.place !== data.place || (!this.room && !this.channel)) this.joinPlace(data.place);
    this.inWorld = true;
    const payload: PosPacket = {
      id: safeId,
      s: this.session,
      q: ++this.seq,
      name: String(data.name || 'Игрок').slice(0, 24),
      x: Math.round(data.x),
      y: Math.round(data.y),
      place: data.place,
      dir: data.dir,
      level: Math.max(1, Math.floor(data.level || 1)),
      v: vehicleOf(data.vehicle),
    };
    this.lastPayload = payload;

    if (this.trPosAction) void this.trPosAction.send(payload).catch(() => {});
    this.trackPresence();

    // Broadcast — только если кто-то недоступен по P2P (или выбран режим Supabase) и не чаще RELAY_MIN_MS
    if (this.channel && this.sbSubscribed && (this.relayAll() || this.hasUnreachable())) {
      const now = Date.now();
      if (now - this.lastRelayAt >= RELAY_MIN_MS) {
        this.lastRelayAt = now;
        void this.channel.send({ type: 'broadcast', event: 'pos', payload });
      }
    }
  }

  leaveWorld() {
    if (!this.inWorld) return;
    this.inWorld = false;
    if (this.myId) {
      const bye: PosPacket = { id: this.myId, s: this.session, q: ++this.seq, leave: true };
      if (this.trPosAction) void this.trPosAction.send(bye).catch(() => {});
      if (this.channel && this.sbSubscribed && (this.relayAll() || this.sbMembers.size > 0)) {
        void this.channel.send({ type: 'broadcast', event: 'pos', payload: bye });
      }
    }
    this.trackPresence();
  }

  disconnect() {
    if (this.heartbeat) { window.clearInterval(this.heartbeat); this.heartbeat = undefined; }
    if (this.sbReconnectTimer) { window.clearTimeout(this.sbReconnectTimer); this.sbReconnectTimer = undefined; }
    this.leavePlace();
    this.lastPayload = null;
    this.inWorld = false;
  }
}
