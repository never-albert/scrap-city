import { initializeApp } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyDsJHMn-M921t5P_uRjO6o1Qoo-Ackwxnw',
  authDomain: 'scrap-city.firebaseapp.com',
  projectId: 'scrap-city',
  storageBucket: 'scrap-city.firebasestorage.app',
  messagingSenderId: '1029124449983',
  appId: '1:1029124449983:web:b9a0ca6c9720de096e480a',
};

const app = initializeApp(firebaseConfig);
export const fbAuth = getAuth(app);
export const fbDb = getFirestore(app);

export type FbSyncStatus = 'idle' | 'saving' | 'saved' | 'offline' | 'error' | 'conflict';

let currentUser: User | null = null;
const authListeners = new Set<(u: User | null) => void>();
const statusListeners = new Set<(s: FbSyncStatus) => void>();

/** Ревизия облачного сейва, которую этот клиент видел последней. -1 — ещё не загружали. */
let knownRevision = -1;
let boundUid: string | null = null;

let syncStatus: FbSyncStatus = 'idle';
function setStatus(s: FbSyncStatus): void {
  if (syncStatus === s) return;
  syncStatus = s;
  statusListeners.forEach(cb => { try { cb(s); } catch { /* ignore */ } });
}

function bindUid(uid: string | null): void {
  if (boundUid === uid) return;
  boundUid = uid;
  knownRevision = -1;
  pendingState = null;
  conflictPaused = false;
  retryDelay = 0;
  if (pushTimer) { window.clearTimeout(pushTimer); pushTimer = undefined; }
  setStatus('idle');
}

onAuthStateChanged(fbAuth, user => {
  currentUser = user;
  bindUid(user ? user.uid : null);
  authListeners.forEach(cb => {
    try { cb(user); } catch { /* ignore */ }
  });
});

export function fbGetUser(): User | null {
  return currentUser ?? fbAuth.currentUser;
}

export function fbOnAuthChange(cb: (u: User | null) => void): () => void {
  authListeners.add(cb);
  return () => authListeners.delete(cb);
}

export function fbOnSyncStatus(cb: (s: FbSyncStatus) => void): () => void {
  statusListeners.add(cb);
  try { cb(syncStatus); } catch { /* ignore */ }
  return () => statusListeners.delete(cb);
}

export function fbWaitInitialAuth(timeoutMs = 2500): Promise<User | null> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (u: User | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      unsub();
      resolve(u);
    };
    const timer = window.setTimeout(() => finish(fbAuth.currentUser), timeoutMs);
    const unsub = onAuthStateChanged(fbAuth, u => finish(u));
  });
}

export function fbErrorText(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/invalid-email': return 'Некорректный формат почты.';
    case 'auth/user-disabled': return 'Аккаунт заблокирован.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential': return 'Неверная почта или пароль.';
    case 'auth/email-already-in-use': return 'Эта почта уже зарегистрирована.';
    case 'auth/weak-password': return 'Слишком слабый пароль (минимум 6 символов).';
    case 'auth/too-many-requests': return 'Слишком много попыток. Попробуйте позже.';
    case 'auth/network-request-failed':
    case 'unavailable': return 'Нет подключения к сети.';
    case 'auth/operation-not-allowed': return 'Вход по почте/паролю не включён в Firebase Console.';
    case 'permission-denied': return 'Нет доступа к Firestore (проверьте правила безопасности).';
    default:
      return (err instanceof Error && err.message) ? err.message : 'Ошибка Firebase.';
  }
}

export async function fbRegister(email: string, password: string): Promise<User> {
  const cred = await createUserWithEmailAndPassword(fbAuth, email.trim(), password);
  currentUser = cred.user;
  bindUid(cred.user.uid);
  return cred.user;
}

export async function fbLogin(email: string, password: string): Promise<User> {
  const cred = await signInWithEmailAndPassword(fbAuth, email.trim(), password);
  currentUser = cred.user;
  bindUid(cred.user.uid);
  return cred.user;
}

export async function fbResetPassword(email: string): Promise<void> {
  await sendPasswordResetEmail(fbAuth, email.trim());
}

export async function fbLogout(): Promise<void> {
  await signOut(fbAuth);
  currentUser = null;
  bindUid(null);
}

/** Firestore Timestamp | number | undefined → миллисекунды. Старые сейвы хранили Date.now() числом. */
function toMillis(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const t = v as { toMillis?: () => number } | null;
  if (t && typeof t.toMillis === 'function') {
    try { const ms = t.toMillis(); return Number.isFinite(ms) ? ms : undefined; } catch { return undefined; }
  }
  return undefined;
}

function revOf(data: Record<string, unknown> | undefined): number {
  const r = data?.revision;
  return typeof r === 'number' && Number.isFinite(r) && r >= 0 ? Math.floor(r) : 0;
}

export async function fbLoadCloudSave(uid: string): Promise<{ state: unknown; updatedAt?: number; revision: number } | null> {
  bindUid(uid);
  const snap = await getDoc(doc(fbDb, 'users', uid));
  if (!snap.exists()) { knownRevision = 0; return null; }
  const data = snap.data() as Record<string, unknown> | undefined;
  const revision = revOf(data);
  knownRevision = revision;
  if (!data || !data.state) return null;
  return {
    state: data.state,
    updatedAt: toMillis(data.updatedAt) ?? toMillis(data.clientUpdatedAt),
    revision,
  };
}

