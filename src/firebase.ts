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
  setDoc,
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

let currentUser: User | null = null;
const authListeners = new Set<(u: User | null) => void>();

onAuthStateChanged(fbAuth, user => {
  currentUser = user;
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
    case 'auth/network-request-failed': return 'Нет подключения к сети.';
    case 'auth/operation-not-allowed': return 'Вход по почте/паролю не включён в Firebase Console.';
    case 'permission-denied': return 'Нет доступа к Firestore (проверьте правила безопасности).';
    default:
      return (err instanceof Error && err.message) ? err.message : 'Ошибка Firebase.';
  }
}

export async function fbRegister(email: string, password: string): Promise<User> {
  const cred = await createUserWithEmailAndPassword(fbAuth, email.trim(), password);
  currentUser = cred.user;
  return cred.user;
}

export async function fbLogin(email: string, password: string): Promise<User> {
  const cred = await signInWithEmailAndPassword(fbAuth, email.trim(), password);
  currentUser = cred.user;
  return cred.user;
}

export async function fbResetPassword(email: string): Promise<void> {
  await sendPasswordResetEmail(fbAuth, email.trim());
}

export async function fbLogout(): Promise<void> {
  await signOut(fbAuth);
  currentUser = null;
}

export async function fbLoadCloudSave(uid: string): Promise<{ state: unknown; updatedAt?: number } | null> {
  const snap = await getDoc(doc(fbDb, 'users', uid));
  if (!snap.exists()) return null;
  const data = snap.data();
  if (!data || !data.state) return null;
  return { state: data.state, updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : undefined };
}

let fbPushTimer: number | undefined;
let fbLastPushAt = 0;
let fbPendingState: unknown = null;

export async function fbSaveCloudSaveNow(uid: string, stateObj: unknown, email?: string | null): Promise<void> {
  if (fbPushTimer) { window.clearTimeout(fbPushTimer); fbPushTimer = undefined; }
  fbPendingState = null;
  fbLastPushAt = Date.now();
  const payload = JSON.parse(JSON.stringify(stateObj));
  await setDoc(
    doc(fbDb, 'users', uid),
    {
      state: payload,
      email: email || '',
      updatedAt: Date.now(),
    },
    { merge: true },
  );
}

export function fbScheduleCloudSave(stateObj: unknown, force = false): void {
  const user = fbGetUser();
  if (!user) return;
  fbPendingState = stateObj;
  const run = () => {
    fbPushTimer = undefined;
    const u = fbGetUser();
    const st = fbPendingState;
    fbPendingState = null;
    if (!u || !st) return;
    void fbSaveCloudSaveNow(u.uid, st, u.email).catch(() => { /* offline or rules not ready */ });
  };
  if (force || Date.now() - fbLastPushAt >= 4000) {
    if (fbPushTimer) { window.clearTimeout(fbPushTimer); fbPushTimer = undefined; }
    run();
  } else if (!fbPushTimer) {
    fbPushTimer = window.setTimeout(run, 4000);
  }
}
