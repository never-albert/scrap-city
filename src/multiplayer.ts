import { createClient, type RealtimeChannel } from '@supabase/supabase-js';
import { joinRoom, type Room, type MessageAction } from '@trystero-p2p/supabase';

const SUPABASE_URL = 'https://wiyeqnvgiuljodeshlmr.supabase.co';
const SUPABASE_KEY = 'sb_publishable_L4uL4vXUgqmZdO40BnmY8g_tWdseDol';

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  realtime: { params: { eventsPerSecond: 20 } },
});

export type MpMode = 'trystero' | 'supabase';
export type MpStatus = 'connecting' | 'trystero' | 'supabase' | 'supabase-fallback';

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

type PosPacket = {
  id: string;
  name?: string;
  x?: number;
  y?: number;
  place?: 'city' | 'forest';
  dir?: 'down' | 'up' | 'left' | 'right';
  level?: number;
  leave?: boolean;
};

export class MultiplayerClient {
  private mode: MpMode = 'trystero';
  private status: MpStatus = 'connecting';
  private myId = '';
  private players = new Map<string, MpPlayer>();
  private lastTracked: MpPlayer | null = null;
  private onUpdate: (players: MpPlayer[]) => void;
  private onStatus?: (status: MpStatus) => void;

  // Supabase Broadcast + Presence fallback / direct mode
  private channel: RealtimeChannel | null = null;
  private sbSubscribed = false;

  // Trystero (WebRTC P2P с signaling через наш Supabase)
  private room: Room | null = null;
  private trPosAction: MessageAction<PosPacket> | null = null;
  private peerToPlayerId = new Map<string, string>();
  private natFallbackTimer?: number;

  constructor(onUpdate: (players: MpPlayer[]) => void, onStatus?: (status: MpStatus) => void) {
    this.onUpdate = onUpdate;
    this.onStatus = onStatus;
  }

  getStatus(): MpStatus {
    return this.status;
  }

  sendIntervalMs(): number {
    return this.status === 'trystero' ? 60 : 110;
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
    const safeId = myId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    if (!safeId) return;
    if ((this.room || this.channel) && this.myId === safeId && this.mode === mode) return;
    this.disconnect();
    this.myId = safeId;
    this.mode = mode;
    this.setStatus('connecting');

    if (mode === 'supabase') {
      this.connectSupabase(false);
    } else {
      this.connectTrystero();
    }
  }

  private triggerSupabaseFallback() {
    if (this.mode !== 'trystero' || this.channel) return;
    this.cleanupTrystero();
    this.connectSupabase(true);
  }

  private connectTrystero() {
    if (typeof RTCPeerConnection === 'undefined') {
      this.connectSupabase(true);
      return;
    }
    try {
      // Signaling (рукопожатие) идёт через наш Supabase — пара сообщений при входе,
      // а все пакеты координат летят напрямую по WebRTC DataChannel с 0 расхода квоты.
      const room = joinRoom(
        {
          appId: SUPABASE_URL,
          relayConfig: { supabaseKey: SUPABASE_KEY },
        },
        'scrap-city-world',
      );
      const posAction = room.makeAction<PosPacket>('pos');
      this.room = room;
      this.trPosAction = posAction;

      posAction.onMessage((data, ctx) => {
        if (!data || typeof data !== 'object') return;
        const peerId = ctx.peerId;
        const id = typeof data.id === 'string' ? data.id : peerId;
        if (!id || id === this.myId) return;
        this.peerToPlayerId.set(peerId, id);
        if (data.leave) {
          if (this.players.delete(id)) this.emit();
          return;
        }
        if (typeof data.x !== 'number' || typeof data.y !== 'number') return;
        if (data.place !== 'city' && data.place !== 'forest') return;
        const dir = (data.dir === 'up' || data.dir === 'left' || data.dir === 'right') ? data.dir : 'down';
        this.players.set(id, {
          id,
          name: typeof data.name === 'string' ? data.name : 'Игрок',
          x: data.x,
          y: data.y,
          place: data.place,
          dir,
          level: typeof data.level === 'number' ? data.level : 1,
          updatedAt: Date.now(),
        });
        this.emit();
      });

      room.onPeerJoin(ctx => {
        if (this.natFallbackTimer) {
          window.clearTimeout(this.natFallbackTimer);
          this.natFallbackTimer = undefined;
        }
        if (this.lastTracked && this.trPosAction) {
          void this.trPosAction.send(this.lastTracked, { target: ctx.peerId }).catch(() => {});
        }
      });

      room.onPeerLeave(ctx => {
        const peerId = ctx.peerId;
        const mappedId = this.peerToPlayerId.get(peerId) || peerId;
        this.peerToPlayerId.delete(peerId);
        if (this.players.delete(mappedId)) this.emit();
      });

      room.onError(err => {
        if (this.mode !== 'trystero' || !this.room) return;
        if (err.code === 'relay-failed') {
          this.triggerSupabaseFallback();
          return;
        }
        // Если пир не пробился через мобильный NAT — даём 3.5 сек на переподключение, иначе fallback на Supabase Broadcast
        if (err.code === 'peer-connect-failed' || err.code === 'handshake-failed') {
          if (!this.natFallbackTimer) {
            this.natFallbackTimer = window.setTimeout(() => {
              this.natFallbackTimer = undefined;
              if (!this.room || this.mode !== 'trystero') return;
              const activePeers = Object.keys(this.room.getPeers()).length;
              if (activePeers === 0) {
                this.triggerSupabaseFallback();
              }
            }, 3500);
          }
        }
      });

      this.setStatus('trystero');
    } catch {
      this.triggerSupabaseFallback();
    }
  }

  private cleanupTrystero() {
    if (this.natFallbackTimer) {
      window.clearTimeout(this.natFallbackTimer);
      this.natFallbackTimer = undefined;
    }
    if (this.room) {
      try { void this.room.leave(); } catch { /* ignore */ }
      this.room = null;
    }
    this.trPosAction = null;
    this.peerToPlayerId.clear();
  }

  private connectSupabase(isFallback: boolean) {
    this.sbSubscribed = false;
    const ch = supabase.channel('scrap-city-world', {
      config: {
        broadcast: { self: false, ack: false },
        presence: { key: this.myId },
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
        this.sbSubscribed = true;
        this.setStatus(isFallback ? 'supabase-fallback' : 'supabase');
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
    if ((!this.room && !this.channel) || this.myId !== safeId) this.connect(safeId, this.mode);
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

    if (this.room && this.trPosAction) {
      void this.trPosAction.send(payload).catch(() => {});
      return;
    }
    if (this.channel && this.sbSubscribed) {
      void this.channel.send({ type: 'broadcast', event: 'pos', payload });
      if (trackPresence) {
        void this.channel.track(payload);
      }
    }
  }

  leaveWorld() {
    this.lastTracked = null;
    if (this.room && this.trPosAction && this.myId) {
      void this.trPosAction.send({ id: this.myId, leave: true }).catch(() => {});
      return;
    }
    if (this.channel && this.sbSubscribed) {
      if (this.myId) {
        void this.channel.send({ type: 'broadcast', event: 'pos', payload: { id: this.myId, leave: true } });
      }
      void this.channel.untrack();
    }
  }

  disconnect() {
    this.cleanupTrystero();
    this.sbSubscribed = false;
    this.lastTracked = null;
    if (this.channel) {
      void supabase.removeChannel(this.channel);
      this.channel = null;
    }
    this.players.clear();
  }
}