interface ConflictInfo { cloudState: unknown; cloudUpdatedAt?: number }
let lastConflict: ConflictInfo | null = null;

/**
 * Сохраняет сейв транзакцией с проверкой ревизии.
 * 'conflict' — в облаке более новая/чужая версия; ничего не записано.
 * force — перезаписать облако в любом случае (явный выбор игрока).
 */
export async function fbSaveCloudSaveNow(
  uid: string,
  stateObj: unknown,
  email?: string | null,
  opts?: { force?: boolean },
): Promise<'ok' | 'conflict'> {
  bindUid(uid);
  const force = !!opts?.force;
  const payload = JSON.parse(JSON.stringify(stateObj));
  const ref = doc(fbDb, 'users', uid);
  const expected = knownRevision;
  const res = await runTransaction(fbDb, async tx => {
    const snap = await tx.get(ref);
    const data = snap.exists() ? (snap.data() as Record<string, unknown>) : undefined;
    const cloudRev = revOf(data);
    const hasCloudState = !!data?.state;
    if (!force) {
      const conflict = expected < 0 ? hasCloudState : cloudRev !== expected;
      if (conflict) {
        lastConflict = { cloudState: data?.state ?? null, cloudUpdatedAt: toMillis(data?.updatedAt) ?? toMillis(data?.clientUpdatedAt) };
        return { ok: false as const, rev: cloudRev };
      }
    }
    const next = cloudRev + 1;
    tx.set(ref, {
      state: payload,
      email: email || '',
      revision: next,
      previousState: data?.state ?? null,
      previousRevision: cloudRev,
      updatedAt: serverTimestamp(),
      clientUpdatedAt: Date.now(),
    }, { merge: true });
    return { ok: true as const, rev: next };
  });
  if (boundUid !== uid) return res.ok ? 'ok' : 'conflict';
  if (res.ok) {
    knownRevision = res.rev;
    if (force) conflictPaused = false;
    return 'ok';
  }
  return 'conflict';
}

// ---- Отложенные сохранения: очередь в памяти, дебаунс, ретраи с backoff ----

const DEBOUNCE_MS = 4000;
const MAX_RETRY_MS = 60000;
let pushTimer: number | undefined;
let pendingState: unknown = null;
let inFlight = false;
let conflictPaused = false;
let retryDelay = 0;
let lastPushAt = 0;

function isOfflineError(err: unknown): boolean {
  const code = (err as { code?: string })?.code || '';
  return code === 'unavailable' || code === 'deadline-exceeded' || code === 'auth/network-request-failed'
    || (typeof navigator !== 'undefined' && navigator.onLine === false);
}

function schedule(delay: number): void {
  if (pushTimer) window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => { pushTimer = undefined; void flush(); }, Math.max(0, delay));
}

async function flush(): Promise<void> {
  if (inFlight || conflictPaused) return;
  const u = fbGetUser();
  const st = pendingState;
  if (!u || !st) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { setStatus('offline'); return; }
  pendingState = null;
  inFlight = true;
  lastPushAt = Date.now();
  setStatus('saving');
  try {
    const r = await fbSaveCloudSaveNow(u.uid, st, u.email);
    if (r === 'conflict') {
      conflictPaused = true;
      if (!pendingState) pendingState = st;
      setStatus('conflict');
      const info = lastConflict || { cloudState: null };
      window.dispatchEvent(new CustomEvent('sc-save-conflict', {
        detail: { source: 'firebase', cloudState: info.cloudState, cloudUpdatedAt: info.cloudUpdatedAt },
      }));
    } else {
      retryDelay = 0;
      setStatus(pendingState ? 'saving' : 'saved');
    }
  } catch (err) {
    if (!pendingState) pendingState = st;
    retryDelay = retryDelay ? Math.min(MAX_RETRY_MS, retryDelay * 2) : 2000;
    setStatus(isOfflineError(err) ? 'offline' : 'error');
    schedule(retryDelay * (0.75 + Math.random() * 0.5));
    return;
  } finally {
    inFlight = false;
  }
  if (pendingState && !conflictPaused) schedule(DEBOUNCE_MS);
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (pendingState && !conflictPaused) { retryDelay = 0; schedule(300); }
  });
}

export function fbScheduleCloudSave(stateObj: unknown, force = false): void {
  const user = fbGetUser();
  if (!user) return;
  bindUid(user.uid);
  pendingState = stateObj;
  if (conflictPaused) return;
  if (inFlight) return; // будет отправлено после завершения текущего запроса
  if (force || Date.now() - lastPushAt >= DEBOUNCE_MS) schedule(0);
  else if (!pushTimer) schedule(DEBOUNCE_MS - (Date.now() - lastPushAt));
}

/**
 * Разрешение конфликта.
 * 'local' — записать локальный прогресс поверх облака (старая версия остаётся в previousState).
 * 'cloud' — принять облачную ревизию (игра сама применяет облачный state).
 */
export async function fbResolveConflict(choice: 'cloud' | 'local', localState: unknown): Promise<void> {
  const u = fbGetUser();
  if (!u) { conflictPaused = false; return; }
  if (choice === 'local') {
    setStatus('saving');
    await fbSaveCloudSaveNow(u.uid, localState, u.email, { force: true });
    pendingState = null;
    conflictPaused = false;
    retryDelay = 0;
    setStatus('saved');
  } else {
    await fbLoadCloudSave(u.uid);
    pendingState = null;
    conflictPaused = false;
    retryDelay = 0;
    setStatus('saved');
  }
}
