import Phaser from 'phaser';
import {
  fbGetUser,
  fbWaitInitialAuth,
  fbRegister,
  fbLogin,
  fbResetPassword,
  fbLogout,
  fbLoadCloudSave,
  fbSaveCloudSaveNow,
  fbScheduleCloudSave,
  fbErrorText,
} from './firebase';
import { MultiplayerClient, type MpPlayer, type MpMode } from './multiplayer';

const tg = (window as unknown as {
  Telegram?: {
    WebApp?: {
      initData?: string;
      initDataUnsafe?: { user?: { id?: number; username?: string; first_name?: string; last_name?: string } };
      ready?: () => void;
      expand?: () => void;
      close?: () => void;
      disableVerticalSwipes?: () => void;
      setHeaderColor?: (color: string) => void;
      setBackgroundColor?: (color: string) => void;
      BackButton?: { show?: () => void; hide?: () => void; onClick?: (cb: () => void) => void };
      HapticFeedback?: {
        impactOccurred?: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
        notificationOccurred?: (type: 'error' | 'success' | 'warning') => void;
        selectionChanged?: () => void;
      };
      openInvoice?: (url: string, cb?: (status: string) => void) => void;
      CloudStorage?: {
        setItem?: (key: string, value: string, cb?: (err: unknown, ok?: boolean) => void) => void;
        getItems?: (keys: string[], cb: (err: unknown, values?: Record<string, string>) => void) => void;
      };
    };
  };
}).Telegram?.WebApp;

const isTgMiniApp = Boolean(tg?.initData && tg?.CloudStorage?.getItems && tg?.CloudStorage?.setItem);

const ADMIN_USERNAME = 'zhdanovalbert';
function isAdminUser(): boolean {
  const uname = tg?.initDataUnsafe?.user?.username;
  return typeof uname === 'string' && uname.trim().replace(/^@/, '').toLowerCase() === ADMIN_USERNAME;
}

const envTag = document.createElement('div');
envTag.textContent = isTgMiniApp ? 'TG' : 'BRW';
envTag.style.cssText = 'position:fixed;left:6px;bottom:4px;z-index:99;font:10px/1 monospace;color:#fff;opacity:.32;pointer-events:none;user-select:none;text-shadow:0 1px 2px #000';
document.body.appendChild(envTag);

if (tg) {
  tg.ready?.();
  tg.expand?.();
  tg.disableVerticalSwipes?.();
  tg.setHeaderColor?.('#141a20');
  tg.setBackgroundColor?.('#1b1b22');
}

type MetalKey = 'iron' | 'alu' | 'copper' | 'rare';
type Stock = Record<MetalKey, number>;
type Place = 'city' | 'lift' | 'hall' | 'flat' | 'forest' | 'dealer' | 'cottage';
const emptyStock = (): Stock => ({ iron: 0, alu: 0, copper: 0, rare: 0 });
const BOX_CAP = 50;
const MAX_HEAVY = 3;

// Второе производство: Лес и производство луков (высокоуровневая экономика)
const BOW_UNLOCK_PRICE = 5_000_000;
const BUS_CITY_POS = { x: 84, y: 850 };
const FOREST = { x: 20000, y: 0, w: 4800, h: 3600 };
const BUS_FOREST_POS = { x: FOREST.x + 140, y: FOREST.y + 1800 };
const COTTAGE_POS = { x: FOREST.x + 760, y: FOREST.y + 1650 };
const FOREST_SHOP_POS = { x: FOREST.x + 430, y: FOREST.y + 1500 };
const FOREST_TREE_COUNT = 160;
const BOW_CRAFT_MS = 60_000;
const WOOD_PER_BOW = 3;
const BOW_SELL_PRICE = 1_500_000;
const TREE_MAX_HP = 6;
const TREE_RESPAWN_MS = 28_000;
const BOW_BENCH_PRICES = [0, 8_000_000, 22_000_000, 60_000_000, 150_000_000, 400_000_000];
interface AxeDef { name: string; price: number; dmg: number; wood: number; color: string }
const AXES: AxeDef[] = [
  { name: 'Деревянный топор', price: 0, dmg: 1, wood: 1, color: '#bcaaa4' },
  { name: 'Каменный топор', price: 3_000_000, dmg: 2, wood: 2, color: '#90a4ae' },
  { name: 'Железный топор', price: 10_000_000, dmg: 3, wood: 3, color: '#cfd8dc' },
  { name: 'Стальной топор', price: 30_000_000, dmg: 5, wood: 5, color: '#81d4fa' },
  { name: 'Титановый топор', price: 90_000_000, dmg: 8, wood: 8, color: '#ce93d8' },
  { name: 'Карбоновый топор', price: 250_000_000, dmg: 12, wood: 14, color: '#69f0ae' },
];
interface BowBench { remainingMs: number; ready: boolean }
const fmtUsd = (n: number) => `$${Math.floor(n).toLocaleString('ru-RU')}`;

// размеры и сетка города: город (y: 0..1900), гаражи (восток), большой парк (юг, y: 1940..3100)
const CITY_W = 4600, CITY_AREA_H = 2600, CITY_H = 3900, ROAD = 80;
const VX = [200, 600, 1000, 1400, 1800, 2200, 2600, 3000, 3400, 3800, 4200];
const HY = [150, 500, 850, 1200, 1550, 1900, 2250, 2600];
const spans = (roads: number[], size: number): [number, number][] =>
  [0, ...roads.map(v => v + ROAD / 2)].map((a, i): [number, number] => [a, i < roads.length ? roads[i] - ROAD / 2 : size])
    .filter(([a, b]) => b > a);
const COLS = spans(VX, CITY_W), ROWS = spans(HY, CITY_AREA_H);

const HOUSE_DOOR = { x: 400, y: 770 };
const FLAT = { x: 10000, y: 0, w: 480, h: 380 };
// Левый край квартиры в мире; с гостиной FLAT.x сдвигается вправо на её ширину (гостиная в отрицательных локальных x)
const FLAT_X0 = FLAT.x;
// Интерьеры автосалона и лесного дома (масштабируются под экран, как квартира)
const DEALER_INT = { x: 30000, y: 0, w: 640, h: 440 };
const COTTAGE_INT = { x: 40000, y: 0, w: 360, h: 400 };
const isPlayPlace = (p: Place) => p === 'city' || p === 'flat' || p === 'forest' || p === 'dealer' || p === 'cottage';
const isInterior = (p: Place) => p === 'dealer' || p === 'cottage';

// ---------- Машины, автосалон и гаражный кооператив ----------
type CarKind = 'strizh' | 'iskra' | 'ural' | 'atlant';
interface CarDef { name: string; type: string; price: number; trunk: number; speed: number; len: number; wid: number }
const CAR_DEFS: Record<CarKind, CarDef> = {
  strizh: { name: 'Стриж', type: 'Хэтчбек', price: 75_000, trunk: 100, speed: 620, len: 56, wid: 28 },
  iskra: { name: 'Искра', type: 'Спорткупе', price: 260_000, trunk: 65, speed: 790, len: 60, wid: 26 },
  ural: { name: 'Урал', type: 'Пикап', price: 350_000, trunk: 500, speed: 475, len: 70, wid: 32 },
  atlant: { name: 'Атлант', type: 'Грузовик', price: 1_500_000, trunk: 2000, speed: 320, len: 100, wid: 40 },
};
const CAR_KINDS = Object.keys(CAR_DEFS) as CarKind[];
const stockW = (s: Stock) => KEYS.reduce((a, k) => a + s[k], 0);
// Половины габаритов машины с учётом направления (чуть меньше спрайта, чтобы проходить в проезды)
const carHalf = (kind: CarKind, dir: HeroDir): [number, number] => {
  const d = CAR_DEFS[kind], h = dir === 'left' || dir === 'right';
  return [(h ? d.len : d.wid) / 2 - 2, (h ? d.wid : d.len) / 2 - 2];
};
interface CarState { kind: CarKind; trunk: Stock; box: number; out: boolean; x: number; y: number; dir: HeroDir }
const DEALER_RECT = { x: 1060, y: 560, w: 280, h: 160 };
const DEALER_DOOR = { x: 1200, y: 720 };
const COOP_RECT = { x: 1450, y: 550, w: 300, h: 250 };
const COOP_BOXES = [{ x: 1530, y: 590 }, { x: 1670, y: 590 }, { x: 1530, y: 760 }, { x: 1670, y: 760 }];
const COOP_BOX_PRICES = [50_000, 75_000, 110_000, 160_000];

// ---------- Мебель, гостиная и лесной дом ----------
type FurnKind = 'sofa' | 'armchair' | 'plant' | 'tv' | 'rug' | 'lamp' | 'table' | 'chair' | 'bed' | 'wardrobe';
interface FurnDef { name: string; price: number; w: number; h: number; solid: boolean }
const FURN: Record<FurnKind, FurnDef> = {
  sofa: { name: 'Диван', price: 1_200, w: 64, h: 28, solid: true },
  armchair: { name: 'Кресло', price: 600, w: 28, h: 28, solid: true },
  plant: { name: 'Фикус', price: 150, w: 20, h: 24, solid: true },
  tv: { name: 'Телевизор', price: 900, w: 44, h: 20, solid: true },
  rug: { name: 'Ковёр', price: 300, w: 60, h: 40, solid: false },
  lamp: { name: 'Торшер', price: 250, w: 14, h: 30, solid: true },
  table: { name: 'Стол', price: 500, w: 50, h: 32, solid: true },
  chair: { name: 'Стул', price: 120, w: 16, h: 20, solid: true },
  bed: { name: 'Кровать', price: 1_500, w: 44, h: 64, solid: true },
  wardrobe: { name: 'Шкаф', price: 800, w: 60, h: 24, solid: true },
};
const FURN_KINDS = Object.keys(FURN) as FurnKind[];
type PlaceKind = 'bench' | 'shelf' | FurnKind;
const isFurnKind = (k: PlaceKind): k is FurnKind => k !== 'bench' && k !== 'shelf';
interface FurnItem { kind: FurnKind; home: 'flat' | 'cottage'; x: number; y: number }
const LIVING_PRICE = 30_000;
const LIVING_E = 160;
const COTTAGE_WOOD = 120;
const COTTAGE_A_PRICE = 6_000_000;
const COTTAGE_A_MS = 600_000;
const COTTAGE_B_PRICE = 12_000_000;
const COTTAGE_ROOM_PRICES = [4_000_000, 8_000_000, 12_000_000];
const COTTAGE_ROOM_W = 220;
const fmtMinSec = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const METALS: Record<MetalKey, { name: string; price: number; color: number }> = {
  iron: { name: 'Железо', price: 2, color: 0x8a8f98 },
  alu: { name: 'Алюминий', price: 6, color: 0xcfd8dc },
  copper: { name: 'Медь', price: 15, color: 0xd2691e },
  rare: { name: 'Золото', price: 80, color: 0xffd700 },
};
const KEYS = Object.keys(METALS) as MetalKey[];

// ---------- PixelRenderer + общая палитра и спрайты ----------
const SPRITE_PALETTE: (number | null)[] = [
  null,     // 0: прозрачный
  0x1a1a2e, // 1: тёмный контур
  0x263238, // 2: ботинки / тень
  0xef6c00, // 3: оранжевая кепка
  0xfdd835, // 4: золото / редкий металл / козырёк
  0xf1c27d, // 5: кожа
  0x1e88e5, // 6: синяя рабочая куртка
  0x455a64, // 7: тёмные штаны / тень железа
  0xffffff, // 8: белый (глаза, блики, холодильник)
  0x8a8f98, // 9: железо
  0xcfd8dc, // 10: алюминий / корпус
  0xd2691e, // 11: медь / ржавчина
  0x6d4c41, // 12: коричневый рюкзак / рельс
  0x64b5f6, // 13: блик на куртке
];

function renderPixelArt(scene: Phaser.Scene, pixels: number[][], palette: (number | null)[], key: string, scale = 2) {
  if (scene.textures.exists(key)) return;
  const h = pixels.length, w = pixels[0].length;
  const canvas = document.createElement('canvas');
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d')!;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = pixels[y][x];
      if (idx === 0 || palette[idx] == null) continue;
      const c = palette[idx]!;
      ctx.fillStyle = `rgb(${(c >> 16) & 0xff},${(c >> 8) & 0xff},${c & 0xff})`;
      ctx.fillRect(x * scale, y * scale, scale, scale);
    }
  }
  scene.textures.addCanvas(key, canvas)?.setFilter(Phaser.Textures.FilterMode.NEAREST);
}

function renderSpriteSheet(scene: Phaser.Scene, frames: number[][][], palette: (number | null)[], key: string, scale = 2) {
  if (scene.textures.exists(key)) return;
  const h = frames[0].length, w = frames[0][0].length;
  const frameW = w * scale, frameH = h * scale;
  const canvas = document.createElement('canvas');
  canvas.width = frameW * frames.length;
  canvas.height = frameH;
  const ctx = canvas.getContext('2d')!;
  frames.forEach((pixels, fi) => {
    const ox = fi * frameW;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = pixels[y][x];
        if (idx === 0 || palette[idx] == null) continue;
        const c = palette[idx]!;
        ctx.fillStyle = `rgb(${(c >> 16) & 0xff},${(c >> 8) & 0xff},${c & 0xff})`;
        ctx.fillRect(ox + x * scale, y * scale, scale, scale);
      }
    }
  });
  scene.textures.addSpriteSheet(key, canvas as unknown as HTMLImageElement, { frameWidth: frameW, frameHeight: frameH })
    ?.setFilter(Phaser.Textures.FilterMode.NEAREST);
}

// Главный герой (16x20 арт-пикселей, 4 кадра): чистая симметричная 16-bit RPG стилистика
// Вязаная шапка-бини с помпоном, красный шарф, оливковая куртка-бомбер, тёмные штаны и ботинки
const HERO_CHAR_PALETTE: Record<string, string> = {
  '.': '',
  'o': '#161c26', // тёмный контур
  's': 'rgba(12,18,28,0.34)', // мягкая тень на земле
  'H': '#546d8c', // шапка блик
  'h': '#34465e', // шапка основная
  'd': '#222e40', // шапка отворот / тень
  'k': '#3d281c', // волосы
  'S': '#ffe6cc', // кожа блик
  'f': '#f6c89f', // кожа основная
  'g': '#dfa376', // кожа тень
  'R': '#e85d56', // шарф блик
  'r': '#b83236', // шарф основной
  'v': '#781d24', // шарф тень
  'G': '#7ba160', // оливковый бомбер блик
  'j': '#526e42', // оливковый бомбер основной
  'n': '#354a2b', // оливковый бомбер тень
  'u': '#273425', // манжеты / резинка
  'z': '#26313e', // молния / перчатки
  'P': '#4d6078', // штаны блик
  'p': '#344254', // штаны основные
  'q': '#202936', // штаны тень
  'T': '#59453b', // ботинок блик
  't': '#2e231e', // ботинок основной
};

const HERO_ART_FRAMES: string[][] = [
  // ===== DOWN (0..3): вид спереди =====
  // 0: Idle вниз
  [
    '................',
    '......oooo......',
    '....ooHHhHoo....',
    '...oHHhhhhHho...',
    '...odHhdhdHdo...',
    '...ookffffkoo...',
    '....ofSffSfo....',
    '....ofoffofo....',
    '....offggffo....',
    '...ooRrrrrRoo...',
    '..oGGorvvvrGGo..',
    '..oGjjjzzjjjno..',
    '..oGjjjzzjjjno..',
    '..ozjjjzzjjnzo..',
    '..ooouuuuuuooo..',
    '....oPPpqqpo....',
    '....oPpooqpo....',
    '....oPpo.oqpo...',
    '....oTto.oTto...',
    '...sssssssssss..',
  ],
  // 1: Шаг вниз A
  [
    '......oooo......',
    '....ooHHhHoo....',
    '...oHHhhhhHho...',
    '...odHhdhdHdo...',
    '...ookffffkoo...',
    '....ofSffSfo....',
    '....ofoffofo....',
    '....offggffo....',
    '...ooRrrrrRoo...',
    '..oGGorvvvrGGo..',
    '.oGjjjjzzjjjno..',
    '.ozjjjjzzjjnno..',
    '..ooGjjzzjjnzo..',
    '....ouuuuuuuoo..',
    '....oPPpqqppo...',
    '...oPPpo.oqqpo..',
    '...oTto...oqpo..',
    '...oooo...oTto..',
    '..........oooo..',
    '..ssssssssssss..',
  ],
  // 2: Промежуточный вниз
  [
    '................',
    '......oooo......',
    '....ooHHhHoo....',
    '...oHHhhhhHho...',
    '...odHhdhdHdo...',
    '...ookffffkoo...',
    '....ofSffSfo....',
    '....ofoffofo....',
    '....offggffo....',
    '...ooRrrrrRoo...',
    '..oGGorvvvrGGo..',
    '..oGjjjzzjjjno..',
    '..oGjjjzzjjjno..',
    '..ozjjjzzjjnzo..',
    '..ooouuuuuuooo..',
    '....oPPpqqpo....',
    '....oPpooqpo....',
    '....oPpo.oqpo...',
    '....oTto.oTto...',
    '...sssssssssss..',
  ],
  // 3: Шаг вниз B
  [
    '......oooo......',
    '....ooHHhHoo....',
    '...oHHhhhhHho...',
    '...odHhdhdHdo...',
    '...ookffffkoo...',
    '....ofSffSfo....',
    '....ofoffofo....',
    '....offggffo....',
    '...ooRrrrrRoo...',
    '..oGGorvvvrGGo..',
    '..oGjjjzzjjjjno.',
    '..oGjjjzzjjjnzo.',
    '..ozjjjzzjjnoo..',
    '..oouuuuuuuo....',
    '...oPPpqqppo....',
    '..oPqqo.oPPpo...',
    '..oqpo...oTto...',
    '..oTto...oooo...',
    '..oooo..........',
    '..ssssssssssss..',
  ],
  // ===== UP (4..7): вид со спины =====
  // 4: Idle вверх
  [
    '................',
    '......oooo......',
    '....ooHHhHoo....',
    '...oHHhhhhHho...',
    '...odHhdhdHdo...',
    '...ookkkkkkoo...',
    '....okkkkkko....',
    '....okkkkkko....',
    '....ookkkkoo....',
    '...ooRrrrrRoo...',
    '..oGGoRrvvoGGo..',
    '..oGjjjrvjjjno..',
    '..oGjjjjjjjjno..',
    '..ozjjjjjjjnzo..',
    '..ooouuuuuuooo..',
    '....oPPpqqpo....',
    '....oPpooqpo....',
    '....oPpo.oqpo...',
    '....oTto.oTto...',
    '...sssssssssss..',
  ],
  // 5: Шаг вверх A
  [
    '......oooo......',
    '....ooHHhHoo....',
    '...oHHhhhhHho...',
    '...odHhdhdHdo...',
    '...ookkkkkkoo...',
    '....okkkkkko....',
    '....okkkkkko....',
    '....ookkkkoo....',
    '...ooRrrrrRoo...',
    '..oGGoRrvvoGGo..',
    '.oGjjjjrvjjjno..',
    '.ozjjjjjjjjnno..',
    '..ooGjjjjjjnzo..',
    '....ouuuuuuuoo..',
    '....oPPpqqppo...',
    '...oPPpo.oqqpo..',
    '...oTto...oqpo..',
    '...oooo...oTto..',
    '..........oooo..',
    '..ssssssssssss..',
  ],
  // 6: Промежуточный вверх
  [
    '................',
    '......oooo......',
    '....ooHHhHoo....',
    '...oHHhhhhHho...',
    '...odHhdhdHdo...',
    '...ookkkkkkoo...',
    '....okkkkkko....',
    '....okkkkkko....',
    '....ookkkkoo....',
    '...ooRrrrrRoo...',
    '..oGGoRrvvoGGo..',
    '..oGjjjrvjjjno..',
    '..oGjjjjjjjjno..',
    '..ozjjjjjjjnzo..',
    '..ooouuuuuuooo..',
    '....oPPpqqpo....',
    '....oPpooqpo....',
    '....oPpo.oqpo...',
    '....oTto.oTto...',
    '...sssssssssss..',
  ],
  // 7: Шаг вверх B
  [
    '......oooo......',
    '....ooHHhHoo....',
    '...oHHhhhhHho...',
    '...odHhdhdHdo...',
    '...ookkkkkkoo...',
    '....okkkkkko....',
    '....okkkkkko....',
    '....ookkkkoo....',
    '...ooRrrrrRoo...',
    '..oGGoRrvvoGGo..',
    '..oGjjjrvjjjjno.',
    '..oGjjjjjjjjnzo.',
    '..ozjjjjjjjnoo..',
    '..oouuuuuuuo....',
    '...oPPpqqppo....',
    '..oPqqo.oPPpo...',
    '..oqpo...oTto...',
    '..oTto...oooo...',
    '..oooo..........',
    '..ssssssssssss..',
  ],
  // ===== SIDE (8..11): профиль вправо (влево через flipX) =====
  // 8: Idle вправо
  [
    '................',
    '.....oooo.......',
    '....oHHhHoo.....',
    '...oHHhhhhHo....',
    '...odHhdHddo....',
    '...okkfffffo....',
    '...okkfSffSo....',
    '...okkfSffoo....',
    '....okfffggo....',
    '...oRrrrrrRoo...',
    '..oRvoGGjjjno...',
    '...ooGGjjjjno...',
    '....oGjjzjjno...',
    '....oGjjzjjno...',
    '....oouuuuuoo...',
    '.....oPPqqpo....',
    '.....oPPqqpo....',
    '.....oPPqpo.....',
    '.....oTTtto.....',
    '....sssssssss...',
  ],
  // 9: Шаг вправо A (широкий шаг)
  [
    '.....oooo.......',
    '....oHHhHoo.....',
    '...oHHhhhhHo....',
    '...odHhdHddo....',
    '...okkfffffo....',
    '...okkfSffSo....',
    '...okkfSffoo....',
    '....okfffggo....',
    '..ooRrrrrrRoo...',
    '.oRvvoGGjjjno...',
    '..oooGGjjjjjno..',
    '....oGjjjjjzno..',
    '...oGjjjjjjoo...',
    '....ouuuuuuo....',
    '....oPPpqqpo....',
    '...oqqpo.oPPo...',
    '..oqppo...oPpo..',
    '..oTto....oTto..',
    '..oooo....oooo..',
    '..ssssssssssss..',
  ],
  // 10: Промежуточный вправо
  [
    '................',
    '.....oooo.......',
    '....oHHhHoo.....',
    '...oHHhhhhHo....',
    '...odHhdHddo....',
    '...okkfffffo....',
    '...okkfSffSo....',
    '...okkfSffoo....',
    '....okfffggo....',
    '...oRrrrrrRoo...',
    '..oRvoGGjjjno...',
    '...ooGGjjjjno...',
    '....oGjjzjjno...',
    '....oGjjzjjno...',
    '....oouuuuuoo...',
    '.....oPPqqpo....',
    '.....oPPqqpo....',
    '.....oPPqpo.....',
    '.....oTTtto.....',
    '....sssssssss...',
  ],
  // 11: Шаг вправо B (обратный мах рук и ног)
  [
    '.....oooo.......',
    '....oHHhHoo.....',
    '...oHHhhhhHo....',
    '...odHhdHddo....',
    '...okkfffffo....',
    '...okkfSffSo....',
    '...okkfSffoo....',
    '....okfffggo....',
    '..ooRrrrrrRoo...',
    '.oRvvoGGjjjno...',
    '...oGGjjjjno....',
    '..ozGjjjjjno....',
    '..ooGjjjjjno....',
    '....ouuuuuuo....',
    '....oPPpqqpo....',
    '...oPPpo.oqqo...',
    '..oPpo....oqpo..',
    '..oTto....oTto..',
    '..oooo....oooo..',
    '..ssssssssssss..',
  ],
];

type HeroDir = 'down' | 'up' | 'left' | 'right';
function stepHeroAnim(hero: Phaser.GameObjects.Sprite, dir: HeroDir, vx: number, vy: number): HeroDir {
  if (vx !== 0 || vy !== 0) {
    let nextDir: HeroDir = dir;
    if (Math.abs(vx) >= Math.abs(vy)) {
      nextDir = vx < 0 ? 'left' : 'right';
    } else {
      nextDir = vy < 0 ? 'up' : 'down';
    }
    const animKey = nextDir === 'down' ? 'hero-walk-down' : nextDir === 'up' ? 'hero-walk-up' : 'hero-walk-side';
    hero.setFlipX(nextDir === 'left');
    if (!hero.anims.isPlaying || hero.anims.currentAnim?.key !== animKey) {
      hero.play(animKey);
    }
    return nextDir;
  }
  if (hero.anims.isPlaying) {
    hero.stop();
    const idleFrame = dir === 'down' ? 0 : dir === 'up' ? 4 : 8;
    hero.setFlipX(dir === 'left');
    hero.setFrame(idleFrame);
  }
  return dir;
}

function renderHeroSpriteSheet(scene: Phaser.Scene, key = 'hero-sheet', scale = 2) {
  if (scene.textures.exists(key)) return;
  const h = HERO_ART_FRAMES[0].length;
  const w = HERO_ART_FRAMES[0][0].length;
  const frameW = w * scale, frameH = h * scale;
  const canvas = document.createElement('canvas');
  canvas.width = frameW * HERO_ART_FRAMES.length;
  canvas.height = frameH;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  HERO_ART_FRAMES.forEach((rows, fi) => {
    const ox = fi * frameW;
    for (let y = 0; y < h; y++) {
      const row = rows[y];
      for (let x = 0; x < w; x++) {
        const col = HERO_CHAR_PALETTE[row[x]];
        if (!col) continue;
        ctx.fillStyle = col;
        ctx.fillRect(ox + x * scale, y * scale, scale, scale);
      }
    }
  });
  scene.textures.addSpriteSheet(key, canvas as unknown as HTMLImageElement, { frameWidth: frameW, frameHeight: frameH })
    ?.setFilter(Phaser.Textures.FilterMode.NEAREST);
}

// Перекрашенные варианты листа героя для пешеходов и менеджера автосалона
const NPC_PALETTES: Record<string, string>[] = [
  { H: '#9aa5b1', h: '#6b7785', d: '#4a5460', R: '#5c7bd9', r: '#34489a', v: '#22306b', G: '#e57373', j: '#c62828', n: '#8e1c1c', u: '#5c1414' },
  { H: '#a1887f', h: '#6d4c41', d: '#4e342e', R: '#ffe066', r: '#e0b000', v: '#9c7a00', G: '#64b5f6', j: '#1e6fbf', n: '#134a80', u: '#0d3460', P: '#6d6d6d', p: '#4a4a4a', q: '#333333' },
  { H: '#6f8796', h: '#455a64', d: '#2f3e46', R: '#4dd0c4', r: '#00897b', v: '#005f56', G: '#ba68c8', j: '#7b1fa2', n: '#4a1263', u: '#341045' },
  { H: '#5f8f62', h: '#2e5e32', d: '#1f4222', R: '#ffab5e', r: '#e67e22', v: '#a85a14', G: '#bcaaa4', j: '#8d6e63', n: '#5d4037', u: '#3e2a23', S: '#e9c09a', f: '#c99a6e', g: '#a8784f' },
];
const NPC_MANAGER_PALETTE: Record<string, string> = {
  H: '#5d4037', h: '#3e2723', d: '#2e1b14', R: '#ffffff', r: '#eceff1', v: '#c62828',
  G: '#607d8b', j: '#37474f', n: '#263238', u: '#1c262b', P: '#455a64', p: '#37474f', q: '#263238',
};

function renderHeroVariant(scene: Phaser.Scene, key: string, over: Record<string, string>) {
  if (scene.textures.exists(key)) return;
  const pal = { ...HERO_CHAR_PALETTE, ...over };
  const h = HERO_ART_FRAMES[0].length, w = HERO_ART_FRAMES[0][0].length, scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = w * scale * HERO_ART_FRAMES.length;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  HERO_ART_FRAMES.forEach((rows, fi) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const col = pal[rows[y][x]];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(fi * w * scale + x * scale, y * scale, scale, scale);
    }
  });
  scene.textures.addSpriteSheet(key, canvas as unknown as HTMLImageElement, { frameWidth: w * scale, frameHeight: h * scale })
    ?.setFilter(Phaser.Textures.FilterMode.NEAREST);
  ([['down', 0, 3], ['up', 4, 7], ['side', 8, 11]] as [string, number, number][]).forEach(([d, start, end]) => {
    const ak = `${key}-walk-${d}`;
    if (!scene.anims.exists(ak)) scene.anims.create({ key: ak, frames: scene.anims.generateFrameNumbers(key, { start, end }), frameRate: 8, repeat: -1 });
  });
}

/** Анимация ходьбы для перекрашенных NPC (свои ключи анимаций, тот же лист кадров) */
function stepNpcAnim(spr: Phaser.GameObjects.Sprite, key: string, dir: HeroDir, vx: number, vy: number): HeroDir {
  if (vx !== 0 || vy !== 0) {
    const next: HeroDir = Math.abs(vx) >= Math.abs(vy) ? (vx < 0 ? 'left' : 'right') : (vy < 0 ? 'up' : 'down');
    const ak = `${key}-walk-${next === 'down' ? 'down' : next === 'up' ? 'up' : 'side'}`;
    if (spr.flipX !== (next === 'left')) spr.setFlipX(next === 'left');
    if (!spr.anims.isPlaying || spr.anims.currentAnim?.key !== ak) spr.play(ak);
    return next;
  }
  if (spr.anims.isPlaying) {
    spr.stop();
    spr.setFrame(dir === 'down' ? 0 : dir === 'up' ? 4 : 8);
  }
  return dir;
}

type PxFn = (x: number, y: number, rw: number, rh: number, col: string) => void;
type CarStyle = 'hatch' | 'coupe' | 'pickup' | 'truck' | 'sedan';

/** Машина сверху (как припаркованные в городе): a — вдоль кузова (перед справа/снизу), b — поперёк */
function drawCarTop(px: PxFn, L: number, Wd: number, style: CarStyle, body: string, vertical: boolean) {
  const P: PxFn = vertical ? (a, b, ra, rb, c) => px(b, a, rb, ra, c) : px;
  const O = '#18202c';
  const base = Phaser.Display.Color.HexStringToColor(body);
  const dark = cssHex(base.clone().darken(18).color);
  const light = cssHex(base.clone().lighten(16).color);
  const glass = '#253445', glassHi = '#6d94b8';
  P(1, 1, L, Wd, 'rgba(10,16,24,0.38)');
  P(0, 0, L, Wd, O);
  P(1, 1, L - 2, Wd - 2, body);
  P(1, 1, L - 2, 1, light);
  P(1, Wd - 2, L - 2, 1, dark);
  const glassBand = (a: number, w: number) => {
    P(a, 2, w, Wd - 4, glass);
    P(a, 2, 1, Math.max(1, Math.floor((Wd - 4) / 3)), glassHi);
  };
  if (style === 'truck') {
    const cab = Math.round(L * 0.76);
    P(1, 1, cab - 1, Wd - 2, '#cfd8dc');
    for (let a = 4; a < cab - 1; a += 5) P(a, 1, 1, Wd - 2, '#9aa8b8');
    P(1, 1, cab - 1, 1, '#eef3f6');
    P(cab, 0, 1, Wd, O);
    P(cab + 1, 1, L - cab - 2, Wd - 2, body);
    glassBand(L - 5, 2);
    P(cab + 2, 2, 2, Wd - 4, light);
  } else if (style === 'pickup') {
    const wall = Math.round(L * 0.44);
    P(2, 2, wall - 3, Wd - 4, '#2b3540');
    for (let a = 4; a < wall - 1; a += 4) P(a, 2, 1, Wd - 4, '#3a4652');
    P(wall, 1, 1, Wd - 2, O);
    glassBand(wall + 1, 2);
    P(wall + 3, 2, Math.round(L * 0.62) - wall - 3, Wd - 4, light);
    glassBand(Math.round(L * 0.62), 3);
  } else {
    const ws = Math.round(L * (style === 'coupe' ? 0.5 : 0.58));
    const roof0 = Math.round(L * (style === 'coupe' ? 0.34 : style === 'sedan' ? 0.3 : 0.26));
    const rear = Math.max(2, roof0 - (style === 'hatch' ? 2 : 3));
    glassBand(rear, 2);
    P(rear + 2, 2, ws - rear - 2, Wd - 4, dark);
    P(rear + 3, 3, ws - rear - 4, Wd - 6, body);
    glassBand(ws, 3);
    if (style === 'coupe') {
      P(2, Math.floor(Wd / 2) - 2, L - 4, 1, '#f5f5f5');
      P(2, Math.floor(Wd / 2) + 1, L - 4, 1, '#f5f5f5');
    }
  }
  P(L - 2, 2, 1, 2, '#fff59d'); P(L - 2, Wd - 4, 1, 2, '#fff59d');
  P(1, 2, 1, 2, '#e53935'); P(1, Wd - 4, 1, 2, '#e53935');
}

const CAR_STYLES: Record<CarKind, [CarStyle, string]> = {
  strizh: ['hatch', '#d9a834'],
  iskra: ['coupe', '#c63f3b'],
  ural: ['pickup', '#3d8553'],
  atlant: ['truck', '#3674b5'],
};
const TRAFFIC_COLORS = ['#c63f3b', '#3674b5', '#d9a834', '#d5dde6', '#3d8553', '#6b4f8f'];

function renderExtraSprites(scene: Phaser.Scene) {
  const O = '#18202c';
  // Машины игрока (горизонтальная — перед вправо, вертикальная — перед вниз)
  CAR_KINDS.forEach(kind => {
    const d = CAR_DEFS[kind];
    const L = Math.round(d.len / 2), Wd = Math.round(d.wid / 2);
    const [style, col] = CAR_STYLES[kind];
    makePixelBuilding(scene, `car-${kind}-h`, L + 1, Wd + 1, px => drawCarTop(px, L, Wd, style, col, false));
    makePixelBuilding(scene, `car-${kind}-v`, Wd + 1, L + 1, px => drawCarTop(px, L, Wd, style, col, true));
  });
  // Городской трафик (седаны)
  TRAFFIC_COLORS.forEach((col, i) => {
    makePixelBuilding(scene, `traffic-${i}-h`, 18, 10, px => drawCarTop(px, 17, 9, i % 3 === 2 ? 'hatch' : 'sedan', col, false));
    makePixelBuilding(scene, `traffic-${i}-v`, 10, 18, px => drawCarTop(px, 17, 9, i % 3 === 2 ? 'hatch' : 'sedan', col, true));
  });

  // Автосалон (140x80 арт-пикселей = 280x160 в мире)
  makePixelBuilding(scene, 'dealerShop', 140, 80, px => {
    px(0, 0, 140, 80, O);
    px(1, 1, 138, 16, '#4a5a6c');
    px(2, 2, 136, 1, '#8ca0b5');
    px(2, 3, 136, 13, '#647589');
    px(2, 3, 136, 1, '#4b5b6e');
    for (let x = 8; x < 132; x += 30) { px(x, 5, 12, 8, O); px(x + 1, 6, 10, 3, '#b0becb'); px(x + 1, 9, 10, 3, '#738598'); px(x + 2, 6, 4, 4, '#25313e'); }
    px(0, 17, 140, 1, O);
    px(1, 18, 138, 12, '#0d47a1');
    px(2, 19, 136, 1, '#42a5f5');
    px(2, 28, 136, 1, '#0a3570');
    px(0, 30, 140, 1, O);
    px(1, 31, 138, 47, '#cfd8dc');
    const panes: [number, number][] = [[4, 26], [32, 26], [80, 26], [108, 28]];
    panes.forEach(([x, w]) => {
      px(x, 33, w, 42, O);
      px(x + 1, 34, w - 2, 40, '#2f4f6f');
      px(x + 1, 34, w - 2, 1, '#5d86ad');
      for (let k = 0; k < 3; k++) px(x + 3 + k * 7, 36 + k * 2, 2, 14, '#6caae0');
    });
    // Машины за стеклом витрины
    px(8, 60, 18, 8, O); px(9, 61, 16, 6, '#c63f3b'); px(13, 62, 6, 4, '#253445');
    px(36, 60, 18, 8, O); px(37, 61, 16, 6, '#eceff1'); px(41, 62, 6, 4, '#253445');
    px(84, 60, 18, 8, O); px(85, 61, 16, 6, '#3d8553'); px(89, 62, 6, 4, '#253445');
    px(112, 58, 22, 10, O); px(113, 59, 20, 8, '#3674b5'); px(113, 59, 13, 8, '#cfd8dc');
    // Дверь
    px(60, 46, 20, 33, O);
    px(61, 47, 8, 31, '#355d82'); px(71, 47, 8, 31, '#355d82');
    px(62, 48, 2, 12, '#7fb2e0'); px(72, 48, 2, 12, '#7fb2e0');
    px(67, 60, 1, 5, '#eceff1'); px(72, 60, 1, 5, '#eceff1');
    px(56, 43, 28, 3, '#90a4ae');
    px(1, 78, 138, 1, '#25303d');
  });

  // Граффити на воротах гаражей (накладываются поверх закрытых ворот)
  const tags: [string, string, number[][]][] = [
    ['#ff4f9a', '#ffd84d', [[1, 4, 4, 2], [3, 2, 2, 7], [6, 3, 5, 2], [8, 3, 2, 6], [12, 2, 2, 7], [12, 7, 5, 2], [18, 3, 4, 2], [18, 5, 2, 4], [20, 8, 4, 1], [24, 2, 2, 7]]],
    ['#4de8ff', '#ffffff', [[2, 6, 24, 2], [3, 3, 2, 4], [7, 2, 4, 2], [9, 4, 2, 4], [13, 3, 2, 5], [16, 2, 5, 2], [16, 4, 2, 4], [22, 3, 3, 4]]],
    ['#8cff4d', '#1a1a2e', [[2, 2, 6, 6], [10, 3, 2, 6], [13, 3, 5, 2], [13, 6, 5, 2], [20, 2, 2, 7], [22, 5, 4, 2], [3, 9, 22, 1]]],
  ];
  tags.forEach(([c1, c2, strokes], i) => {
    makePixelBuilding(scene, `graffiti-${i}`, 30, 12, px => {
      strokes.forEach(([x, y, w, h]) => px(x - 1, y - 1, w + 2, h + 2, 'rgba(16,20,28,0.55)'));
      strokes.forEach(([x, y, w, h]) => px(x, y, w, h, c1));
      strokes.forEach(([x, y, w]) => px(x, y, Math.max(1, Math.floor(w / 2)), 1, c2));
    });
  });

  // Остановка: навес, скамейка и столб с табличкой
  makePixelBuilding(scene, 'busStop', 32, 20, px => {
    px(2, 17, 26, 2, 'rgba(12,18,28,0.32)');
    px(1, 0, 24, 5, O); px(2, 1, 22, 3, '#2f6f9f'); px(2, 1, 22, 1, '#5fa8d8');
    px(2, 5, 2, 12, O); px(22, 5, 2, 12, O);
    px(4, 5, 18, 6, '#9fc3d9'); px(5, 6, 3, 4, '#d7ecf7');
    px(4, 11, 18, 4, O); px(5, 12, 16, 2, '#8d6e63'); px(5, 12, 16, 1, '#b08b78');
    px(28, 2, 2, 16, O); px(26, 0, 6, 6, O); px(27, 1, 4, 4, '#1e88e5'); px(28, 2, 2, 2, '#ffffff');
  });

  // Выключенная голова фонаря (накрывает запечённый тёплый плафон)
  makePixelBuilding(scene, 'lampOff', 6, 3, px => { px(0, 0, 6, 3, '#3b4351'); px(1, 0, 2, 1, '#566175'); }, 1);
  // Лужа
  makePixelBuilding(scene, 'puddle', 22, 9, px => {
    px(3, 0, 16, 9, '#40648c'); px(1, 2, 20, 5, '#40648c');
    px(4, 1, 14, 7, '#5f86b0'); px(2, 3, 18, 3, '#5f86b0');
    px(6, 2, 6, 1, '#a9c8e8'); px(13, 5, 4, 1, '#8fb4d8');
  });

  // Голуби (смотрят вправо): стоит, клюёт, летит
  const pigeon = (px: PxFn, peck: boolean) => {
    px(1, 2, 5, 3, O); px(2, 2, 4, 2, '#8a96a6'); px(1, 3, 2, 1, '#5d6b7d');
    if (peck) { px(5, 3, 3, 3, O); px(6, 4, 1, 1, '#4db6ac'); px(7, 5, 1, 1, '#ffcc80'); }
    else { px(5, 0, 3, 3, O); px(5, 1, 2, 1, '#5d6b7d'); px(6, 2, 1, 1, '#4db6ac'); px(7, 1, 1, 1, '#ffcc80'); }
    px(3, 5, 1, 1, '#e57373'); px(5, 5, 1, 1, '#e57373');
  };
  makePixelBuilding(scene, 'pigeon-0', 8, 6, px => pigeon(px, false));
  makePixelBuilding(scene, 'pigeon-1', 8, 6, px => pigeon(px, true));
  makePixelBuilding(scene, 'pigeon-fly', 10, 6, px => {
    px(0, 0, 4, 3, O); px(1, 1, 3, 1, '#b0bcc9');
    px(6, 0, 4, 3, O); px(6, 1, 3, 1, '#b0bcc9');
    px(2, 2, 6, 3, O); px(3, 3, 4, 1, '#8a96a6'); px(8, 3, 2, 1, '#ffcc80');
  });

  // Собака и кошка (вид сбоку, морда вправо; 2 кадра шага)
  const dog = (px: PxFn, step: boolean) => {
    px(1, 1, 2, 2, O); px(1, 1, 1, 1, '#7a5236');
    px(2, 3, 9, 4, O); px(3, 4, 7, 2, '#a1704b'); px(3, 4, 7, 1, '#c08a5e');
    px(9, 1, 5, 4, O); px(10, 2, 3, 2, '#a1704b'); px(13, 3, 1, 1, '#18202c'); px(10, 1, 1, 2, '#7a5236');
    const legs = step ? [3, 6, 8] : [4, 7, 9];
    legs.forEach(x => px(x, 7, 1, 2, '#5c3d27'));
    px(step ? 2 : 3, 7, 1, 2, '#5c3d27');
  };
  makePixelBuilding(scene, 'dog-0', 15, 9, px => dog(px, false));
  makePixelBuilding(scene, 'dog-1', 15, 9, px => dog(px, true));
  const cat = (px: PxFn, step: boolean) => {
    px(0, 0, 2, 4, O); px(1, 1, 1, 2, '#d9822b');
    px(1, 3, 8, 3, O); px(2, 4, 6, 1, '#e8a04f');
    px(8, 1, 4, 4, O); px(9, 2, 2, 2, '#e8a04f'); px(8, 0, 1, 1, O); px(11, 0, 1, 1, O); px(10, 2, 1, 1, '#2e7d32');
    (step ? [2, 5, 7] : [3, 6, 8]).forEach(x => px(x, 6, 1, 2, '#9c5a1c'));
  };
  makePixelBuilding(scene, 'cat-0', 12, 8, px => cat(px, false));
  makePixelBuilding(scene, 'cat-1', 12, 8, px => cat(px, true));

  // Мебель (вид сверху в стиле квартиры): размеры = половина размера в интерьере
  const wood = '#a1887f', woodD = '#6d4c41', woodL = '#c8a898';
  makePixelBuilding(scene, 'furn-sofa', 32, 14, px => {
    px(0, 0, 32, 14, O); px(1, 1, 30, 4, '#00695c'); px(1, 5, 30, 8, '#26a69a');
    px(1, 1, 3, 12, '#00796b'); px(28, 1, 3, 12, '#00796b');
    px(5, 6, 10, 6, '#4db6ac'); px(17, 6, 10, 6, '#4db6ac'); px(5, 6, 10, 1, '#80cbc4'); px(17, 6, 10, 1, '#80cbc4');
  });
  makePixelBuilding(scene, 'furn-armchair', 14, 14, px => {
    px(0, 0, 14, 14, O); px(1, 1, 12, 4, '#5d4037'); px(1, 5, 12, 8, '#8d6e63');
    px(1, 1, 2, 12, '#6d4c41'); px(11, 1, 2, 12, '#6d4c41'); px(4, 6, 6, 6, '#a1887f'); px(4, 6, 6, 1, '#bcaaa4');
  });
  makePixelBuilding(scene, 'furn-plant', 10, 12, px => {
    px(2, 7, 6, 5, O); px(3, 8, 4, 3, '#a0522d'); px(3, 8, 4, 1, '#c0703d');
    px(1, 1, 8, 7, O); px(2, 2, 6, 5, '#2e7d32'); px(3, 0, 4, 3, O); px(4, 1, 2, 2, '#43a047');
    px(2, 3, 2, 2, '#66bb6a'); px(6, 2, 2, 2, '#66bb6a'); px(4, 5, 2, 1, '#1b5e20');
  });
  makePixelBuilding(scene, 'furn-tv', 22, 10, px => {
    px(0, 5, 22, 5, O); px(1, 6, 20, 3, woodD); px(1, 6, 20, 1, wood);
    px(3, 0, 16, 6, O); px(4, 1, 14, 4, '#1c2a3a'); px(5, 1, 5, 2, '#3f6c9a'); px(10, 5, 2, 1, '#455a64');
  });
  makePixelBuilding(scene, 'furn-rug', 30, 20, px => {
    px(0, 0, 30, 20, '#8e2424'); px(1, 1, 28, 18, '#c62828'); px(3, 3, 24, 14, '#ffcc80'); px(4, 4, 22, 12, '#b71c1c');
    for (let x = 6; x < 25; x += 4) { px(x, 8, 2, 2, '#ffcc80'); px(x + 2, 10, 2, 2, '#ffcc80'); }
    for (let y = 1; y < 19; y += 2) { px(0, y, 1, 1, '#ffe0b2'); px(29, y, 1, 1, '#ffe0b2'); }
  });
  makePixelBuilding(scene, 'furn-lamp', 7, 15, px => {
    px(0, 0, 7, 5, O); px(1, 1, 5, 3, '#ffe082'); px(1, 1, 5, 1, '#fff8e1');
    px(3, 5, 1, 7, '#455a64'); px(1, 12, 5, 3, O); px(2, 13, 3, 1, '#78909c');
  });
  makePixelBuilding(scene, 'furn-table', 25, 16, px => {
    px(0, 0, 25, 12, O); px(1, 1, 23, 10, wood); px(1, 1, 23, 1, woodL); px(1, 10, 23, 1, woodD);
    px(1, 12, 2, 4, O); px(22, 12, 2, 4, O);
  });
  makePixelBuilding(scene, 'furn-chair', 8, 10, px => {
    px(0, 0, 8, 4, O); px(1, 1, 6, 2, woodD);
    px(0, 4, 8, 4, O); px(1, 5, 6, 2, wood); px(0, 8, 2, 2, O); px(6, 8, 2, 2, O);
  });
  makePixelBuilding(scene, 'furn-bed', 22, 32, px => {
    px(0, 0, 22, 32, O); px(1, 1, 20, 30, woodD); px(2, 2, 18, 28, '#eceff1');
    px(3, 3, 7, 5, '#ffffff'); px(12, 3, 7, 5, '#ffffff'); px(3, 7, 7, 1, '#cfd8dc'); px(12, 7, 7, 1, '#cfd8dc');
    px(2, 11, 18, 19, '#3f51b5'); px(2, 11, 18, 2, '#7986cb'); px(2, 19, 18, 1, '#303f9f');
  });
  makePixelBuilding(scene, 'furn-wardrobe', 30, 12, px => {
    px(0, 0, 30, 12, O); px(1, 1, 28, 10, woodD); px(1, 1, 28, 2, wood);
    px(2, 3, 12, 7, wood); px(16, 3, 12, 7, wood); px(13, 5, 1, 3, '#ffd54f'); px(16, 5, 1, 3, '#ffd54f');
  });

  // Интерьер автосалона: подиум, стойка менеджера, кадка
  makePixelBuilding(scene, 'podium', 70, 34, px => {
    px(0, 2, 70, 32, O); px(1, 3, 68, 30, '#b0bec5'); px(2, 4, 66, 28, '#dfe6ea');
    px(2, 4, 66, 2, '#ffffff'); px(1, 30, 68, 3, '#78909c');
    for (let x = 6; x < 66; x += 8) px(x, 31, 4, 1, '#fdd835');
  });
  makePixelBuilding(scene, 'dealerCounter', 70, 18, px => {
    px(0, 0, 70, 18, O); px(1, 1, 68, 6, '#eceff1'); px(1, 1, 68, 1, '#ffffff');
    px(1, 7, 68, 10, '#1565c0'); px(1, 7, 68, 1, '#42a5f5');
    px(8, 2, 12, 4, '#263238'); px(9, 3, 10, 2, '#4fc3f7'); px(48, 2, 6, 4, '#ffd54f');
  });

  // Лесной дом: участок, стройка, готовый сруб (80x60 = 160x120 в мире)
  makePixelBuilding(scene, 'cottagePlot', 80, 60, px => {
    px(4, 10, 72, 46, '#5d4330'); px(6, 12, 68, 42, '#6d4c41');
    for (let i = 0; i < 18; i++) px(8 + (i * 13) % 64, 14 + (i * 7) % 38, 3, 2, '#7d5a45');
    px(14, 18, 52, 30, '#9e9e9e'); px(16, 20, 48, 26, '#6d4c41'); px(14, 18, 52, 1, '#cfd8dc');
    [[4, 8], [74, 8], [4, 52], [74, 52], [39, 8]].forEach(([x, y]) => { px(x, y, 3, 6, O); px(x + 1, y, 1, 5, '#a1887f'); });
    for (let x = 6; x < 74; x += 4) { px(x, 9, 2, 1, '#e0e0e0'); px(x, 54, 2, 1, '#e0e0e0'); }
    px(56, 40, 20, 12, O); px(57, 41, 18, 8, '#ffcc80'); px(57, 41, 18, 1, '#ffe0b2'); px(65, 49, 2, 4, O);
  });
  makePixelBuilding(scene, 'cottageFrame', 80, 60, px => {
    px(6, 14, 68, 42, '#5d4330');
    px(10, 22, 60, 32, '#9e9e9e'); px(12, 24, 56, 28, '#6d4c41');
    for (let y = 36; y < 52; y += 4) { px(10, y, 60, 3, O); px(11, y, 58, 2, '#8d6e63'); px(11, y, 58, 1, '#a1887f'); }
    [[8, 10], [36, 10], [68, 10]].forEach(([x, y]) => { px(x, y, 4, 44, O); px(x + 1, y + 1, 2, 42, '#bcaaa4'); });
    px(8, 10, 64, 3, O); px(9, 11, 62, 1, '#bcaaa4'); px(8, 26, 64, 2, O); px(9, 26, 62, 1, '#a1887f');
    px(50, 40, 12, 10, O); px(51, 41, 10, 8, '#fdd835'); px(51, 44, 10, 1, '#18202c');
  });
  makePixelBuilding(scene, 'cottage', 80, 60, px => {
    px(6, 56, 70, 3, 'rgba(12,18,28,0.34)');
    px(4, 0, 72, 30, O);
    px(5, 1, 70, 14, '#8f5349'); px(5, 15, 70, 14, '#6e3c34');
    for (let y = 4; y < 28; y += 4) { px(5, y, 70, 1, '#4d2822'); for (let x = (y % 8 === 0 ? 9 : 13); x < 74; x += 8) px(x, y - 3, 1, 3, '#4d2822'); }
    px(5, 14, 70, 2, '#bd7a6d');
    px(56, 2, 8, 10, O); px(57, 3, 6, 8, '#7d534b'); px(58, 4, 4, 2, '#252e3a');
    px(6, 30, 68, 28, O);
    for (let y = 31; y < 57; y += 4) { px(7, y, 66, 3, '#8d6e63'); px(7, y, 66, 1, '#a1887f'); px(7, y + 3, 66, 1, '#5d4037'); }
    [[12, 36], [56, 36]].forEach(([x, y]) => {
      px(x, y, 12, 10, O); px(x + 1, y + 1, 10, 5, '#ffdf73'); px(x + 1, y + 6, 10, 3, '#f2a134');
      px(x + 6, y + 1, 1, 8, '#4e342e'); px(x + 1, y + 5, 10, 1, '#4e342e'); px(x - 1, y + 10, 14, 1, '#6d4c41');
    });
    px(33, 38, 14, 20, O); px(34, 39, 12, 19, '#5d4037'); px(35, 40, 4, 17, '#6d4c41'); px(41, 40, 4, 17, '#6d4c41'); px(43, 48, 1, 2, '#fdd835');
    px(31, 57, 18, 2, '#8d6e63');
  });
  makePixelBuilding(scene, 'fireplace', 36, 22, px => {
    px(0, 0, 36, 22, O); px(1, 1, 34, 20, '#8d8d8d');
    for (let y = 2; y < 20; y += 4) for (let x = (y % 8 === 2 ? 2 : 5); x < 34; x += 7) px(x, y, 5, 3, '#a8a8a8');
    px(8, 7, 20, 14, O); px(9, 8, 18, 13, '#2a1d16');
    px(11, 15, 14, 5, '#ff7043'); px(13, 12, 10, 5, '#ffa726'); px(15, 10, 6, 4, '#ffd54f'); px(16, 9, 3, 2, '#fff59d');
    px(10, 19, 16, 2, '#5d4037');
    px(0, 0, 36, 2, '#616161');
  });
}
function artMatrix(w: number, h: number, spec: string): number[][] {
  const m = Array.from({ length: h }, () => Array<number>(w).fill(0));
  spec.split(' ').forEach(part => {
    const [c, x, y, rw, rh] = part.split(',').map(Number);
    for (let j = y; j < y + rh && j < h; j++) for (let i = x; i < x + rw && i < w; i++)
      m[j][i] = c > 0 && (i === x || j === y || i === x + rw - 1 || j === y + rh - 1) ? 1 : Math.abs(c);
  });
  return m;
}

const ART: Record<string, [number, number, string]> = {
  depot: [80, 50, '14,0,0,80,50 -10,3,3,74,3 7,6,30,18,14 9,10,26,6,6 11,16,34,5,6 10,56,32,16,12 -7,58,36,12,1 -7,58,40,12,1'],
  kiosk: [35, 25, '3,0,4,35,21 16,0,0,35,8 -8,5,1,5,6 -8,15,1,5,6 -8,25,1,5,6 15,4,11,27,8 12,2,19,31,4'],
  parkKiosk: [38, 24, '14,0,4,38,20 8,0,0,38,8 -14,5,1,6,6 -14,17,1,6,6 -14,29,1,5,6 15,5,11,28,8 12,3,18,32,4'],
  garageClosed: [44, 28, '7,0,0,44,28 16,0,0,44,6 10,6,8,32,20 -9,7,12,30,1 -9,7,16,30,1 -9,7,20,30,1 4,19,21,6,4'],
  garageOpen: [44, 28, '7,0,0,44,28 16,0,0,44,6 2,6,8,32,20 -9,7,9,30,3 12,9,19,10,7 9,26,21,8,5'],
  bin: [14, 17, '10,0,1,14,4 9,1,4,12,13 -7,4,6,1,9 -7,7,6,1,9 -7,10,6,1,9 -1,5,0,4,1'],
  door: [26, 13, '12,0,0,26,13 17,2,2,10,9 17,14,2,10,9 -4,10,6,2,2 -4,14,6,2,2'],
  cabinet: [20, 17, '12,0,0,20,17 17,2,2,16,6 17,2,9,16,6 -4,8,4,4,2 -4,8,11,4,2'],
  monitor: [20, 10, '7,0,0,20,10 2,1,1,18,8 -14,3,6,3,1 -14,6,4,3,1 -14,9,5,3,1 -14,12,3,4,1'],
  counter: [73, 16, '10,0,0,73,16 2,4,3,9,9 2,16,3,9,9 -16,7,6,3,3 -16,19,6,3,3 15,36,3,17,10 -9,44,2,2,5 17,57,3,13,10'],
  fridge: [18, 23, '10,0,0,18,23 -1,1,8,16,1 -7,3,3,1,4 -7,3,11,1,7 -8,6,2,9,1'],
  table: [30, 19, '17,0,0,30,19 -12,2,6,26,1 -12,2,12,26,1 8,11,5,8,8 -16,13,7,4,4'],
  chair: [7, 10, '12,0,0,7,10 17,1,2,5,6'],
  bed: [22, 34, '12,0,0,22,34 6,1,1,20,24 -13,2,9,18,2 8,4,25,14,7'],
  wardrobe: [50, 12, '12,0,0,50,12 17,2,2,23,8 17,25,2,23,8 -4,22,5,2,3 -4,26,5,2,3'],
  tub: [65, 21, '8,0,0,65,21 15,4,3,57,15 -8,10,6,12,2 9,56,8,4,5'],
  toilet: [21, 28, '8,0,0,21,9 -10,9,2,3,3 8,7,8,7,5 8,3,11,15,17 15,6,14,9,11 -8,8,16,2,4'],
  sink: [20, 12, '8,0,0,20,12 15,3,3,14,8 9,8,0,4,5'],
  bench: [22, 18, '7,0,0,22,18 -4,3,2,16,3 10,7,7,9,9 2,10,10,3,3 -16,2,14,3,2'],
  shelf: [20, 14, '7,0,0,20,14 -10,2,2,16,2 -10,2,6,16,2 -10,2,10,16,2 -9,4,3,3,2 -11,10,7,4,2 -12,13,3,3,2'],
};

// Вариативные детализированные пиксель-арт спрайты металлолома (16x16, по 5 уникальных вариантов на металл)
const SCRAP_VARIANT_COUNT = 5;
const SCRAP_CHAR_PALETTE: Record<string, string> = {
  '.': '',
  'o': '#18202c', // чёткий тёмный контур
  's': 'rgba(12,18,28,0.32)', // тень на земле
  // Железо / сталь + ржавчина + краска вентиля
  'L': '#cdd7e2', 'I': '#9daab8', 'i': '#6f7c8a', 'd': '#45505e', 'r': '#a65734', 'v': '#c63d35',
  // Алюминий (светло-серебристый с яркими бликами)
  'W': '#f7fbff', 'A': '#d8e3ef', 'a': '#a4b5c7', 'b': '#6b7d91', 'e': '#4d5d6e',
  // Медь (тёплая рыжая + патина + чёрная изоляция)
  'C': '#f7b267', 'c': '#d67430', 'k': '#8c4116', 'u': '#3d8f7b', 'z': '#26303d',
  // Золото / редкий металл + зелёные платы + кристаллы
  'Y': '#fff8b5', 'y': '#ffd53d', 'g': '#cf8e15', 'h': '#8f5b0b', 'p': '#2d7d46', 'q': '#1a4d2a',
};

const SCRAP_VARIANTS: Record<MetalKey, string[][]> = {
  iron: [
    // 0: Пучок арматуры (скрещённые рифлёные прутья со ржавчиной)
    [
      '................',
      '...........ooo..',
      '..ooo.....oLIo..',
      '.oLIo....oLIdo..',
      '.oLIdo..oLiro...',
      '..oLIdooLIdo....',
      '...oLIrLIdo.....',
      '....oLIdIo......',
      '...oLIdoLIdo....',
      '..oLIro..oLIo...',
      '.oLIdo....oLIdo.',
      '.oido......oido.',
      '..oo........oo..',
      '..ssssssssssss..',
      '................',
      '................',
    ],
    // 1: Погнутый гофрированный лист металла с заклёпками
    [
      '................',
      '....ooooooooo...',
      '...oLLLLLLLLIo..',
      '..oLdLLLLLLdLIo.',
      '..oLIiiIIiiIIdo.',
      '.oLIrIIiiIIiIdo.',
      '.oLIiIIiiIIrIdo.',
      '.oLIiIIiiIIiIdo.',
      '.oLdIiiIIiiIdIo.',
      '..oIiiiiiiiiIdo.',
      '..odddddddddddo.',
      '...ooooooooooo..',
      '..ssssssssssss..',
      '................',
      '................',
      '................',
    ],
    // 2: Тяжёлая зубчатая шестерня с осью
    [
      '................',
      '.....oo..oo.....',
      '....oLIooLIo....',
      '..ooLLiiiiLLoo..',
      '.oLIiiooooiiILo.',
      '.oLIio.oo.oiILo.',
      '..oIiooIIooiIo..',
      '..oIroIIdIoIIo..',
      '.oLIiooIIooiILo.',
      '.oLIiiooooiiILo.',
      '..ooIddddddiio..',
      '....oo.oo.oo....',
      '...ssssssssss...',
      '................',
      '................',
      '................',
    ],
    // 3: Старая железная труба с красным вентилем
    [
      '................',
      '.....oooooo.....',
      '....ovvvvvvo....',
      '....ovovvovo....',
      '.....oovvoo.....',
      '.......oo.......',
      '..oooo.oo.oooo..',
      '.oLLIIoIIoIILLo.',
      '.oLIIIIIIIIIIio.',
      '.oIirIIIIIIiido.',
      '.oIiiiiIIiiiddo.',
      '..oddddddddddo..',
      '...oooooooooo...',
      '..ssssssssssss..',
      '................',
      '................',
    ],
    // 4: Гаечный ключ и кусок цепи
    [
      '................',
      '..........ooo...',
      '....oooo.oLLIo..',
      '...oLLIIoLIido..',
      '..oLIooIoLido...',
      '..oIo..oLIdo....',
      '..oLIooLIdo.....',
      '...ooLLIdo......',
      '....oLIdo..ooo..',
      '...oLIdo..oLIio.',
      '..oLIdo...oIido.',
      '..oido.....ooo..',
      '...oo...........',
      '..ssssssssssss..',
      '................',
      '................',
    ],
  ],
  alu: [
    // 0: Светлый рифлёный алюминиевый лист с бликами
    [
      '................',
      '...oooooooooo...',
      '..oWWWWWWWWAAo..',
      '.oWAAWWAAWWAAao.',
      '.oWAAWWAAWWAAao.',
      '.oWAAWWAAWWAAbo.',
      '.oAAaAAaAAaAAbo.',
      '.oAAaAAaAAaAAbo.',
      '.oAabAabAabAabo.',
      '..oabbbbbbbbbo..',
      '...oooooooooo...',
      '..ssssssssssss..',
      '................',
      '................',
      '................',
      '................',
    ],
    // 1: Мятые алюминиевые банки и профиль
    [
      '................',
      '........ooooo...',
      '..ooooo.oWWWao..',
      '.oWWWWaooAAAbo..',
      '.oAAAaaooWWAAo..',
      '.oWWAAbo.oAAbo..',
      '.oAAAabo..ooo...',
      '..oabbbo.ooooo..',
      '...ooooo.oWWWao.',
      '.........oAAAbo.',
      '.........oabbo..',
      '..........ooo...',
      '..ssssssssssss..',
      '................',
      '................',
      '................',
    ],
    // 2: Алюминиевый радиатор с трубками
    [
      '................',
      '....oo....oo....',
      '..ooWWooooWWoo..',
      '.oWWWWWWWWWWWWo.',
      '.oWabWabWabWabWo',
      '.oWabWabWabWabAo',
      '.oWabWabWabWabAo',
      '.oAabAabAabAabAo',
      '.oAabAabAabAabbo',
      '.obbbbbbbbbbbbo.',
      '..oooooooooooo..',
      '..ssssssssssss..',
      '................',
      '................',
      '................',
      '................',
    ],
    // 3: Погнутый литой автодиск
    [
      '................',
      '....oooooooo....',
      '..ooWWWWWWWWoo..',
      '.oWWAAeeeeAAWWo.',
      '.oWAeoWAAWoeAWo.',
      '.oWAeWAbAWoeAAo.',
      '.oWAeAAeeAAeAAo.',
      '.oAAeWAbAWoeAao.',
      '.oAAeoWAAWoeAao.',
      '.oAAaaeeeeaaAbo.',
      '..ooabbbbbbaoo..',
      '....oooooooo....',
      '...ssssssssss...',
      '................',
      '................',
      '................',
    ],
    // 4: Алюминиевый бидон с ручкой
    [
      '................',
      '.....oooooo.....',
      '....oWWWWWWo....',
      '....oAAAAAAo....',
      '...ooWWWWWWoo...',
      '..oWAAWWWWAAWo..',
      '.oW.oWWAAWWo.Ao.',
      '.oW.oWAAAAWo.bo.',
      '..o.oWAAAAAo.o..',
      '....oAAaaAAo....',
      '....oAabbbbo....',
      '....oooooooo....',
      '...ssssssssss...',
      '................',
      '................',
      '................',
    ],
  ],
  copper: [
    // 0: Бухта блестящего медного кабеля
    [
      '................',
      '....oooooooo....',
      '..ooCCCCCCCCoo..',
      '.oCCCcckkccCCCo.',
      '.oCCcko..okCCCo.',
      '.oCCco.oo.ocCCo.',
      '.oCCco.oo.ockCo.',
      '.oCCcko..okckCo.',
      '.oCCcckkkkcckko.',
      '..ooccccccckoo..',
      '....oooooooo....',
      '..ssssssssssss..',
      '................',
      '................',
      '................',
      '................',
    ],
    // 1: Связка медных труб с патиной
    [
      '................',
      '..........ooo...',
      '.........oCCco..',
      '.......ooCCcko..',
      '.....ooCCccko...',
      '...ooCCcckko....',
      '..oCCcckoooo....',
      '.oCCcko.oCCco...',
      '.oCckko.oCCcko..',
      '..ooouoCCccko...',
      '.....oCCccko....',
      '.....ockkko.....',
      '......oooo......',
      '...ssssssssss...',
      '................',
      '................',
    ],
    // 2: Обмотка электромотора в стальном статоре
    [
      '................',
      '...oooooooooo...',
      '..oLLIIIIIILLo..',
      '.oLIdCCCCCCdILo.',
      '.oIdccccccccdIo.',
      '.oIdCCCCCCCCdIo.',
      '.oIdccccccccdIo.',
      '.oIdCCuCCCCCdIo.',
      '.oIdccccccccdIo.',
      '..oIIddddddIIo..',
      '...oooooooooo...',
      '..ssssssssssss..',
      '................',
      '................',
      '................',
      '................',
    ],
    // 3: Медный змеевик / теплообменник
    [
      '................',
      '..oooooooooooo..',
      '.oCCCCCCCCCCCko.',
      '.okkkkkkkkkkCCo.',
      '.oCCCCCCCCCCkko.',
      '.oCCkkkkkkkkkko.',
      '.oCCCCCCCCCCCko.',
      '.okkkkkkkkkuCCo.',
      '.oCCCCCCCCCCkko.',
      '..oooooooooooo..',
      '..ssssssssssss..',
      '................',
      '................',
      '................',
      '................',
      '................',
    ],
    // 4: Силовой кабель с распушёнными медными жилами
    [
      '................',
      '.........oo.....',
      '........oCCo....',
      '..oooooo.oCco...',
      '.ozzzzzzo.oCko..',
      '.ozzzzzzzoCCco..',
      '.ozzzzzzzCCCCo..',
      '.ozzzzzzzcckko..',
      '..oooooo.oCCco..',
      '........oCCko...',
      '.........ooo....',
      '..ssssssssssss..',
      '................',
      '................',
      '................',
      '................',
    ],
  ],
  rare: [
    // 0: Микросхема с процессором и золотыми контактами
    [
      '................',
      '..oooooooooooo..',
      '.opppYYppYYpppo.',
      '.opYppppppppYpo.',
      '.opYpoooooopYpo.',
      '.opppoYYYYopppo.',
      '.opppoYyygopppo.',
      '.opppoYgggopppo.',
      '.opppoooooopppo.',
      '.oqqqqqqqqqqqqo.',
      '..oYgoYgoYgoYo..',
      '...oo.oo.oo.o...',
      '..ssssssssssss..',
      '................',
      '................',
      '................',
    ],
    // 1: Сверкающий золотой слиток со звёздным бликом
    [
      '................',
      '......oY........',
      '.....oYYo.......',
      '....ooYoooooo...',
      '...oYYYYYYYYYo..',
      '..oYYyyyyyyyggo.',
      '.oYYyyyyyyyygggo',
      '.oYyyyyyyyyygggo',
      '.oYyyyyyyyyghhho',
      '.ogggggggggghhho',
      '..oooooooooooo..',
      '..ssssssssssss..',
      '................',
      '................',
      '................',
      '................',
    ],
    // 2: Горсть позолоченных разъёмов и деталей
    [
      '................',
      '.......oY.......',
      '.....ooYYoo.....',
      '....oYYYYyyo....',
      '...oYYyyyyggo...',
      '..ooYyyyygggoo..',
      '.oYYYyygggyYYYo.',
      '.oYYyygggyyyggo.',
      '.oggggggggggggo.',
      '..oooooooooooo..',
      '..ssssssssssss..',
      '................',
      '................',
      '................',
      '................',
      '................',
    ],
    // 3: Старые золотые карманные часы с цепочкой
    [
      '................',
      '......oooo......',
      '.....oYyyYo.....',
      '....ooYYYYoo....',
      '...oYYWWWWYYo...',
      '..oYWWoWWoWWYo..',
      '..oYWooWoooWgo..',
      '..oYWWWWWWWWgo..',
      '...oYYyyyyggo...',
      '....ooYgggoo.oo.',
      '......oooo..oYgo',
      '...........oYgo.',
      '..ssssssssssss..',
      '................',
      '................',
      '................',
    ],
    // 4: Золотой самородок с яркими искрами
    [
      '................',
      '...oY...........',
      '..oYYo....oY....',
      '...oo..ooYYYYo..',
      '.....ooYYYYyygo.',
      '....oYYYyyyyggo.',
      '...oYYyyyyygggho',
      '...oYyyyyyggggho',
      '....oYggggghhho.',
      '.....ooooooooo..',
      '...ssssssssss...',
      '................',
      '................',
      '................',
      '................',
      '................',
    ],
  ],
};

function renderScrapSprites(scene: Phaser.Scene, scale = 2) {
  KEYS.forEach(metal => {
    SCRAP_VARIANTS[metal].forEach((rows, vi) => {
      const keys = vi === 0 ? [`scrap-${metal}`, `scrap-${metal}-0`] : [`scrap-${metal}-${vi}`];
      keys.forEach(key => {
        if (scene.textures.exists(key)) return;
        const h = rows.length, w = rows[0].length;
        const c = document.createElement('canvas');
        c.width = w * scale; c.height = h * scale;
        const ctx = c.getContext('2d')!;
        ctx.imageSmoothingEnabled = false;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const col = SCRAP_CHAR_PALETTE[rows[y][x]];
            if (!col) continue;
            ctx.fillStyle = col;
            ctx.fillRect(x * scale, y * scale, scale, scale);
          }
        }
        scene.textures.addCanvas(key, c)?.setFilter(Phaser.Textures.FilterMode.NEAREST);
      });
    });
  });
}

const HEAVY_SPRITES: number[][][] = [
  // Холодильник (12x14)
  [
    [0,1,1,1,1,1,1,1,1,1,1,0],
    [1,8,8,8,8,8,8,8,8,10,10,1],
    [1,8,10,10,10,10,10,10,10,10,9,1],
    [1,8,10,10,10,10,10,10,7,10,9,1],
    [1,8,10,10,10,10,10,10,7,10,9,1],
    [1,1,1,1,1,1,1,1,1,1,1,1],
    [1,8,10,10,10,10,10,10,10,10,9,1],
    [1,8,10,10,10,10,10,10,7,10,9,1],
    [1,8,10,10,10,10,10,10,7,10,9,1],
    [1,8,10,10,10,10,10,10,7,10,9,1],
    [1,8,10,10,10,10,10,10,10,10,9,1],
    [1,9,9,9,9,9,9,9,9,9,7,1],
    [1,1,1,1,1,1,1,1,1,1,1,1],
    [0,1,2,1,0,0,0,0,1,2,1,0],
  ],
  // Рельс (14x10)
  [
    [0,0,0,0,1,1,1,1,1,1,1,1,1,0],
    [0,0,0,1,10,9,9,11,9,9,9,11,7,1],
    [0,0,1,9,7,7,12,7,7,7,12,7,1,0],
    [0,0,1,7,1,1,1,1,1,1,1,1,0,0],
    [0,1,12,7,12,12,7,12,12,7,1,0,0,0],
    [0,1,11,12,12,11,12,12,11,1,0,0,0,0],
    [1,9,9,7,11,7,7,11,7,7,1,0,0,0],
    [1,10,9,9,9,11,9,9,9,7,1,0,0,0],
    [1,7,7,12,7,7,7,12,7,7,1,0,0,0],
    [0,1,1,1,1,1,1,1,1,1,0,0,0,0],
  ],
];

// Большой парк на южном конце карты (2200x1220)
const PARK_RECT = { x: 1000, y: CITY_AREA_H + ROAD / 2, w: 2200, h: CITY_H - (CITY_AREA_H + ROAD / 2) - 40 };
const PARK_POND = { x: PARK_RECT.x + PARK_RECT.w / 2, y: PARK_RECT.y + PARK_RECT.h / 2, rx: 140, ry: 95 };
const PARK_KIOSK = { x: PARK_RECT.x + PARK_RECT.w - 130, y: PARK_RECT.y + 110 };
const PARK_BINS = [
  { x: PARK_RECT.x + 120, y: PARK_RECT.y + 120 },
  { x: PARK_RECT.x + 120, y: PARK_RECT.y + PARK_RECT.h - 120 },
  { x: PARK_RECT.x + PARK_RECT.w - 120, y: PARK_RECT.y + PARK_RECT.h - 120 },
  { x: PARK_RECT.x + 420, y: PARK_RECT.y + 340 },
  { x: PARK_RECT.x + PARK_RECT.w - 420, y: PARK_RECT.y + 340 },
  { x: PARK_RECT.x + PARK_RECT.w / 2, y: PARK_RECT.y + PARK_RECT.h - 110 },
];

// Завод холодильников на юго-западе карты (западнее парка)
const FACTORY_RECT = { x: 80, y: CITY_AREA_H + ROAD / 2, w: 840, h: CITY_H - (CITY_AREA_H + ROAD / 2) - 40 };
const FACTORY_GATE = new Phaser.Geom.Rectangle(540, FACTORY_RECT.y - 4, 120, 14);
const FACTORY_LEVEL = 5;
const FACTORY_DENSITY = 0.45;
const FACTORY_RARE_MULT = 4;
const FACTORY_HEAVY_CHANCE = 0.18;
const FACTORY_FRIDGE_CHANCE = 1;

// Гаражный кооператив в крайней восточной колонке
const GARAGE_COL_IDX = COLS.length - 1;
const GARAGE_COL = COLS[GARAGE_COL_IDX];
const GARAGES = [1, 2, 3].flatMap(ri => {
  const [y0, y1] = ROWS[ri];
  const cy = Math.round((y0 + y1) / 2);
  const x1 = Math.round(GARAGE_COL[0] + 100);
  const x2 = Math.round(GARAGE_COL[1] - 100);
  return [{ x: x1, y: cy }, { x: x2, y: cy }];
});

// ---------- Константы баланса ----------
const OFFLINE_SKILLS = [
  { rate: 0.2, cost: 0 }, { rate: 0.25, cost: 1 }, { rate: 0.3, cost: 2 }, { rate: 0.4, cost: 2 },
];
const PILES = [70, 90, 110, 135];
const RARE = [0.015, 0.025, 0.035, 0.05];
const SPEED_SKILLS = [1.00, 1.05, 1.10, 1.15];
const MAGNET_SKILLS = [0, 35, 60, 90];
const STEALTH_SKILLS = [1.0, 0.8, 0.6, 0.4];
const MECHANIC_SKILLS = [1.0, 1.25, 1.5, 2.0];
const COSTS = [0, 1, 2, 2];
const HEAVY = [
  { name: 'Холодильник', fee: 50, gives: { iron: 15, alu: 6, copper: 3 } },
  { name: 'Рельс', fee: 80, gives: { iron: 35, copper: 2 } },
];
const CASE_PRICE = 100;
const LOCKPICK_PRICE = 150;
const CASE_WEIGHT = 1;
const LOCKPICK_WEIGHT = 0.5;
const ENERGY_PRICE = 80;
const ENERGY_DURATION_MS = 60_000;
const GARAGE_COOLDOWN_MS = 300_000;
const BIN_COOLDOWN_MS = 45_000;
const BENCH_PRICE = 20000;
const SHELF_PRICE = 15000;
const SHELF_CAP = 50;
const SUPPLY_PRICE = 60;
const MAX_SUPPLIES = 5;
const MAX_BENCH_MS = 10 * 60 * 1000;
const NIGHT_RISK_MULT = 2.0;
const NIGHT_OWNER_HIT_CAP = 0.2;
const NIGHT_OWNER_MISS_CAP = 0.6;
const NIGHT_LOOT_BONUS = 0;
const DAILY_MONEY_LEVEL_SCALE = 0.1;

interface LockType {
  name: string;
  color: string;
  zoneW: number;
  hits: number;
  baseSpeed: number;
  speedStep: number;
  ownerHit: number;
  ownerMiss: number;
  breakChance: number;
  lootMult: number;
  rollBonus: number;
  badZoneW: number;
}
const LOCK_TYPES: LockType[] = [
  { name: 'Простой', color: '#81c784', zoneW: 28, hits: 3, baseSpeed: 60, speedStep: 10, ownerHit: 0.02, ownerMiss: 0.10, breakChance: 0.40, lootMult: 0.8, rollBonus: 0, badZoneW: 0 },
  { name: 'Обычный', color: '#fdd835', zoneW: 20, hits: 5, baseSpeed: 72, speedStep: 13, ownerHit: 0.05, ownerMiss: 0.20, breakChance: 0.70, lootMult: 1.0, rollBonus: 0, badZoneW: 0 },
  { name: 'Сложный', color: '#ff8a65', zoneW: 14, hits: 5, baseSpeed: 85, speedStep: 15, ownerHit: 0.08, ownerMiss: 0.30, breakChance: 0.85, lootMult: 1.5, rollBonus: 0.10, badZoneW: 10 },
];
const GARAGE_LOCK_IDX = [0, 0, 1, 1, 2, 2];

interface DailyRewardDef { kind: 'money' | 'cases' | 'lockpicks' | 'energy'; amount: number }
const DAILY_REWARDS: DailyRewardDef[] = [
  { kind: 'money', amount: 100 },
  { kind: 'cases', amount: 1 },
  { kind: 'lockpicks', amount: 1 },
  { kind: 'money', amount: 300 },
  { kind: 'energy', amount: 1 },
  { kind: 'lockpicks', amount: 2 },
  { kind: 'money', amount: 1000 },
];

type CityEventKey = 'subbotnik' | 'buyer' | 'rain';
const EVENT_FIRST_MIN_MS = 90_000;
const EVENT_FIRST_MAX_MS = 150_000;
const EVENT_INTERVAL_MIN_MS = 180_000;
const EVENT_INTERVAL_MAX_MS = 300_000;
const SUBBOTNIK_MULT = 3;
const BUYER_SELL_MULT = 1.3;
const RAIN_OWNER_MULT = 0.5;
const CITY_EVENTS: Record<CityEventKey, { title: string; hud: string; desc: string; durMs: number }> = {
  subbotnik: { title: 'Субботник', hud: 'Субботник', desc: 'На карте втрое больше лома на 2 минуты!', durMs: 120_000 },
  buyer: { title: 'Скупщик у ларька', hud: 'Скупщик +30%', desc: 'Скупщик у ларька даёт +30% к цене металла на 1 минуту!', durMs: 60_000 },
  rain: { title: 'Дождь', hud: 'Дождь', desc: 'Пошёл дождь — владельцы гаражей реже выходят (риск ×0.5).', durMs: 90_000 },
};
const EVENT_KEYS = Object.keys(CITY_EVENTS) as CityEventKey[];
const BUYER_POS = { x: 844, y: 608 };

const LOCKED_MODALS = new Set(['lockpick', 'case', 'menu', 'door', 'saveIO', 'donate', 'leaderboard', 'admin', 'auth']);
const GRID_CELL = 400;

type InvKey = MetalKey | 'cases' | 'lockpicks' | 'wood' | 'bows';
interface StorageStock extends Stock { cases: number; lockpicks: number; wood: number; bows: number }
const emptyStorage = (): StorageStock => ({ iron: 0, alu: 0, copper: 0, rare: 0, cases: 0, lockpicks: 0, wood: 0, bows: 0 });
const INV_KEYS: InvKey[] = [...KEYS, 'cases', 'lockpicks', 'wood', 'bows'];
const INV_NAMES: Record<InvKey, string> = {
  iron: 'Железо', alu: 'Алюминий', copper: 'Медь', rare: 'Золото',
  cases: 'Бокс', lockpicks: 'Отмычка', wood: 'Древесина', bows: 'Лук',
};
function invSlotIcon(k: InvKey, size = 24): string {
  const s = `width="${size}" height="${size}"`;
  if (k === 'cases') return `<svg ${s} viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2" fill="#ef6c00" stroke="#ffe0b2" stroke-width="1.5"/><line x1="3" y1="11" x2="21" y2="11" stroke="#ffe0b2" stroke-width="1.5"/><rect x="10" y="9" width="4" height="4" fill="#fff"/></svg>`;
  if (k === 'lockpicks') return `<svg ${s} viewBox="0 0 24 24"><path d="M5 17L15 7l2-3 2 2-3 2-1 2-8 8z" fill="#cfd8dc" stroke="#fdd835" stroke-width="1.5"/></svg>`;
  if (k === 'wood') return `<svg ${s} viewBox="0 0 24 24"><rect x="3" y="8" width="14" height="9" rx="2" fill="#8d5a32" stroke="#d7a97b" stroke-width="1.4"/><ellipse cx="17.5" cy="12.5" rx="3.2" ry="4.5" fill="#d7a97b" stroke="#6d4c41" stroke-width="1.4"/><ellipse cx="17.5" cy="12.5" rx="1.4" ry="2" fill="none" stroke="#8d5a32" stroke-width="1"/><line x1="6" y1="11" x2="12" y2="11" stroke="#5d3a1a" stroke-width="1.2"/><line x1="5" y1="14.5" x2="11" y2="14.5" stroke="#5d3a1a" stroke-width="1.2"/></svg>`;
  if (k === 'bows') return `<svg ${s} viewBox="0 0 24 24"><path d="M7 4C15 5 18 9 18 12s-3 7-11 8" fill="none" stroke="#c88a4b" stroke-width="2.6" stroke-linecap="round"/><line x1="7" y1="4.5" x2="7" y2="19.5" stroke="#eceff1" stroke-width="1.2"/><line x1="5" y1="12" x2="20" y2="12" stroke="#ffd54f" stroke-width="1.6"/><polygon points="21,12 17.5,9.5 17.5,14.5" fill="#ffd54f"/></svg>`;
  if (k === 'iron') return `<svg ${s} viewBox="0 0 24 24"><rect x="3" y="8" width="18" height="10" rx="2" fill="#8a8f98" stroke="#cfd8dc" stroke-width="1.5"/><circle cx="9" cy="13" r="2.5" fill="#455a64"/></svg>`;
  if (k === 'alu') return `<svg ${s} viewBox="0 0 24 24"><polygon points="5,18 3,9 12,4 21,9 19,18" fill="#cfd8dc" stroke="#fff" stroke-width="1.5"/></svg>`;
  if (k === 'copper') return `<svg ${s} viewBox="0 0 24 24"><circle cx="10" cy="13" r="6" fill="#d2691e" stroke="#ffcc80" stroke-width="1.5"/><circle cx="15" cy="12" r="5" fill="#e67e22" stroke="#ffcc80" stroke-width="1.5"/><circle cx="15" cy="12" r="2" fill="#263238"/></svg>`;
  return `<svg ${s} viewBox="0 0 24 24"><polygon points="4,18 7,7 17,7 20,18" fill="#ffd700" stroke="#fff59d" stroke-width="1.5"/></svg>`;
}

type UiIconName = 'coins' | 'bag' | 'detector' | 'magnet' | 'worker' | 'workerDet' | 'forest' | 'axe' | 'bench'
  | 'bolt' | 'rain' | 'broom' | 'buyer' | 'offline' | 'eye' | 'clover' | 'stealth' | 'wrench' | 'star' | 'fridge' | 'rail'
  | 'trophy' | 'medal1' | 'medal2' | 'medal3';

function uiIcon(name: UiIconName, size = 18, color?: string): string {
  const s = `width="${size}" height="${size}" viewBox="0 0 16 16" shape-rendering="crispEdges" style="flex-shrink:0;vertical-align:middle"`;
  switch (name) {
    case 'coins':
      return `<svg ${s}><rect x="3" y="9" width="10" height="4" fill="#c98a12"/><rect x="4" y="10" width="8" height="2" fill="#ffd54f"/><rect x="3" y="6" width="10" height="3" fill="#b57a0e"/><rect x="4" y="6" width="8" height="2" fill="#ffe082"/><rect x="4" y="3" width="8" height="3" fill="#ffd54f"/><rect x="5" y="4" width="6" height="1" fill="#fff8b5"/></svg>`;
    case 'bag':
      return `<svg ${s}><rect x="5" y="2" width="6" height="2" fill="#5d4037"/><rect x="3" y="4" width="10" height="10" fill="#8d5524"/><rect x="4" y="5" width="8" height="8" fill="#a86832"/><rect x="4" y="5" width="8" height="3" fill="#6d4c41"/><rect x="7" y="7" width="2" height="2" fill="#ffd54f"/><rect x="4" y="10" width="8" height="3" fill="#794b22"/></svg>`;
    case 'detector':
      return `<svg ${s}><rect x="10" y="2" width="3" height="2" fill="#78909c"/><rect x="9" y="4" width="2" height="5" fill="#90a4ae"/><rect x="7" y="7" width="2" height="4" fill="#cfd8dc"/><rect x="3" y="10" width="6" height="4" fill="#2e7d32"/><rect x="4" y="11" width="4" height="2" fill="#69f0ae"/></svg>`;
    case 'magnet':
      return `<svg ${s}><rect x="3" y="3" width="3" height="8" fill="#e53935"/><rect x="10" y="3" width="3" height="8" fill="#e53935"/><rect x="3" y="10" width="10" height="3" fill="#c62828"/><rect x="3" y="3" width="3" height="3" fill="#cfd8dc"/><rect x="10" y="3" width="3" height="3" fill="#cfd8dc"/></svg>`;
    case 'worker':
      return `<svg ${s}><rect x="4" y="2" width="8" height="3" fill="#fdd835"/><rect x="3" y="4" width="10" height="1" fill="#f9a825"/><rect x="5" y="5" width="6" height="4" fill="#f1c29b"/><rect x="6" y="6" width="1" height="1" fill="#18202c"/><rect x="9" y="6" width="1" height="1" fill="#18202c"/><rect x="3" y="9" width="10" height="5" fill="#1976d2"/><rect x="6" y="9" width="4" height="5" fill="#42a5f5"/></svg>`;
    case 'workerDet':
      return `<svg ${s}><rect x="3" y="2" width="10" height="12" fill="#37474f"/><rect x="4" y="3" width="8" height="6" fill="#1b5e20"/><rect x="5" y="4" width="6" height="4" fill="#69f0ae"/><rect x="5" y="10" width="2" height="2" fill="#ffd54f"/><rect x="9" y="10" width="2" height="2" fill="#ef5350"/></svg>`;
    case 'forest':
      return `<svg ${s}><rect x="7" y="11" width="2" height="3" fill="#6d4c41"/><rect x="3" y="9" width="10" height="3" fill="#2e7d32"/><rect x="4" y="6" width="8" height="3" fill="#388e3c"/><rect x="5" y="3" width="6" height="3" fill="#4caf50"/><rect x="7" y="1" width="2" height="2" fill="#66bb6a"/></svg>`;
    case 'axe': {
      const blade = color || '#cfd8dc';
      return `<svg ${s}><rect x="3" y="11" width="2" height="3" fill="#8d5a32"/><rect x="5" y="9" width="2" height="3" fill="#8d5a32"/><rect x="7" y="7" width="2" height="3" fill="#a86d3d"/><rect x="9" y="5" width="2" height="3" fill="#a86d3d"/><rect x="8" y="2" width="5" height="5" fill="${blade}"/><rect x="11" y="3" width="2" height="4" fill="#ffffff" fill-opacity="0.45"/></svg>`;
    }
    case 'bench':
      return `<svg ${s}><rect x="2" y="4" width="12" height="3" fill="#8d5a32"/><rect x="3" y="7" width="2" height="7" fill="#5d4037"/><rect x="11" y="7" width="2" height="7" fill="#5d4037"/><rect x="5" y="8" width="6" height="2" fill="#6d4c41"/><rect x="5" y="2" width="6" height="2" fill="#90a4ae"/></svg>`;
    case 'bolt':
      return `<svg ${s}><polygon points="9,1 3,9 8,9 6,15 13,7 8,7" fill="#ffd54f"/><polygon points="9,2 5,8 8,8 7,13 11,8 8,8" fill="#fff8b5"/></svg>`;
    case 'rain':
      return `<svg ${s}><rect x="3" y="4" width="10" height="4" fill="#78909c"/><rect x="5" y="2" width="6" height="3" fill="#b0bec5"/><rect x="4" y="10" width="2" height="3" fill="#4fc3f7"/><rect x="8" y="11" width="2" height="3" fill="#4fc3f7"/><rect x="11" y="9" width="2" height="3" fill="#81d4fa"/></svg>`;
    case 'broom':
      return `<svg ${s}><rect x="7" y="1" width="2" height="8" fill="#a86d3d"/><rect x="5" y="8" width="6" height="2" fill="#c62828"/><rect x="3" y="10" width="10" height="4" fill="#fbc02d"/><rect x="4" y="12" width="2" height="2" fill="#f57f17"/><rect x="10" y="12" width="2" height="2" fill="#f57f17"/></svg>`;
    case 'buyer':
      return `<svg ${s}><rect x="5" y="2" width="6" height="2" fill="#ffd54f"/><rect x="3" y="4" width="10" height="10" fill="#2e7d32"/><rect x="4" y="5" width="8" height="8" fill="#43a047"/><rect x="7" y="6" width="2" height="6" fill="#fff59d"/><rect x="5" y="7" width="6" height="1" fill="#fff59d"/><rect x="5" y="10" width="6" height="1" fill="#fff59d"/></svg>`;
    case 'offline':
      return `<svg ${s}><rect x="5" y="3" width="5" height="10" fill="#90caf9"/><rect x="3" y="5" width="3" height="6" fill="#90caf9"/><rect x="8" y="4" width="4" height="8" fill="#1b232a"/><rect x="11" y="3" width="2" height="2" fill="#ffd54f"/><rect x="12" y="7" width="1" height="1" fill="#fff59d"/></svg>`;
    case 'eye':
      return `<svg ${s}><rect x="2" y="6" width="12" height="4" fill="#eceff1"/><rect x="4" y="4" width="8" height="8" fill="#eceff1"/><rect x="6" y="6" width="4" height="4" fill="#29b6f6"/><rect x="7" y="7" width="2" height="2" fill="#18202c"/><rect x="6" y="6" width="1" height="1" fill="#fff"/></svg>`;
    case 'clover':
      return `<svg ${s}><rect x="7" y="9" width="2" height="5" fill="#2e7d32"/><rect x="4" y="3" width="3" height="3" fill="#66bb6a"/><rect x="9" y="3" width="3" height="3" fill="#66bb6a"/><rect x="4" y="7" width="3" height="3" fill="#43a047"/><rect x="9" y="7" width="3" height="3" fill="#43a047"/><rect x="6" y="5" width="4" height="3" fill="#81c784"/></svg>`;
    case 'stealth':
      return `<svg ${s}><rect x="3" y="3" width="10" height="10" fill="#263238"/><rect x="4" y="2" width="8" height="3" fill="#37474f"/><rect x="4" y="6" width="8" height="3" fill="#141a20"/><rect x="5" y="7" width="2" height="1" fill="#80deea"/><rect x="9" y="7" width="2" height="1" fill="#80deea"/></svg>`;
    case 'wrench':
      return `<svg ${s}><rect x="3" y="10" width="3" height="3" fill="#90a4ae"/><rect x="5" y="8" width="3" height="3" fill="#b0bec5"/><rect x="7" y="6" width="3" height="3" fill="#cfd8dc"/><rect x="9" y="3" width="4" height="4" fill="#eceff1"/><rect x="11" y="3" width="2" height="2" fill="#1b232a"/></svg>`;
    case 'star':
      return `<svg ${s}><polygon points="8,1 10,6 15,6 11,9 12,15 8,11 4,15 5,9 1,6 6,6" fill="#ffd54f"/></svg>`;
    case 'fridge':
      return `<svg ${s}><rect x="4" y="2" width="8" height="12" fill="#cfd8dc"/><rect x="5" y="3" width="6" height="4" fill="#eceff1"/><rect x="5" y="8" width="6" height="5" fill="#dce6f2"/><rect x="10" y="4" width="1" height="2" fill="#546e7a"/><rect x="10" y="9" width="1" height="3" fill="#546e7a"/></svg>`;
    case 'rail':
      return `<svg ${s}><rect x="2" y="4" width="12" height="2" fill="#b0bec5"/><rect x="6" y="6" width="4" height="4" fill="#78909c"/><rect x="2" y="10" width="12" height="2" fill="#90a4ae"/></svg>`;
    case 'trophy':
      return `<svg ${s}><rect x="4" y="2" width="8" height="6" fill="#ffd54f"/><rect x="5" y="3" width="6" height="4" fill="#ffe082"/><rect x="2" y="3" width="2" height="3" fill="#c98a12"/><rect x="12" y="3" width="2" height="3" fill="#c98a12"/><rect x="7" y="8" width="2" height="3" fill="#c98a12"/><rect x="4" y="11" width="8" height="3" fill="#8d5524"/><rect x="5" y="12" width="6" height="1" fill="#ffd54f"/></svg>`;
    case 'medal1':
    case 'medal2':
    case 'medal3': {
      const fill = name === 'medal1' ? '#ffd54f' : name === 'medal2' ? '#cfd8dc' : '#d78a52';
      const rim = name === 'medal1' ? '#c98a12' : name === 'medal2' ? '#78909c' : '#8d4e25';
      const hi = name === 'medal1' ? '#fff8b5' : name === 'medal2' ? '#ffffff' : '#f2b88b';
      return `<svg ${s}><rect x="5" y="1" width="2" height="5" fill="#c62828"/><rect x="9" y="1" width="2" height="5" fill="#1565c0"/><rect x="4" y="6" width="8" height="8" fill="${rim}"/><rect x="5" y="7" width="6" height="6" fill="${fill}"/><rect x="6" y="8" width="2" height="2" fill="${hi}"/></svg>`;
    }
  }
}
const itemWeight = (k: InvKey) => (k === 'cases' ? CASE_WEIGHT : k === 'lockpicks' ? LOCKPICK_WEIGHT : 1);
const storageWeight = (st: StorageStock) =>
  KEYS.reduce((s, k) => s + (st[k] || 0), 0) + (st.cases || 0) * CASE_WEIGHT + (st.lockpicks || 0) * LOCKPICK_WEIGHT + (st.wood || 0) + (st.bows || 0);

interface Worker { name: string; speed: number; total: number; detector: boolean }
interface BenchJob { heavy: number; remainingMs: number }
interface Bench { x: number; y: number; supplies: number; job: BenchJob | null }
interface Shelf { x: number; y: number; stock: StorageStock }
interface Stats {
  kg: number;
  sold: number;
  garages: number;
  nightGarages: number;
  owner: number;
  cases: number;
  heavy: number;
  rare: number;
  treesChopped: number;
  woodCollected: number;
  bowsCrafted: number;
  bowsSold: number;
}
interface DailyState { last: string; streak: number }

const emptyStats = (): Stats => ({
  kg: 0, sold: 0, garages: 0, nightGarages: 0, owner: 0, cases: 0, heavy: 0, rare: 0,
  treesChopped: 0, woodCollected: 0, bowsCrafted: 0, bowsSold: 0,
});
const STAT_KEYS = Object.keys(emptyStats()) as (keyof Stats)[];
const KNOWN_ACH_IDS = new Set([
  'kg_100', 'kg_1000', 'kg_10000', 'sold_1000', 'sold_20000',
  'gar_1', 'gar_10', 'gar_50', 'night_5', 'owner_3',
  'crew_5', 'crew_20', 'bag_30', 'bag_60', 'lvl_10', 'lvl_25',
  'cases_10', 'heavy_5', 'rare_1', 'speed_max', 'daily_7',
  'forest_unlock', 'trees_10', 'trees_100', 'wood_250',
  'bow_1', 'bow_25', 'bow_sell_50', 'bow_benches_max', 'axe_carbon',
]);

interface State {
  money: number;
  capacity: number;
  detector: boolean;
  workers: number;
  workerDetectors: number;
  magnet: boolean;
  lastSeen: number;
  maxSeenTime: number;
  volume: number;
  musicVol: number;
  sfxVol: number;
  muted: boolean;
  haptics: boolean;
  vfx: boolean;
  snowCover: boolean;
  snowfall: boolean;
  antialias: boolean;
  ecoMode: boolean;
  mpMode: MpMode;
  bag: Stock;
  boxes: StorageStock[];
  level: number;
  xp: number;
  offline: number;
  attention: number;
  luck: number;
  moveSpeed: number;
  magnetSkill: number;
  stealth: number;
  mechanic: number;
  crew: Worker[];
  orders: { need: Partial<Stock>; reward: number }[];
  cases: number;
  heavy: number[];
  benches: Bench[];
  shelves: Shelf[];
  lockpicks: number;
  energyMs: number;
  garageCooldowns: number[];
  binCooldowns: number[];
  stats: Stats;
  ach: string[];
  achSynced: boolean;
  daily: DailyState;
  tutorialDone: boolean;
  playerId: string;
  playerName: string;
  bowUnlocked: boolean;
  wood: number;
  bows: number;
  axeLevel: number;
  bowBenches: BowBench[];
  coopBoxes: number;
  cars: CarState[];
  furniture: FurnItem[];
  flatLiving: boolean;
  cottage: number;
  cottageBuildMs: number;
  cottageRooms: number;
}

function defaultState(): State {
  return {
    money: 0, capacity: 10, detector: false, workers: 0, workerDetectors: 0, magnet: false,
    lastSeen: 0, maxSeenTime: 0, volume: 0.7, musicVol: 0.5, sfxVol: 0.8, muted: false, haptics: true, vfx: true, snowCover: false, snowfall: false, antialias: true, ecoMode: false, mpMode: 'trystero',
    level: 1, xp: 0, offline: 0, attention: 0, luck: 0, moveSpeed: 0, magnetSkill: 0, stealth: 0, mechanic: 0, crew: [], orders: [], cases: 0, heavy: [],
    benches: [], shelves: [], lockpicks: 0, energyMs: 0,
    garageCooldowns: GARAGES.map(() => 0),
    binCooldowns: PARK_BINS.map(() => 0),
    bag: emptyStock(),
    boxes: [emptyStorage(), emptyStorage(), emptyStorage()],
    stats: emptyStats(),
    ach: [],
    achSynced: false,
    daily: { last: '', streak: 0 },
    tutorialDone: false,
    playerId: '',
    playerName: '',
    bowUnlocked: false,
    wood: 0,
    bows: 0,
    axeLevel: 0,
    bowBenches: [{ remainingMs: 0, ready: false }],
    coopBoxes: 0,
    cars: [],
    furniture: [],
    flatLiving: false,
    cottage: 0,
    cottageBuildMs: 0,
    cottageRooms: 0,
  };
}

function safeParse(key: string): { data: unknown; error: boolean } {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { data: null, error: false };
    return { data: JSON.parse(raw), error: false };
  } catch {
    return { data: null, error: true };
  }
}

function safeSetItem(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function sanitizeStock(raw: unknown, flagIssue: () => void): Stock {
  const out = emptyStock();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    if (raw !== undefined) flagIssue();
    return out;
  }
  const obj = raw as Record<string, unknown>;
  KEYS.forEach(k => {
    const v = obj[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      out[k] = Math.floor(v);
    } else if (v !== undefined) {
      flagIssue();
    }
  });
  return out;
}

function sanitizeStorage(raw: unknown, flagIssue: () => void): StorageStock {
  const base = sanitizeStock(raw, flagIssue);
  const out: StorageStock = { ...base, cases: 0, lockpicks: 0, wood: 0, bows: 0 };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    (['cases', 'lockpicks', 'wood', 'bows'] as const).forEach(k => {
      const v = obj[k];
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        out[k] = Math.min(100000, Math.floor(v));
      } else if (v !== undefined) {
        flagIssue();
      }
    });
  }
  return out;
}

function sanitizeBenchJob(raw: unknown, flagIssue: () => void): BenchJob | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) { flagIssue(); return null; }
  const j = raw as Record<string, unknown>;
  const heavyOk = typeof j.heavy === 'number' && Number.isInteger(j.heavy) && j.heavy >= 0 && j.heavy < HEAVY.length;
  if (!heavyOk) { flagIssue(); return null; }
  if (typeof j.remainingMs === 'number' && Number.isFinite(j.remainingMs) && j.remainingMs >= 0) {
    return { heavy: j.heavy as number, remainingMs: Math.min(j.remainingMs, MAX_BENCH_MS) };
  }
  if (typeof j.endAt === 'number' && Number.isFinite(j.endAt)) {
    return { heavy: j.heavy as number, remainingMs: Math.max(0, Math.min(j.endAt - Date.now(), MAX_BENCH_MS)) };
  }
  flagIssue();
  return null;
}

function sanitizeCooldownArray(raw: unknown, len: number, maxMs: number, flagIssue: () => void): number[] {
  const out = Array.from({ length: len }, () => 0);
  if (raw === undefined) return out;
  if (!Array.isArray(raw)) { flagIssue(); return out; }
  for (let i = 0; i < len; i++) {
    const v = raw[i];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      out[i] = Math.min(v, maxMs);
    } else if (v !== undefined) {
      flagIssue();
    }
  }
  return out;
}

function loadAndSanitizeState(overrideRaw?: unknown): { state: State; repaired: boolean } {
  const base = defaultState();
  let repaired = false;
  const flag = () => { repaired = true; };
  let hasBoxesInSave = false;

  let raw: unknown = overrideRaw;
  if (overrideRaw === undefined && !isTgMiniApp) {
    const mainParsed = safeParse(SAVE);
    if (mainParsed.error) flag();
    raw = mainParsed.data;
  }

  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>;
    const num = (k: string, min: number, max: number, def: number, int = false) => {
      const v = o[k];
      if (v === undefined) return def;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
        flag();
        const fallback = typeof v === 'number' && Number.isFinite(v) ? (int ? Math.floor(v) : v) : def;
        return Phaser.Math.Clamp(fallback, min, max);
      }
      return int ? Math.floor(v) : v;
    };
    const bool = (k: string, def: boolean) => {
      const v = o[k];
      if (v === undefined) return def;
      if (typeof v !== 'boolean') { flag(); return def; }
      return v;
    };

    base.money = num('money', 0, 1e12, 0);
    base.capacity = num('capacity', 10, 100000, 10, true);
    base.detector = bool('detector', false);
    base.magnet = bool('magnet', false);
    base.workers = num('workers', 0, 1000, 0, true);
    base.workerDetectors = num('workerDetectors', 0, base.workers, 0, true);
    base.lastSeen = num('lastSeen', 0, 1e15, 0);
    base.maxSeenTime = num('maxSeenTime', 0, 1e15, base.lastSeen);
    if (base.maxSeenTime < base.lastSeen) base.maxSeenTime = base.lastSeen;
    base.volume = num('volume', 0, 1, 0.7);
    base.musicVol = num('musicVol', 0, 1, 0.5);
    base.sfxVol = num('sfxVol', 0, 1, 0.8);
    base.muted = bool('muted', false);
    base.haptics = bool('haptics', true);
    base.vfx = bool('vfx', true);
    base.snowCover = bool('snowCover', false);
    base.snowfall = bool('snowfall', false);
    base.antialias = bool('antialias', true);
    base.ecoMode = bool('ecoMode', false);
    base.mpMode = o.mpMode === 'supabase' ? 'supabase' : 'trystero';
    base.tutorialDone = bool('tutorialDone', true);
    base.playerId = typeof o.playerId === 'string' ? o.playerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) : '';
    base.playerName = typeof o.playerName === 'string' ? o.playerName.replace(/[\r\n\t<>]/g, '').trim().slice(0, 24) : '';
    base.bowUnlocked = bool('bowUnlocked', false);
    base.wood = num('wood', 0, 1e9, 0, true);
    base.bows = num('bows', 0, 1e9, 0, true);
    base.axeLevel = num('axeLevel', 0, AXES.length - 1, 0, true);
    if (Array.isArray(o.bowBenches) && o.bowBenches.length > 0) {
      base.bowBenches = o.bowBenches.slice(0, BOW_BENCH_PRICES.length).map(raw => {
        if (!raw || typeof raw !== 'object') return { remainingMs: 0, ready: false };
        const r = raw as Record<string, unknown>;
        const rem = typeof r.remainingMs === 'number' && Number.isFinite(r.remainingMs) ? Math.max(0, Math.min(BOW_CRAFT_MS, r.remainingMs)) : 0;
        const ready = Boolean(r.ready);
        return { remainingMs: ready ? 0 : rem, ready };
      });
    } else {
      base.bowBenches = [{ remainingMs: 0, ready: false }];
    }
    base.level = num('level', 1, 10000, 1, true);
    base.xp = num('xp', 0, 1e9, 0);
    while (base.xp >= 20 + (base.level - 1) * 10 && base.level < 10000) {
      base.xp -= 20 + (base.level - 1) * 10;
      base.level++;
    }
    base.offline = num('offline', 0, OFFLINE_SKILLS.length - 1, 0, true);
    base.attention = num('attention', 0, PILES.length - 1, 0, true);
    base.luck = num('luck', 0, RARE.length - 1, 0, true);
    base.moveSpeed = num('moveSpeed', 0, SPEED_SKILLS.length - 1, 0, true);
    base.magnetSkill = num('magnetSkill', 0, MAGNET_SKILLS.length - 1, 0, true);
    base.stealth = num('stealth', 0, STEALTH_SKILLS.length - 1, 0, true);
    base.mechanic = num('mechanic', 0, MECHANIC_SKILLS.length - 1, 0, true);
    base.achSynced = bool('achSynced', false);
    base.cases = num('cases', 0, 100000, 0, true);
    base.lockpicks = num('lockpicks', 0, 100000, 0, true);

    if (typeof o.energyMs === 'number' && Number.isFinite(o.energyMs) && o.energyMs >= 0) {
      base.energyMs = Math.min(o.energyMs, ENERGY_DURATION_MS * 10);
    } else if (typeof o.energyUntil === 'number' && Number.isFinite(o.energyUntil)) {
      base.energyMs = Math.max(0, Math.min(o.energyUntil - Date.now(), ENERGY_DURATION_MS * 10));
    } else if (o.energyMs !== undefined) {
      flag();
    }

    base.bag = sanitizeStock(o.bag, flag);
    if (Array.isArray(o.boxes)) {
      hasBoxesInSave = true;
      base.boxes = [0, 1, 2].map(i => sanitizeStorage((o.boxes as unknown[])[i], flag));
    } else if (o.boxes !== undefined) {
      flag();
    }

    if (Array.isArray(o.crew)) {
      base.crew = o.crew.slice(0, base.workers).map((w, idx) => {
        if (!w || typeof w !== 'object') { flag(); return { name: NAMES[idx % NAMES.length], speed: 1, total: 0, detector: idx < base.workerDetectors }; }
        const wr = w as Record<string, unknown>;
        const name = typeof wr.name === 'string' && wr.name.trim() ? wr.name.slice(0, 32) : (flag(), NAMES[idx % NAMES.length]);
        const speed = typeof wr.speed === 'number' && Number.isFinite(wr.speed) ? Phaser.Math.Clamp(wr.speed, 0.6, 1.4) : (flag(), 1);
        const total = typeof wr.total === 'number' && Number.isFinite(wr.total) && wr.total >= 0 ? wr.total : (flag(), 0);
        const detector = typeof wr.detector === 'boolean' ? wr.detector : idx < base.workerDetectors; // старые сохранения
        return { name, speed, total, detector };
      });
    } else if (o.crew !== undefined) {
      flag();
    }

    if (Array.isArray(o.orders)) {
      base.orders = o.orders.slice(0, 3).reduce<{ need: Partial<Stock>; reward: number }[]>((acc, item) => {
        if (!item || typeof item !== 'object') { flag(); return acc; }
        const it = item as Record<string, unknown>;
        if (!it.need || typeof it.need !== 'object' || typeof it.reward !== 'number' || !Number.isFinite(it.reward) || it.reward <= 0) {
          flag(); return acc;
        }
        const need: Partial<Stock> = {};
        let hasAny = false;
        KEYS.forEach(k => {
          const v = (it.need as Record<string, unknown>)[k];
          if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
            need[k] = Math.floor(v);
            hasAny = true;
          }
        });
        if (hasAny) acc.push({ need, reward: Math.round(it.reward) });
        else flag();
        return acc;
      }, []);
    } else if (o.orders !== undefined) {
      flag();
    }

    if (Array.isArray(o.heavy)) {
      const validHeavy: number[] = [];
      for (const h of o.heavy) {
        if (typeof h === 'number' && Number.isInteger(h) && h >= 0 && h < HEAVY.length) {
          if (validHeavy.length < MAX_HEAVY) validHeavy.push(h);
          else flag();
        } else {
          flag();
        }
      }
      base.heavy = validHeavy;
    } else if (o.heavy !== undefined) {
      flag();
    }

    if (Array.isArray(o.benches)) {
      for (const bm of o.benches.slice(0, 200)) {
        if (bm && typeof bm === 'object' && !Array.isArray(bm)) {
          const br = bm as Record<string, unknown>;
          if (typeof br.x === 'number' && Number.isFinite(br.x) && typeof br.y === 'number' && Number.isFinite(br.y)) {
            const sup = typeof br.supplies === 'number' && Number.isFinite(br.supplies)
              ? Phaser.Math.Clamp(Math.floor(br.supplies), 0, MAX_SUPPLIES)
              : (br.supplies !== undefined ? (flag(), 0) : 0);
            base.benches.push({
              x: Phaser.Math.Clamp(br.x, 0, 1),
              y: Phaser.Math.Clamp(br.y, 0, 1),
              supplies: sup,
              job: sanitizeBenchJob(br.job, flag),
            });
          } else {
            flag();
          }
        } else {
          flag();
        }
      }
    } else if (o.benches !== undefined) {
      flag();
    } else if (o.bench && typeof o.bench === 'object') {
      // миграция одиночного станка из старых сохранений
      const b = o.bench as Record<string, unknown>;
      if (typeof b.x === 'number' && Number.isFinite(b.x) && typeof b.y === 'number' && Number.isFinite(b.y)) {
        base.benches.push({
          x: Phaser.Math.Clamp(b.x, 0, 1),
          y: Phaser.Math.Clamp(b.y, 0, 1),
          supplies: num('benchSupplies', 0, MAX_SUPPLIES, 0, true),
          job: sanitizeBenchJob(o.benchJob, flag),
        });
      } else {
        flag();
      }
    } else if (o.bench !== null && o.bench !== undefined) {
      flag();
    }

    if (Array.isArray(o.shelves)) {
      for (const sh of o.shelves.slice(0, 200)) {
        if (sh && typeof sh === 'object' && !Array.isArray(sh)) {
          const sr = sh as Record<string, unknown>;
          if (typeof sr.x === 'number' && Number.isFinite(sr.x) && typeof sr.y === 'number' && Number.isFinite(sr.y)) {
            base.shelves.push({
              x: Phaser.Math.Clamp(sr.x, 0, 1),
              y: Phaser.Math.Clamp(sr.y, 0, 1),
              stock: sanitizeStorage(sr.stock, flag),
            });
          } else {
            flag();
          }
        } else {
          flag();
        }
      }
    } else if (o.shelves !== undefined) {
      flag();
    }

    base.garageCooldowns = sanitizeCooldownArray(o.garageCooldowns, GARAGES.length, GARAGE_COOLDOWN_MS, flag);
    base.binCooldowns = sanitizeCooldownArray(o.binCooldowns, PARK_BINS.length, BIN_COOLDOWN_MS, flag);

    if (o.stats && typeof o.stats === 'object' && !Array.isArray(o.stats)) {
      const st = o.stats as Record<string, unknown>;
      STAT_KEYS.forEach(k => {
        const v = st[k];
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
          base.stats[k] = Math.min(1e12, Math.floor(v));
        } else if (v !== undefined) {
          flag();
        }
      });
    } else if (o.stats !== undefined) {
      flag();
    }

    if (Array.isArray(o.ach)) {
      const seen = new Set<string>();
      for (const id of o.ach) {
        if (typeof id === 'string' && KNOWN_ACH_IDS.has(id)) {
          if (!seen.has(id)) { seen.add(id); base.ach.push(id); }
        } else {
          flag();
        }
      }
    } else if (o.ach !== undefined) {
      flag();
    }

    if (o.daily && typeof o.daily === 'object' && !Array.isArray(o.daily)) {
      const dl = o.daily as Record<string, unknown>;
      if (typeof dl.last === 'string' && (dl.last === '' || /^\d{4}-\d{2}-\d{2}$/.test(dl.last))) {
        base.daily.last = dl.last;
      } else if (dl.last !== undefined) {
        flag();
      }
      if (typeof dl.streak === 'number' && Number.isFinite(dl.streak) && dl.streak >= 0 && dl.streak <= 7) {
        base.daily.streak = Math.floor(dl.streak);
      } else if (dl.streak !== undefined) {
        flag();
      }
    } else if (o.daily !== undefined) {
      flag();
    }

    base.coopBoxes = num('coopBoxes', 0, COOP_BOXES.length, 0, true);
    base.flatLiving = bool('flatLiving', false);
    base.cottage = num('cottage', 0, 2, 0, true);
    base.cottageBuildMs = num('cottageBuildMs', 0, COTTAGE_A_MS, 0);
    base.cottageRooms = num('cottageRooms', 0, COTTAGE_ROOM_PRICES.length, 0, true);
    if (base.cottage !== 1) base.cottageBuildMs = 0;
    else if (base.cottageBuildMs <= 0) base.cottage = 2;
    if (base.cottage !== 2) base.cottageRooms = 0;
    if (Array.isArray(o.cars)) {
      const usedBoxes = new Set<number>();
      for (const rc of o.cars.slice(0, COOP_BOXES.length)) {
        if (!rc || typeof rc !== 'object' || Array.isArray(rc)) { flag(); continue; }
        const c = rc as Record<string, unknown>;
        const kind = c.kind as CarKind;
        const box = c.box;
        if (!CAR_KINDS.includes(kind) || typeof box !== 'number' || !Number.isInteger(box) || box < 0 || box >= base.coopBoxes || usedBoxes.has(box)) { flag(); continue; }
        usedBoxes.add(box);
        const dir: HeroDir = c.dir === 'up' || c.dir === 'left' || c.dir === 'right' ? c.dir : 'down';
        const okPos = typeof c.x === 'number' && Number.isFinite(c.x) && typeof c.y === 'number' && Number.isFinite(c.y);
        const trunk = sanitizeStock(c.trunk, flag);
        const cap = CAR_DEFS[kind].trunk;
        let tw = KEYS.reduce((a, k) => a + trunk[k], 0);
        for (const k of KEYS) { if (tw <= cap) break; const cut = Math.min(trunk[k], tw - cap); trunk[k] -= cut; tw -= cut; }
        base.cars.push({
          kind, box, trunk,
          out: okPos && c.out === true,
          x: okPos ? Phaser.Math.Clamp(c.x as number, 0, CITY_W) : COOP_BOXES[box].x,
          y: okPos ? Phaser.Math.Clamp(c.y as number, 0, CITY_AREA_H) : COOP_BOXES[box].y,
          dir,
        });
      }
    } else if (o.cars !== undefined) {
      flag();
    }
    if (Array.isArray(o.furniture)) {
      const maxCx = COTTAGE_INT.w + COTTAGE_ROOM_W * base.cottageRooms;
      for (const rf of o.furniture.slice(0, 300)) {
        if (!rf || typeof rf !== 'object' || Array.isArray(rf)) { flag(); continue; }
        const f = rf as Record<string, unknown>;
        const kind = f.kind as FurnKind;
        const home = f.home === 'cottage' ? 'cottage' : f.home === 'flat' ? 'flat' : null;
        if (!FURN_KINDS.includes(kind) || !home || typeof f.x !== 'number' || !Number.isFinite(f.x) || typeof f.y !== 'number' || !Number.isFinite(f.y)) { flag(); continue; }
        if (home === 'cottage' && base.cottage !== 2) { flag(); continue; }
        base.furniture.push(home === 'flat'
          ? { kind, home, x: Phaser.Math.Clamp(f.x, 0, 1), y: Phaser.Math.Clamp(f.y, 0, 1) }
          : { kind, home, x: Phaser.Math.Clamp(f.x, 0, maxCx), y: Phaser.Math.Clamp(f.y, 0, COTTAGE_INT.h) });
      }
    } else if (o.furniture !== undefined) {
      flag();
    }
  } else if (raw !== null) {
    flag();
  }

  // разовая миграция устаревшего BOX_KEY (только веб: в Telegram localStorage не используется)
  if (!hasBoxesInSave && !isTgMiniApp) {
    const boxesParsed = safeParse(BOX_KEY);
    if (boxesParsed.error) flag();
    if (Array.isArray(boxesParsed.data)) {
      base.boxes = [0, 1, 2].map(i => sanitizeStorage((boxesParsed.data as unknown[])[i], flag));
    } else if (boxesParsed.data !== null) {
      flag();
    }
  }

  return { state: base, repaired };
}

const SAVE = 'scrap-tycoon-save';
const BOX_KEY = 'scrap-tycoon-boxes';
const NAMES = ('Петя Вася Коля Саня Гена Толик Миша Жора Лёха Юра Стас Федя Андрей Борис Вадим Виталик Влад Гоша Даня Денис Дима Егор Женя Захар Иван Игорь Илья Кирилл Костя Макс Матвей Никита Олег Паша Рома Руслан Семён Серёга Слава Тимур Тоха Фил Эдик Яша Аркадий Богдан Валера Гриша Марат Ренат Артём Боря Ярик').split(' ');

const loaded = loadAndSanitizeState();
const state: State = loaded.state;
let saveWasRepaired = loaded.repaired;

const costs = {
  detector: () => 400,
  backpack: () => Math.round(40 * Math.pow(1.6, (state.capacity - 10) / 5)),
  worker: () => Math.round(60 * Math.pow(1.45, state.workers)),
  workerDet: () => 120,
  magnet: () => 5000,
};

function ensureCrew() {
  while (state.crew.length < state.workers) {
    // берём свободное имя, чтобы после увольнений не было двойников
    const used = new Set(state.crew.map(w => w.name));
    let name = '';
    for (let n = 1; !name; n++) name = NAMES.map(x => n === 1 ? x : `${x} ${n}`).find(x => !used.has(x)) ?? '';
    state.crew.push({ name, speed: Math.round(60 + Math.random() * 80) / 100, total: 0, detector: false });
  }
  // купленные, но ещё не выданные детекторы
  let spare = state.workerDetectors - state.crew.filter(w => w.detector).length;
  state.crew.forEach(w => { if (spare > 0 && !w.detector) { w.detector = true; spare--; } });
  state.workerDetectors = state.crew.filter(w => w.detector).length;
}
ensureCrew();
const rateOf = (i: number) => (state.crew[i].detector ? 3 : 0.8) * state.crew[i].speed;
const workerRate = () => state.crew.reduce((sum, _, i) => sum + rateOf(i), 0);

const offlineRate = () => OFFLINE_SKILLS[state.offline].rate;
const xpNeeded = () => 20 + (state.level - 1) * 10;

const PRIZES: { p: number; key: MetalKey | null; kg: number }[] = [
  { p: 0.3, key: null, kg: 0 }, { p: 0.3, key: 'iron', kg: 10 }, { p: 0.2, key: 'alu', kg: 8 },
  { p: 0.13, key: 'copper', kg: 10 }, { p: 0.06, key: 'copper', kg: 20 }, { p: 0.01, key: 'rare', kg: 8 },
];
const rollPrize = () => { let r = Math.random(); return PRIZES.find(z => (r -= z.p) <= 0) ?? PRIZES[0]; };
const KIOSK = { x: 900, y: 590 };

const BRANCHES: { key: 'offline' | 'attention' | 'luck' | 'moveSpeed' | 'magnetSkill' | 'stealth' | 'mechanic'; icon: UiIconName; title: string; nodes: string[] }[] = [
  { key: 'offline', icon: 'offline', title: 'Оффлайн', nodes: OFFLINE_SKILLS.map(k => `Доход ${Math.round(k.rate * 100)}%`) },
  { key: 'attention', icon: 'eye', title: 'Внимательность', nodes: PILES.map(n => `Лома на карте: ${n}`) },
  { key: 'luck', icon: 'clover', title: 'Удача', nodes: RARE.map(c => `Золото: ${+(c * 100).toFixed(1)}%`) },
  { key: 'moveSpeed', icon: 'bolt', title: 'Скорость', nodes: SPEED_SKILLS.map(m => `Скорость ${Math.round(m * 100)}%`) },
  { key: 'magnetSkill', icon: 'magnet', title: 'Магнетизм', nodes: MAGNET_SKILLS.map(r => (r === 0 ? 'База' : `Притяжение +${r}`)) },
  { key: 'stealth', icon: 'stealth', title: 'Скрытность', nodes: STEALTH_SKILLS.map(m => (m === 1 ? 'База' : `Риск −${Math.round((1 - m) * 100)}%`)) },
  { key: 'mechanic', icon: 'wrench', title: 'Механик', nodes: MECHANIC_SKILLS.map(m => (m === 1 ? 'База' : `Станок +${Math.round((m - 1) * 100)}%`)) },
];

interface Achievement {
  id: string;
  title: string;
  desc: string;
  goal: number;
  progress: () => number;
  reward?: number;
}
const ACHIEVEMENTS: Achievement[] = [
  { id: 'kg_100', title: 'Первая сотня', desc: 'Собрать 100 кг лома', goal: 100, progress: () => state.stats.kg },
  { id: 'kg_1000', title: 'Тонна металла', desc: 'Собрать 1 000 кг лома', goal: 1000, progress: () => state.stats.kg },
  { id: 'kg_10000', title: 'Железный магнат', desc: 'Собрать 10 000 кг лома', goal: 10000, progress: () => state.stats.kg },
  { id: 'sold_1000', title: 'Первая выручка', desc: 'Продать металла на $1 000', goal: 1000, progress: () => state.stats.sold },
  { id: 'sold_20000', title: 'Крупный сбыт', desc: 'Продать металла на $20 000', goal: 20000, progress: () => state.stats.sold },
  { id: 'gar_1', title: 'Первая отмычка', desc: 'Взломать 1 гараж', goal: 1, progress: () => state.stats.garages },
  { id: 'gar_10', title: 'Медвежатник', desc: 'Взломать 10 гаражей', goal: 10, progress: () => state.stats.garages },
  { id: 'gar_50', title: 'Мастер замков', desc: 'Взломать 50 гаражей', goal: 50, progress: () => state.stats.garages },
  { id: 'night_5', title: 'Ночной вор', desc: 'Взломать 5 гаражей ночью', goal: 5, progress: () => state.stats.nightGarages },
  { id: 'owner_3', title: 'Не повезло', desc: 'Попасться владельцу гаража 3 раза', goal: 3, progress: () => state.stats.owner },
  { id: 'crew_5', title: 'Небольшая бригада', desc: 'Нанять 5 сотрудников', goal: 5, progress: () => state.workers },
  { id: 'crew_20', title: 'Своя артель', desc: 'Нанять 20 сотрудников', goal: 20, progress: () => state.workers },
  { id: 'bag_30', title: 'Вместительный рюкзак', desc: 'Увеличить рюкзак до 30 кг', goal: 30, progress: () => state.capacity },
  { id: 'bag_60', title: 'Бездонный баул', desc: 'Увеличить рюкзак до 60 кг', goal: 60, progress: () => state.capacity },
  { id: 'lvl_10', title: 'Опытный сборщик', desc: 'Достичь 10 уровня', goal: 10, progress: () => state.level },
  { id: 'lvl_25', title: 'Ветеран свалки', desc: 'Достичь 25 уровня', goal: 25, progress: () => state.level },
  { id: 'cases_10', title: 'Любитель сюрпризов', desc: 'Открыть 10 боксов', goal: 10, progress: () => state.stats.cases },
  { id: 'heavy_5', title: 'Тяжёлый труд', desc: 'Разобрать 5 тяжёлых предметов', goal: 5, progress: () => state.stats.heavy },
  { id: 'rare_1', title: 'Золотая жила', desc: 'Найти первое золото', goal: 1, progress: () => state.stats.rare },
  { id: 'speed_max', title: 'Быстрее ветра', desc: 'Прокачать ветку «Скорость» на максимум', goal: SPEED_SKILLS.length - 1, progress: () => state.moveSpeed },
  { id: 'daily_7', title: 'Неделя без прогулов', desc: 'Собрать серию из 7 ежедневных наград', goal: 7, progress: () => state.daily.streak },
  { id: 'forest_unlock', title: 'Билет в лес', desc: 'Открыть второе производство — Лес и луки', goal: 1, progress: () => (state.bowUnlocked ? 1 : 0) },
  { id: 'trees_10', title: 'Лесоруб', desc: 'Срубить 10 деревьев в лесу', goal: 10, progress: () => state.stats.treesChopped },
  { id: 'trees_100', title: 'Повелитель тайги', desc: 'Срубить 100 деревьев в лесу', goal: 100, progress: () => state.stats.treesChopped },
  { id: 'wood_250', title: 'Заготовитель', desc: 'Добыть 250 ед. древесины', goal: 250, progress: () => state.stats.woodCollected },
  { id: 'bow_1', title: 'Первый лук', desc: 'Изготовить первый лук на лесном станке', goal: 1, progress: () => state.stats.bowsCrafted },
  { id: 'bow_25', title: 'Мастер-лучник', desc: 'Изготовить 25 луков на станках', goal: 25, progress: () => state.stats.bowsCrafted },
  { id: 'bow_sell_50', title: 'Оптовый поставщик', desc: 'Продать 50 луков в Лесной лавке', goal: 50, progress: () => state.stats.bowsSold },
  { id: 'bow_benches_max', title: 'Лесная мануфактура', desc: 'Установить все 6 станков для луков', goal: BOW_BENCH_PRICES.length, progress: () => state.bowBenches.length },
  { id: 'axe_carbon', title: 'Карбоновое лезвие', desc: 'Прокачать топор до Карбонового', goal: AXES.length - 1, progress: () => state.axeLevel },
];

function localDateStr(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const skillPoints = () =>
  Math.max(0, state.level - 1 - BRANCHES.reduce((sum, b) => sum + COSTS.slice(0, state[b.key] + 1).reduce((a, c) => a + c, 0), 0));
const OFFLINE_CAP_SEC = 12 * 3600;
const DEPOT = { x: 800, y: 675 };
const cssHex = (c: number) => '#' + c.toString(16).padStart(6, '0');

const haptics = {
  impact(style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft' = 'light') {
    if (!state.haptics) return;
    try { tg?.HapticFeedback?.impactOccurred?.(style); } catch { /* ignore */ }
  },
  notify(type: 'error' | 'success' | 'warning') {
    if (!state.haptics) return;
    try { tg?.HapticFeedback?.notificationOccurred?.(type); } catch { /* ignore */ }
  },
  select() {
    if (!state.haptics) return;
    try { tg?.HapticFeedback?.selectionChanged?.(); } catch { /* ignore */ }
  },
};

type AudioMood = 'menu' | 'day' | 'night' | 'flat' | 'paused';

const audio = {
  ctx: null as AudioContext | null,
  masterGain: null as GainNode | null,
  musicGain: null as GainNode | null,
  sfxGain: null as GainNode | null,
  musicFilter: null as BiquadFilterNode | null,
  noiseBuf: null as AudioBuffer | null,
  rainGain: null as GainNode | null,
  nightGain: null as GainNode | null,
  benchGain: null as GainNode | null,
  mood: 'menu' as AudioMood,
  ambient: { rain: false, night: false, bench: false },
  seqTimer: null as number | null,
  seqStep: 0,
  visBound: false,
  unlockBound: false,
  lastStepAt: 0,
  lastMagnetAt: 0,
  lastSparkAt: 0,
  lastTickAt: 0,
  lastPickupAt: 0,
  lastDetectorAt: 0,

  bindUnlock() {
    if (this.unlockBound) return;
    this.unlockBound = true;
    const unlock = () => {
      this.init();
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
  },

  init() {
    if (!this.ctx) {
      const c = new AudioContext();
      this.ctx = c;
      this.masterGain = c.createGain();
      this.musicGain = c.createGain();
      this.sfxGain = c.createGain();
      this.musicFilter = c.createBiquadFilter();
      this.musicFilter.type = 'lowpass';
      this.musicFilter.frequency.value = 2400;
      this.musicFilter.Q.value = 0.7;

      this.musicFilter.connect(this.musicGain);
      this.musicGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(c.destination);

      // Кэшированный 2-секундный буфер мягкого (розового) шума для SFX и эмбиента
      const len = c.sampleRate * 2;
      const buf = c.createBuffer(1, len, c.sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + w * 0.18) * 1.4));
      }
      this.noiseBuf = buf;

      // Слои эмбиента (дождь, ночь, станки)
      const makeNoiseLoop = (type: BiquadFilterType, freq: number, q: number) => {
        const src = c.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const flt = c.createBiquadFilter();
        flt.type = type;
        flt.frequency.value = freq;
        flt.Q.value = q;
        const g = c.createGain();
        g.gain.value = 0;
        src.connect(flt).connect(g).connect(this.sfxGain!);
        src.start();
        return g;
      };
      this.rainGain = makeNoiseLoop('bandpass', 1150, 0.75);
      this.nightGain = makeNoiseLoop('lowpass', 220, 0.7);

      const bOsc = c.createOscillator();
      bOsc.type = 'sawtooth';
      bOsc.frequency.value = 64;
      const bFlt = c.createBiquadFilter();
      bFlt.type = 'lowpass';
      bFlt.frequency.value = 165;
      this.benchGain = c.createGain();
      this.benchGain.gain.value = 0;
      bOsc.connect(bFlt).connect(this.benchGain).connect(this.sfxGain);
      bOsc.start();

      if (!this.visBound) {
        this.visBound = true;
        document.addEventListener('visibilitychange', () => {
          if (!this.ctx) return;
          if (document.hidden) void this.ctx.suspend();
          else if (!state.muted) void this.ctx.resume();
        });
      }
      this.startSequencer();
    }
    if (this.ctx.state === 'suspended' && !document.hidden) void this.ctx.resume();
    this.syncVolumes();
    this.applyMoodFilter();
    this.applyAmbientGains();
  },

  syncVolumes() {
    const c = this.ctx;
    if (!c || !this.masterGain || !this.musicGain || !this.sfxGain) return;
    const t = c.currentTime;
    const master = state.muted ? 0 : state.volume;
    const pauseDim = this.mood === 'paused' ? 0.52 : 1;
    this.masterGain.gain.setTargetAtTime(master, t, 0.04);
    this.musicGain.gain.setTargetAtTime(state.musicVol * 0.42 * pauseDim, t, 0.08);
    this.sfxGain.gain.setTargetAtTime(state.sfxVol, t, 0.04);
  },

  applyMoodFilter() {
    const c = this.ctx;
    if (!c || !this.musicFilter) return;
    const freqMap: Record<AudioMood, number> = {
      menu: 2300,
      day: 3600,
      night: 1750,
      flat: 650,
      paused: 450,
    };
    this.musicFilter.frequency.setTargetAtTime(freqMap[this.mood], c.currentTime, 0.25);
  },

  applyAmbientGains() {
    const c = this.ctx;
    if (!c || !this.rainGain || !this.nightGain || !this.benchGain) return;
    const t = c.currentTime;
    this.rainGain.gain.setTargetAtTime(this.ambient.rain ? 0.14 : 0, t, 0.35);
    this.nightGain.gain.setTargetAtTime(this.ambient.night ? 0.055 : 0, t, 0.45);
    this.benchGain.gain.setTargetAtTime(this.ambient.bench ? 0.045 : 0, t, 0.25);
  },

  setMood(mood: AudioMood) {
    if (this.mood === mood) return;
    this.mood = mood;
    this.applyMoodFilter();
    this.syncVolumes();
  },

  setAmbient(opts: { rain: boolean; night: boolean; bench: boolean }) {
    if (
      this.ambient.rain === opts.rain &&
      this.ambient.night === opts.night &&
      this.ambient.bench === opts.bench
    ) return;
    this.ambient = { ...opts };
    this.applyAmbientGains();
  },

  musicTone(freq: number, dur: number, type: OscillatorType, vol: number, delay = 0) {
    const c = this.ctx;
    if (!c || !this.musicFilter || c.state !== 'running') return;
    const t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g).connect(this.musicFilter);
    o.start(t);
    o.stop(t + dur + 0.02);
  },

  startSequencer() {
    if (this.seqTimer !== null) return;
    // 16-шаговый спокойный индустриальный lo-fi / чиптюн (~92 BPM, 162 мс/шаг)
    const chordsDay = [
      [261.63, 329.63, 392.0, 493.88], // Cmaj7
      [220.0, 261.63, 329.63, 392.0],  // Am7
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [196.0, 246.94, 293.66, 329.63], // G6
    ];
    const chordsNight = [
      [146.83, 220.0, 261.63, 329.63], // Dm9
      [116.54, 174.61, 220.0, 293.66], // Bbmaj7
      [196.0, 233.08, 293.66, 349.23], // Gm7
      [164.81, 220.0, 246.94, 329.63], // A7sus4
    ];
    const chordsMenu = [
      [220.0, 261.63, 329.63, 493.88], // Am9
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [146.83, 220.0, 261.63, 349.23], // Dm7
      [164.81, 246.94, 293.66, 392.0], // Em7
    ];
    const leadDay = [523.25, 0, 659.25, 587.33, 0, 523.25, 0, 392.0, 440.0, 0, 523.25, 0, 587.33, 0, 493.88, 0];
    const leadNight = [329.63, 0, 0, 293.66, 0, 261.63, 0, 0, 349.23, 0, 0, 329.63, 0, 220.0, 0, 0];
    const leadMenu = [440.0, 0, 523.25, 0, 659.25, 0, 587.33, 0, 523.25, 0, 493.88, 0, 440.0, 0, 392.0, 0];

    this.seqTimer = window.setInterval(() => {
      const c = this.ctx;
      if (!c || c.state !== 'running' || state.muted || state.volume <= 0) return;

      const step = this.seqStep++;
      const bar = Math.floor(step / 16) % 4;
      const beat = step % 16;

      // Редкие тихие ночные сверчки в эмбиенте
      if (this.ambient.night && state.sfxVol > 0 && beat === 11 && Math.random() < 0.35) {
        this.tone(4150, 0, 0.04, 'sine', 0.025);
        this.tone(4250, 0.06, 0.04, 'sine', 0.02);
      }

      if (state.musicVol <= 0) return;

      const chords = this.mood === 'menu' ? chordsMenu : this.mood === 'night' ? chordsNight : chordsDay;
      const lead = this.mood === 'menu' ? leadMenu : this.mood === 'night' ? leadNight : leadDay;
      const ch = chords[bar];

      // Тёплый аккорд на первую долю такта
      if (beat === 0) {
        ch.forEach((f, idx) => this.musicTone(f, 1.9, 'sine', 0.065, idx * 0.02));
      }
      // Мягкий бас на 0, 6, 8, 14
      if (beat === 0 || beat === 6 || beat === 8 || beat === 14) {
        const bassFreq = ch[0] * (beat === 6 ? 0.75 : 0.5);
        this.musicTone(bassFreq, 0.36, 'triangle', 0.11);
      }
      // Спокойная ведущая нота (чиптюн-плак через lowpass)
      const note = lead[beat];
      if (note > 0 && (bar % 2 === 0 || beat % 4 === 0)) {
        this.musicTone(note, 0.24, 'triangle', this.mood === 'night' ? 0.045 : 0.06);
      }
      // Ненавязчивый перкуссионный грув (мягкий кик и щётка)
      if (beat === 0 || beat === 10) {
        const t = c.currentTime;
        const o = c.createOscillator(), g = c.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(105, t);
        o.frequency.exponentialRampToValueAtTime(38, t + 0.09);
        g.gain.setValueAtTime(0.11, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
        o.connect(g).connect(this.musicFilter!);
        o.start(t); o.stop(t + 0.12);
      } else if ((beat === 4 || beat === 12) && this.noiseBuf && this.mood !== 'night') {
        const t = c.currentTime;
        const src = c.createBufferSource();
        src.buffer = this.noiseBuf;
        const flt = c.createBiquadFilter();
        flt.type = 'highpass';
        flt.frequency.value = 3200;
        const g = c.createGain();
        g.gain.setValueAtTime(0.032, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
        src.connect(flt).connect(g).connect(this.musicFilter!);
        src.start(t, Math.random() * 1.5, 0.06);
      }
    }, 162);
  },

  tone(freq: number, start: number, dur: number, type: OscillatorType, vol = 0.15, slideTo?: number) {
    const c = this.ctx;
    if (!c || !this.sfxGain || state.muted || state.volume <= 0 || state.sfxVol <= 0) return;
    const t = c.currentTime + start;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.sfxGain);
    o.start(t); o.stop(t + dur + 0.01);
  },

  noise(dur: number, freq: number, vol = 0.08, type: BiquadFilterType = 'bandpass', start = 0) {
    const c = this.ctx;
    if (!c || !this.sfxGain || !this.noiseBuf || state.muted || state.volume <= 0 || state.sfxVol <= 0) return;
    const t = c.currentTime + start;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const flt = c.createBiquadFilter();
    flt.type = type;
    flt.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(flt).connect(g).connect(this.sfxGain);
    src.start(t, Math.random() * 1.4, dur + 0.02);
  },

  pickup(m: MetalKey) {
    const now = performance.now();
    if (m !== 'rare' && now - this.lastPickupAt < 45) return;
    this.lastPickupAt = now;
    const jitter = 0.96 + Math.random() * 0.08;
    const base = ({ iron: 520, alu: 760, copper: 640, rare: 1100 }[m]) * jitter;
    this.tone(base, 0, 0.12, 'triangle', 0.18, base * 0.6);
    this.tone(base * 2.76, 0, 0.08, 'square', 0.06);
    if (m === 'rare') [1320, 1760, 2349].forEach((f, i) => this.tone(f, 0.06 + i * 0.07, 0.18, 'sine', 0.12));
  },
  pickupHeavy() {
    this.tone(150, 0, 0.16, 'triangle', 0.22, 65);
    this.noise(0.09, 360, 0.12, 'lowpass');
  },
  sell(big = false) {
    [988, 1319].forEach((f, i) => this.tone(f, i * 0.09, 0.28, 'square', 0.075));
    if (big) [1568, 1976].forEach((f, i) => this.tone(f, 0.18 + i * 0.08, 0.26, 'triangle', 0.11));
  },
  step(surface: 'road' | 'snow' | 'rain' | 'flat') {
    const now = performance.now();
    if (now - this.lastStepAt < 185) return;
    this.lastStepAt = now;
    if (surface === 'snow') this.noise(0.055, 1900, 0.045, 'bandpass');
    else if (surface === 'rain') this.noise(0.05, 2400, 0.05, 'bandpass');
    else if (surface === 'flat') this.tone(140 + Math.random() * 25, 0, 0.04, 'sine', 0.035, 85);
    else this.noise(0.038, 900 + Math.random() * 200, 0.038, 'lowpass');
  },
  buy() {
    this.tone(660, 0, 0.08, 'triangle', 0.12);
    this.tone(990, 0.07, 0.14, 'triangle', 0.13);
  },
  error() {
    this.tone(210, 0, 0.12, 'sawtooth', 0.09, 150);
    this.tone(160, 0.1, 0.14, 'sawtooth', 0.08, 120);
  },
  click() {
    this.tone(820, 0, 0.03, 'sine', 0.05, 620);
  },
  lockTick() {
    const now = performance.now();
    if (now - this.lastTickAt < 45) return;
    this.lastTickAt = now;
    this.tone(1200, 0, 0.025, 'square', 0.04);
  },
  lockHit() {
    this.tone(740, 0, 0.08, 'triangle', 0.14);
    this.tone(1110, 0.05, 0.11, 'sine', 0.12);
  },
  lockMiss() {
    this.tone(220, 0, 0.18, 'square', 0.12, 130);
    this.noise(0.1, 700, 0.09, 'bandpass');
  },
  lockOpen() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, i * 0.065, 0.22, 'triangle', 0.12));
  },
  ownerCaught() {
    this.tone(160, 0, 0.35, 'sawtooth', 0.16, 85);
    this.tone(120, 0.14, 0.3, 'square', 0.11, 70);
  },
  caseTick() {
    const now = performance.now();
    if (now - this.lastTickAt < 38) return;
    this.lastTickAt = now;
    this.tone(920 + Math.random() * 140, 0, 0.024, 'triangle', 0.06);
  },
  caseWin(rare = false) {
    const notes = rare ? [523, 659, 784, 1047, 1319] : [659, 880, 1047];
    notes.forEach((f, i) => this.tone(f, i * 0.075, 0.26, 'triangle', 0.13));
  },
  benchStart() {
    this.tone(180, 0, 0.16, 'sawtooth', 0.09, 320);
    this.noise(0.12, 1600, 0.07, 'bandpass', 0.05);
  },
  benchSpark() {
    const now = performance.now();
    if (now - this.lastSparkAt < 260) return;
    this.lastSparkAt = now;
    this.noise(0.045, 3400 + Math.random() * 800, 0.032, 'highpass');
  },
  benchDone() {
    [587, 880, 1175].forEach((f, i) => this.tone(f, i * 0.08, 0.22, 'sine', 0.11));
  },
  levelUp() {
    [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, i * 0.08, 0.3, 'triangle', 0.14));
  },
  achievement() {
    [784, 988, 1175, 1568].forEach((f, i) => this.tone(f, i * 0.07, 0.24, 'sine', 0.11));
  },
  energy() {
    this.tone(360, 0, 0.18, 'sine', 0.12, 880);
    this.noise(0.12, 2600, 0.06, 'highpass', 0.04);
  },
  detectorPing() {
    const now = performance.now();
    if (now - this.lastDetectorAt < 220) return;
    this.lastDetectorAt = now;
    this.tone(1480, 0, 0.07, 'sine', 0.065);
    this.tone(1960, 0.06, 0.08, 'sine', 0.055);
  },
  magnetPull() {
    const now = performance.now();
    if (now - this.lastMagnetAt < 160) return;
    this.lastMagnetAt = now;
    this.tone(280, 0, 0.09, 'sine', 0.05, 520);
  },
  chop(felled = false) {
    this.tone(185 + Math.random() * 35, 0, 0.075, 'triangle', 0.16, 80);
    this.noise(0.06, 950, 0.11, 'bandpass');
    if (felled) {
      this.tone(130, 0.05, 0.22, 'sawtooth', 0.12, 55);
      this.noise(0.18, 650, 0.13, 'lowpass', 0.06);
    }
  },
  busHorn() {
    this.tone(310, 0, 0.18, 'sawtooth', 0.08);
    this.tone(392, 0.02, 0.22, 'triangle', 0.09);
  },
};

interface Pile extends Phaser.GameObjects.Image {
  los?: boolean;
  losFrame?: number;
  metal: MetalKey;
  weight: number;
  hidden: boolean;
  heavy?: number;
}


function makePixelBuilding(
  scene: Phaser.Scene,
  key: string,
  w: number,
  h: number,
  draw: (px: (x: number, y: number, rw: number, rh: number, col: string) => void) => void,
  scale = 2
) {
  if (scene.textures.exists(key)) return;
  const canvas = document.createElement('canvas');
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  const px = (x: number, y: number, rw: number, rh: number, col: string) => {
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(x) * scale, Math.round(y) * scale, Math.round(rw) * scale, Math.round(rh) * scale);
  };
  draw(px);
  scene.textures.addCanvas(key, canvas)?.setFilter(Phaser.Textures.FilterMode.NEAREST);
}

function renderBuildingSprites(scene: Phaser.Scene) {
  const O = '#18202c';

  // 1. ПРИЁМ МЕТАЛЛА (80x50 арт-пикселей = 160x100 в мире) — по референсу скриншота
  makePixelBuilding(scene, 'depot', 80, 50, px => {
    // Внешний контур
    px(0, 0, 80, 50, O);
    // Крыша с парапетом (y: 1..11)
    px(1, 1, 78, 10, '#49586a');
    px(2, 2, 76, 1, '#8ca0b5');
    px(2, 3, 76, 7, '#647589');
    px(2, 3, 76, 1, '#4b5b6e');
    // Кондиционер и вентиляция на крыше
    px(7, 3, 10, 6, O); px(8, 4, 8, 2, '#b0becb'); px(8, 6, 8, 2, '#738598'); px(9, 4, 3, 3, '#25313e');
    px(24, 4, 8, 5, O); px(25, 5, 6, 3, '#58697c'); px(26, 6, 4, 1, '#263240');
    px(61, 3, 11, 6, O); px(62, 4, 9, 2, '#aebbc8'); px(62, 6, 9, 2, '#6f8194'); px(63, 4, 4, 3, '#25313e');
    // Карниз
    px(1, 11, 78, 1, '#8ea1b5');
    px(0, 12, 80, 1, O);

    // Фасад (y: 13..48) — тёмный профлист с вертикальными рёбрами
    px(1, 13, 78, 36, '#3e4c5e');
    px(1, 13, 78, 2, '#283340');
    for (let x = 4; x < 78; x += 4) {
      px(x, 14, 1, 34, '#313d4d');
      px(x + 1, 14, 1, 34, '#4c5c70');
    }
    // Каменный цоколь
    px(1, 46, 78, 3, '#283340');

    // Левая часть: крупный зелёный знак переработки (как на референсе)
    const rx = 14, ry = 18;
    // Тёмная подложка под знак
    px(rx + 2, ry - 1, 8, 1, O); px(rx + 1, ry, 10, 3, O);
    px(rx - 1, ry + 3, 14, 7, O); px(rx, ry + 10, 12, 2, O);
    // Верхняя стрелка
    px(rx + 3, ry, 6, 2, '#4cd964'); px(rx + 5, ry - 1, 3, 1, '#7cf08f'); px(rx + 8, ry + 1, 2, 2, '#2e9e44');
    // Левая стрелка
    px(rx, ry + 4, 3, 5, '#4cd964'); px(rx + 1, ry + 3, 2, 2, '#7cf08f'); px(rx, ry + 8, 4, 2, '#2e9e44');
    // Правая стрелка
    px(rx + 9, ry + 4, 3, 5, '#4cd964'); px(rx + 8, ry + 8, 4, 2, '#2e9e44'); px(rx + 6, ry + 9, 3, 2, '#4cd964');
    // Центральный треугольный просвет
    px(rx + 4, ry + 4, 4, 4, '#3e4c5e');

    // Контейнер с металлоломом слева внизу (как на референсе)
    px(4, 34, 24, 15, O);
    // Куча металлолома сверху контейнера
    px(6, 33, 20, 4, O);
    px(7, 34, 5, 3, '#9aa8b8'); px(8, 34, 3, 1, '#dce4ec');
    px(12, 33, 6, 4, '#7d8d9e'); px(13, 34, 3, 2, '#cfd8e3');
    px(18, 34, 6, 3, '#c87f3a'); px(19, 34, 2, 1, '#f0b86e');
    // Металлический корпус контейнера
    px(5, 37, 22, 11, '#5d6d80');
    px(5, 37, 22, 2, '#8798ab');
    px(6, 40, 20, 6, '#485666');
    px(9, 40, 2, 6, '#34404e'); px(15, 40, 2, 6, '#34404e'); px(21, 40, 2, 6, '#34404e');
    px(5, 47, 22, 1, '#2b3642');

    // Небольшой ящик/весы между контейнером и воротами
    px(30, 41, 7, 8, O);
    px(31, 42, 5, 6, '#6d7e91');
    px(32, 43, 3, 2, '#9eb0c4');
    px(32, 46, 3, 1, '#394654');

    // Правая часть: тёмная вывеска «ПРИЁМ МЕТАЛЛА»
    px(41, 14, 36, 11, O);
    px(42, 15, 34, 9, '#232d3a');
    px(42, 15, 34, 1, '#4c5d72');

    // Зелёный козырёк над воротами (как на референсе)
    px(40, 25, 38, 6, O);
    px(41, 26, 36, 3, '#43a047');
    for (let x = 42; x < 76; x += 6) px(x, 26, 3, 3, '#66bb6a');
    px(41, 29, 36, 1, '#1e6b29');

    // Открытые ворота с тёплым золотым светом изнутри
    px(44, 31, 30, 18, O);
    // Поднятые рольставни сверху
    px(45, 32, 28, 4, '#7a8b9e');
    px(45, 33, 28, 1, '#526173');
    px(45, 35, 28, 1, '#526173');
    // Тёплый интерьер
    px(45, 36, 28, 12, '#c97828');
    px(47, 36, 24, 10, '#f2a93b');
    px(50, 36, 18, 7, '#ffdf73');
    px(54, 36, 10, 3, '#fff5bd');
    // Ящики и силуэты внутри по краям
    px(45, 42, 5, 6, '#5c3c24'); px(46, 43, 3, 4, '#8c5d36');
    px(68, 41, 5, 7, '#4f5d6b'); px(69, 42, 3, 5, '#768799');
    // Порог и отсвет
    px(45, 48, 28, 1, '#e8c468');
  });

  // 2. ЛАРЁК (35x25 арт-пикселей = 70x50 в мире)
  makePixelBuilding(scene, 'kiosk', 35, 25, px => {
    px(0, 0, 35, 25, O);
    // Крыша + парапет + вент-короб
    px(1, 1, 33, 5, '#526275');
    px(2, 2, 31, 3, '#728397');
    px(2, 2, 31, 1, '#98aac0');
    px(25, 2, 6, 3, O); px(26, 3, 4, 1, '#aebbc9');
    // Полосатый красно-кремовый козырёк
    px(0, 6, 35, 6, O);
    for (let x = 1; x < 34; x += 6) {
      px(x, 7, 3, 4, '#c62828');
      px(x + 3, 7, Math.min(3, 34 - (x + 3)), 4, '#eceff1');
    }
    px(1, 10, 33, 1, 'rgba(24,32,44,0.35)');
    // Фасад
    px(1, 12, 33, 12, '#475668');
    px(1, 12, 33, 1, '#293442');
    // Тёплое светящееся окно витрины
    px(4, 13, 27, 7, O);
    px(5, 14, 25, 5, '#f2a738');
    px(5, 14, 25, 3, '#ffdf73');
    px(6, 14, 6, 1, '#fff6c4');
    // Товары на прилавке внутри
    px(7, 17, 4, 2, '#d84315'); px(13, 16, 4, 3, '#607d8b'); px(19, 17, 5, 2, '#ef6c00'); px(26, 16, 3, 3, '#fdd835');
    // Подоконник / прилавок
    px(3, 20, 29, 2, '#8fa1b5');
    px(3, 21, 29, 1, '#58697c');
    // Нижние панели
    px(2, 22, 31, 2, '#354252');
    for (let x = 6; x < 32; x += 6) px(x, 22, 1, 2, '#242e3b');
  });

  // 3. ПАРКОВЫЙ КИОСК ЭНЕРГЕТИКОВ (38x24 арт-пикселей = 76x48 в мире)
  makePixelBuilding(scene, 'parkKiosk', 38, 24, px => {
    px(0, 0, 38, 24, O);
    // Крыша
    px(1, 1, 36, 5, '#3e5947');
    px(2, 2, 34, 3, '#587863');
    px(2, 2, 34, 1, '#85ab92');
    px(5, 2, 6, 3, O); px(6, 3, 4, 1, '#aebbc9');
    // Зелёно-жёлтый полосатый козырёк
    px(0, 6, 38, 6, O);
    for (let x = 1; x < 37; x += 6) {
      px(x, 7, 3, 4, '#2e7d32');
      px(x + 3, 7, Math.min(3, 37 - (x + 3)), 4, '#fdd835');
    }
    px(1, 10, 36, 1, 'rgba(24,32,44,0.35)');
    // Фасад (тёмный графит + дерево)
    px(1, 12, 36, 11, '#3e4e5c');
    px(1, 12, 36, 1, '#26313d');
    // Тёплое светящееся окно с банками энергетиков
    px(4, 13, 30, 7, O);
    px(5, 14, 28, 5, '#f0a63a');
    px(5, 14, 28, 3, '#ffdf73');
    px(7, 16, 3, 3, '#29b6f6'); px(11, 16, 3, 3, '#aeea00'); px(15, 16, 3, 3, '#29b6f6');
    px(23, 16, 4, 3, '#ff7043'); px(28, 16, 3, 3, '#aeea00');
    // Прилавок
    px(3, 20, 32, 2, '#9eb0c4');
    px(3, 21, 32, 1, '#5c6d80');
    px(2, 22, 34, 1, '#2c3845');
  });

  // 4. ГАРАЖ ЗАКРЫТЫЙ И ОТКРЫТЫЙ (44x28 арт-пикселей = 88x56 в мире)
  const drawGarageShell = (px: (x: number, y: number, rw: number, rh: number, col: string) => void) => {
    px(0, 0, 44, 28, O);
    // Бетонная крыша с парапетом
    px(1, 1, 42, 7, '#4c5a6b');
    px(2, 2, 40, 1, '#8b9db2');
    px(2, 3, 40, 4, '#67778a');
    px(2, 3, 40, 1, '#526173');
    // Мелкие детали на крыше
    px(6, 4, 6, 2, '#536275'); px(31, 4, 7, 2, '#536275');
    // Карниз
    px(0, 8, 44, 1, O);
    // Кирпичные/бетонные боковые колонны фасада
    px(1, 9, 42, 18, '#536070');
    px(1, 9, 42, 1, '#2a3542');
    for (let y = 11; y < 26; y += 4) {
      px(2, y, 4, 1, '#3d4957');
      px(38, y, 4, 1, '#3d4957');
    }
    px(1, 26, 42, 1, '#2a3542');
  };

  makePixelBuilding(scene, 'garageClosed', 44, 28, px => {
    drawGarageShell(px);
    // Металлические ребристые ворота
    px(6, 9, 32, 18, O);
    px(7, 10, 30, 16, '#6e7f91');
    for (let y = 12; y < 26; y += 3) {
      px(7, y, 30, 1, '#4c5b6d');
      px(7, y + 1, 30, 1, '#899bb0');
    }
    // Центральный шов створок и золотой навесной замок
    px(21, 10, 2, 16, '#364352');
    px(19, 19, 6, 5, O);
    px(20, 20, 4, 3, '#fdd835');
    px(21, 20, 2, 1, '#fff59d');
    px(20, 18, 4, 2, '#9eb0c4');
  });

  makePixelBuilding(scene, 'garageOpen', 44, 28, px => {
    drawGarageShell(px);
    // Открытый тёмный проём гаража
    px(6, 9, 32, 18, O);
    px(7, 10, 30, 16, '#1c2430');
    // Поднятая шторка ворот сверху
    px(7, 10, 30, 3, '#6e7f91');
    px(7, 11, 30, 1, '#495768');
    // Тёплый отсвет лампочки под потолком
    px(20, 13, 4, 2, '#ffdf73');
    px(17, 15, 10, 4, 'rgba(255, 223, 115, 0.16)');
    // Силуэты стеллажа и кучи лома внутри
    px(9, 17, 9, 8, '#394657');
    px(10, 19, 7, 1, '#607388'); px(10, 22, 7, 1, '#607388');
    px(24, 21, 10, 5, '#4c5a6b');
    px(26, 20, 5, 3, '#c87f3a');
    px(29, 22, 4, 3, '#9aa8b8');
  });

  // 5. ВХОДНАЯ ДВЕРЬ «ДОМ 7» (26x13 арт-пикселей = 52x26 в мире)
  makePixelBuilding(scene, 'door', 26, 13, px => {
    px(0, 0, 26, 13, O);
    // Бетонный козырёк подъезда
    px(1, 1, 24, 2, '#8fa1b5');
    px(1, 2, 24, 1, '#526275');
    // Фрамуга (тёплый свет над дверью)
    px(3, 3, 20, 3, '#25303e');
    px(5, 3, 16, 2, '#ffdf73');
    px(12, 3, 2, 2, '#25303e');
    // Двустворчатая тёмно-стальная дверь
    px(3, 6, 20, 6, '#394758');
    px(4, 7, 8, 5, '#4b5c70');
    px(14, 7, 8, 5, '#4b5c70');
    px(12, 6, 2, 6, '#232e3b');
    // Ручки
    px(10, 9, 1, 2, '#fdd835');
    px(15, 9, 1, 2, '#fdd835');
    // Домофон с зелёным светодиодом справа
    px(23, 7, 2, 3, '#25303e');
    px(23, 8, 1, 1, '#4cd964');
    // Ступенька
    px(2, 12, 22, 1, '#8ea0b5');
  });

  // 6. АВТОБУС В ЛЕС (64x30 арт-пикселей = 128x60 в мире)
  makePixelBuilding(scene, 'bus', 64, 30, px => {
    // Тень под автобусом
    px(3, 27, 58, 3, 'rgba(12,18,28,0.36)');
    // Кузов
    px(2, 2, 60, 24, O);
    px(3, 3, 58, 22, '#e8a82e');
    px(3, 3, 58, 4, '#ffd15c'); // крыша
    px(3, 14, 58, 4, '#29689e'); // синяя полоса
    px(3, 18, 58, 7, '#c7831a'); // нижняя юбка
    // Вентиляция на крыше
    px(16, 4, 8, 2, '#9eb0c4'); px(38, 4, 8, 2, '#9eb0c4');
    // Окна пассажирские
    for (let x = 6; x <= 44; x += 9) {
      px(x, 7, 7, 6, O);
      px(x + 1, 8, 5, 4, '#294866');
      px(x + 1, 8, 2, 2, '#7ab8e8');
    }
    // Лобовое стекло и табличка «ЛЕС»
    px(52, 6, 9, 8, O);
    px(53, 7, 7, 6, '#294866');
    px(54, 7, 3, 2, '#8cd0ff');
    px(53, 11, 6, 2, '#69f0ae');
    // Дверь
    px(44, 14, 6, 10, O); px(45, 15, 4, 8, '#394b5e');
    // Фары и стоп-сигналы
    px(60, 19, 2, 4, '#fff59d');
    px(2, 19, 2, 4, '#e53935');
    // Колёса
    [12, 46].forEach(wx => {
      px(wx, 22, 10, 7, O);
      px(wx + 1, 23, 8, 5, '#26303d');
      px(wx + 3, 24, 4, 3, '#9eb0c4');
    });
  });

  // 7. ЛЕСНАЯ ЛАВКА / МАСТЕРСКАЯ ЛУКОВ (56x34 арт-пикселей = 112x68 в мире)
  makePixelBuilding(scene, 'forestShop', 56, 34, px => {
    px(0, 0, 56, 34, O);
    // Скатная зелёная крыша с брёвнами
    px(1, 1, 54, 12, '#2d5c43');
    px(2, 2, 52, 5, '#43825e');
    for (let y = 4; y <= 11; y += 3) px(2, y, 52, 1, '#1e4230');
    px(1, 13, 54, 1, O);
    // Бревенчатые стены
    px(2, 14, 52, 19, '#7d5033');
    for (let y = 16; y <= 31; y += 3) {
      px(2, y, 52, 1, '#54331d');
      px(2, y - 1, 52, 1, '#9e6844');
    }
    // Вывеска
    px(14, 14, 28, 6, O); px(15, 15, 26, 4, '#24303e');
    // Тёплое окно витрины с луком
    px(6, 21, 18, 9, O);
    px(7, 22, 16, 7, '#f2a738');
    px(7, 22, 16, 4, '#ffdf73');
    // Силуэт лука в витрине
    px(12, 23, 2, 5, '#5c331c'); px(14, 24, 1, 3, '#fff5c4');
    // Входная дверь
    px(32, 21, 14, 12, O);
    px(33, 22, 12, 11, '#4a2e1d');
    px(35, 23, 8, 4, '#ffdf73');
    px(42, 28, 2, 2, '#fdd835');
  });

  // 8. СТАНОК ДЛЯ ПРОИЗВОДСТВА ЛУКОВ (28x20 арт-пикселей = 56x40 в мире)
  makePixelBuilding(scene, 'bowBench', 28, 20, px => {
    px(1, 17, 26, 3, 'rgba(12,18,28,0.34)');
    px(0, 2, 28, 16, O);
    // Ножки
    px(2, 12, 4, 6, '#4a2e1d'); px(22, 12, 4, 6, '#4a2e1d');
    // Столешница
    px(1, 3, 26, 9, '#9e6a42');
    px(2, 4, 24, 3, '#bf8658');
    px(1, 11, 26, 2, '#694328');
    // Тиски и заготовка лука на столе
    px(4, 5, 4, 4, '#607388'); px(5, 6, 2, 2, '#b0c2d6');
    px(10, 6, 12, 2, '#5c331c'); px(11, 5, 10, 1, '#e8c27a');
    px(12, 8, 8, 1, '#dce6f2'); // тетива
  });

  // 9. ИНТЕРАКТИВНОЕ ДЕРЕВО ЛЕСА (30x36 арт-пикселей = 60x72 в мире) И ПЕНЁК (20x14 = 40x28)
  makePixelBuilding(scene, 'forestTree', 30, 36, px => {
    px(5, 31, 20, 4, 'rgba(12,18,28,0.34)');
    // Ствол
    px(11, 24, 8, 10, O);
    px(12, 25, 6, 8, '#6e472d');
    px(13, 25, 2, 8, '#946545');
    // Крона в 3 яруса
    px(2, 16, 26, 10, O); px(3, 17, 24, 8, '#1d4736'); px(4, 17, 22, 6, '#2d6b4d'); px(6, 17, 15, 3, '#459469');
    px(4, 9, 22, 9, O); px(5, 10, 20, 7, '#22523d'); px(6, 10, 18, 5, '#357a57'); px(8, 10, 12, 3, '#52a878');
    px(7, 3, 16, 8, O); px(8, 4, 14, 6, '#2a6349'); px(9, 4, 12, 4, '#419168'); px(11, 4, 7, 2, '#6bc290');
    px(11, 1, 8, 3, O); px(12, 2, 6, 2, '#6bc290');
  });

  makePixelBuilding(scene, 'forestStump', 20, 14, px => {
    px(3, 10, 14, 3, 'rgba(12,18,28,0.3)');
    px(4, 3, 12, 9, O);
    px(5, 5, 10, 6, '#6e472d');
    px(6, 6, 3, 5, '#8f6041');
    px(5, 3, 10, 4, '#d9b382');
    px(7, 4, 6, 2, '#b88c58');
  });
}

function ensureSprites(scene: Phaser.Scene) {
  renderHeroSpriteSheet(scene, 'hero-sheet', 2);
  const dirs: [string, number, number][] = [
    ['hero-walk-down', 0, 3],
    ['hero-walk-up', 4, 7],
    ['hero-walk-side', 8, 11],
  ];
  dirs.forEach(([key, start, end]) => {
    if (!scene.anims.exists(key)) {
      scene.anims.create({
        key,
        frames: scene.anims.generateFrameNumbers('hero-sheet', { start, end }),
        frameRate: 9,
        repeat: -1,
      });
    }
  });
  renderScrapSprites(scene, 1);
  HEAVY_SPRITES.forEach((m, i) => renderPixelArt(scene, m, SPRITE_PALETTE, `heavy-${i}`, 2));
  renderBuildingSprites(scene);
  renderExtraSprites(scene);
  NPC_PALETTES.forEach((pal, i) => renderHeroVariant(scene, `npc-${i}`, pal));
  renderHeroVariant(scene, 'npc-mgr', NPC_MANAGER_PALETTE);
  // 14: зелёный, 15: голубой, 16: красный, 17: светлое дерево
  const palette = [...SPRITE_PALETTE, 0x2e7d32, 0x81d4fa, 0xc62828, 0xa1887f];
  Object.entries(ART).forEach(([key, [w, h, spec]]) => renderPixelArt(scene, artMatrix(w, h, spec), palette, key, 2));
}

function injectUiStyles() {
  if (document.getElementById('scrap-ui-styles')) return;
  const css = document.createElement('style');
  css.id = 'scrap-ui-styles';
  css.textContent = `
      .inv{position:fixed;inset:0;z-index:25;display:none;align-items:center;justify-content:center;background:rgba(10,14,18,0.8);font-family:'Segoe UI',system-ui,sans-serif;color:#fff;user-select:none;padding:12px;box-sizing:border-box}
      .inv-win{background:#1b232a;border:2px solid #2e3b48;border-radius:10px;padding:16px 18px;max-height:92vh;overflow-y:auto;box-shadow:0 16px 40px #000b,inset 0 1px 0 rgba(255,255,255,0.08);min-width:min(320px,92vw);box-sizing:border-box}
      .inv button{box-shadow:inset 0 1px 0 rgba(255,255,255,0.14)}
      .shop-tabs{display:flex;gap:4px;margin-bottom:4px}
      .shop-tab{flex:1;background:#202b34;border:1px solid #37474f;border-radius:6px;padding:5px 6px;color:#b0bec5;font:700 11px inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:4px;transition:background .12s,border-color .12s,color .12s}
      .shop-tab:hover{background:#293742;color:#fff}
      .shop-tab.active{background:#1b5e20;border-color:#66bb6a;color:#fff;box-shadow:inset 0 1px 0 rgba(255,255,255,0.16)}
      .shop-row-l{display:flex;align-items:center;gap:8px;min-width:0;flex:1}
      .shop-row-ico{width:28px;height:28px;border-radius:6px;background:#161e24;border:1px solid #37474f;display:flex;align-items:center;justify-content:center;flex-shrink:0}
      .shop-row.can .shop-row-ico{border-color:#66bb6a;background:#162920}
      .shop-row.can{border-color:#66bb6a;background:#1c3229}
      .shop-row.can:hover{background:#223e33}
      .shop-row.can .shop-price{background:#2e7d32;border:1px solid #66bb6a;box-shadow:inset 0 1px 0 rgba(255,255,255,0.18)}
      .hud-pill.money{color:#ffe082;background:#1f2b22;border-color:#4caf50;box-shadow:inset 0 1px 0 rgba(255,255,255,0.12)}
      .hud-buff{display:inline-flex;flex-direction:column;gap:2px;background:#242f38;border:1px solid #37474f;border-radius:6px;padding:3px 7px;font-size:11px;font-weight:700}
      .hud-buff-row{display:flex;align-items:center;gap:4px;white-space:nowrap}
      .hud-buff-bar{width:100%;height:3px;background:#12181d;border-radius:2px;overflow:hidden}
      .hud-buff-bar i{display:block;height:100%;transition:width .25s}
      .hud-buff.ev{background:#271a4a;border-color:#7e57c2;color:#ede7f6}
      .hud-buff.en{background:#4a230a;border-color:#ffa726;color:#fff3e0}
      .sk-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(165px,1fr));gap:8px;margin:12px 0;text-align:left}
      .sk-card{background:#222d36;border:1px solid #37474f;border-radius:8px;padding:9px;display:flex;flex-direction:column;gap:6px;box-shadow:inset 0 1px 0 rgba(255,255,255,0.06)}
      .sk-card.can-up{border-color:#42a5f5}
      .sk-card.maxed{border-color:#2e7d32}
      .sk-head{display:flex;align-items:center;justify-content:space-between;gap:6px}
      .sk-title{display:flex;align-items:center;gap:6px;font-weight:800;font-size:13px;color:#fff}
      .sk-dots{display:flex;gap:3px}
      .sk-dot{width:7px;height:7px;border-radius:50%;background:#37474f}
      .sk-dot.on{background:#69f0ae;box-shadow:0 0 5px rgba(105,240,174,0.6)}
      .sk-nodes{display:flex;flex-direction:column;gap:4px}
      .sk-node{width:100%;margin:0!important;padding:6px 7px!important;border-radius:6px;font-size:11px!important;font-weight:700;display:flex;justify-content:space-between;align-items:center;gap:4px;border:1px solid transparent;text-align:left}
      .sk-node.owned{background:#1f4a28!important;border-color:#4caf50;color:#e8f5e9}
      .sk-node.can{background:#1565c0!important;border-color:#64b5f6;color:#fff;cursor:pointer}
      .sk-node.locked{background:#2c3943!important;border-color:#37474f;color:#90a4ae}
      .ui-card{background:#222d36;border:1px solid #37474f;border-radius:8px;padding:10px 12px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;text-align:left;box-shadow:inset 0 1px 0 rgba(255,255,255,0.06)}
      .ui-card.green{border-color:#4caf50;background:#1b2f24}
      .ui-prog{width:100%;height:8px;background:#12181d;border-radius:4px;overflow:hidden;margin-top:6px;border:1px solid #2e3b48}
      .ui-prog i{display:block;height:100%;background:linear-gradient(90deg,#2e7d32,#69f0ae);transition:width .25s}
      .axe-strip{display:flex;gap:4px;flex-wrap:wrap;margin:6px 0 10px}
      .axe-chip{flex:1 1 68px;background:#192229;border:1px solid #37474f;border-radius:6px;padding:5px 4px;display:flex;flex-direction:column;align-items:center;gap:3px;font-size:10px;color:#90a4ae}
      .axe-chip.owned{border-color:#4caf50;background:#1c2e24;color:#e8f5e9}
      .axe-chip.cur{border-color:#ffd54f;box-shadow:0 0 8px rgba(255,213,79,0.28);color:#fff;font-weight:800}
      @keyframes hbFlash{0%{transform:scale(1);border-color:#69f0ae;box-shadow:0 0 12px rgba(105,240,174,0.75)}50%{transform:scale(1.1)}100%{transform:scale(1)}}
      .hb-slot.hb-flash{animation:hbFlash .32s ease-out}
      .lvl-banner{position:fixed;top:16px;left:50%;transform:translateX(-50%) translateY(-16px);z-index:32;display:none;align-items:center;gap:10px;background:#1b2620;border:2px solid #ffd54f;border-radius:10px;padding:10px 18px;box-shadow:0 10px 28px #000b,inset 0 1px 0 rgba(255,255,255,0.16);font-family:'Segoe UI',system-ui,sans-serif;color:#fff;pointer-events:none;opacity:0;transition:opacity .25s,transform .25s}
      .lvl-banner.show{display:flex;opacity:1;transform:translateX(-50%) translateY(0)}
      .lvl-banner b{color:#ffd54f;font-size:15px;display:block}
      .lvl-banner small{color:#c8e6c9;font-size:12px;display:block}
      .inv-head{display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:2px solid #2e3b48;padding-bottom:8px;margin-bottom:12px}
      .inv-head h3{margin:0;font-size:18px;font-weight:800;letter-spacing:.5px}
      .inv-x{background:#37474f!important;color:#fff;width:30px;height:30px;padding:0!important;border-radius:6px;font-size:15px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}
      .inv-sec{display:flex;justify-content:space-between;align-items:center;font-size:13px;font-weight:700;color:#cfd8dc;margin-top:6px}
      .inv-sec small{color:#69f0ae;font-weight:700}
      .inv-grid{display:grid;grid-template-columns:repeat(4,72px);gap:6px;margin:6px 0 12px;justify-content:center}
      .inv-slot{width:72px;height:72px;background:#242f38;border:2px solid #37474f;border-radius:7px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:11px;touch-action:none;transition:border-color .12s,background .12s}
      .inv-slot:hover{border-color:#546e7a;background:#2b3843}
      .inv-slot b{font-size:12px;color:#fff}
      .inv-slot span{color:#b0bec5;font-size:10px}
      .inv-dot{width:20px;height:20px;border-radius:50%;border:2px solid #000}
      .inv-ghost{position:fixed;z-index:26;pointer-events:none;transform:translate(-50%,-50%)}
      .inv button{font:inherit;font-weight:700;font-size:14px;padding:9px 15px;background:#c62828;color:#fff;border:0;border-radius:6px;cursor:pointer;transition:filter .12s}
      .inv button:hover:not(:disabled){filter:brightness(1.12)}
      .inv button:disabled{opacity:.45;cursor:not-allowed}
      .build-panel{position:fixed;top:0;left:0;bottom:0;width:clamp(220px,26vw,360px);z-index:12;display:none;flex-direction:column;background:rgba(20,27,34,0.96);border-right:2px solid #2e3b48;color:#fff;font-family:'Segoe UI',system-ui,sans-serif;padding:14px;box-sizing:border-box;overflow-y:auto;user-select:none}
      .build-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;font-size:18px;font-weight:800}
      .build-cat{font-size:12px;font-weight:700;text-transform:uppercase;color:#90a4ae;border-bottom:1px solid #2e3b48;padding-bottom:4px;margin:10px 0 8px}
      .build-item{width:100%;text-align:left;padding:10px;margin-bottom:8px;background:#242f38;color:#fff;border:1px solid #37474f;border-radius:7px;cursor:pointer;font:inherit;transition:background .12s,border-color .12s}
      .build-item:hover:not(:disabled){background:#2b3843;border-color:#546e7a}
      .build-item:disabled{opacity:.48;cursor:not-allowed}
      .build-item small{display:block;color:#b0bec5;margin-top:3px}
      .bench-slot{width:150px;height:76px;margin:10px auto;background:#242f38;border:2px dashed #546e7a;border-radius:8px;display:flex;flex-direction:column;align-items:center;justify-content:center;cursor:pointer;padding:6px;box-sizing:border-box}
      .bench-slot:hover{background:#2b3843}
      .sc-bar{position:relative;width:min(360px,82vw);height:32px;background:#141a20;border:2px solid #37474f;margin:14px auto;border-radius:6px;overflow:hidden;cursor:pointer;transition:border-color .15s}
      .sc-bar.hit{border-color:#00e676;box-shadow:0 0 12px #00e676}
      .sc-bar.miss{border-color:#ff5252;box-shadow:0 0 12px #ff5252}
      .sc-zone{position:absolute;top:0;bottom:0;background:#2e7d32}
      .sc-zone.bad{background:#c62828}
      .sc-cur{position:absolute;top:0;bottom:0;width:8px;background:#fdd835;transform:translateX(-50%);pointer-events:none}
      .ach-pop{position:fixed;left:50%;bottom:48px;transform:translateX(-50%);z-index:29;display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none;max-width:min(340px,90vw);font-family:'Segoe UI',system-ui,sans-serif;color:#fff}
      .ach-card{background:rgba(20,27,36,0.96);border:1px solid #fdd835;border-left:4px solid #fdd835;padding:8px 14px;border-radius:8px;text-align:center;box-sizing:border-box;width:max-content;max-width:100%;box-shadow:0 8px 24px #0009;transition:opacity .35s}
      .ach-card b{display:block;color:#fdd835;font-size:13px}
      .ach-card small{display:block;color:#e3f2fd;font-size:12px}
      @media (max-width:500px){.ach-pop{bottom:auto;top:150px}}
      @media (max-height:450px){.ach-pop{top:auto;bottom:40px;gap:3px}.ach-card{padding:5px 10px}.ach-card b{font-size:11px}.ach-card small{font-size:10px}}
      .ach-list{display:flex;flex-direction:column;gap:6px;margin:10px 0;max-height:60vh;overflow-y:auto;text-align:left}
      .ach-row{background:#242f38;border:1px solid #37474f;padding:8px 10px;border-radius:7px;font-size:12px}
      .ach-row.done{background:#1b5e2055;border-color:#69f0ae}
      .ach-bar{height:8px;background:#141a20;margin-top:5px;border-radius:4px;overflow:hidden}
      .ach-bar i{display:block;height:100%;background:#fdd835}
      .ach-row.done .ach-bar i{background:#69f0ae}
      .daily-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(78px,1fr));gap:6px;margin:10px 0}
      .daily-cell{background:#242f38;border:1px solid #37474f;padding:8px 4px;border-radius:7px;font-size:12px;text-align:center}
      .daily-cell.cur{border-color:#fdd835;background:#2b3843;box-shadow:0 0 10px #fdd83566}
      .daily-cell.done{background:#1b5e2055;border-color:#69f0ae}
      .tut-top{position:fixed;top:10px;left:10px;right:10px;z-index:20;display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none;font-family:'Segoe UI',system-ui,sans-serif;color:#fff;user-select:none}
      .tut-bot{position:fixed;bottom:12px;left:10px;right:10px;z-index:20;display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none;font-family:'Segoe UI',system-ui,sans-serif;color:#fff;user-select:none}
      .tut-box{width:min(540px,100%);box-sizing:border-box;background:rgba(20,27,34,0.95);border:1px solid #37474f;border-radius:10px;padding:10px 14px;box-shadow:0 8px 24px #0008;pointer-events:auto}
      .tut-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;font-size:13px;font-weight:700;color:#fdd835}
      .tut-text{font-size:14px;line-height:1.35;white-space:pre-line}
      .tut-skip{font:inherit;font-weight:700;font-size:12px;padding:5px 10px;background:#37474f;color:#fff;border:0;border-radius:6px;cursor:pointer;flex-shrink:0}
      .tut-skip.armed{background:#c62828}
      .tut-hud{background:rgba(16,22,28,0.93);padding:5px 12px;font-size:13px;font-weight:700;border:1px solid #2e3b48;border-radius:8px;box-shadow:0 4px 12px #0006}
      .tut-hire{pointer-events:auto;font:inherit;font-weight:700;font-size:14px;padding:10px 16px;background:#2e7d32;color:#fff;border:1px solid #66bb6a;border-radius:8px;cursor:pointer;box-shadow:0 4px 14px #0007}
      .tut-note{pointer-events:auto;max-width:min(540px,100%);box-sizing:border-box;padding:9px 14px;background:rgba(27,94,32,0.95);border:1px solid #66bb6a;border-radius:8px;font-size:13px;font-weight:600;text-align:center;white-space:pre-line;cursor:pointer;box-shadow:0 6px 18px #0008}
      @media (max-height:450px){.tut-top{top:4px;gap:3px}.tut-bot{bottom:6px;gap:4px}.tut-box{padding:6px 10px}.tut-head{font-size:11px;margin-bottom:2px}.tut-text{font-size:12px;line-height:1.2}.tut-skip{font-size:11px;padding:3px 7px}.tut-hud{font-size:11px;padding:3px 8px}.tut-hire{font-size:12px;padding:6px 10px}.tut-note{font-size:12px;padding:5px 10px}}
      .full-pill{position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:11;display:none;background:rgba(183,28,28,0.95);border:1px solid #ff8a80;border-radius:8px;padding:6px 14px;font:700 13px 'Segoe UI',system-ui,sans-serif;color:#fff;text-align:center;pointer-events:none;box-shadow:0 4px 14px #0008}
      @media (max-width:480px){.full-pill{bottom:84px;font-size:12px;padding:5px 10px}}
      .toast-wrap{position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:30;display:flex;flex-direction:column;align-items:center;gap:8px;pointer-events:none;max-width:min(360px,92vw);font-family:'Segoe UI',system-ui,sans-serif}
      .toast-item{pointer-events:auto;width:max-content;max-width:100%;box-sizing:border-box;padding:10px 14px;background:rgba(20,27,34,0.96);color:#fff;border:1px solid #2e7d32;border-left:4px solid #69f0ae;border-radius:8px;font-size:14px;font-weight:600;text-align:center;white-space:pre-line;cursor:pointer;box-shadow:0 8px 24px #0009;transition:opacity .35s,transform .35s}
      .menu-page{position:fixed;inset:0;z-index:15;display:none;flex-direction:column;justify-content:flex-start;align-items:flex-start;padding:clamp(28px,6vw,64px) clamp(24px,6vw,72px);box-sizing:border-box;background:linear-gradient(180deg,#12171c 0%,#1c242c 62%,#141a20 100%);font-family:'Segoe UI',system-ui,sans-serif;color:#fff;user-select:none;overflow:hidden}
      .menu-factory{position:fixed;inset:0 0 76px 0;pointer-events:none;z-index:0}
      .menu-factory svg{width:100%;height:100%;display:block}
      .menu-glow{animation:menuGlow 3.2s ease-in-out infinite alternate}
      @keyframes menuGlow{from{opacity:.35}to{opacity:.75}}
      .menu-conveyor{position:fixed;left:0;right:0;bottom:0;height:80px;background:#181e24;border-top:4px solid #37474f;z-index:1;pointer-events:none;overflow:hidden}
      .menu-belt{position:absolute;left:0;right:0;top:8px;height:20px;background:repeating-linear-gradient(90deg,#263238 0 28px,#37474f 28px 36px);background-size:36px 20px;animation:convBelt .65s linear infinite;border-top:2px solid #546e7a;border-bottom:3px solid #0d1115}
      @keyframes convBelt{from{background-position:0 0}to{background-position:36px 0}}
      .menu-rollers{position:absolute;left:0;right:0;bottom:8px;height:24px;display:flex;justify-content:space-around;align-items:center}
      .menu-roller{width:22px;height:22px;border-radius:50%;background:radial-gradient(circle,#78909c 0 4px,#455a64 5px 9px,#263238 10px);border:2px solid #546e7a;animation:convSpin 1.1s linear infinite}
      @keyframes convSpin{from{transform:rotate(0)}to{transform:rotate(360deg)}}
      .menu-scrap{position:absolute;bottom:52px;left:-90px;animation:convRide 11s linear infinite;filter:drop-shadow(0 3px 2px #0008)}
      @keyframes convRide{from{transform:translateX(0)}to{transform:translateX(calc(100vw + 160px))}}
      .menu-wrap{position:relative;z-index:2;display:flex;flex-direction:column;align-items:flex-start;max-width:460px;width:100%}
      .menu-title{font-size:clamp(30px,5.2vw,48px);font-weight:900;letter-spacing:3px;color:#fff;margin:0 0 clamp(22px,4vh,42px);text-transform:uppercase;text-shadow:0 3px 10px #000c}
      .menu-list{display:flex;flex-direction:column;align-items:flex-start;gap:clamp(6px,1.4vh,12px);padding-left:clamp(8px,1.5vw,18px)}
      .menu-item{background:none;border:0;padding:4px 0;font-family:inherit;font-size:clamp(20px,3vw,30px);font-weight:800;letter-spacing:1.5px;color:#fff;text-transform:uppercase;cursor:pointer;text-align:left;transition:transform .14s ease,color .14s ease;text-shadow:0 2px 8px #000c}
      .menu-item:hover,.menu-item:focus-visible{color:#fdd835;transform:translateX(10px);outline:none}
      .menu-meta{position:fixed;top:clamp(18px,3vw,32px);right:clamp(18px,4vw,40px);z-index:2;font-size:13px;font-weight:600;color:#cfd8dc;text-align:right;line-height:1.5;text-shadow:0 1px 4px #000a}
      @media (max-height:460px){.menu-page{padding:16px 24px}.menu-title{font-size:24px;margin-bottom:10px}.menu-list{gap:2px}.menu-item{font-size:17px;padding:2px 0}.menu-conveyor{height:58px}.menu-scrap{bottom:36px}.menu-factory{inset:0 0 54px 0}}
      .set-page{position:fixed;inset:0;z-index:16;display:none;flex-direction:column;align-items:center;padding:clamp(16px,4vw,40px) 16px;box-sizing:border-box;background:linear-gradient(180deg,#141a20 0%,#1d252e 100%);font-family:'Segoe UI',system-ui,sans-serif;color:#fff;user-select:none;overflow-y:auto}
      .set-shell{width:min(760px,100%);display:flex;flex-direction:column;gap:16px}
      .set-head{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #2e3b48;padding-bottom:10px}
      .set-head h2{margin:0;font-size:clamp(20px,3.5vw,28px);letter-spacing:1.5px;text-transform:uppercase}
      .set-back{background:#37474f;color:#fff;border:0;border-radius:6px;padding:8px 16px;font:inherit;font-weight:700;cursor:pointer}
      .set-back:hover{background:#455a64}
      .set-layout{display:flex;gap:16px;align-items:flex-start}
      .set-tabs{display:flex;flex-direction:column;gap:8px;width:190px;flex-shrink:0}
      .set-tab{width:100%;background:#1c252c;color:#b0bec5;border:2px solid #2e3b48;border-radius:6px;padding:11px 14px;font:inherit;font-weight:700;cursor:pointer;text-align:left;transition:background .12s,border-color .12s}
      .set-tab:hover{background:#242f38;color:#fff}
      .set-tab.active{background:#1565c0;color:#fff;border-color:#42a5f5}
      .set-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:10px;background:#1b232a;border:2px solid #2e3b48;border-radius:8px;padding:14px}
      @media (max-width:560px){.set-layout{gap:10px}.set-tabs{width:116px}.set-tab{padding:9px 10px;font-size:13px}}
      .pause-page{position:fixed;inset:0;z-index:15;display:none;flex-direction:column;justify-content:flex-start;align-items:flex-start;padding:clamp(28px,6vw,64px) clamp(24px,6vw,72px);box-sizing:border-box;background:rgba(12,16,20,0.55);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);font-family:'Segoe UI',system-ui,sans-serif;color:#fff;user-select:none}
      .pause-wrap{display:flex;flex-direction:column;align-items:flex-start;max-width:460px;width:100%}
      .pause-title{font-size:clamp(30px,5vw,44px);font-weight:900;letter-spacing:3px;color:#fff;margin:0 0 clamp(20px,4vh,36px);text-transform:uppercase;text-shadow:0 3px 10px #000c}
      .pause-list{display:flex;flex-direction:column;align-items:flex-start;gap:clamp(6px,1.4vh,12px);padding-left:clamp(8px,1.5vw,18px)}
      .pause-item{background:none;border:0;padding:4px 0;font-family:inherit;font-size:clamp(20px,3vw,28px);font-weight:800;letter-spacing:1.5px;color:#fff;text-transform:uppercase;cursor:pointer;text-align:left;transition:transform .14s ease,color .14s ease;text-shadow:0 2px 8px #000c}
      .pause-item:hover,.pause-item:focus-visible{color:#fdd835;transform:translateX(10px);outline:none}
      @media (max-height:460px){.pause-page{padding:16px 24px}.pause-title{font-size:24px;margin-bottom:10px}.pause-list{gap:2px}.pause-item{font-size:17px;padding:2px 0}}
      .hammer-btn{position:fixed;top:10px;left:10px;z-index:11;display:none;align-items:center;justify-content:center;gap:6px;min-width:42px;height:42px;padding:0 12px;background:#5d4037;color:#fff;border:2px solid #8d6e63;border-radius:6px;font:bold 14px sans-serif;cursor:pointer;user-select:none;box-shadow:0 2px 8px #0006}
      .hammer-btn:hover{filter:brightness(1.12)}
      .hammer-btn.cancel{background:#c62828;border-color:#ef5350}
      .hud-root{position:fixed;top:8px;left:8px;z-index:10;display:none;flex-direction:column;align-items:flex-start;gap:6px;pointer-events:none;font-family:'Segoe UI',system-ui,sans-serif;color:#fff;user-select:none}
      .hud-bar{pointer-events:auto;box-sizing:border-box;display:flex;flex-wrap:wrap;gap:5px;align-items:center;background:rgba(16,22,28,0.92);border:1px solid #2e3b48;border-radius:8px;padding:6px 8px;box-shadow:0 4px 14px #0007}
      .hud-pill{display:inline-flex;align-items:center;gap:5px;background:#242f38;border:1px solid #37474f;border-radius:6px;padding:3px 8px;font-size:13px;font-weight:700;white-space:nowrap}
      .hud-pill.money{color:#69f0ae;border-color:#2e7d32}
      .hud-pill.rate{color:#80cbc4;font-size:12px}
      .hud-pill.ev{background:#311b92;border-color:#7e57c2;color:#ede7f6;font-size:12px}
      .hud-pill.en{background:#e65100;border-color:#ffb74d;color:#fff3e0;font-size:12px}
      .hud-bag{display:inline-flex;align-items:center;gap:6px;background:#242f38;border:1px solid #37474f;border-radius:6px;padding:3px 8px;font-size:12px;font-weight:700}
      .hud-bag-bar{width:46px;height:7px;background:#141a20;border-radius:4px;overflow:hidden}
      .hud-bag-bar i{display:block;height:100%;transition:width .15s,background .15s}
      .hud-metals{display:flex;flex-wrap:wrap;gap:4px;align-items:center}
      .hud-m{display:inline-flex;align-items:center;gap:4px;background:#1c252c;border:1px solid #2e3b48;border-radius:5px;padding:2px 6px;font-size:11px;font-weight:700;color:#cfd8dc}
      .hud-m i{width:8px;height:8px;border-radius:50%;display:inline-block}
      .shop-wrap{pointer-events:auto;display:flex;flex-direction:column;align-items:flex-start;gap:5px}
      .shop-toggle{display:inline-flex;align-items:center;gap:6px;background:rgba(27,94,32,0.92);color:#fff;border:1px solid #4caf50;border-radius:7px;padding:6px 12px;font:700 13px 'Segoe UI',system-ui,sans-serif;cursor:pointer;box-shadow:0 3px 10px #0006}
      .shop-toggle:hover{filter:brightness(1.1)}
      .shop-dot{width:8px;height:8px;border-radius:50%;background:#fdd835;box-shadow:0 0 6px #fdd835;display:none}
      .shop-list{display:flex;flex-direction:column;gap:4px;width:min(280px,calc(100vw - 20px));background:rgba(16,22,28,0.94);border:1px solid #2e3b48;border-radius:8px;padding:6px;box-shadow:0 8px 20px #0008}
      .shop-row{display:flex;justify-content:space-between;align-items:center;gap:8px;background:#242f38;border:1px solid #37474f;border-radius:6px;padding:6px 8px;color:#fff;font-size:12px;cursor:pointer;text-align:left;transition:background .12s,border-color .12s}
      .shop-row.can{border-color:#42a5f5;background:#1b3554}
      .shop-row.can:hover{background:#21436a}
      .shop-row.off{opacity:.65;cursor:default}
      .shop-row b{font-size:12px;display:block}
      .shop-row small{font-size:11px;color:#90a4ae;display:block}
      .shop-price{font-weight:800;font-size:12px;padding:3px 7px;border-radius:5px;background:#1565c0;color:#fff;flex-shrink:0}
      .shop-row.off .shop-price{background:#37474f;color:#b0bec5}
      .shop-row.done .shop-price{background:#2e7d32;color:#fff}
      .lvl-bar{position:fixed;bottom:8px;left:50%;transform:translateX(-50%);z-index:10;display:none;align-items:center;gap:8px;background:rgba(16,22,28,0.84);border:1px solid #2e3b48;border-radius:8px;padding:4px 10px;pointer-events:none;font-family:'Segoe UI',system-ui,sans-serif;color:#fff;box-shadow:0 3px 10px #0007}
      .lvl-track{width:clamp(100px,24vw,220px);height:8px;background:#141a20;border-radius:4px;overflow:hidden}
      .lvl-track i{display:block;height:100%;background:linear-gradient(90deg,#7b1fa2,#ab47bc);transition:width .2s}
      .lvl-txt{font-size:12px;font-weight:700;white-space:nowrap}
      .lvl-sp{background:#fdd835;color:#111;font-size:11px;font-weight:800;padding:1px 6px;border-radius:10px}
      .dock{position:fixed;right:10px;bottom:10px;z-index:10;display:none;flex-direction:column;align-items:flex-end;gap:7px;font-family:'Segoe UI',system-ui,sans-serif}
      .dock-btn{display:inline-flex;align-items:center;gap:7px;background:rgba(27,35,42,0.95);color:#fff;border:1px solid #455a64;border-radius:8px;padding:8px 12px;font:700 13px inherit;cursor:pointer;box-shadow:0 4px 12px #0007;position:relative}
      .dock-btn:hover{filter:brightness(1.14)}
      .dock-btn.bag{border-color:#8d6e63;background:rgba(78,52,46,0.92)}
      .dock-btn.tree{border-color:#9c27b0;background:rgba(74,20,140,0.92)}
      .dock-btn.act{border-color:#66bb6a;background:rgba(46,125,50,0.95);font-size:14px;padding:10px 14px}
      .dock-badge{position:absolute;top:-5px;right:-5px;background:#fdd835;color:#111;font-size:10px;font-weight:900;min-width:16px;height:16px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;padding:0 4px}
      @keyframes hudPop{0%{transform:scale(1)}40%{transform:scale(1.09);filter:brightness(1.22)}100%{transform:scale(1)}}
      @keyframes lvlPop{0%{transform:translateX(-50%) scale(1)}40%{transform:translateX(-50%) scale(1.07);filter:brightness(1.25)}100%{transform:translateX(-50%) scale(1)}}
      .hud-pop{animation:hudPop .2s ease-out}
      .lvl-bar.hud-pop{animation:lvlPop .24s ease-out}
      .dock-btn:active,.shop-toggle:active,.shop-row.can:active,.inv button:active:not(:disabled),.set-btn:active,.hb-slot:active{transform:scale(0.96)}
      .hotbar{position:fixed;left:50%;bottom:42px;transform:translateX(-50%);z-index:10;display:none;align-items:center;gap:4px;background:rgba(16,22,28,0.93);border:1px solid #2e3b48;border-radius:10px;padding:4px;box-shadow:0 6px 18px #0008;font-family:'Segoe UI',system-ui,sans-serif;user-select:none}
      .hb-slot{width:42px;height:42px;border-radius:7px;background:#1c252c;border:1.5px solid #37474f;cursor:pointer;position:relative;display:flex;align-items:center;justify-content:center;padding:0;color:#fff;transition:transform .1s,border-color .12s,background .12s,opacity .12s}
      .hb-slot:hover{border-color:#78909c;background:#24313b}
      .hb-slot.active{border-color:#69f0ae;background:#203634;box-shadow:0 0 10px rgba(105,240,174,0.32);transform:translateY(-2px)}
      .hb-slot.empty{opacity:.44}
      .hb-slot.active.empty{opacity:.78}
      .hb-key{position:absolute;top:2px;left:4px;font-size:9px;font-weight:700;color:#90a4ae;line-height:1;pointer-events:none}
      .hb-cnt{position:absolute;right:3px;bottom:2px;font-size:10px;font-weight:800;color:#fff;line-height:1;text-shadow:0 1px 2px #000,0 0 4px #000;pointer-events:none}
      .hb-tip{position:fixed;left:50%;bottom:94px;transform:translateX(-50%);z-index:11;display:none;background:rgba(16,22,28,0.92);border:1px solid #455a64;border-radius:6px;padding:3px 10px;font:700 12px 'Segoe UI',system-ui,sans-serif;color:#eceff1;pointer-events:none;white-space:nowrap;box-shadow:0 3px 10px #0008}
      @media (max-width:600px){.hotbar{bottom:34px;padding:3px;gap:3px}.hb-slot{width:34px;height:34px;border-radius:6px}.hb-slot svg{width:19px;height:19px}.hb-key{font-size:8px;left:3px}.hb-cnt{font-size:9px;right:2px}.hb-tip{bottom:78px;font-size:11px}.dock{bottom:84px}}
      @media (max-width:480px){.hud-bar{padding:4px 6px;gap:4px}.hud-pill{font-size:11px;padding:2px 6px}.hud-bag{font-size:11px;padding:2px 6px}.hud-bag-bar{width:34px}.shop-list{width:min(250px,calc(100vw - 16px))}.dock{bottom:82px}.dock-btn{padding:7px 10px;font-size:12px}.lvl-bar{bottom:6px;padding:3px 8px}.lvl-txt{font-size:11px}}
      .set-row{display:flex;justify-content:space-between;align-items:center;gap:12px;background:#242f38;border:1px solid #37474f;border-radius:6px;padding:10px 12px;flex-wrap:wrap}
      .set-row-info{display:flex;flex-direction:column;gap:2px}
      .set-row-info b{font-size:15px}
      .set-row-info small{font-size:12px;color:#90a4ae}
      .set-btn{background:#1565c0;color:#fff;border:0;border-radius:5px;padding:8px 14px;font:inherit;font-weight:700;cursor:pointer;min-width:96px}
      .set-btn.on{background:#2e7d32}.set-btn.off{background:#455a64}.set-btn.warn{background:#c62828}.set-btn.teal{background:#00695c}
      .set-vol{display:flex;align-items:center;gap:8px}
      .lb-me{background:#242f38;border:1px solid #37474f;border-radius:8px;padding:10px 12px;margin-bottom:10px;display:flex;flex-direction:column;gap:8px}
      .lb-me-top{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:14px;font-weight:700}
      .lb-nick{display:flex;gap:6px;align-items:center}
      .lb-nick input{flex:1;min-width:0;background:#161e25;color:#fff;border:1px solid #455a64;border-radius:6px;padding:6px 9px;font:inherit;font-size:13px;outline:none}
      .lb-nick input:focus{border-color:#69f0ae}
      .lb-list{display:flex;flex-direction:column;gap:5px;max-height:52vh;overflow-y:auto;margin-bottom:12px;padding-right:2px}
      .lb-row{display:flex;align-items:center;gap:10px;background:#242f38;border:1px solid #2e3b48;border-radius:7px;padding:8px 10px;font-size:13px}
      .lb-row.me{border-color:#69f0ae;background:#1d332c}
      .lb-rank{min-width:30px;text-align:center;font-weight:800;font-size:14px;color:#b0bec5}
      .lb-row.r1 .lb-rank{color:#ffd54f}.lb-row.r2 .lb-rank{color:#cfd8dc}.lb-row.r3 .lb-rank{color:#ffab70}
      .lb-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700;color:#eceff1}
      .lb-lvl{font-size:11px;color:#90a4ae;background:#182128;border-radius:4px;padding:2px 6px;flex-shrink:0}
      .lb-money{font-weight:800;color:#69f0ae;white-space:nowrap;flex-shrink:0}
      .set-vol input[type=range]{width:130px;accent-color:#fdd835;cursor:pointer}
      .set-vol button{background:#ef6c00;color:#fff;border:0;border-radius:4px;width:30px;height:30px;font-size:18px;font-weight:700;cursor:pointer}`;
  document.head.appendChild(css);
}

let cloudLastPushAt = 0;
let cloudPushTimer: number | undefined;
const CLOUD_CHUNK = 3800;
const CLOUD_MAX_CHUNKS = 24;
let tgCloudReady = !isTgMiniApp;
let tgCloudLoadFailed = false;
let fbCloudReady = false;

const isEmptyProgress = (s: State) =>
  s.level <= 1 && s.money < 1 && s.stats.kg === 0 && s.workers === 0 && !s.bowUnlocked && s.stats.treesChopped === 0;

// ---------- Telegram CloudStorage: два слота (A/B) + указатель sc_head ----------
// Сначала пишутся все чанки в неактивный слот, затем — sc_prev и sc_head. Если запись оборвалась,
// sc_head продолжает указывать на целый старый слот. Хэш в sc_head проверяется при чтении.
type SyncStatus = 'idle' | 'saving' | 'saved' | 'offline' | 'error' | 'conflict';
interface TgHead { s: 'a' | 'b'; n: number; r: number; t: number; h: string }
let tgHead: TgHead | null = null;
let tgConflictHead: TgHead | null = null;
let tgConflictPaused = false;
let tgPendingJson: string | null = null;
let tgPendingForce = false;
let tgDoneCbs: (() => void)[] = [];
let tgInFlight = false;
let tgRetryDelay = 0;
let tgSyncStatus: SyncStatus = 'idle';
const tgStatusListeners = new Set<(s: SyncStatus) => void>();
const TG_OP_TIMEOUT = 8000;

function setTgStatus(s: SyncStatus) {
  if (tgSyncStatus === s) return;
  tgSyncStatus = s;
  tgStatusListeners.forEach(cb => { try { cb(s); } catch { /* ignore */ } });
}

function saveHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16) + ':' + s.length;
}

function tgSet(key: string, value: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const cs = tg?.CloudStorage;
    if (!cs?.setItem) { reject(new Error('no CloudStorage')); return; }
    let done = false;
    const timer = window.setTimeout(() => { if (!done) { done = true; reject(new Error(`timeout ${key}`)); } }, TG_OP_TIMEOUT);
    try {
      cs.setItem(key, value, (err, ok) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        if (err || ok === false) reject(new Error(`setItem ${key}: ${String(err || 'false')}`));
        else resolve();
      });
    } catch (e) { done = true; window.clearTimeout(timer); reject(e); }
  });
}

function tgGet(keys: string[]): Promise<Record<string, string>> {
  return new Promise((resolve, reject) => {
    const cs = tg?.CloudStorage;
    if (!cs?.getItems) { reject(new Error('no CloudStorage')); return; }
    let done = false;
    const timer = window.setTimeout(() => { if (!done) { done = true; reject(new Error('timeout getItems')); } }, TG_OP_TIMEOUT);
    try {
      cs.getItems(keys, (err, vals) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        if (err || !vals) reject(new Error(`getItems: ${String(err || 'empty')}`));
        else resolve(vals);
      });
    } catch (e) { done = true; window.clearTimeout(timer); reject(e); }
  });
}

function parseTgHead(raw: string | undefined): TgHead | null {
  if (!raw) return null;
  try {
    const h = JSON.parse(raw) as Partial<TgHead>;
    if ((h.s === 'a' || h.s === 'b') && typeof h.n === 'number' && h.n > 0 && h.n <= CLOUD_MAX_CHUNKS
      && typeof h.r === 'number' && h.r >= 0 && typeof h.h === 'string') {
      return { s: h.s, n: Math.floor(h.n), r: Math.floor(h.r), t: typeof h.t === 'number' ? h.t : 0, h: h.h };
    }
  } catch { /* ignore */ }
  return null;
}

async function tgReadSlot(head: TgHead): Promise<string | null> {
  const keys = Array.from({ length: head.n }, (_, i) => `sc_${head.s}${i}`);
  const vals = await tgGet(keys);
  let raw = '';
  for (const k of keys) {
    const part = vals[k];
    if (typeof part !== 'string' || !part) return null;
    raw += part;
  }
  if (saveHash(raw) !== head.h) return null;
  try {
    const json = decodeSave(raw);
    JSON.parse(json);
    return json;
  } catch { return null; }
}

/** Загрузка: актуальный слот → предыдущий слот → старый формат st_*. Бросает ошибку, если данные есть, но прочитать их нельзя. */
async function tgLoadCloud(): Promise<{ json: string | null; head: TgHead | null }> {
  const meta = await tgGet(['sc_head', 'sc_prev', 'st_n']);
  const head = parseTgHead(meta.sc_head);
  if (head) {
    const cur = await tgReadSlot(head);
    if (cur) return { json: cur, head };
    const prev = parseTgHead(meta.sc_prev);
    if (prev) {
      const old = await tgReadSlot(prev);
      if (old) return { json: old, head };
    }
    throw new Error('both slots unreadable');
  }
  const n = Number(meta.st_n) || 0;
  if (n > 0) {
    const keys = Array.from({ length: Math.min(n, CLOUD_MAX_CHUNKS) }, (_, i) => `st_${i}`);
    const vals = await tgGet(keys);
    let raw = '';
    for (const k of keys) raw += vals[k] ?? '';
    const json = decodeSave(raw);
    JSON.parse(json);
    return { json, head: null };
  }
  return { json: null, head: null };
}

function scheduleTgFlush(delay: number) {
  if (cloudPushTimer) window.clearTimeout(cloudPushTimer);
  cloudPushTimer = window.setTimeout(() => { cloudPushTimer = undefined; void tgFlush(); }, Math.max(0, delay));
}

async function tgFlush() {
  if (tgInFlight || !tgPendingJson) return;
  if (tgConflictPaused && !tgPendingForce) return;
  const json = tgPendingJson;
  const forceWrite = tgPendingForce;
  const cbs = tgDoneCbs;
  tgPendingJson = null;
  tgPendingForce = false;
  tgDoneCbs = [];
  tgInFlight = true;
  cloudLastPushAt = Date.now();
  setTgStatus('saving');
  const requeue = () => {
    if (!tgPendingJson) tgPendingJson = json;
    tgPendingForce = tgPendingForce || forceWrite;
    tgDoneCbs = [...cbs, ...tgDoneCbs];
  };
  try {
    const encoded = encodeSave(json);
    const needed = Math.ceil(encoded.length / CLOUD_CHUNK);
    if (needed > CLOUD_MAX_CHUNKS) {
      setTgStatus('error');
      cbs.forEach(cb => cb());
      return;
    }
    const before = parseTgHead((await tgGet(['sc_head'])).sc_head);
    const knownRev = tgHead?.r ?? 0;
    const conflict = async (other: TgHead | null) => {
      requeue();
      tgConflictPaused = true;
      tgConflictHead = other;
      setTgStatus('conflict');
      let cloudState: unknown = null;
      if (other) {
        const otherJson = await tgReadSlot(other).catch(() => null);
        if (otherJson) { try { cloudState = JSON.parse(otherJson); } catch { /* ignore */ } }
      }
      window.dispatchEvent(new CustomEvent('sc-save-conflict', { detail: { source: 'tg', cloudState, cloudUpdatedAt: other?.t } }));
    };
    if (!forceWrite && (before?.r ?? 0) !== knownRev) { await conflict(before); return; }
    const slot: 'a' | 'b' = before?.s === 'a' ? 'b' : 'a';
    await Promise.all(Array.from({ length: needed }, (_, i) =>
      tgSet(`sc_${slot}${i}`, encoded.slice(i * CLOUD_CHUNK, (i + 1) * CLOUD_CHUNK))));
    const after = parseTgHead((await tgGet(['sc_head'])).sc_head);
    if (!forceWrite && (after?.r ?? 0) !== (before?.r ?? 0)) { await conflict(after); return; }
    const next: TgHead = { s: slot, n: needed, r: (after?.r ?? 0) + 1, t: Date.now(), h: saveHash(encoded) };
    if (after) await tgSet('sc_prev', JSON.stringify(after));
    await tgSet('sc_head', JSON.stringify(next));
    tgHead = next;
    tgRetryDelay = 0;
    if (forceWrite) { tgConflictPaused = false; tgConflictHead = null; }
    setTgStatus(tgPendingJson ? 'saving' : 'saved');
    cbs.forEach(cb => cb());
  } catch {
    requeue();
    tgRetryDelay = tgRetryDelay ? Math.min(60000, tgRetryDelay * 2) : 2000;
    setTgStatus(navigator.onLine === false ? 'offline' : 'error');
    scheduleTgFlush(tgRetryDelay * (0.75 + Math.random() * 0.5));
    return;
  } finally {
    tgInFlight = false;
  }
  if (tgPendingJson && (!tgConflictPaused || tgPendingForce)) scheduleTgFlush(3000);
}

if (isTgMiniApp) {
  window.addEventListener('online', () => {
    if (tgPendingJson && !tgConflictPaused) { tgRetryDelay = 0; scheduleTgFlush(300); }
  });
}

/** Разрешение конфликта Telegram-сейва: принять чужую ревизию как известную и продолжить сохранения. */
function tgResolveConflict(choice: 'cloud' | 'local', localJson: string) {
  tgHead = tgConflictHead;
  tgConflictHead = null;
  tgConflictPaused = false;
  tgRetryDelay = 0;
  if (choice === 'cloud') {
    tgPendingJson = null;
    tgDoneCbs = [];
    setTgStatus('saved');
  }
  tgPendingJson = localJson;
  scheduleTgFlush(0);
}

function cloudPush(json: string, force = false, onDone?: () => void, bypassGuard = false) {
  if (!isTgMiniApp || !tg?.CloudStorage?.setItem) {
    onDone?.();
    return;
  }
  if (!tgCloudReady && !bypassGuard) {
    // Защита: пока облачный сейв не загрузился успешно, никогда не перезаписываем Telegram CloudStorage!
    onDone?.();
    return;
  }
  tgPendingJson = json;
  if (onDone) tgDoneCbs.push(onDone);
  if (bypassGuard) tgPendingForce = true;
  if (tgConflictPaused && !tgPendingForce) return;
  if (tgInFlight) return;
  if (force || Date.now() - cloudLastPushAt >= 3000) scheduleTgFlush(0);
  else if (!cloudPushTimer) scheduleTgFlush(3000 - (Date.now() - cloudLastPushAt));
}

function saveState(forceCloud = false): boolean {
  const now = Date.now();
  if (now > state.maxSeenTime) state.maxSeenTime = now;
  state.lastSeen = Math.max(state.lastSeen, now);
  const json = JSON.stringify(state);
  if (isTgMiniApp) {
    cloudPush(json, forceCloud);
    return true;
  }
  const ok = safeSetItem(SAVE, json);
  if (fbGetUser() && fbCloudReady) fbScheduleCloudSave(state, forceCloud);
  return ok;
}

function encodeSave(json: string): string {
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return 'ST1:' + btoa(bin);
}

function decodeSave(raw: string): string {
  const s = raw.trim();
  if (s.startsWith('ST1:')) {
    const bin = atob(s.slice(4).replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  return s;
}

class Main extends Phaser.Scene {
  constructor() { super('Main'); }
  skipStartMenu = false;
  menuOpen = false;
  pauseOpen = false;
  returnToMenu = false;
  returnToPause = false;
  escListenerAttached = false;
  lifecycleListenersAttached = false;
  menuEl!: HTMLDivElement;
  pauseEl!: HTMLDivElement;
  hudRoot!: HTMLDivElement;
  hudBar!: HTMLDivElement;
  shopToggleEl!: HTMLButtonElement;
  shopDotEl!: HTMLSpanElement;
  shopListEl!: HTMLDivElement;
  shopOpen = true;
  shopTab: 'gear' | 'crew' | 'prod' = 'gear';
  shopTabBtns: Record<'gear' | 'crew' | 'prod', HTMLButtonElement> = {} as Record<'gear' | 'crew' | 'prod', HTMLButtonElement>;
  shopDefs: { tab: 'gear' | 'crew' | 'prod'; icon: UiIconName; title: string; sub: () => string; price: () => string; done: () => boolean; can: () => boolean; buy: () => void }[] = [];
  shopRows: { btn: HTMLButtonElement; sub: HTMLElement; price: HTMLElement; tab: 'gear' | 'crew' | 'prod' }[] = [];
  lvlEl!: HTMLDivElement;
  lvlBannerEl!: HTMLDivElement;
  lvlBannerTimer?: number;
  hotbarEl!: HTMLDivElement;
  hotbarSlots: HTMLButtonElement[] = [];
  hotbarCntEls: HTMLSpanElement[] = [];
  hotbarPrevCounts: number[] = [];
  hotbarTipEl!: HTMLDivElement;
  hotbarIdx = 0;
  hotbarTipTimer?: number;
  lastHotbarSnap = '';
  dockEl!: HTMLDivElement;
  dockActBtn!: HTMLButtonElement;
  dockTreeBtn!: HTMLButtonElement;
  dockPauseBtn!: HTMLButtonElement;
  lastHudSnap = '';
  lastShopSnap = '';
  lastLvlSnap = '';
  lastDockSnap = '';
  hero!: Phaser.GameObjects.Sprite;
  cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  wasd!: Record<string, Phaser.Input.Keyboard.Key>;
  piles: Pile[] = [];
  pilePool: Pile[] = [];
  bag = state.bag;
  hud!: Phaser.GameObjects.Text;
  joyBase!: Phaser.GameObjects.Arc;
  joyKnob!: Phaser.GameObjects.Arc;
  joyPointerId: number | null = null;
  joyOrigin = { x: 80, y: 0 };
  joyVec = { x: 0, y: 0 };
  incomeAcc = 0;
  W = CITY_W;
  H = CITY_H;
  place: Place = 'city';
  benchNotified = new Set<number>();
  activeBenchIdx = 0;
  saveErrorShown = false;
  lastHudText = '';
  lastOrdersSnap = '';
  benchTimerEl?: HTMLElement;
  benchProgEl?: HTMLElement;
  parkTimerEl?: HTMLElement;
  treeHpBg?: Phaser.GameObjects.Rectangle;
  treeHpFill?: Phaser.GameObjects.Rectangle;
  treeHpTimer?: Phaser.Time.TimerEvent;
  remotePlayers = new Map<string, {
    sprite: Phaser.GameObjects.Sprite;
    label: Phaser.GameObjects.Text;
    dot: Phaser.GameObjects.Arc;
    tx: number;
    ty: number;
    place: 'city' | 'forest';
    dir: HeroDir;
    updatedAt: number;
    name: string;
    level: number;
  }>();
  mpClient?: MultiplayerClient;
  presenceLastSentAt = 0;
  presenceLastTrackAt = 0;
  presenceLastX = -9999;
  presenceLastY = -9999;
  presenceLastPlace = '';
  onlineCount = 1;

  bagWeight() {
    return KEYS.reduce((s, k) => s + this.bag[k], 0);
  }

  addMetalCapped(key: MetalKey, kg: number): number {
    const free = Math.max(0, state.capacity - this.bagWeight());
    const take = Math.min(kg, free);
    if (take > 0) this.bag[key] += take;
    return take;
  }

  buildSprites() {
    ensureSprites(this);
  }

  applyAntialias() {
    // Спрайты всегда чёткие (NEAREST), а настройка управляет только сглаживанием текста и canvas
    this.game.canvas.style.imageRendering = state.antialias ? 'auto' : 'pixelated';
    this.textures.each((tex: Phaser.Textures.Texture) => {
      if (tex.key && !tex.key.startsWith('__')) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
    }, this);
  }

  create(data?: { fromTutorial?: boolean }) {
    if (!state.tutorialDone) { this.scene.start('Tutorial'); return; }
    // Сброс ссылок на Phaser-объекты при повторном входе в Main (например, после «ОБУЧЕНИЕ»)
    this.bag = state.bag;
    this.piles = [];
    this.pilePool = [];
    this.solids = [];
    this.cityGrid = new Map();
    this.cabinets = [];
    this.cabinetZones = [];
    this.benchPos = [];
    this.benchZones = [];
    this.shelfPos = [];
    this.shelfZones = [];
    this.flatArt = [];
    this.benchGhost = undefined;
    this.floats = [];
    this.floatNext = 0;
    this.steps = [];
    this.stepNext = 0;
    this.vfxPool = [];
    this.vfxNext = 0;
    this.ringPool = [];
    this.ringNext = 0;
    this.pendingHudPops.clear();
    this.snowLayer = undefined;
    this.snowRoofs = undefined;
    this.buildingRects = [];
    this.treePos = [];
    this.benchDecor = [];
    this.convG = undefined;
    this.convItems = [];
    this.nightVignette = undefined;
    this.heroLight = undefined;
    this.heroBeam = undefined;
    this.heroAimAngle = 0;
    this.heroDir = 'down';
    this.forestSolids = [];
    this.forestTrees = [];
    this.bowBenchObjs = [];
    this.cityBusLabel = undefined;
    this.driving = -1;
    this.carSpeed = 0;
    this.carWarnAt = 0;
    this.activeCarIdx = -1;
    this.carSprites = [];
    this.coopImgs = [];
    this.coopLabels = [];
    this.dealerSolids = [];
    this.cottageSolids = [];
    this.podiumPos = [];
    this.cottageObjs = [];
    this.cottageImg = undefined;
    this.cottageLbl = undefined;
    this.cottageSolid = undefined;
    this.cottageWallCount = 0;
    this.cottagePassages = [];
    this.miniImg = undefined;
    this.miniMode = '';
    this.miniNorth = undefined;
    this.miniBuyer = undefined;
    this.treeHpBg = undefined;
    this.treeHpFill = undefined;
    this.treeHpTimer = undefined;
    this.mpClient?.disconnect();
    this.mpClient = undefined;
    this.remotePlayers.clear();
    this.presenceLastSentAt = 0;
    this.presenceLastTrackAt = 0;
    this.presenceLastX = -9999;
    this.presenceLastY = -9999;
    this.presenceLastPlace = '';
    this.onlineCount = 1;
    this.hotbarPrevCounts = [];
    this.place = 'city';
    this.skipStartMenu = Boolean(data?.fromTutorial);
    this.cameras.main.setBounds(0, 0, this.W, this.H);
    this.buildSprites();
    this.drawCity();
    // пункт приёма (вывеска на правой панели спрайта depot)
    this.add.text(DEPOT.x + 38, DEPOT.y - 11, 'ПРИЁМ\nМЕТАЛЛА', {
      fontSize: '10px', fontStyle: 'bold', align: 'center', color: '#f1f5f9', stroke: '#121820', strokeThickness: 3,
    }).setOrigin(0.5).setDepth(3.2);
    audio.bindUnlock();
    this.input.once('pointerdown', () => audio.init());
    this.input.keyboard!.once('keydown', () => audio.init());

    this.hero = this.add.sprite(DEPOT.x, 830, 'hero-sheet', 0).setDepth(10);
    this.cameras.main.startFollow(this.hero, true, 0.1, 0.1);

    for (let i = 0; i < PILES[state.attention]; i++) this.spawnPile(true);

    this.cursors = this.input.keyboard!.createCursorKeys();
    this.wasd = this.input.keyboard!.addKeys('W,A,S,D') as any;
    this.input.addPointer(2);
    this.input.mouse?.disableContextMenu();

    this.shopOpen = this.scale.width >= 700;

    // Скрытый резерв для совместимости + новый HTML HUD / Магазин
    this.hud = this.add.text(0, 0, '').setVisible(false);
    this.buildHtmlHud();

    this.buildSettings();
    this.buildFullSignal();
    this.buildHouse();
    this.buildInventory();
    this.buildTree();
    this.buildMonitor();
    this.buildMinimap();
    this.buildFactoryConveyors();
    this.buildSnow();
    this.applyAntialias();
    if (!state.achSynced) {
      this.checkAchievements(true);
      state.achSynced = true;
      saveState();
    }
    this.applyOffline();
    this.lastDayStr = localDateStr(0);
    this.dailyPending = true;
    if (saveWasRepaired) {
      this.showToast('Часть данных старого сохранения была повреждена и безопасно восстановлена.');
    }
    if (tgCloudLoadFailed) {
      this.showToast('Не удалось загрузить облако Telegram. Автосохранение отключено для защиты прогресса — перезапустите игру.');
    }
    this.time.addEvent({ delay: 12000, loop: true, callback: () => this.save() });
    if (!this.lifecycleListenersAttached) {
      this.lifecycleListenersAttached = true;
      document.addEventListener('visibilitychange', () => {
        if (!this.scene.isActive()) return;
        if (document.hidden) {
          if (!this.resetting) { this.checkAchievements(); saveState(true); }
        } else {
          this.applyOffline();
          this.dailyPending = true;
          this.maybeOpenDaily();
        }
      });
      window.addEventListener('pagehide', () => {
        this.mpClient?.leaveWorld();
        if (!this.resetting) { this.checkAchievements(); saveState(true); }
      });
    }

    // Виртуальный джойстик
    this.joyBase = this.add.circle(80, this.scale.height - 80, 48, 0xffffff, 0.14)
      .setStrokeStyle(2, 0xffffff, 0.35).setScrollFactor(0).setDepth(110);
    this.joyKnob = this.add.circle(80, this.scale.height - 80, 22, 0xffffff, 0.45)
      .setScrollFactor(0).setDepth(111);

    this.input.on('pointerdown', (p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) => {
      if (this.invOpen || this.settingsOpen || this.buildMenuOpen || this.placing || over.length > 0 || this.joyPointerId !== null) return;
      if (!p.wasTouch && this.scale.width >= 700) return;
      this.joyPointerId = p.id;
      this.joyOrigin = { x: p.x, y: p.y };
      this.joyBase.setPosition(p.x, p.y).setVisible(true);
      this.joyKnob.setPosition(p.x, p.y).setVisible(true);
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (p.id !== this.joyPointerId) return;
      const maxR = 48;
      const dx = p.x - this.joyOrigin.x, dy = p.y - this.joyOrigin.y;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(dist, maxR);
      const ang = Math.atan2(dy, dx);
      this.joyKnob.setPosition(this.joyOrigin.x + Math.cos(ang) * clamped, this.joyOrigin.y + Math.sin(ang) * clamped);
      if (dist > 6) {
        const power = clamped / maxR;
        this.joyVec = { x: Math.cos(ang) * power, y: Math.sin(ang) * power };
      } else {
        this.joyVec = { x: 0, y: 0 };
      }
    });
    const endJoy = (p: Phaser.Input.Pointer) => {
      if (p.id !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.joyVec = { x: 0, y: 0 };
      this.resetJoyVisual();
    };
    this.input.on('pointerup', endJoy);
    this.input.on('pointerupoutside', endJoy);

    this.scale.on('resize', () => this.layoutUI());
    this.events.once('shutdown', () => {
      if (this.hudRoot) this.hudRoot.style.display = 'none';
      if (this.lvlEl) this.lvlEl.style.display = 'none';
      if (this.lvlBannerEl) this.lvlBannerEl.classList.remove('show');
      if (this.hotbarEl) this.hotbarEl.style.display = 'none';
      if (this.hotbarTipEl) this.hotbarTipEl.style.display = 'none';
      if (this.dockEl) this.dockEl.style.display = 'none';
      if (this.fullEl) this.fullEl.style.display = 'none';
      if (this.hammerEl) this.hammerEl.style.display = 'none';
      this.mpClient?.disconnect();
      this.mpClient = undefined;
    });
    this.buildExtras();
    this.buildForest();
    this.buildCarsWorld();
    this.buildCottageWorld();
    this.initMultiplayer();
    this.layoutUI();
    this.time.addEvent({ delay: 600, loop: true, callback: () => {
      if (this.place !== 'city') return;
      const far = this.spawnRing()[1] + 200;
      const farSq = far * far;
      const hx = this.hero.x, hy = this.hero.y;
      for (let i = this.piles.length - 1; i >= 0; i--) {
        const p = this.piles[i];
        const dx = p.x - hx, dy = p.y - hy;
        if (dx * dx + dy * dy >= farSq) {
          this.recyclePile(p);
          this.piles.splice(i, 1);
        }
      }
      const cap = this.targetPiles();
      const missing = cap - this.piles.length;
      const batch = this.activeEvent === 'subbotnik' ? 15 : 5;
      for (let i = 0; i < Math.min(batch, missing); i++) this.spawnPile();
    } });
  }

  touchUI?: boolean;
  isTouchUI() {
    return this.touchUI ??= this.scale.width < 700 || window.matchMedia('(pointer: coarse)').matches;
  }

  resetJoyVisual() {
    const showIdle = this.isTouchUI() && !this.menuOpen && !this.settingsOpen && !this.pauseOpen && this.place !== 'lift' && this.place !== 'hall';
    const compact = this.scale.width < 420;
    const x = compact ? 64 : 76;
    const y = this.scale.height - (compact ? 94 : 76);
    this.joyBase.setPosition(x, y).setVisible(showIdle);
    this.joyKnob.setPosition(x, y).setVisible(showIdle);
  }

  updateHammerBtn() {
    if (!this.hammerEl) return;
    const show = (this.place === 'flat' || (this.place === 'cottage' && state.cottage === 2)) && !this.menuOpen && !this.settingsOpen && !this.pauseOpen;
    this.hammerEl.style.display = show ? 'flex' : 'none';
    if (!show) return;
    this.hammerEl.className = this.placing ? 'hammer-btn cancel' : 'hammer-btn';
    this.hammerEl.innerHTML = this.placing
      ? '✕ Отмена'
      : '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" fill="currentColor" class="bi bi-hammer" viewBox="0 0 16 16"><path d="M9.972 2.508a.5.5 0 0 0-.16-.556l-.178-.129a5 5 0 0 0-2.076-.783C6.215.862 4.504 1.229 2.84 3.133H1.786a.5.5 0 0 0-.354.147L.146 4.567a.5.5 0 0 0 0 .706l2.571 2.579a.5.5 0 0 0 .708 0l1.286-1.29a.5.5 0 0 0 .146-.353V5.57l8.387 8.873A.5.5 0 0 0 14 14.5l1.5-1.5a.5.5 0 0 0 .017-.689l-9.129-8.63c.747-.456 1.772-.839 3.112-.839a.5.5 0 0 0 .472-.334"/></svg>';
    this.hammerEl.title = 'Стройка (B)';
  }

  buildHtmlHud() {
    if (!this.hudRoot) {
      this.hudRoot = document.createElement('div');
      this.hudRoot.className = 'hud-root';
      document.body.appendChild(this.hudRoot);

      this.hudBar = this.hudRoot.appendChild(document.createElement('div'));
      this.hudBar.className = 'hud-bar';

      const shopWrap = this.hudRoot.appendChild(document.createElement('div'));
      shopWrap.className = 'shop-wrap';
      this.shopToggleEl = shopWrap.appendChild(document.createElement('button'));
      this.shopToggleEl.className = 'shop-toggle';
      this.shopDotEl = document.createElement('span');
      this.shopDotEl.className = 'shop-dot';
      this.shopToggleEl.onclick = () => {
        if (this.settingsOpen) return;
        this.shopOpen = !this.shopOpen;
        this.layoutUI();
      };
      this.shopListEl = shopWrap.appendChild(document.createElement('div'));
      this.shopListEl.className = 'shop-list';
    }

    this.shopDefs = [
      { tab: 'gear', icon: 'detector', title: 'Металлоискатель', sub: () => 'Видит скрытое, выше шанс золота', price: () => state.detector ? 'Куплен' : `$${costs.detector()}`, done: () => state.detector,
        can: () => !state.detector && state.money >= costs.detector(),
        buy: () => { state.money -= costs.detector(); state.detector = true; } },
      { tab: 'gear', icon: 'magnet', title: 'Магнит', sub: () => 'Притягивает металл рядом', price: () => state.magnet ? 'Куплен' : `$${costs.magnet()}`, done: () => state.magnet,
        can: () => !state.magnet && state.money >= costs.magnet(),
        buy: () => { state.money -= costs.magnet(); state.magnet = true; } },
      { tab: 'gear', icon: 'bag', title: 'Рюкзак +5 кг', sub: () => `Вместимость: ${state.capacity} кг`, price: () => `$${costs.backpack()}`, done: () => false,
        can: () => state.money >= costs.backpack(),
        buy: () => { state.money -= costs.backpack(); state.capacity += 5; } },
      { tab: 'crew', icon: 'worker', title: 'Нанять сотрудника', sub: () => `В бригаде: ${state.workers} чел.`, price: () => `$${costs.worker()}`, done: () => false,
        can: () => state.money >= costs.worker(),
        buy: () => { state.money -= costs.worker(); state.workers++; ensureCrew();
          const w = state.crew[state.workers - 1];
          this.showToast(`Нанят ${w.name}\nСкорость ${Math.round(w.speed * 100)}%`); } },
      { tab: 'crew', icon: 'workerDet', title: 'Детектор сотруднику', sub: () => `Выдано: ${state.workerDetectors}/${state.workers}`, price: () => `$${costs.workerDet()}`, done: () => false,
        can: () => state.workerDetectors < state.workers && state.money >= costs.workerDet(),
        buy: () => { state.money -= costs.workerDet(); state.workerDetectors++; ensureCrew(); } },
      { tab: 'prod', icon: 'forest', title: 'Производство луков (Лес)', sub: () => state.bowUnlocked ? 'Автобус открыт на западе города' : 'Откроет автобус в Лес и 1 станок',
        price: () => state.bowUnlocked ? 'Открыто' : fmtUsd(BOW_UNLOCK_PRICE), done: () => state.bowUnlocked,
        can: () => !state.bowUnlocked && state.money >= BOW_UNLOCK_PRICE,
        buy: () => {
          state.money -= BOW_UNLOCK_PRICE;
          state.bowUnlocked = true;
          if (!state.bowBenches.length) state.bowBenches.push({ remainingMs: 0, ready: false });
          this.updateCityBusLabel();
          this.refreshBowBenches();
          audio.levelUp();
          haptics.notify('success');
          this.showToast('Производство луков открыто!\nСадитесь на автобус на западном краю карты.');
        } },
    ];

    this.shopListEl.replaceChildren();
    const tabsBar = this.shopListEl.appendChild(document.createElement('div'));
    tabsBar.className = 'shop-tabs';
    const tabDefs: { id: 'gear' | 'crew' | 'prod'; label: string; icon: UiIconName }[] = [
      { id: 'gear', label: 'Снаряж.', icon: 'bag' },
      { id: 'crew', label: 'Бригада', icon: 'worker' },
      { id: 'prod', label: 'Лес', icon: 'forest' },
    ];
    this.shopTabBtns = {} as Record<'gear' | 'crew' | 'prod', HTMLButtonElement>;
    tabDefs.forEach(t => {
      const tb = tabsBar.appendChild(document.createElement('button'));
      tb.className = 'shop-tab';
      tb.innerHTML = `${uiIcon(t.icon, 13)}<span>${t.label}</span>`;
      tb.onclick = () => {
        if (this.settingsOpen) return;
        this.shopTab = t.id;
        this.lastShopSnap = '';
        this.updateHtmlHud();
      };
      this.shopTabBtns[t.id] = tb;
    });

    this.shopRows = this.shopDefs.map(d => {
      const btn = this.shopListEl.appendChild(document.createElement('button'));
      btn.className = 'shop-row';
      const left = btn.appendChild(document.createElement('div'));
      left.className = 'shop-row-l';
      const ico = left.appendChild(document.createElement('span'));
      ico.className = 'shop-row-ico';
      ico.innerHTML = uiIcon(d.icon, 20);
      const txt = left.appendChild(document.createElement('div'));
      txt.style.minWidth = '0';
      txt.appendChild(document.createElement('b')).textContent = d.title;
      const sub = txt.appendChild(document.createElement('small'));
      const price = btn.appendChild(document.createElement('span'));
      price.className = 'shop-price';
      btn.onclick = () => {
        if (this.settingsOpen) return;
        if (d.can()) {
          d.buy();
          audio.buy();
          haptics.impact('light');
          this.save();
          this.updateHtmlHud();
          this.popHud('.hud-pill.money');
        } else if (!d.done()) {
          audio.error();
          haptics.notify('error');
        }
      };
      return { btn, sub, price, tab: d.tab };
    });

    if (!this.lvlEl) {
      this.lvlEl = document.createElement('div');
      this.lvlEl.className = 'lvl-bar';
      document.body.appendChild(this.lvlEl);
    }
    if (!this.lvlBannerEl) {
      this.lvlBannerEl = document.createElement('div');
      this.lvlBannerEl.className = 'lvl-banner';
      document.body.appendChild(this.lvlBannerEl);
    }

    if (!this.hotbarEl) {
      this.hotbarEl = document.createElement('div');
      this.hotbarEl.className = 'hotbar';
      document.body.appendChild(this.hotbarEl);
      this.hotbarCntEls = [];
      this.hotbarSlots = INV_KEYS.map((k, idx) => {
        const b = this.hotbarEl.appendChild(document.createElement('button'));
        b.className = 'hb-slot';
        b.title = `${INV_NAMES[k]} (${idx + 1})`;
        b.innerHTML = `<span class="hb-key">${idx + 1}</span>${invSlotIcon(k, 22)}<span class="hb-cnt"></span>`;
        this.hotbarCntEls.push(b.lastElementChild as HTMLSpanElement);
        b.onclick = () => {
          if (this.settingsOpen || this.pauseOpen || this.menuOpen || this.invOpen) return;
          this.selectHotbar(idx, true);
        };
        return b;
      });
    }
    if (!this.hotbarTipEl) {
      this.hotbarTipEl = document.createElement('div');
      this.hotbarTipEl.className = 'hb-tip';
      document.body.appendChild(this.hotbarTipEl);
    }

    if (!this.dockEl) {
      this.dockEl = document.createElement('div');
      this.dockEl.className = 'dock';
      document.body.appendChild(this.dockEl);

      this.dockActBtn = this.dockEl.appendChild(document.createElement('button'));
      this.dockActBtn.className = 'dock-btn act';
      this.dockActBtn.onclick = () => { if (!this.settingsOpen && !this.pauseOpen) this.hintAct?.(); };

      this.dockPauseBtn = this.dockEl.appendChild(document.createElement('button'));
      this.dockPauseBtn.className = 'dock-btn';
      this.dockPauseBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><path d="M5.5 3.5A1.5 1.5 0 0 1 7 5v6a1.5 1.5 0 0 1-3 0V5a1.5 1.5 0 0 1 1.5-1.5m5 0A1.5 1.5 0 0 1 12 5v6a1.5 1.5 0 0 1-3 0V5a1.5 1.5 0 0 1 1.5-1.5"/></svg>Пауза`;
      this.dockPauseBtn.onclick = () => { if (!this.settingsOpen && !this.menuOpen) this.openPause(); };

      this.dockTreeBtn = this.dockEl.appendChild(document.createElement('button'));
      this.dockTreeBtn.className = 'dock-btn tree';
      this.dockTreeBtn.onclick = () => { if (!this.settingsOpen && !this.pauseOpen) this.openTree(); };

      const bagBtn = this.dockEl.appendChild(document.createElement('button'));
      bagBtn.className = 'dock-btn bag';
      bagBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1a2.5 2.5 0 0 1 2.5 2.5V4h-5v-.5A2.5 2.5 0 0 1 8 1m3.5 3v-.5a3.5 3.5 0 1 0-7 0V4H1v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V4z"/></svg>Рюкзак (E)`;
      bagBtn.onclick = () => { if (!this.settingsOpen && !this.pauseOpen) this.openInventory(this.nearCabinet()); };
    }
  }

  updateHtmlHud() {
    if (!this.hudBar) return;
    const w = this.scale.width;
    const narrow = w < 600;
    const compact = w < 420;
    const miniW = compact ? 104 : narrow ? 136 : 180;
    this.hudBar.style.maxWidth = `${Math.max(170, w - miniW - 28)}px`;
    if (this.shopToggleEl?.parentElement) this.shopToggleEl.parentElement.style.display = this.place === 'city' ? 'flex' : 'none';

    if (this.place === 'forest') {
      const axe = AXES[state.axeLevel];
      const readyCnt = state.bowBenches.filter(b => b.ready).length;
      const busyCnt = state.bowBenches.filter(b => !b.ready && b.remainingMs > 0).length;
      const snap = `F|${Math.floor(state.money)}|${state.wood}|${state.bows}|${state.axeLevel}|${readyCnt}|${busyCnt}|${this.onlineCount}`;
      if (snap !== this.lastHudSnap) {
        this.lastHudSnap = snap;
        this.hudBar.innerHTML =
          `<span class="hud-pill money">${uiIcon('coins', 15)}${fmtUsd(state.money)}</span>` +
          `<span class="hud-pill hud-wood" style="color:#d7a97b;border-color:#6d4c41">${invSlotIcon('wood', 14)}${state.wood}</span>` +
          `<span class="hud-pill hud-bows" style="color:#ffd54f;border-color:#9e7818">${invSlotIcon('bows', 14)}${state.bows}</span>` +
          `<span class="hud-pill" style="color:${axe.color}">${uiIcon('axe', 14, axe.color)}${axe.name}</span>` +
          (readyCnt > 0 ? `<span class="hud-pill" style="background:#1b5e20;border-color:#66bb6a;color:#fff">${invSlotIcon('bows', 13)}Готово: ${readyCnt}</span>` : busyCnt > 0 ? `<span class="hud-pill rate">${uiIcon('bench', 13)}В работе: ${busyCnt}</span>` : '') +
          `<span class="hud-pill" style="color:#80deea;border-color:#26a69a"><i style="width:7px;height:7px;border-radius:50%;background:#69f0ae;display:inline-block"></i>Онлайн: ${this.onlineCount}</span>`;
      }
      return;
    }

    const bw = this.bagWeight();
    const pct = Math.min(100, Math.round((bw / Math.max(1, state.capacity)) * 100));
    const barCol = pct >= 100 ? '#ff5252' : pct >= 75 ? '#ffca28' : '#69f0ae';
    const evSec = this.activeEvent ? Math.ceil(this.eventMs / 1000) : 0;
    const enSec = state.energyMs > 0 ? Math.ceil(state.energyMs / 1000) : 0;
    const dc = this.driving >= 0 ? state.cars[this.driving] : undefined;
    const dcW = dc ? stockW(dc.trunk) : 0;
    const snap = `C|${Math.floor(state.money)}|${workerRate().toFixed(1)}|${bw}/${state.capacity}|${KEYS.map(k => this.bag[k]).join(',')}|${this.activeEvent ?? ''}:${evSec}|${enSec}|${this.onlineCount}|${dc ? dc.kind + dcW : ''}`;
    if (snap !== this.lastHudSnap) {
      this.lastHudSnap = snap;
      const enPct = enSec > 0 ? Math.min(100, Math.round((state.energyMs / ENERGY_DURATION_MS) * 100)) : 0;
      const evPct = this.activeEvent ? Math.min(100, Math.round((this.eventMs / CITY_EVENTS[this.activeEvent].durMs) * 100)) : 0;
      const evIco: UiIconName = this.activeEvent === 'buyer' ? 'buyer' : this.activeEvent === 'rain' ? 'rain' : 'broom';
      this.hudBar.innerHTML =
        `<span class="hud-pill money">${uiIcon('coins', 15)}${fmtUsd(state.money)}</span>` +
        `<span class="hud-pill rate">+$${workerRate().toFixed(1)}/с</span>` +
        `<span class="hud-bag">${uiIcon('bag', 14)}${bw}/${state.capacity} кг<span class="hud-bag-bar"><i style="width:${pct}%;background:${barCol}"></i></span></span>` +
        (dc ? `<span class="hud-pill" style="color:#ffcc80;border-color:#8d6e63">${uiIcon('bag', 13, '#ffcc80')}Багажник ${dcW}/${CAR_DEFS[dc.kind].trunk} кг</span>` : '') +
        `<span class="hud-pill" style="color:#80deea;border-color:#26a69a"><i style="width:7px;height:7px;border-radius:50%;background:#69f0ae;display:inline-block"></i>Онлайн: ${this.onlineCount}</span>` +
        (enSec > 0 ? `<span class="hud-buff en"><span class="hud-buff-row">${uiIcon('bolt', 12)}${enSec}с</span><span class="hud-buff-bar"><i style="width:${enPct}%;background:#ffa726"></i></span></span>` : '') +
        (this.activeEvent ? `<span class="hud-buff ev"><span class="hud-buff-row">${uiIcon(evIco, 12)}${CITY_EVENTS[this.activeEvent].hud} ${evSec}с</span><span class="hud-buff-bar"><i style="width:${evPct}%;background:#b388ff"></i></span></span>` : '') +
        `<div class="hud-metals">${KEYS.map(k => `<span class="hud-m">${invSlotIcon(k, 13)}${this.bag[k]}</span>`).join('')}</div>`;
    }

    const shopSnap = `${this.shopOpen}|${this.shopTab}|${Math.floor(state.money)}|${state.detector}|${state.magnet}|${state.capacity}|${state.workers}|${state.workerDetectors}|${state.bowUnlocked}`;
    if (shopSnap !== this.lastShopSnap) {
      this.lastShopSnap = shopSnap;
      this.shopListEl.style.display = this.shopOpen ? 'flex' : 'none';
      this.shopToggleEl.textContent = this.shopOpen ? 'Магазин ▲ ' : 'Магазин ▼ ';
      this.shopToggleEl.appendChild(this.shopDotEl);
      (['gear', 'crew', 'prod'] as const).forEach(tid => {
        if (this.shopTabBtns[tid]) this.shopTabBtns[tid].className = `shop-tab${this.shopTab === tid ? ' active' : ''}`;
      });
      let anyCan = false;
      this.shopDefs.forEach((d, i) => {
        const r = this.shopRows[i];
        const can = d.can(), done = d.done();
        if (can) anyCan = true;
        r.btn.style.display = r.tab === this.shopTab ? 'flex' : 'none';
        r.btn.className = `shop-row ${done ? 'done' : can ? 'can' : 'off'}`;
        r.sub.textContent = d.sub();
        r.price.innerHTML = done ? d.price() : `${uiIcon('coins', 12)} ${d.price()}`;
      });
      this.shopDotEl.style.display = anyCan && !this.shopOpen ? 'inline-block' : 'none';
    }

    const sp = skillPoints();
    const dockSnap = `${this.isTouchUI()}|${sp}|${this.hintLabelActive ?? ''}`;
    if (dockSnap !== this.lastDockSnap) {
      this.lastDockSnap = dockSnap;
      this.dockPauseBtn.style.display = this.isTouchUI() ? 'inline-flex' : 'none';
      this.dockTreeBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><path d="M3.612 15.443c-.386.198-.824-.149-.746-.592l.83-4.73L.173 6.765c-.329-.314-.158-.888.283-.95l4.898-.696L7.538.792c.197-.39.73-.39.927 0l2.184 4.327 4.898.696c.441.062.612.636.282.95l-3.522 3.356.83 4.73c.078.443-.36.79-.746.592L8 13.187l-4.389 2.256z"/></svg>Навыки (G)${sp > 0 ? `<span class="dock-badge">${sp}</span>` : ''}`;
      if (this.isTouchUI() && this.hintLabelActive) {
        this.dockActBtn.style.display = 'inline-flex';
        this.dockActBtn.textContent = this.hintLabelActive;
      } else {
        this.dockActBtn.style.display = 'none';
      }
    }
  }

  hintLabelActive = '';

  layoutUI() {
    this.touchUI = undefined;
    this.updateNight();
    if (this.place === 'flat') this.frameFlat();
    if (isInterior(this.place)) this.frameInterior();
    const inWorld = (this.place === 'city' || this.place === 'forest') && !this.menuOpen && !this.settingsOpen && !this.pauseOpen;
    const inPlay = !this.menuOpen && !this.settingsOpen && !this.pauseOpen && this.place !== 'lift' && this.place !== 'hall';
    if (this.hudRoot) this.hudRoot.style.display = inWorld ? 'flex' : 'none';
    if (this.dockEl) this.dockEl.style.display = inPlay ? 'flex' : 'none';
    if (this.lvlEl) this.lvlEl.style.display = inPlay ? 'flex' : 'none';
    if (this.hotbarEl) this.hotbarEl.style.display = inPlay ? 'flex' : 'none';
    if (!inPlay && this.hotbarTipEl) this.hotbarTipEl.style.display = 'none';
    if (inPlay) this.updateHotbar();
    this.updateHammerBtn();
    this.updateBenchZone();
    this.night?.setSize(this.scale.width, this.scale.height);
    this.nightVignette?.setDisplaySize(this.scale.width, this.scale.height);
    if (inWorld) this.updateHtmlHud();
    if (this.joyPointerId === null) this.resetJoyVisual();
    if (tg?.BackButton) {
      if (this.menuOpen) tg.BackButton.hide?.();
      else tg.BackButton.show?.();
    }
    this.redrawMinimapBg();
    this.layoutSettings();
  }

  // ---------- Миникарта ----------
  miniBg!: Phaser.GameObjects.Graphics;
  miniHero!: Phaser.GameObjects.Arc;
  miniGar: Phaser.GameObjects.Rectangle[] = [];
  miniBounds = { x: 0, y: 0, mw: 0, mh: 0, sx: 0, sy: 0 };
  lastMiniKey = '';

  miniImg?: Phaser.GameObjects.Image;
  miniNorth?: Phaser.GameObjects.Text;
  miniBuyer?: Phaser.GameObjects.Arc;
  buildMinimap() {
    this.miniBg = this.add.graphics().setScrollFactor(0).setDepth(108);
    this.miniGar = GARAGES.map(() => this.add.rectangle(0, 0, 4, 4, 0x78909c).setScrollFactor(0).setDepth(109));
    this.miniBuyer = this.add.circle(0, 0, 4.5, 0xffd54f).setStrokeStyle(1.5, 0xffffff).setScrollFactor(0).setDepth(109.5).setVisible(false);
    this.miniHero = this.add.circle(0, 0, 2.5, 0x29b6f6).setStrokeStyle(1, 0xffffff).setScrollFactor(0).setDepth(110);
    this.miniNorth = this.add.text(0, 0, 'N', {
      fontSize: '10px', fontStyle: 'bold', color: '#e8f5e9',
      backgroundColor: '#1b262c', padding: { x: 4, y: 1 },
    }).setOrigin(0.5).setScrollFactor(0).setDepth(111).setVisible(false);
  }

  miniMode = '';
  redrawMinimapBg() {
    if (!this.miniBg) return;
    const g = this.miniBg.clear();
    this.lastMiniKey = '';
    const isWorld = this.place === 'city' || this.place === 'forest';
    this.miniImg?.setVisible(isWorld);
    if (!isWorld) {
      this.miniHero?.setVisible(false);
      this.miniNorth?.setVisible(false);
      this.miniBuyer?.setVisible(false);
      this.miniGar.forEach(r => r.setVisible(false));
      return;
    }
    const w = this.scale.width;
    const mw = w < 420 ? 104 : w < 600 ? 136 : 180;
    const mapW = this.place === 'forest' ? FOREST.w : this.W;
    const mapH = this.place === 'forest' ? FOREST.h : this.H;
    const mh = Math.round(mw * (mapH / mapW));
    const x = 1, y = 1, left = w - mw - 10, top = 52;
    const sx = mw / mapW, sy = mh / mapH;
    this.miniBounds = { x: left, y: top, mw, mh, sx, sy };
    this.miniHero.setVisible(true);
    this.miniNorth?.setPosition(left + mw / 2, top - 1).setVisible(true);
    if (this.place === 'city') {
      this.miniBuyer?.setPosition(left + BUYER_POS.x * sx, top + BUYER_POS.y * sy);
      this.miniGar.forEach((r, i) => r.setPosition(left + GARAGES[i].x * sx, top + GARAGES[i].y * sy).setVisible(true));
    } else {
      this.miniBuyer?.setVisible(false);
      this.miniGar.forEach(r => r.setVisible(false));
    }
    this.miniMask = -1;
    const modeKey = `${this.place}:${mw}:${mh}`;
    if (this.miniImg && this.miniMode === modeKey) {
      this.miniImg.setPosition(left - 1, top - 1).setVisible(true);
      return;
    }
    this.miniMode = modeKey;

    if (this.place === 'forest') {
      g.fillStyle(0x1f3d24, 0.94).fillRect(x, y, mw, mh);
      // Тропинки леса
      g.fillStyle(0x73583c, 0.9);
      g.fillRect(x + 40 * sx, y + 1766 * sy, (FOREST.w - 220) * sx, Math.max(2, 68 * sy));
      g.fillRect(x + 380 * sx, y + 260 * sy, Math.max(2, 84 * sx), (FOREST.h - 520) * sy);
      g.fillRect(x + 2400 * sx, y + 360 * sy, Math.max(2, 72 * sx), (FOREST.h - 720) * sy);
      // База (настил, лавка, автобус)
      g.fillStyle(0x8d6e63).fillRect(x + 250 * sx, y + 1626 * sy, Math.max(6, 344 * sx), Math.max(4, 220 * sy));
      g.fillStyle(0xff9800).fillCircle(x + (FOREST_SHOP_POS.x - FOREST.x) * sx, y + (FOREST_SHOP_POS.y - FOREST.y) * sy, 3.2);
      g.fillStyle(0xfdd835).fillRect(x + (BUS_FOREST_POS.x - FOREST.x - 50) * sx, y + (BUS_FOREST_POS.y - FOREST.y - 24) * sy, Math.max(6, 100 * sx), Math.max(4, 48 * sy));
      g.lineStyle(2, 0x66bb6a, 0.9).strokeRect(x, y, mw, mh);
    } else {
      g.fillStyle(0x1b262c, 0.92).fillRect(x, y, mw, mh);
      g.fillStyle(0x1d3b24, 0.9)
        .fillRect(x, y + PARK_RECT.y * sy, PARK_RECT.x * sx, (this.H - PARK_RECT.y) * sy)
        .fillRect(x + (PARK_RECT.x + PARK_RECT.w) * sx, y + PARK_RECT.y * sy, (this.W - PARK_RECT.x - PARK_RECT.w) * sx, (this.H - PARK_RECT.y) * sy);
      g.fillStyle(0x455a64, 0.9);
      VX.forEach(v => g.fillRect(x + (v - ROAD / 2) * sx, y, Math.max(2, ROAD * sx), (CITY_AREA_H + ROAD / 2) * sy));
      HY.forEach(h => g.fillRect(x, y + (h - ROAD / 2) * sy, mw, Math.max(2, ROAD * sy)));
      g.fillStyle(0x607d8b, 0.92).fillRect(x + FACTORY_RECT.x * sx, y + FACTORY_RECT.y * sy, FACTORY_RECT.w * sx, FACTORY_RECT.h * sy);
      g.fillStyle(0x4caf50, 0.92).fillRect(x + PARK_RECT.x * sx, y + PARK_RECT.y * sy, PARK_RECT.w * sx, PARK_RECT.h * sy);
      g.fillStyle(0x29b6f6, 0.9).fillEllipse(x + PARK_POND.x * sx, y + PARK_POND.y * sy, PARK_POND.rx * 2 * sx, PARK_POND.ry * 2 * sy);
      g.fillStyle(0x00e676).fillRect(x + (DEPOT.x - 80) * sx, y + (DEPOT.y - 50) * sy, Math.max(6, 160 * sx), Math.max(5, 100 * sy));
      g.fillStyle(0xe57373).fillCircle(x + HOUSE_DOOR.x * sx, y + HOUSE_DOOR.y * sy, 3.5);
      g.fillStyle(0xff9800).fillCircle(x + KIOSK.x * sx, y + KIOSK.y * sy, 3);
      g.fillStyle(0xfdd835).fillRect(x + (BUS_CITY_POS.x - 50) * sx, y + (BUS_CITY_POS.y - 25) * sy, Math.max(6, 100 * sx), Math.max(4, 50 * sy));
      g.lineStyle(2, 0x4caf50, 0.9).strokeRect(x, y, mw, mh);
    }
    this.miniImg?.destroy();
    if (this.textures.exists('minibg')) this.textures.remove('minibg');
    g.generateTexture('minibg', mw + 2, mh + 2);
    g.clear();
    this.miniImg = this.add.image(left - 1, top - 1, 'minibg').setOrigin(0, 0).setScrollFactor(0).setDepth(108);
  }

  miniMask = -1;
  drawMinimapDynamic() {
    if (this.place !== 'city' && this.place !== 'forest') return;
    const { x, y, sx, sy } = this.miniBounds;
    if (this.place === 'forest') {
      this.miniHero.setPosition(x + (this.hero.x - FOREST.x) * sx, y + (this.hero.y - FOREST.y) * sy);
      return;
    }
    this.miniHero.setPosition(x + this.hero.x * sx, y + this.hero.y * sy);
    if (this.miniBuyer) {
      const hasBuyer = this.activeEvent === 'buyer';
      this.miniBuyer.setVisible(hasBuyer);
      if (hasBuyer) {
        const pulse = 0.85 + Math.sin(this.time.now / 180) * 0.35;
        this.miniBuyer.setScale(pulse);
      }
    }
    let mask = 0;
    for (let i = 0; i < state.garageCooldowns.length; i++) if (state.garageCooldowns[i] <= 0) mask |= 1 << i;
    if (mask === this.miniMask) return;
    this.miniMask = mask;
    for (let i = 0; i < this.miniGar.length; i++) this.miniGar[i].setFillStyle(mask & (1 << i) ? 0xfdd835 : 0x78909c);
  }

  // ---------- Сигнал «Рюкзак полон» ----------
  fullText!: Phaser.GameObjects.Text;
  fullArrow!: Phaser.GameObjects.Triangle;
  wasFull = false;

  fullEl!: HTMLDivElement;

  buildFullSignal() {
    if (!this.fullEl) {
      this.fullEl = document.body.appendChild(document.createElement('div'));
      this.fullEl.className = 'full-pill';
      this.fullEl.textContent = 'Рюкзак полон! Неси металл в приём';
    }
    this.fullArrow = this.add.triangle(0, 0, 0, 0, 20, 10, 0, 20, 0xff5252)
      .setStrokeStyle(2, 0xffffff).setDepth(11).setVisible(false);
  }

  updateFullSignal() {
    const full = this.bagWeight() >= state.capacity;
    const outside = this.place === 'city' && !this.menuOpen && !this.settingsOpen && !this.pauseOpen;
    if (full && !this.wasFull) {
      audio.tone(330, 0, 0.15, 'square', 0.12);
      audio.tone(247, 0.18, 0.25, 'square', 0.12);
    }
    this.wasFull = full;
    if (this.fullEl) this.fullEl.style.display = full && outside ? 'block' : 'none';
    const { x, y } = this.hero;
    const dx = DEPOT.x - x, dy = DEPOT.y - y;
    const far = dx * dx + dy * dy > 120 * 120;
    const a = Math.atan2(dy, dx);
    this.fullArrow.setPosition(x + Math.cos(a) * 36, y + Math.sin(a) * 36).setRotation(a).setVisible(full && far && outside);
  }

  // ---------- Сброс прогресса ----------
  resetArmed = false;
  resetting = false;
  resetTimer?: Phaser.Time.TimerEvent;

  disarmReset() {
    this.resetTimer?.remove();
    const wasArmed = this.resetArmed;
    this.resetArmed = false;
    if (wasArmed && this.settingsOpen) this.renderSettings();
  }

  resetProgress() {
    if (!this.resetArmed) {
      this.resetArmed = true;
      this.resetTimer = this.time.delayedCall(4000, () => this.disarmReset());
      return;
    }
    this.resetting = true;
    const { volume, musicVol, sfxVol, muted, haptics: hap, vfx, snowCover, snowfall, antialias, ecoMode, mpMode, playerId, playerName } = state;
    const resetJson = JSON.stringify({ volume, musicVol, sfxVol, muted, haptics: hap, vfx, snowCover, snowfall, antialias, ecoMode, mpMode, playerId, playerName, tutorialDone: true, lastSeen: Date.now() });
    if (isTgMiniApp) {
      tgCloudReady = true;
      cloudPush(resetJson, true, () => window.location.reload(), true);
      return;
    }
    safeSetItem(SAVE, resetJson);
    try { localStorage.removeItem(BOX_KEY); } catch { /* ignore */ }
    window.location.reload();
  }

  // ---------- Дом: вид от первого лица ----------
  riding = false;
  floor = 1;
  homeEl!: HTMLDivElement;

  cabinets: { x: number; y: number }[] = [];
  cabinetZones: Phaser.GameObjects.Zone[] = [];
  benchPos: { x: number; y: number }[] = [];
  benchZones: Phaser.GameObjects.Zone[] = [];
  shelfPos: { x: number; y: number }[] = [];
  shelfZones: Phaser.GameObjects.Zone[] = [];
  flatG!: Phaser.GameObjects.Graphics;
  flatRects: number[][] = [];
  flatSolids: Phaser.Geom.Rectangle[] = [];
  flatScale = 1;
  hallX = 240;

  buildFlat() {
    this.flatG = this.add.graphics().setDepth(2);
    [0, 1, 2].forEach(i => {
      this.cabinets.push({ x: 0, y: 0 });
      const zone = this.add.zone(0, 0, 40, 34).setInteractive({ useHandCursor: true }).on('pointerdown', () => {
        if (this.place !== 'flat' || this.placing || this.buildMenuOpen || this.settingsOpen) return;
        if (this.cabinetDistance(i) > 70) this.showToast('Подойдите ближе к тумбочке');
        else this.openInventory(i);
      });
      this.cabinetZones.push(zone);
    });
  }

  updateBenchZone() {
    this.benchZones.forEach((z, i) => {
      if (z.input) z.input.enabled = this.place === 'flat' && i < this.benchPos.length && !this.placing;
    });
    this.shelfZones.forEach((z, i) => {
      if (z.input) z.input.enabled = this.place === 'flat' && i < this.shelfPos.length && !this.placing;
    });
  }

  resolveFlatSpot(nx: number, ny: number, W: number, H: number, bw: number, bh: number) {
    const hw = bw / 2, hh = bh / 2;
    const tx = Phaser.Math.Clamp(nx * W, hw + 1, W - hw - 1);
    const ty = Phaser.Math.Clamp(ny * H, hh + 1, H - hh - 1);
    const free = (x: number, y: number) => {
      if (Math.hypot(x - (this.hallX + 45), y - (H - 32)) < 48) return false;
      const spot = new Phaser.Geom.Rectangle(x - hw, y - hh, bw, bh);
      return !this.flatRects.some(([a, b, c, d]) =>
        Phaser.Geom.Intersects.RectangleToRectangle(spot, new Phaser.Geom.Rectangle(a, b, c, d)));
    };
    if (free(tx, ty)) return { x: tx, y: ty };
    let best = { x: tx, y: ty }, bestD = Infinity;
    for (let gx = hw + 2; gx <= W - hw - 2; gx += 12) {
      for (let gy = hh + 2; gy <= H - hh - 2; gy += 12) {
        const d = (gx - tx) * (gx - tx) + (gy - ty) * (gy - ty);
        if (d < bestD && free(gx, gy)) { bestD = d; best = { x: gx, y: gy }; }
      }
    }
    return best;
  }

  drawFlat(W: number, H: number) {
    const g = this.flatG.clear();
    this.flatRects = [];
    const bx = this.hallX = Math.round(W * 0.5);
    const L = Math.max(Math.round(W * 0.66), bx + 90);
    const S = Math.round(H * 0.62);
    const floor = (x: number, y: number, w: number, h: number, color: number) => g.fillStyle(color).fillRect(x, y, w, h);
    floor(0, 0, L, S, 0xc89f6e);
    floor(L, 0, W - L, S, 0xd7dde0);
    floor(0, S, bx, H - S, 0xb39ac4);
    floor(bx, S, 90, H - S, 0xa1887f);
    floor(bx + 90, S, W - bx - 90, H - S, 0x9fd3dc);
    // гостиная-пристройка слева (локальные x от -E до 0, только верхняя половина)
    const E = this.flatLivingE();
    const ld = Math.round(S / 2 - 35);
    this.flatLivingDoorY = ld + 35;
    if (E) {
      floor(-E, 0, E, S, 0xc49a6c);
      g.fillStyle(0xb38a5e);
      for (let yy = 12; yy < S; yy += 14) g.fillRect(-E, yy, E, 2);
      for (let yy = 12, n = 0; yy < S; yy += 14, n++) g.fillRect(-E + ((n * 37) % (E - 20)) + 10, yy - 12, 2, 12);
      floor(-8, ld, 8, 70, 0xa1887f);
    }

    const kd = Math.round(S * 0.35), d = S + Math.round((H - S) * 0.3);
    [[-8 - E, -8, W + 16 + E, 8],
      ...(E ? [[-8, 0, 8, ld], [-8, ld + 70, 8, S - ld - 66], [-8, S, 8, H - S], [-E - 8, 0, 8, S + 4], [-E - 8, S - 4, E, 8]] : [[-8, 0, 8, H]]),
      [W, 0, 8, H], [-8, H, bx + 27, 8], [bx + 71, H, W - bx - 63, 8],
      [0, S - 4, bx + 10, 8], [bx + 80, S - 4, W - bx - 80, 8], [L - 4, 0, 8, kd], [L - 4, kd + 75, 8, S - kd - 75],
      [bx - 4, S, 8, d - S], [bx - 4, d + 70, 8, H - d - 70], [bx + 86, S, 8, d - S], [bx + 86, d + 70, 8, H - d - 70]].forEach(r => {
      g.fillStyle(0x37474f).fillRect(r[0], r[1], r[2], r[3]);
      this.flatRects.push(r);
    });
    if (E) {
      // окна гостиной и пустота под ней (туда не пройти)
      g.fillStyle(0x90caf9).fillRect(-E + 28, -7, 40, 5).fillRect(-E + 92, -7, 40, 5);
      g.fillStyle(0xe3f2fd).fillRect(-E + 30, -6, 12, 2).fillRect(-E + 94, -6, 12, 2);
      this.flatRects.push([-E - 8, S + 4, E, H - S + 4]);
    }
    this.flatWallCount = this.flatRects.length;
    g.fillStyle(0x5d4037).fillRect(bx + 19, H - 4, 52, 12);

    this.flatPlan = [];
    const item = (key: string, x: number, y: number, w: number, h: number) => {
      this.flatPlan.push({ key, x, y, w, h });
      this.flatRects.push([x, y, w, h]);
    };
    const tx = (L + W) / 2 - 30;
    item('counter', W - 150, 4, 146, 32);
    item('fridge', W - 40, 44, 36, 46);
    item('table', tx, S - 62, 60, 38);
    item('chair', tx - 18, S - 53, 14, 20);
    item('chair', tx + 64, S - 53, 14, 20);
    item('bed', 58, H - 72, 44, 68);
    item('wardrobe', bx - 130, S + 8, 100, 24);
    item('monitor', 58, S + 6, 40, 20);
    this.monitorPos = { x: 78, y: S + 16 };
    item('tub', W - 134, H - 46, 130, 42);
    item('toilet', W - 47, S + 6, 42, 56);
    item('sink', bx + 110, S + 8, 40, 24);
    [[10, S + 10], [10, H - 82], [118, H - 38]].forEach(([x, y], i) => {
      item('cabinet', x, y, 40, 34);
      this.cabinets[i] = { x: x + 20, y: y + 17 };
    });
    this.benchPos = [];
    state.benches.forEach(b => {
      const pos = this.resolveFlatSpot(b.x, b.y, W, H, 44, 36);
      this.benchPos.push(pos);
      item('bench', pos.x - 22, pos.y - 18, 44, 36);
    });
    this.shelfPos = [];
    state.shelves.forEach(sh => {
      const pos = this.resolveFlatSpot(sh.x, sh.y, W, H, 40, 28);
      this.shelfPos.push(pos);
      item('shelf', pos.x - 20, pos.y - 14, 40, 28);
    });
    // мебель (доли всей ширины вместе с гостиной); ковёр не мешает ходить и лежит под мебелью
    state.furniture.forEach(f => {
      if (f.home !== 'flat') return;
      const d = FURN[f.kind];
      const pos = this.resolveFurnSpot(f.x * (W + E) - E, f.y * H, W, H, d.w, d.h, !d.solid);
      if (d.solid) item(`furn-${f.kind}`, pos.x - d.w / 2, pos.y - d.h / 2, d.w, d.h);
      else this.flatPlan.push({ key: `furn-${f.kind}`, x: pos.x - d.w / 2, y: pos.y - d.h / 2, w: d.w, h: d.h, d: 2.5 });
    });
  }

  flatPlan: { key: string; x: number; y: number; w: number; h: number; d?: number }[] = [];
  flatWallCount = 0;
  flatLivingDoorY = 0;
  flatArt: Phaser.GameObjects.Image[] = [];
  benchGhost?: Phaser.GameObjects.Image;

  placeFlatArt(k: number) {
    this.flatPlan.forEach((f, i) => {
      const img = this.flatArt[i] ??= this.add.image(0, 0, f.key).setOrigin(0, 0).setDepth(3);
      img.setTexture(f.key).setPosition(FLAT.x + f.x * k, FLAT.y + f.y * k).setDisplaySize(f.w * k, f.h * k).setDepth(f.d ?? 3).setVisible(true);
    });
    this.flatArt.slice(this.flatPlan.length).forEach(img => img.setVisible(false));
  }

  storagePos(id: number) {
    return id < 3 ? this.cabinets[id] : this.shelfPos[id - 3] ?? null;
  }

  storageDistance(id: number) {
    const pos = this.storagePos(id);
    if (!pos) return Infinity;
    const k = this.flatG;
    return Math.hypot((this.hero.x - FLAT.x) / k.scaleX - pos.x, (this.hero.y - FLAT.y) / k.scaleY - pos.y);
  }

  cabinetDistance(i: number) {
    return this.storageDistance(i);
  }

  storageStock(id: number): StorageStock | null {
    return id < 3 ? state.boxes[id] ?? null : state.shelves[id - 3]?.stock ?? null;
  }

  storageCap(id: number): number {
    return id < 3 ? BOX_CAP : SHELF_CAP;
  }

  storageName(id: number): string {
    return id < 3 ? `Тумбочка ${id + 1}` : `Стеллаж ${id - 2}`;
  }

  allStorages(): Stock[] {
    return [...state.boxes, ...state.shelves.map(s => s.stock)];
  }

  benchDistance(i: number) {
    const pos = this.benchPos[i];
    if (!pos) return Infinity;
    const k = this.flatG;
    return Math.hypot((this.hero.x - FLAT.x) / k.scaleX - pos.x, (this.hero.y - FLAT.y) / k.scaleY - pos.y);
  }

  nearBench(): number {
    if (this.place !== 'flat') return -1;
    let best = -1, bestD = 75;
    for (let i = 0; i < this.benchPos.length; i++) {
      const d = this.benchDistance(i);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  frameFlat() {
    const E = this.flatLivingE();
    const sw = this.scale.width - 16, sh = this.scale.height - 112;
    const k = Math.max(0.3, Math.min(sw / (496 + E), sh / 456));
    const W = Math.max(480, sw / k - 16 - E), H = Math.max(440, sh / k - 16);
    const fa = this.flatArea();
    const px = Phaser.Math.Clamp((this.hero.x - fa.x) / fa.w, 0.04, 0.96);
    const py = Phaser.Math.Clamp((this.hero.y - fa.y) / fa.h, 0.04, 0.96);
    FLAT.x = FLAT_X0 + E * k;
    this.drawFlat(W, H);
    this.flatG.setPosition(FLAT.x, FLAT.y).setScale(k);
    this.placeFlatArt(k);
    FLAT.w = W * k; FLAT.h = H * k;
    this.flatScale = k * 1.1;
    this.flatSolids = this.flatRects.map(([x, y, w, h]) =>
      new Phaser.Geom.Rectangle(FLAT.x + x * k, FLAT.y + y * k, w * k, h * k));
    this.cabinetZones.forEach((z, i) =>
      z.setPosition(FLAT.x + this.cabinets[i].x * k, FLAT.y + this.cabinets[i].y * k).setScale(k));
    this.monitorZone.setPosition(FLAT.x + this.monitorPos.x * k, FLAT.y + this.monitorPos.y * k).setScale(k);
    this.benchPos.forEach((pos, i) => {
      let z = this.benchZones[i];
      if (!z) {
        const idx = i;
        z = this.add.zone(0, 0, 44, 36).setInteractive({ useHandCursor: true }).on('pointerdown', () => {
          if (this.place !== 'flat' || this.placing || this.buildMenuOpen || this.settingsOpen) return;
          if (this.benchDistance(idx) > 75) this.showToast('Подойдите ближе к станку');
          else { this.activeBenchIdx = idx; this.openModal('bench'); }
        });
        this.benchZones[i] = z;
      }
      z.setPosition(FLAT.x + pos.x * k, FLAT.y + pos.y * k).setScale(k);
    });
    this.shelfPos.forEach((pos, i) => {
      let z = this.shelfZones[i];
      if (!z) {
        const idx = i;
        z = this.add.zone(0, 0, 40, 28).setInteractive({ useHandCursor: true }).on('pointerdown', () => {
          if (this.place !== 'flat' || this.placing || this.buildMenuOpen || this.settingsOpen) return;
          if (this.storageDistance(3 + idx) > 70) this.showToast('Подойдите ближе к стеллажу');
          else this.openInventory(3 + idx);
        });
        this.shelfZones[i] = z;
      }
      z.setPosition(FLAT.x + pos.x * k, FLAT.y + pos.y * k).setScale(k);
    });
    this.updateBenchZone();
    const fb = this.flatArea();
    this.hero.setPosition(fb.x + px * fb.w, fb.y + py * fb.h).setScale(this.flatScale);
    if (this.blocked(this.hero.x, this.hero.y, 10 * this.flatScale)) {
      this.hero.setPosition(FLAT.x + (this.hallX + 45) * k, FLAT.y + FLAT.h - 40 * k);
    }
    const cam = this.cameras.main;
    cam.stopFollow();
    cam.centerOn(fb.x + fb.w / 2, fb.y + fb.h / 2);
  }

  enterFlat() {
    this.cameras.main.setVisible(true);
    this.cameras.main.fadeIn(180, 12, 16, 20);
    this.place = 'flat';
    this.clearVfx();
    this.homeEl.style.display = 'none';
    this.input.enabled = true;
    this.cameras.main.removeBounds();
    this.shopOpen = false;
    this.layoutUI();
    const k = this.flatG.scaleX;
    this.hero.setPosition(FLAT.x + (this.hallX + 45) * k, FLAT.y + FLAT.h - 40 * k);
    this.applySnow();
  }

  buildHouse() {
    this.buildFlat();
    this.add.text(HOUSE_DOOR.x, HOUSE_DOOR.y - 40, 'ДОМ 7', { fontSize: '18px', color: '#fff' }).setOrigin(0.5).setDepth(4);
    if (!document.getElementById('scrap-home-styles')) {
      const css = document.createElement('style');
      css.id = 'scrap-home-styles';
      css.textContent = `
      .home{position:fixed;inset:0;z-index:9;display:none;font-family:sans-serif;color:#fff;background:#808080;user-select:none}
      .home button{font:inherit;cursor:pointer;border:0;padding:10px 14px;background:#37474f;color:#fff}
      .bar{position:absolute;left:0;right:0;bottom:0;display:flex;gap:8px;justify-content:center;padding:12px}
      .shaft{position:absolute;left:24%;width:48%;top:0;bottom:0;background:#222;overflow:hidden}
      .slide{position:absolute;top:0;bottom:0;width:50%;background:#c4c4c4;transition:transform .8s ease-in-out}
      .slide.l{left:0;border-right:1px solid #111}.slide.r{right:0;border-left:1px solid #111}
      .open .slide.l{transform:translateX(-100%)}.open .slide.r{transform:translateX(100%)}
      .panel{position:absolute;right:2%;top:14%;display:grid;grid-template-columns:repeat(3,min(56px,7.5vw));gap:5px;padding:5px;background:#9e9e9e;border:2px solid #ddd;border-radius:6px}
      .home .panel button{width:100%;aspect-ratio:1;padding:0;border-radius:50%;border:3px double #ddd;background:#666;color:#fff;font-size:min(22px,3.5vw)}
      .home .panel button.lit{background:#fdd835;color:#000;box-shadow:0 0 12px #fdd835}
      .display{position:absolute;left:38%;width:20%;top:2%;padding:6px 0;background:#000;color:#ff5252;font:bold 28px monospace;text-align:center;border:3px solid #777}
      .lamp{position:absolute;left:0;right:0;top:0;height:8px;background:#fffde7;box-shadow:0 0 40px 14px #fffde7aa;z-index:1}
      .mirror{position:absolute;left:3%;width:18%;top:18%;height:48%;background:linear-gradient(120deg,#cfd8dc,#eceff1 45%,#b0bec5);border:6px solid #555}
      .mirror span{position:absolute;top:calc(100% + 40px);width:100%;font-size:12px;text-align:center}
      .rail{position:absolute;left:0;width:24%;top:70%;height:10px;background:#e0e0e0;border-bottom:4px solid #555}
      .shaft{border:8px solid #555;box-sizing:border-box;top:11%!important}
      .wall{position:absolute;left:0;right:0;top:0;bottom:22%;background:#b9a58f;display:flex;align-items:flex-end;justify-content:center;gap:5%}
      .floor{position:absolute;left:0;right:0;bottom:0;height:22%;background:#5d4a3c}
      .door{width:26%;max-width:190px;height:70%;background:#ffd98a;position:relative;perspective:600px}
      .leaf{position:absolute;inset:0;background:#6d4c41;border:4px solid #3e2723;transform-origin:left;transition:transform .35s;display:flex;flex-direction:column;align-items:center;justify-content:space-around}
      .leaf::after{content:'';position:absolute;right:10px;top:52%;width:12px;height:12px;border-radius:50%;background:#fdd835}
      .door.mine{cursor:pointer}
      .door.mine:hover .leaf,.door.mine.ajar .leaf{transform:rotateY(28deg)}`;
      document.head.appendChild(css);
    }
    if (!this.homeEl) {
      this.homeEl = document.createElement('div');
      this.homeEl.className = 'home';
      document.body.appendChild(this.homeEl);
    }
  }

  leaveHome() {
    this.cameras.main.setVisible(true);
    this.cameras.main.fadeIn(180, 12, 16, 20);
    this.cancelPlacing();
    this.closeBuildMenu();
    this.place = 'city';
    this.clearVfx();
    this.floor = 1;
    this.applySnow();
    this.homeEl.style.display = 'none';
    this.input.enabled = true;
    this.hero.setPosition(HOUSE_DOOR.x, HOUSE_DOOR.y + 45);
    this.layoutUI();
  }

  showHome(place: 'lift' | 'hall') {
    this.cancelPlacing();
    this.closeBuildMenu();
    if (this.place === 'flat') {
      this.cameras.main.setBounds(0, 0, this.W, this.H).startFollow(this.hero, true, 0.1, 0.1);
      this.hero.setPosition(HOUSE_DOOR.x, HOUSE_DOOR.y + 45).setScale(1);
    }
    this.place = place;
    this.clearVfx();
    this.cameras.main.setVisible(false);
    this.layoutUI();
    this.applySnow();
    this.input.enabled = false;
    this.joyPointerId = null;
    this.joyVec = { x: 0, y: 0 };
    this.resetJoyVisual();
    this.homeEl.style.display = 'block';
    this.homeEl.replaceChildren();
    const add = (parent: HTMLElement, tag: string, cls = '', text = '') => {
      const el = parent.appendChild(document.createElement(tag));
      el.className = cls;
      el.textContent = text;
      return el;
    };
    const button = (parent: HTMLElement, text: string, act: () => void) => { add(parent, 'button', '', text).onclick = act; };

    if (place === 'lift') {
      add(this.homeEl, 'div', 'lamp');
      const shaft = add(this.homeEl, 'div', 'shaft');
      add(shaft, 'div', 'slide l');
      add(shaft, 'div', 'slide r');
      const display = add(this.homeEl, 'div', 'display', `${this.floor}`);
      add(this.homeEl, 'div', 'mirror');
      add(this.homeEl, 'div', 'ad', 'ВАКАНСИИ\n«Шестёрочка»: кассир, грузчик.\nГрафик 2/2. Спросить на кассе.')
        .style.cssText = 'position:absolute;left:4%;top:72%;width:16%;padding:6px;background:#fff;color:#c62828;white-space:pre-line;font-size:12px;text-align:center;transform:rotate(-3deg)';
      add(this.homeEl, 'div', 'rail');
      const panel = add(this.homeEl, 'div', 'panel');
      const go = (n: number, pressed: HTMLElement) => {
        if (this.riding) return;
        this.riding = true;
        pressed.classList.add('lit');
        const dir = Math.sign(n - this.floor);
        const step = () => {
          if (this.floor !== n) {
            display.textContent = `${dir > 0 ? '▲' : '▼'} ${this.floor}`;
            this.time.delayedCall(500, () => { this.floor += dir; step(); });
            return;
          }
          display.textContent = `${n}`;
          audio.tone(880, 0, 0.4, 'sine', 0.15);
          shaft.classList.add('open');
          this.time.delayedCall(900, () => {
            this.riding = false;
            if (n === 1) this.leaveHome();
            else this.showHome('hall');
          });
        };
        step();
      };
      const key = (text: string, act: (el: HTMLElement) => void) => {
        const b = add(panel, 'button', '', text);
        b.onclick = () => act(b);
      };
      [7, 8, 9, 4, 5, 6, 1, 2, 3].forEach(n => key(`${n}`, el => go(n, el)));
      key('◀▶', el => go(this.floor, el));
      key('▶◀', () => { if (!this.riding) shaft.classList.remove('open'); });
      key('', () => { audio.tone(1200, 0, 0.6, 'square', 0.1); });
      panel.lastElementChild!.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" fill="currentColor" class="bi bi-bell-fill" viewBox="0 0 16 16"><path d="M8 16a2 2 0 0 0 2-2H6a2 2 0 0 0 2 2m.995-14.901a1 1 0 1 0-1.99 0A5 5 0 0 0 3 6c0 1.098-.5 6-2 7h14c-1.5-1-2-5.902-2-7 0-2.42-1.72-4.44-4.005-4.901"/></svg>';
    } else {
      const wall = add(this.homeEl, 'div', 'wall');
      add(this.homeEl, 'div', 'floor');
      const bar = add(this.homeEl, 'div', 'bar');
      [1, 2, 3].forEach(i => {
        const n = this.floor * 10 + i;
        const door = add(wall, 'div', n === 22 ? 'door mine' : 'door');
        add(add(door, 'div', 'leaf'), 'b', '', `кв. ${n}`);
        if (n === 22) door.onclick = () => {
          door.classList.add('ajar');
          this.time.delayedCall(400, () => { if (this.place === 'hall') this.enterFlat(); });
        };
      });
      button(bar, 'Вернуться в лифт', () => this.showHome('lift'));
    }
  }

  // ---------- Инвентарь ----------
  invOpen = false;
  invBox: number | null = null;
  invEl!: HTMLDivElement;
  dragCleanup?: () => void;

  buildInventory() {
    injectUiStyles();
    if (!this.invEl) {
      this.invEl = document.createElement('div');
      this.invEl.className = 'inv';
      this.invEl.onclick = (e) => { if (e.target === this.invEl) this.closeInventory(); };
      document.body.appendChild(this.invEl);
    }

    this.input.keyboard!.on('keydown-E', (e: KeyboardEvent) => {
      if (e.repeat || this.place === 'lift' || this.place === 'hall' || this.settingsOpen || this.buildMenuOpen) return;
      if (this.invOpen) {
        if (this.treeEl.style.display === 'flex' && LOCKED_MODALS.has(this.modal)) return;
        this.closeInventory();
        return;
      }
      const ex = this.extraHint();
      if (ex) { ex.act(); return; }
      if (this.driving >= 0) return;
      if (this.nearCityBus()) {
        if (state.bowUnlocked) this.enterForest();
        else this.openModal('busUnlock');
        return;
      }
      if (this.nearForestBus()) { this.leaveForest(); return; }
      if (this.nearForestShop()) { this.openModal('forestShop'); return; }
      const bowIdx = this.nearBowBench();
      if (bowIdx >= 0) { this.interactBowBench(bowIdx); return; }
      const treeIdx = this.nearForestTree();
      if (treeIdx >= 0) { this.chopTree(treeIdx); return; }
      if (this.nearKiosk()) { this.openModal('kiosk'); return; }
      if (this.nearParkKiosk()) { this.openModal('parkKiosk'); return; }
      const binIdx = this.nearBin();
      if (binIdx >= 0) { this.rummageBin(binIdx); return; }
      const garIdx = this.nearGarage();
      if (garIdx >= 0) { this.tryGarage(garIdx); return; }
      if (this.nearMonitor()) { this.openModal('monitor'); return; }
      const benchIdx = this.nearBench();
      if (benchIdx >= 0) { this.activeBenchIdx = benchIdx; this.openModal('bench'); return; }
      this.openInventory(this.nearCabinet());
    });
    if (!this.escListenerAttached) {
      this.escListenerAttached = true;
      const handleBack = () => {
        if (!this.scene.isActive()) return;
        if (this.invOpen) { this.closeInventory(); return; }
        if (this.settingsOpen) { this.closeSettings(); return; }
        if (this.buildMenuOpen) { this.closeBuildMenu(); return; }
        if (this.placing) { this.cancelPlacing(); return; }
        if (this.menuOpen) return;
        if (this.pauseOpen) { this.closePause(); return; }
        this.openPause();
      };
      tg?.BackButton?.onClick?.(handleBack);
      window.addEventListener('keydown', (e: KeyboardEvent) => {
        if (e.repeat || !this.scene.isActive()) return;
        if (e.code === 'KeyB') {
          if ((this.place !== 'flat' && this.place !== 'cottage') || this.menuOpen || this.settingsOpen || this.pauseOpen || this.invOpen) return;
          if (this.placing) { this.cancelPlacing(); return; }
          if (this.buildMenuOpen) this.closeBuildMenu();
          else this.openBuildMenu();
          return;
        }
        if (/^Digit[1-8]$/.test(e.code)) {
          if (this.menuOpen || this.settingsOpen || this.pauseOpen || this.invOpen || this.buildMenuOpen) return;
          if (this.place !== 'city' && this.place !== 'flat' && this.place !== 'forest') return;
          this.selectHotbar(Number(e.code.slice(5)) - 1, false);
          return;
        }
        if (e.key !== 'Escape') return;
        handleBack();
      });
    }
  }

  // ---------- Дерево навыков ----------
  treeEl!: HTMLDivElement;

  buildTree() {
    if (!this.treeEl) {
      this.treeEl = document.createElement('div');
      this.treeEl.className = 'inv';
      this.treeEl.onclick = (e) => {
        if (e.target === this.treeEl && !LOCKED_MODALS.has(this.modal)) this.closeInventory();
      };
      document.body.appendChild(this.treeEl);
    }
    this.input.keyboard!.on('keydown-G', (e: KeyboardEvent) => {
      if (e.repeat || this.place === 'lift' || this.place === 'hall' || this.settingsOpen || this.buildMenuOpen) return;
      if (this.invOpen && this.treeEl.style.display === 'flex' && LOCKED_MODALS.has(this.modal)) return;
      if (this.treeEl.style.display === 'flex' && this.modal === 'tree') this.closeInventory();
      else this.openTree();
    });
  }

  modal = 'tree';
  orderTab = false;
  placing: null | PlaceKind = null;
  buildMenuOpen = false;
  buildEl!: HTMLDivElement;
  benchPreview!: Phaser.GameObjects.Graphics;
  monitorPos = { x: 78, y: 0 };
  monitorZone!: Phaser.GameObjects.Zone;

  openTree() {
    if (this.place === 'lift' || this.place === 'hall' || this.settingsOpen) return;
    this.openModal('tree');
  }

  openModal(kind: string) {
    this.closeInventory();
    this.closeBuildMenu();
    this.cancelPlacing();
    this.modal = kind;
    this.invOpen = true;
    this.input.enabled = false;
    this.joyPointerId = null;
    this.joyVec = { x: 0, y: 0 };
    this.resetJoyVisual();
    if (kind === 'tree') this.renderTree();
    else if (kind === 'car') this.renderCarModal();
    else if (kind === 'coopBuy') this.renderCoopBuy();
    else if (kind === 'dealerCar') this.renderDealerCar();
    else if (kind === 'cottageBuild') this.renderCottageBuild();
    else if (kind === 'monitor') this.renderMonitor();
    else if (kind === 'kiosk') this.renderKiosk();
    else if (kind === 'parkKiosk') this.renderParkKiosk();
    else if (kind === 'bench') this.renderBench();
    else if (kind === 'ach') this.renderAchievements();
    else if (kind === 'leaderboard') this.renderLeaderboard();
    else if (kind === 'busUnlock') this.renderBusUnlock();
    else if (kind === 'forestShop') this.renderForestShop();
    else if (kind === 'daily') this.renderDaily();
    else if (kind === 'donate') this.renderDonate();
    else if (kind === 'admin') { if (!isAdminUser()) { this.closeInventory(); return; } this.input.keyboard?.disableGlobalCapture(); this.renderAdmin(); }
    else if (kind === 'auth') { if (isTgMiniApp) { this.closeInventory(); return; } this.input.keyboard?.disableGlobalCapture(); this.renderAuth(); }
    else if (kind === 'saveIO') { if (isTgMiniApp) return; this.input.keyboard?.disableGlobalCapture(); this.renderSaveIO(); }
    this.treeEl.style.display = 'flex';
  }

  nearMonitor() {
    const g = this.flatG;
    return this.place === 'flat' && Math.hypot((this.hero.x - FLAT.x) / g.scaleX - this.monitorPos.x,
      (this.hero.y - FLAT.y) / g.scaleY - this.monitorPos.y) < 55;
  }

  ordersSnapshot() {
    const storages = this.allStorages();
    const stock = KEYS.map(k => this.bag[k] + storages.reduce((a, b) => a + b[k], 0)).join(',');
    return `${state.orders.length}:${JSON.stringify(state.orders)}:${stock}`;
  }

  renderMonitor() {
    const scroll = this.treeEl.firstElementChild?.scrollTop ?? 0;
    const win = this.panel('Монитор бригады');
    win.style.width = 'min(520px, 94vw)';

    const tabs = document.createElement('div');
    tabs.style.cssText = 'display:flex;gap:6px;justify-content:center;margin:4px 0 10px';
    win.appendChild(tabs);
    ['Бригада', `Заказы (${state.orders.length})`].forEach((t, i) =>
      this.btn(tabs, t, () => { this.disarmFire(); this.orderTab = i === 1; this.renderMonitor(); }, Boolean(i) === this.orderTab ? '#2e7d32' : '#455a64'));

    if (!this.orderTab) {
      if (state.crew.length) {
        const sum = win.appendChild(document.createElement('div'));
        sum.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:6px;margin-bottom:10px;font-size:13px;color:#80cbc4;font-weight:700';
        sum.innerHTML = `${uiIcon('coins', 15)}<span>Вся бригада: $${workerRate().toFixed(1)} / сек · ${state.crew.length} чел.</span>`;

        state.crew.forEach((w, i) => {
          const card = win.appendChild(document.createElement('div'));
          card.className = 'ui-card';
          const left = card.appendChild(document.createElement('div'));
          left.style.cssText = 'display:flex;align-items:center;gap:10px;min-width:0;flex:1';
          left.innerHTML = `<span class="shop-row-ico">${uiIcon('worker', 20)}</span>` +
            `<div style="min-width:0"><b style="display:flex;align-items:center;gap:6px;font-size:13px">${w.name}${w.detector ? uiIcon('workerDet', 14) : ''}</b>` +
            `<small style="color:#90a4ae;font-size:11px">Скорость ${Math.round(w.speed * 100)}% · $${rateOf(i).toFixed(1)}/с · Всего: <b data-t="${i}" style="color:#69f0ae">$${Math.floor(w.total)}</b></small></div>`;
          const fireBtn = this.btn(card, this.fireArm === i ? 'Точно?' : 'Уволить', () => this.fire(i), '#c62828');
          fireBtn.style.cssText += ';padding:5px 9px;font-size:11px;margin:0';
        });
      } else {
        const empty = win.appendChild(document.createElement('p'));
        empty.style.cssText = 'color:#90a4ae;font-size:13px;margin:10px 0';
        empty.textContent = 'Пока никто не нанят. Наймите сотрудников в магазине!';
      }
      this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
      win.scrollTop = scroll;
      return;
    }

    this.lastOrdersSnap = this.ordersSnapshot();
    if (!state.orders.length) {
      const empty = win.appendChild(document.createElement('p'));
      empty.style.cssText = 'color:#90a4ae;font-size:13px;margin:10px 0';
      empty.textContent = 'Пока заказов нет. Они появляются периодически.';
    }
    state.orders.forEach((o, n) => {
      const need = Object.entries(o.need) as [MetalKey, number][];
      const have = (k: MetalKey) => this.bag[k] + this.allStorages().reduce((a, b) => a + b[k], 0);
      const ready = need.every(([k, v]) => have(k) >= v);
      const card = win.appendChild(document.createElement('div'));
      card.className = `ui-card${ready ? ' green' : ''}`;
      const info = card.appendChild(document.createElement('div'));
      info.style.cssText = 'display:flex;flex-direction:column;gap:4px;font-size:12px';
      const itemsHtml = need.map(([k, v]) =>
        `<span style="display:inline-flex;align-items:center;gap:4px;margin-right:8px">${invSlotIcon(k, 14)}<span>${METALS[k].name}: <b style="color:${have(k) >= v ? '#69f0ae' : '#ffab91'}">${have(k)}/${v} кг</b></span></span>`
      ).join('');
      info.innerHTML = `<div style="display:flex;flex-wrap:wrap;gap:4px">${itemsHtml}</div>` +
        `<div style="display:flex;align-items:center;gap:4px;color:#ffd54f;font-weight:700">${uiIcon('coins', 13)}<span>Награда: $${o.reward}</span></div>`;
      const btn = this.btn(card, 'Сдать', () => {
        need.forEach(([k, v]) => [this.bag, ...this.allStorages()].forEach(st => { const t = Math.min(v, st[k]); st[k] -= t; v -= t; }));
        state.money += o.reward; state.stats.sold += o.reward; state.orders.splice(n, 1); this.addXp(need.reduce((a, [, v]) => a + v, 0));
        this.save(); audio.sell(true); haptics.notify('success'); this.popHud('.hud-pill.money'); this.renderMonitor();
      }, '#2e7d32');
      btn.style.margin = '0';
      btn.disabled = !ready;
    });
    this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
    win.scrollTop = scroll;
  }

  btn(parent: Element, text: string, act: () => void, bg = '#1565c0') {
    const b = parent.appendChild(document.createElement('button'));
    b.textContent = text; b.style.cssText = `background:${bg};margin:4px`; b.onclick = act;
    return b;
  }

  panel(title: string) {
    this.treeEl.innerHTML = `<div class="inv-win" style="max-width:94vw;text-align:center;box-sizing:border-box"><div class="inv-head"><h3>${title}</h3></div></div>`;
    const win = this.treeEl.firstElementChild as HTMLElement;
    if (!LOCKED_MODALS.has(this.modal)) {
      const head = win.firstElementChild as HTMLElement;
      const x = head.appendChild(document.createElement('button'));
      x.className = 'inv-x';
      x.textContent = '✕';
      x.onclick = () => this.closeInventory();
    }
    return win;
  }

  addOrder() {
    if (state.orders.length >= 3 || Math.random() > 0.2) return;
    const types = Phaser.Utils.Array.Shuffle(['iron', 'alu', 'copper'] as MetalKey[]).slice(0, Math.random() < 0.35 ? 2 : 1);
    const need: Partial<Stock> = {};
    types.forEach(k => { need[k] = Phaser.Math.Between(5, 15); });
    state.orders.push({ need, reward: Math.round(types.reduce((a, k) => a + need[k]! * METALS[k].price, 0) * 1.35) });
    this.save();
    this.showToast('Новый заказ на мониторе');
    if (this.invOpen && this.modal === 'monitor' && this.treeEl.style.display === 'flex') {
      this.renderMonitor();
    }
  }

  // ---------- Меню и вход в дом ----------
  hideMenu() {
    this.menuOpen = false;
    if (this.menuEl) this.menuEl.style.display = 'none';
    this.cameras.main.setVisible(true);
    this.input.enabled = true;
    this.layoutUI();
  }

  showMenu() {
    if (!this.menuEl) {
      this.menuEl = document.createElement('div');
      this.menuEl.className = 'menu-page';
      document.body.appendChild(this.menuEl);
    }
    this.menuOpen = true;
    this.cameras.main.setVisible(false);
    this.input.enabled = false;
    this.joyPointerId = null;
    this.joyVec = { x: 0, y: 0 };
    this.resetJoyVisual();
    this.layoutUI();

    this.menuEl.replaceChildren();

    const meta = this.menuEl.appendChild(document.createElement('div'));
    meta.className = 'menu-meta';
    const fbUser = !isTgMiniApp ? fbGetUser() : null;
    meta.innerHTML = `Ур. ${state.level} • $${Math.floor(state.money)}<br>Бригада: ${state.workers} чел.${fbUser?.email ? `<br><span style="color:#69f0ae">${fbUser.email}</span>` : ''}`;

    const wrap = this.menuEl.appendChild(document.createElement('div'));
    wrap.className = 'menu-wrap';

    const title = wrap.appendChild(document.createElement('h1'));
    title.className = 'menu-title';
    title.textContent = 'SCRAP CITY';

    const list = wrap.appendChild(document.createElement('nav'));
    list.className = 'menu-list';

    const mkItem = (text: string, act: () => void, icon?: UiIconName) => {
      const b = list.appendChild(document.createElement('button'));
      b.className = 'menu-item';
      if (icon) b.innerHTML = `<span style="display:inline-flex;align-items:center;gap:10px">${text}${uiIcon(icon, 22)}</span>`;
      else b.textContent = text;
      b.onclick = act;
      return b;
    };

    mkItem('ИГРАТЬ', () => {
      this.hideMenu();
      this.maybeOpenDaily();
    });
    mkItem('ОБУЧЕНИЕ', () => {
      this.hideMenu();
      this.scene.start('Tutorial');
    });
    mkItem(`ДОСТИЖЕНИЯ (${state.ach.length}/${ACHIEVEMENTS.length})`, () => {
      this.openModal('ach');
    });
    mkItem('ТОП ИГРОКОВ', () => {
      this.openModal('leaderboard');
    });
    if (!isTgMiniApp) {
      mkItem(fbGetUser() ? 'АККАУНТ' : 'ВОЙТИ / АККАУНТ', () => {
        this.openModal('auth');
      });
    }
    mkItem('ДОНАТ', () => {
      this.openModal('donate');
    }, 'star');
    mkItem('НАСТРОЙКИ', () => {
      this.returnToMenu = true;
      this.hideMenu();
      this.openSettings();
    });
    if (isAdminUser()) {
      mkItem('АДМИН-ПАНЕЛЬ', () => {
        this.openModal('admin');
      });
    }
    mkItem('ВЫЙТИ', () => {
      this.save();
      if (tg?.close) { tg.close(); return; }
      window.close();
      this.showToast('Прогресс сохранён. Можете закрыть вкладку.');
    });

    const factory = this.menuEl.appendChild(document.createElement('div'));
    factory.className = 'menu-factory';
    factory.innerHTML = `<svg viewBox="0 0 1200 620" preserveAspectRatio="xMidYMax slice">
      <defs>
        <linearGradient id="lampCone" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#ffe082" stop-opacity="0.24"/>
          <stop offset="100%" stop-color="#ffe082" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="winLight" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#90caf9" stop-opacity="0.16"/>
          <stop offset="100%" stop-color="#90caf9" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      <!-- Задняя стена цеха и высокие заводские окна -->
      <g fill="#222c36">
        <rect x="650" y="95" width="130" height="210" rx="2"/><rect x="820" y="95" width="130" height="210" rx="2"/><rect x="990" y="95" width="130" height="210" rx="2"/>
      </g>
      <g fill="url(#winLight)">
        <rect x="658" y="103" width="114" height="194"/><rect x="828" y="103" width="114" height="194"/><rect x="998" y="103" width="114" height="194"/>
      </g>
      <g stroke="#182028" stroke-width="5">
        <line x1="715" y1="95" x2="715" y2="305"/><line x1="885" y1="95" x2="885" y2="305"/><line x1="1055" y1="95" x2="1055" y2="305"/>
        <line x1="650" y1="165" x2="780" y2="165"/><line x1="820" y1="165" x2="950" y2="165"/><line x1="990" y1="165" x2="1120" y2="165"/>
        <line x1="650" y1="235" x2="780" y2="235"/><line x1="820" y1="235" x2="950" y2="235"/><line x1="990" y1="235" x2="1120" y2="235"/>
      </g>
      <!-- Потолочные фермы и балки -->
      <rect x="0" y="0" width="1200" height="34" fill="#0d1115"/>
      <g stroke="#242e38" stroke-width="6">
        <line x1="0" y1="34" x2="1200" y2="34"/>
        <polyline points="0,34 80,6 160,34 240,6 320,34 400,6 480,34 560,6 640,34 720,6 800,34 880,6 960,34 1040,6 1120,34 1200,6" fill="none"/>
      </g>
      <!-- Несущие стальные колонны и трубы -->
      <g fill="#151b22">
        <rect x="0" y="0" width="36" height="620"/><rect x="570" y="34" width="32" height="586"/><rect x="1164" y="0" width="36" height="620"/>
      </g>
      <g stroke="#2a3540" stroke-width="10" fill="none">
        <line x1="36" y1="78" x2="1164" y2="78"/><line x1="36" y1="360" x2="1164" y2="360"/>
      </g>
      <!-- Мостовой кран с электромагнитом -->
      <rect x="380" y="64" width="760" height="18" fill="#37474f"/>
      <rect x="740" y="60" width="68" height="28" rx="3" fill="#455a64"/>
      <line x1="774" y1="88" x2="774" y2="225" stroke="#546e7a" stroke-width="4"/>
      <path d="M744,225 L804,225 L812,248 L736,248 Z" fill="#263238" stroke="#78909c" stroke-width="2"/>
      <!-- Промышленные прессы, печь и стеллажи на заднем плане -->
      <g fill="#161d24">
        <rect x="620" y="370" width="180" height="250"/><rect x="645" y="325" width="130" height="45"/>
        <rect x="850" y="395" width="290" height="225"/>
        <rect x="885" y="330" width="42" height="65"/><rect x="1040" y="300" width="54" height="95"/>
      </g>
      <rect class="menu-glow" x="665" y="430" width="90" height="46" rx="4" fill="#ff6d00"/>
      <rect class="menu-glow" x="678" y="440" width="64" height="26" rx="2" fill="#ffd54f"/>
      <!-- Подвесные лампы и конусы света -->
      <g>
        <line x1="280" y1="34" x2="280" y2="85" stroke="#37474f" stroke-width="3"/>
        <polygon points="260,85 300,85 312,102 248,102" fill="#263238"/>
        <polygon points="248,102 312,102 420,620 140,620" fill="url(#lampCone)"/>
        <line x1="700" y1="34" x2="700" y2="85" stroke="#37474f" stroke-width="3"/>
        <polygon points="680,85 720,85 732,102 668,102" fill="#263238"/>
        <polygon points="668,102 732,102 840,620 560,620" fill="url(#lampCone)"/>
        <line x1="1020" y1="34" x2="1020" y2="85" stroke="#37474f" stroke-width="3"/>
        <polygon points="1000,85 1040,85 1052,102 988,102" fill="#263238"/>
        <polygon points="988,102 1052,102 1150,620 890,620" fill="url(#lampCone)"/>
      </g>
    </svg>`;

    const conv = this.menuEl.appendChild(document.createElement('div'));
    conv.className = 'menu-conveyor';
    conv.appendChild(document.createElement('div')).className = 'menu-belt';
    const rollers = conv.appendChild(document.createElement('div'));
    rollers.className = 'menu-rollers';
    for (let i = 0; i < 12; i++) rollers.appendChild(document.createElement('div')).className = 'menu-roller';

    const scraps = [
      `<svg width="36" height="28" viewBox="0 0 36 28"><rect x="4" y="10" width="28" height="14" rx="2" fill="#78909c" stroke="#263238" stroke-width="2"/><circle cx="14" cy="17" r="4" fill="#455a64"/></svg>`,
      `<svg width="32" height="36" viewBox="0 0 32 36"><rect x="4" y="2" width="24" height="32" rx="2" fill="#eceff1" stroke="#37474f" stroke-width="2"/><line x1="4" y1="15" x2="28" y2="15" stroke="#90a4ae" stroke-width="2"/><rect x="21" y="7" width="3" height="6" fill="#546e7a"/><rect x="21" y="18" width="3" height="8" fill="#546e7a"/></svg>`,
      `<svg width="34" height="26" viewBox="0 0 34 26"><circle cx="12" cy="15" r="9" fill="#d2691e" stroke="#4e2408" stroke-width="2"/><circle cx="22" cy="14" r="8" fill="#e67e22" stroke="#4e2408" stroke-width="2"/><circle cx="22" cy="14" r="3" fill="#263238"/></svg>`,
      `<svg width="42" height="22" viewBox="0 0 42 22"><rect x="2" y="6" width="38" height="12" fill="#6d4c41" stroke="#3e2723" stroke-width="2"/><rect x="4" y="9" width="34" height="4" fill="#8d6e63"/></svg>`,
      `<svg width="30" height="26" viewBox="0 0 30 26"><polygon points="6,24 2,12 14,4 28,11 24,24" fill="#cfd8dc" stroke="#37474f" stroke-width="2"/></svg>`,
      `<svg width="28" height="24" viewBox="0 0 28 24"><polygon points="4,22 8,6 20,6 24,22" fill="#ffd700" stroke="#795548" stroke-width="2"/></svg>`,
    ];
    scraps.forEach((svg, idx) => {
      const item = conv.appendChild(document.createElement('div'));
      item.className = 'menu-scrap';
      item.style.animationDelay = `${-(idx * 11 / scraps.length)}s`;
      item.innerHTML = svg;
    });

    this.menuEl.style.display = 'flex';
  }

  askEnter() {
    this.hero.y += 28;
    this.openModal('door');
    const win = this.panel('Вы хотите войти?');
    this.btn(win, 'Да', () => { this.closeInventory(); this.showHome('lift'); }, '#2e7d32');
    this.btn(win, 'Нет', () => this.closeInventory(), '#c62828');
  }

  spawnRing() {
    const min = Math.min(700, Math.hypot(this.scale.width, this.scale.height) / 2 + 40);
    return [min, min + 450];
  }

  // ---------- Ларёк, боксы и отмычки ----------
  nearKiosk() {
    return this.place === 'city' && Phaser.Math.Distance.Between(this.hero.x, this.hero.y, KIOSK.x, KIOSK.y) < 80;
  }

  renderKiosk() {
    const win = this.panel('Ларёк');
    win.style.width = 'min(440px, 94vw)';

    const top = win.appendChild(document.createElement('div'));
    top.className = 'ui-card';
    top.style.justifyContent = 'center';
    top.style.gap = '14px';
    top.style.fontSize = '13px';
    top.innerHTML =
      `<span style="display:inline-flex;align-items:center;gap:5px">${uiIcon('coins', 15)}<b style="color:#ffe082">${fmtUsd(state.money)}</b></span>` +
      `<span style="display:inline-flex;align-items:center;gap:5px">${invSlotIcon('cases', 15)}<b>${state.cases}</b></span>` +
      `<span style="display:inline-flex;align-items:center;gap:5px">${invSlotIcon('lockpicks', 15)}<b>${state.lockpicks}</b></span>`;

    const c1 = win.appendChild(document.createElement('div'));
    c1.className = `ui-card${state.money >= CASE_PRICE ? ' green' : ''}`;
    const l1 = c1.appendChild(document.createElement('div'));
    l1.style.cssText = 'display:flex;align-items:center;gap:10px;flex:1;min-width:0';
    l1.innerHTML = `<span class="shop-row-ico">${invSlotIcon('cases', 20)}</span><div><b>Бокс с ломом</b><br><small style="color:#90a4ae">Случайный металл (риск не окупиться)</small></div>`;
    const b1 = this.btn(c1, `$${CASE_PRICE}`, () => { state.money -= CASE_PRICE; state.cases++; audio.buy(); haptics.impact('light'); this.save(); this.renderKiosk(); }, '#ef6c00');
    b1.style.margin = '0';
    b1.disabled = state.money < CASE_PRICE;

    const c2 = win.appendChild(document.createElement('div'));
    c2.className = `ui-card${state.money >= LOCKPICK_PRICE ? ' green' : ''}`;
    const l2 = c2.appendChild(document.createElement('div'));
    l2.style.cssText = 'display:flex;align-items:center;gap:10px;flex:1;min-width:0';
    l2.innerHTML = `<span class="shop-row-ico">${invSlotIcon('lockpicks', 20)}</span><div><b>Отмычка</b><br><small style="color:#90a4ae">Для взлома закрытых гаражей на востоке</small></div>`;
    const b2 = this.btn(c2, `$${LOCKPICK_PRICE}`, () => { state.money -= LOCKPICK_PRICE; state.lockpicks++; audio.buy(); haptics.impact('light'); this.save(); this.renderKiosk(); }, '#6d4c41');
    b2.style.margin = '0';
    b2.disabled = state.money < LOCKPICK_PRICE;

    this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
  }

  caseTimer?: Phaser.Time.TimerEvent;
  caseSpinning = false;

  openCase() {
    if (state.cases < 1) return;
    const prize = rollPrize();
    state.cases--;
    state.stats.cases++;
    // Переполнение рюкзака из боксов так и задумано
    if (prize.key) this.bag[prize.key] += prize.kg;
    this.save();
    this.openModal('case');
    this.caseSpinning = true;
    const win = this.panel('Открываем бокс');
    const view = win.appendChild(document.createElement('div'));
    view.style.cssText = 'width:min(440px,86vw);overflow:hidden;position:relative;border:2px solid #fdd835';
    const strip = view.appendChild(document.createElement('div'));
    strip.style.cssText = 'display:flex;transition:transform 4s cubic-bezier(.1,.7,.1,1)';
    for (let i = 0; i < 40; i++) {
      const it = i === 35 ? prize : rollPrize();
      const c = strip.appendChild(document.createElement('div'));
      c.style.cssText = `box-sizing:border-box;flex:0 0 90px;height:80px;display:flex;align-items:center;justify-content:center;color:#000;border-right:2px solid #263238;background:${it.key ? cssHex(METALS[it.key].color) : '#78909c'}`;
      c.textContent = it.key ? `${METALS[it.key].name.slice(0, 6)} ${it.kg}` : 'Пусто';
    }
    view.insertAdjacentHTML('beforeend', '<div style="position:absolute;left:50%;top:0;bottom:0;width:3px;background:#f00"></div>');
    requestAnimationFrame(() => requestAnimationFrame(() => { strip.style.transform = `translateX(${view.clientWidth / 2 - 35 * 90 - 45}px)`; }));
    let lastCell = -1;
    const tickCase = () => {
      if (!this.caseSpinning || !this.invOpen || this.modal !== 'case') return;
      const tr = getComputedStyle(strip).transform;
      if (tr && tr !== 'none') {
        const m = new DOMMatrixReadOnly(tr);
        const cell = Math.floor((view.clientWidth / 2 - m.m41) / 90);
        if (cell !== lastCell && lastCell !== -1) {
          audio.caseTick();
          haptics.impact('light');
        }
        lastCell = cell;
      }
      requestAnimationFrame(tickCase);
    };
    requestAnimationFrame(tickCase);
    const out = win.appendChild(document.createElement('p'));
    this.caseTimer?.remove();
    this.caseTimer = this.time.delayedCall(4200, () => {
      this.caseSpinning = false;
      if (!this.invOpen || this.modal !== 'case') return;
      out.textContent = prize.key ? `Выпало: ${METALS[prize.key].name}, ${prize.kg} кг (в рюкзаке)` : 'Пусто. Не повезло.';
      if (prize.key) {
        const isRare = prize.key === 'rare' || (prize.key === 'copper' && prize.kg >= 5);
        audio.caseWin(isRare);
        haptics.notify('success');
        if (isRare) this.softShake(180, 0.004);
      } else {
        audio.error();
        haptics.notify('error');
      }
    });
    this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
  }

  // ---------- Парк: мусорные баки и киоск с энергетиком ----------
  nearParkKiosk() {
    return this.place === 'city' && Phaser.Math.Distance.Between(this.hero.x, this.hero.y, PARK_KIOSK.x, PARK_KIOSK.y) < 80;
  }

  nearBin() {
    if (this.place !== 'city') return -1;
    return PARK_BINS.findIndex(b => Phaser.Math.Distance.Between(this.hero.x, this.hero.y, b.x, b.y) < 60);
  }

  renderParkKiosk() {
    const win = this.panel('Киоск в парке');
    win.style.width = 'min(420px, 94vw)';
    const left = Math.max(0, Math.ceil(state.energyMs / 1000));

    const card = win.appendChild(document.createElement('div'));
    card.className = `ui-card${state.money >= ENERGY_PRICE ? ' green' : ''}`;
    const info = card.appendChild(document.createElement('div'));
    info.style.cssText = 'display:flex;align-items:center;gap:10px;flex:1;min-width:0';
    info.innerHTML = `<span class="shop-row-ico">${uiIcon('bolt', 20)}</span><div><b>Энергетик</b><br><small style="color:#90a4ae">+45% к скорости ходьбы на 60 сек.</small></div>`;
    const buyBtn = this.btn(card, `$${ENERGY_PRICE}`, () => {
      state.money -= ENERGY_PRICE;
      state.energyMs = Math.min(ENERGY_DURATION_MS * 10, state.energyMs + ENERGY_DURATION_MS);
      this.save();
      audio.energy();
      haptics.impact('medium');
      this.showToast('Энергетик выпит! Скорость повышена на 60 сек.');
      this.renderParkKiosk();
    }, '#2e7d32');
    buyBtn.style.margin = '0';
    buyBtn.disabled = state.money < ENERGY_PRICE;

    this.parkTimerEl = win.appendChild(document.createElement('div'));
    this.parkTimerEl.style.cssText = 'color:#ffd54f;font-size:13px;font-weight:700;margin:4px 0 8px';
    this.parkTimerEl.textContent = left > 0 ? `Сейчас действует ещё ${left} сек.` : `Баланс: ${fmtUsd(state.money)}`;

    this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
  }

  rummageBin(i: number) {
    if (state.binCooldowns[i] > 0) {
      const sec = Math.ceil(state.binCooldowns[i] / 1000);
      this.showToast(`В баке пока пусто (подождите ${sec} сек.)`);
      return;
    }
    state.binCooldowns[i] = BIN_COOLDOWN_MS;
    const r = Math.random();
    if (r < 0.35) {
      this.save();
      this.showToast('Вы порылись в баке — ничего полезного.');
    } else if (r < 0.7) {
      const kg = Phaser.Math.Between(1, 3);
      const k: MetalKey = Math.random() < 0.6 ? 'alu' : 'iron';
      const take = this.addMetalCapped(k, kg);
      this.save();
      if (take > 0) {
        audio.pickup(k);
        haptics.impact('light');
        this.spawnBurst(this.hero.x, this.hero.y, METALS[k].color, 6);
        const note = take < kg ? ` (влезло ${take} из ${kg} кг)` : ` (${take} кг)`;
        this.showToast(`Найдено в баке: ${METALS[k].name}${note}`);
      } else {
        audio.error();
        haptics.notify('error');
        this.showToast('В баке был металл, но рюкзак полон!');
      }
    } else {
      const cash = Phaser.Math.Between(5, 20);
      state.money += cash;
      audio.sell();
      haptics.impact('light');
      this.spawnBurst(this.hero.x, this.hero.y, 0x69f0ae, 6);
      this.save();
      this.showToast(`Найдено в баке: $${cash}!`);
    }
  }

  // ---------- Машины, ГСК «Мотор» и автосалон ----------
  driving = -1; // индекс машины в state.cars, за рулём которой игрок
  carSpeed = 0;
  carWarnAt = 0;
  activeCarIdx = -1;
  dealerSel: CarKind = 'strizh';
  carSprites: Phaser.GameObjects.Image[] = [];
  coopImgs: Phaser.GameObjects.Image[] = [];
  coopLabels: Phaser.GameObjects.Text[] = [];
  dealerSolids: Phaser.Geom.Rectangle[] = [];
  cottageSolids: Phaser.Geom.Rectangle[] = [];
  podiumPos: { x: number; y: number; kind: CarKind }[] = [];

  interiorRect() {
    if (this.place === 'cottage') return this.cottageRect();
    return DEALER_INT;
  }

  cottageRect() {
    return { x: COTTAGE_INT.x, y: COTTAGE_INT.y, w: COTTAGE_INT.w + COTTAGE_ROOM_W * state.cottageRooms, h: COTTAGE_INT.h };
  }

  // Камера в интерьере: если комната меньше экрана — по центру, иначе следует за героем
  frameInterior() {
    const r = this.interiorRect();
    const sw = this.scale.width, sh = this.scale.height;
    const bw = Math.max(r.w + 40, sw), bh = Math.max(r.h + 40, sh);
    this.cameras.main.setBounds(r.x + r.w / 2 - bw / 2, r.y + r.h / 2 - bh / 2, bw, bh);
  }

  drawCarLot(ctx: CanvasRenderingContext2D | null, addSolids: boolean, kind: 'dealer' | 'coop', ix: number, iy: number, iw: number, ih: number) {
    if (addSolids) {
      if (kind === 'dealer') this.addCitySolid(new Phaser.Geom.Rectangle(DEALER_RECT.x, DEALER_RECT.y, DEALER_RECT.w, DEALER_RECT.h - 4));
      else COOP_BOXES.forEach(b => this.addCitySolid(new Phaser.Geom.Rectangle(b.x - 44, b.y - 32, 88, 56)));
    }
    if (!ctx) return;
    ctx.fillStyle = '#4e5866'; ctx.fillRect(ix, iy, iw, ih);
    if (kind === 'dealer') {
      // площадка перед салоном с разметкой и дорожкой к дверям
      const y0 = DEALER_RECT.y + DEALER_RECT.h;
      ctx.fillStyle = '#d5dde6';
      for (let x = ix + 16; x < ix + iw - 12; x += 44) ctx.fillRect(x, y0 + 8, 2, iy + ih - y0 - 16);
      ctx.fillStyle = '#18202c'; ctx.fillRect(DEALER_DOOR.x - 24, y0, 48, iy + ih - y0);
      ctx.fillStyle = '#8592a3'; ctx.fillRect(DEALER_DOOR.x - 22, y0, 44, iy + ih - y0);
      ctx.fillStyle = 'rgba(42,52,66,0.25)';
      for (let y = y0 + 10; y < iy + ih; y += 10) ctx.fillRect(DEALER_DOOR.x - 22, y, 44, 2);
    } else {
      // проезд между рядами боксов с разметкой
      const top = COOP_BOXES[0].y + 24, bot = COOP_BOXES[2].y - 32;
      ctx.fillStyle = '#5a6472'; ctx.fillRect(ix, top, iw, bot - top);
      ctx.fillStyle = '#d9c25a';
      const mid = Math.round((top + bot) / 2);
      for (let x = ix + 8; x < ix + iw - 8; x += 28) ctx.fillRect(x, mid - 1, 14, 2);
      ctx.fillStyle = '#6b7480';
      COOP_BOXES.forEach(b => ctx.fillRect(b.x - 48, b.y + 22, 96, 8));
    }
  }

  buildCarsWorld() {
    const d = DEALER_RECT;
    this.add.image(d.x + d.w / 2, d.y + d.h / 2, 'dealerShop').setDepth(3.4);
    this.add.text(d.x + d.w / 2, d.y + 48, 'АВТОСАЛОН «ЛОМ-АВТО»', {
      fontSize: '13px', fontStyle: 'bold', color: '#e3f2fd', stroke: '#0a2350', strokeThickness: 3,
    }).setOrigin(0.5).setDepth(3.45);
    this.add.text(COOP_RECT.x + COOP_RECT.w / 2, COOP_BOXES[0].y + 6, 'ГСК\n«МОТОР»', {
      fontSize: '9px', fontStyle: 'bold', align: 'center', color: '#ffe082', stroke: '#121820', strokeThickness: 3,
    }).setOrigin(0.5).setDepth(3.6);
    COOP_BOXES.forEach(b => {
      this.coopImgs.push(this.add.image(b.x, b.y - 4, 'garageClosed').setDepth(3.5));
      this.coopLabels.push(this.add.text(b.x, b.y - 38, '', {
        fontSize: '9px', fontStyle: 'bold', color: '#ffffff', stroke: '#121820', strokeThickness: 3,
      }).setOrigin(0.5).setDepth(3.6));
    });
    this.buildDealerInterior();
    this.refreshCars();
  }

  buildDealerInterior() {
    const R = DEALER_INT, g = this.add.graphics().setDepth(0);
    g.fillStyle(0x0c1016).fillRect(R.x - 2000, R.y - 2000, R.w + 4000, R.h + 4000);
    // светлый плиточный пол шоурума
    for (let ty = 96; ty < R.h; ty += 32) for (let tx = 0; tx < R.w; tx += 32) {
      g.fillStyle(((tx + ty) / 32) % 2 === 0 ? 0xd7dde4 : 0xc3cbd4).fillRect(R.x + tx, R.y + ty, 32, 32);
    }
    // стена с витринами и вывеской
    g.fillStyle(0x18202c).fillRect(R.x, R.y, R.w, 96);
    g.fillStyle(0x3d4b5c).fillRect(R.x + 2, R.y + 2, R.w - 4, 90);
    for (let wx = 24; wx < R.w - 60; wx += 120) {
      g.fillStyle(0x18202c).fillRect(R.x + wx, R.y + 34, 96, 50);
      g.fillStyle(0x6d94b8).fillRect(R.x + wx + 2, R.y + 36, 92, 46);
      g.fillStyle(0x9fc1de).fillRect(R.x + wx + 6, R.y + 40, 18, 6).fillRect(R.x + wx + 6, R.y + 48, 8, 4);
      g.fillStyle(0x18202c).fillRect(R.x + wx + 47, R.y + 36, 2, 46);
    }
    g.fillStyle(0x0d47a1).fillRect(R.x + 2, R.y + 6, R.w - 4, 22);
    g.fillStyle(0x42a5f5).fillRect(R.x + 2, R.y + 6, R.w - 4, 2);
    g.fillStyle(0x8a96a3).fillRect(R.x, R.y + 92, R.w, 4);
    // боковые стены, нижняя стена с дверным проёмом и коврик
    const dx = R.w / 2;
    g.fillStyle(0x18202c).fillRect(R.x, R.y + 96, 12, R.h - 96).fillRect(R.x + R.w - 12, R.y + 96, 12, R.h - 96);
    g.fillRect(R.x, R.y + R.h - 10, dx - 44, 10).fillRect(R.x + dx + 44, R.y + R.h - 10, R.w - dx - 44, 10);
    g.fillStyle(0x3d4b5c).fillRect(R.x + 2, R.y + 96, 8, R.h - 96).fillRect(R.x + R.w - 10, R.y + 96, 8, R.h - 96);
    g.fillStyle(0x5d4037).fillRect(R.x + dx - 34, R.y + R.h - 26, 68, 16);
    g.fillStyle(0x795548).fillRect(R.x + dx - 30, R.y + R.h - 22, 60, 8);
    this.add.text(R.x + R.w / 2, R.y + 17, 'АВТОСАЛОН «ЛОМ-АВТО»', {
      fontSize: '14px', fontStyle: 'bold', color: '#e3f2fd', stroke: '#0a2350', strokeThickness: 3,
    }).setOrigin(0.5).setDepth(1);
    const Rect = Phaser.Geom.Rectangle;
    this.dealerSolids = [
      new Rect(R.x, R.y, R.w, 100),
      new Rect(R.x, R.y, 12, R.h), new Rect(R.x + R.w - 12, R.y, 12, R.h),
      new Rect(R.x, R.y + R.h - 10, dx - 44, 10), new Rect(R.x + dx + 44, R.y + R.h - 10, R.w - dx - 44, 10),
    ];
    // стойка менеджера
    const cx = R.x + 540, cy = R.y + 170;
    this.add.sprite(cx, cy - 26, 'npc-mgr', 0).setDepth(3);
    this.add.image(cx, cy, 'dealerCounter').setDepth(4);
    this.dealerSolids.push(new Rect(cx - 70, cy - 40, 140, 58));
    // подиумы с машинами
    const spots: [number, number][] = [[150, 190], [370, 190], [150, 330], [370, 330]];
    this.podiumPos = [];
    CAR_KINDS.forEach((k, i) => {
      const x = R.x + spots[i][0], y = R.y + spots[i][1], cd = CAR_DEFS[k];
      this.add.image(x, y, 'podium').setDepth(2);
      this.add.image(x, y - 4, `car-${k}-h`).setDepth(3);
      this.add.text(x, y + 44, `${cd.name} · ${fmtUsd(cd.price)}`, {
        fontSize: '10px', fontStyle: 'bold', color: '#263238', backgroundColor: '#eceff1', padding: { x: 4, y: 1 },
      }).setOrigin(0.5).setDepth(3);
      this.podiumPos.push({ x, y, kind: k });
      this.dealerSolids.push(new Rect(x - 70, y - 30, 140, 62));
    });
  }

  refreshCoop() {
    COOP_BOXES.forEach((_, i) => {
      const car = state.cars.find(c => c.box === i);
      const owned = i < state.coopBoxes;
      this.coopImgs[i]?.setTexture(owned && car?.out ? 'garageOpen' : 'garageClosed');
      const lbl = this.coopLabels[i];
      if (!lbl) return;
      lbl.setText(owned ? `№${i + 1} · ${car ? CAR_DEFS[car.kind].name.toUpperCase() : 'ВАШ'}` : `№${i + 1} · ${fmtUsd(COOP_BOX_PRICES[i])}`)
        .setColor(owned ? '#69f0ae' : '#ffd54f');
    });
  }

  refreshCars() {
    this.carSprites.forEach(s => s.destroy());
    this.carSprites = state.cars.map(c => this.add.image(c.x, c.y, `car-${c.kind}-v`).setDepth(9));
    state.cars.forEach((_, i) => this.placeCarSprite(i));
    if (this.driving >= state.cars.length) { this.driving = -1; this.carSpeed = 0; this.hero.setVisible(true); }
    this.refreshCoop();
  }

  placeCarSprite(i: number) {
    const c = state.cars[i], s = this.carSprites[i];
    if (!c || !s) return;
    const key = `car-${c.kind}-${c.dir === 'left' || c.dir === 'right' ? 'h' : 'v'}`;
    if (s.texture.key !== key) s.setTexture(key);
    s.setFlip(c.dir === 'left', c.dir === 'up').setPosition(c.x, c.y);
    if (s.visible !== c.out) s.setVisible(c.out);
  }

  freeCoopBox() {
    for (let i = 0; i < state.coopBoxes; i++) if (!state.cars.some(c => c.box === i)) return i;
    return -1;
  }

  nearCoopBox() {
    if (this.place !== 'city' || this.driving >= 0) return -1;
    return COOP_BOXES.findIndex(b => this.hero.y > b.y && Math.abs(this.hero.x - b.x) < 46 && this.hero.y - b.y < 80);
  }

  nearParkedCar() {
    if (this.place !== 'city' || this.driving >= 0) return -1;
    let best = -1, bestD = 22;
    state.cars.forEach((c, i) => {
      if (!c.out) return;
      const [hw, hh] = carHalf(c.kind, c.dir);
      const d = Math.hypot(Math.max(0, Math.abs(this.hero.x - c.x) - hw), Math.max(0, Math.abs(this.hero.y - c.y) - hh));
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }

  nearDealerDoor() {
    return this.place === 'city' && this.driving < 0 && Math.abs(this.hero.x - DEALER_DOOR.x) < 40 &&
      this.hero.y > DEALER_DOOR.y - 6 && this.hero.y < DEALER_DOOR.y + 46;
  }

  // Подсказки и действия по E для машин, ГСК и автосалона (null — рядом ничего нет)
  extraHint(): { label: string; x: number; y: number; act: () => void } | null {
    const hx = this.hero.x, hy = this.hero.y;
    if (this.place === 'city') {
      if (this.driving >= 0) {
        const car = state.cars[this.driving];
        if (!car || this.carSpeed > 30) return null;
        const b = COOP_BOXES[car.box];
        if (b && Math.abs(hx - b.x) < 50 && hy > b.y + 24 && hy < b.y + 150) {
          return { label: '[E] Загнать в бокс', x: b.x, y: b.y - 40, act: () => this.parkCar() };
        }
        return { label: '[E] Выйти из машины', x: hx, y: hy - carHalf(car.kind, car.dir)[1] - 14, act: () => this.exitCar() };
      }
      const ci = this.nearParkedCar();
      if (ci >= 0) {
        const c = state.cars[ci];
        return { label: `[E] ${CAR_DEFS[c.kind].name}`, x: c.x, y: c.y - carHalf(c.kind, c.dir)[1] - 14, act: () => { this.activeCarIdx = ci; this.openModal('car'); } };
      }
      const bi = this.nearCoopBox();
      if (bi >= 0) {
        const b = COOP_BOXES[bi], n = bi + 1, y = b.y - 40;
        if (bi < state.coopBoxes) {
          const idx = state.cars.findIndex(c => c.box === bi);
          if (idx >= 0 && !state.cars[idx].out) {
            return { label: `[E] Бокс №${n} · ${CAR_DEFS[state.cars[idx].kind].name}`, x: b.x, y, act: () => { this.activeCarIdx = idx; this.openModal('car'); } };
          }
          if (idx >= 0) return { label: `Бокс №${n} · машина в городе`, x: b.x, y, act: () => this.showToast('Машина стоит в городе.\nПодъедьте к боксу и нажмите E, чтобы загнать её.') };
          return { label: `Бокс №${n} · пустой`, x: b.x, y, act: () => this.showToast('Бокс пустой. Машину можно купить в автосалоне по соседству.') };
        }
        if (bi === state.coopBoxes) return { label: `[E] Купить бокс №${n} · ${fmtUsd(COOP_BOX_PRICES[bi])}`, x: b.x, y, act: () => this.openModal('coopBuy') };
        return { label: `Бокс №${n} · сначала №${state.coopBoxes + 1}`, x: b.x, y, act: () => this.showToast('Боксы в ГСК продаются по порядку.') };
      }
      if (this.nearDealerDoor()) return { label: '[E] Автосалон', x: DEALER_DOOR.x, y: DEALER_DOOR.y - 26, act: () => this.enterDealer() };
    } else if (this.place === 'dealer') {
      const p = this.podiumPos.find(q => Math.abs(hx - q.x) < 86 && Math.abs(hy - q.y) < 64);
      if (p) {
        const cd = CAR_DEFS[p.kind];
        return { label: `[E] ${cd.name} · ${fmtUsd(cd.price)}`, x: p.x, y: p.y - 46, act: () => { this.dealerSel = p.kind; this.openModal('dealerCar'); } };
      }
      const mx = DEALER_INT.x + 540, my = DEALER_INT.y + 170;
      if (Math.abs(hx - mx) < 90 && hy > my && hy - my < 70) {
        return { label: '[E] Менеджер', x: mx, y: my - 66, act: () => this.showToast('Менеджер: «Выбирайте машину на подиуме.\nДля покупки нужен свой бокс в ГСК «Мотор» — он справа от салона.»') };
      }
    }

    if (this.place === 'forest') {
      const c = COTTAGE_POS;
      if (Math.abs(hx - c.x) < 70 && hy > c.y + 30 && hy < c.y + 120) {
        if (state.cottage === 0) return { label: '[E] Участок под дом', x: c.x, y: c.y - 70, act: () => this.openModal('cottageBuild') };
        if (state.cottage === 1) {
          return { label: `Стройка · ${fmtMinSec(state.cottageBuildMs)}`, x: c.x, y: c.y - 70, act: () => this.showToast(`Дом строится, осталось ${fmtMinSec(state.cottageBuildMs)}.`) };
        }
        return { label: '[E] Войти в дом', x: c.x, y: c.y - 70, act: () => this.enterCottage() };
      }
    }
    return null;
  }

  // ---------- Лесной дом ----------
  cottageObjs: Phaser.GameObjects.GameObject[] = [];
  cottageImg?: Phaser.GameObjects.Image;
  cottageLbl?: Phaser.GameObjects.Text;
  cottageSolid?: Phaser.Geom.Rectangle;
  cottageWallCount = 0;
  cottagePassages: Phaser.Geom.Rectangle[] = [];

  buildCottageWorld() {
    const c = COTTAGE_POS;
    this.cottageImg = this.add.image(c.x, c.y, 'cottagePlot').setDepth(3.5);
    this.cottageLbl = this.add.text(c.x, c.y - 74, '', {
      fontSize: '12px', fontStyle: 'bold', color: '#ffe0b2', stroke: '#121820', strokeThickness: 3, align: 'center',
    }).setOrigin(0.5).setDepth(4.6);
    this.cottageSolid = new Phaser.Geom.Rectangle(0, 0, 0, 0);
    this.forestSolids.push(this.cottageSolid);
    this.refreshCottage();
    this.time.addEvent({ delay: 1000, loop: true, callback: () => { if (state.cottage === 1) this.refreshCottage(); } });
  }

  refreshCottage() {
    if (!this.cottageImg || !this.cottageLbl || !this.cottageSolid) return;
    const c = COTTAGE_POS, st = state.cottage;
    const key = st === 0 ? 'cottagePlot' : st === 1 ? 'cottageFrame' : 'cottage';
    if (this.cottageImg.texture.key !== key) this.cottageImg.setTexture(key);
    const txt = st === 0 ? 'УЧАСТОК ПОД ДОМ' : st === 1 ? `СТРОЙКА · ${fmtMinSec(state.cottageBuildMs)}` : 'ЛЕСНОЙ ДОМ';
    if (this.cottageLbl.text !== txt) this.cottageLbl.setText(txt);
    if (st === 0) this.cottageSolid.setTo(0, 0, 0, 0);
    else this.cottageSolid.setTo(c.x - 76, c.y - 50, 152, 94);
    // если дом вырос прямо на герое — ставим его к крыльцу
    if (this.place === 'forest' && st > 0 && this.blocked(this.hero.x, this.hero.y)) this.hero.setPosition(c.x, c.y + 84);
  }

  renderCottageBuild() {
    if (state.cottage !== 0) { this.closeInventory(); return; }
    const win = this.panel('Лесной дом');
    win.style.width = 'min(420px, 94vw)';
    const intro = win.appendChild(document.createElement('div'));
    intro.style.cssText = 'margin:4px 0 8px;font-size:13px;line-height:1.45';
    intro.textContent = `Свой дом в лесу: камин, место под мебель, потом можно пристроить до ${COTTAGE_ROOM_PRICES.length} комнат.`;
    const have = win.appendChild(document.createElement('div'));
    have.style.cssText = 'margin:0 0 8px;font-size:12px;color:#b0bec5';
    have.textContent = `У вас: ${state.wood} древесины · ${fmtUsd(state.money)}`;
    const option = (title: string, text: string, label: string, can: boolean, act: () => void) => {
      const box = win.appendChild(document.createElement('div'));
      box.style.cssText = 'margin:8px 0;padding:8px 10px;border:1px solid #455a64;border-radius:6px;text-align:left';
      const t = box.appendChild(document.createElement('b'));
      t.textContent = title;
      const d = box.appendChild(document.createElement('div'));
      d.style.cssText = 'font-size:12px;margin:3px 0 4px;color:#cfd8dc';
      d.textContent = text;
      const b = this.btn(box, label, act, '#2e7d32');
      if (!can) { b.disabled = true; b.style.opacity = '0.45'; }
    };
    const mins = Math.round(COTTAGE_A_MS / 60000);
    option('Вариант А — из своего дерева', `${COTTAGE_WOOD} древесины + ${fmtUsd(COTTAGE_A_PRICE)}, стройка ${mins} мин.`,
      'Строить', state.wood >= COTTAGE_WOOD && state.money >= COTTAGE_A_PRICE, () => {
        if (state.cottage !== 0 || state.wood < COTTAGE_WOOD || state.money < COTTAGE_A_PRICE) return;
        state.wood -= COTTAGE_WOOD;
        state.money -= COTTAGE_A_PRICE;
        state.cottage = 1;
        state.cottageBuildMs = COTTAGE_A_MS;
        audio.benchStart();
        haptics.impact('medium');
        this.closeInventory();
        this.refreshCottage();
        this.showToast(`Стройка началась! Дом будет готов через ${mins} мин.`);
        this.save();
      });
    option('Вариант Б — под ключ', `${fmtUsd(COTTAGE_B_PRICE)}, сразу и без древесины.`,
      'Купить', state.money >= COTTAGE_B_PRICE, () => {
        if (state.cottage !== 0 || state.money < COTTAGE_B_PRICE) return;
        state.money -= COTTAGE_B_PRICE;
        state.cottage = 2;
        state.cottageBuildMs = 0;
        audio.buy();
        haptics.notify('success');
        this.closeInventory();
        this.refreshCottage();
        this.showToast('Дом готов! Заходите — внутри можно ставить мебель (B).');
        this.save();
      });
  }

  buildCottageInterior() {
    this.cottageObjs.forEach(o => o.destroy());
    this.cottageObjs = [];
    const R = this.cottageRect(), TOP = 84, MID = 242, rooms = state.cottageRooms;
    const Rect = Phaser.Geom.Rectangle;
    const g = this.add.graphics().setDepth(0);
    this.cottageObjs.push(g);
    g.fillStyle(0x0c1016).fillRect(R.x - 2000, R.y - 2000, R.w + 4000, R.h + 4000);
    // дощатый пол
    g.fillStyle(0xa47148).fillRect(R.x, R.y + TOP, R.w, R.h - TOP);
    g.fillStyle(0x8d5f3a);
    for (let y = TOP + 14; y < R.h; y += 16) g.fillRect(R.x, R.y + y, R.w, 2);
    for (let y = TOP, n = 0; y < R.h; y += 16, n++) for (let x = (n % 2) * 40; x < R.w; x += 80) g.fillRect(R.x + x, R.y + y, 2, 16);
    // бревенчатая стена
    g.fillStyle(0x18202c).fillRect(R.x, R.y, R.w, TOP);
    for (let y = 2; y < TOP - 4; y += 12) {
      g.fillStyle(0x6d4c41).fillRect(R.x + 2, R.y + y, R.w - 4, 10);
      g.fillStyle(0x8d6e63).fillRect(R.x + 2, R.y + y, R.w - 4, 2);
    }
    g.fillStyle(0x4e342e).fillRect(R.x, R.y + TOP - 4, R.w, 4);
    const win = (wx: number) => {
      g.fillStyle(0x18202c).fillRect(R.x + wx, R.y + 22, 44, 40);
      g.fillStyle(0x4f7fa8).fillRect(R.x + wx + 2, R.y + 24, 40, 36);
      g.fillStyle(0x9fc1de).fillRect(R.x + wx + 5, R.y + 27, 10, 4);
      g.fillStyle(0x5d4037).fillRect(R.x + wx + 21, R.y + 24, 2, 36).fillRect(R.x + wx + 2, R.y + 41, 40, 2);
    };
    win(40); win(276);
    for (let i = 0; i < rooms; i++) { const x0 = COTTAGE_INT.w + COTTAGE_ROOM_W * i; win(x0 + 40); win(x0 + 136); }
    // боковые стены, нижняя с дверью, перегородки между комнатами с проёмами
    g.fillStyle(0x4e342e);
    g.fillRect(R.x, R.y + TOP, 10, R.h - TOP).fillRect(R.x + R.w - 10, R.y + TOP, 10, R.h - TOP);
    g.fillRect(R.x, R.y + R.h - 10, 140, 10).fillRect(R.x + 220, R.y + R.h - 10, R.w - 220, 10);
    this.cottageSolids = [
      new Rect(R.x, R.y, R.w, TOP + 2),
      new Rect(R.x, R.y, 12, R.h), new Rect(R.x + R.w - 12, R.y, 12, R.h),
      new Rect(R.x, R.y + R.h - 10, 140, 10), new Rect(R.x + 220, R.y + R.h - 10, R.w - 220, 10),
    ];
    this.cottagePassages = [new Rect(R.x + 140, R.y + R.h - 64, 80, 64)];
    for (let i = 0; i < rooms; i++) {
      const x0 = R.x + COTTAGE_INT.w + COTTAGE_ROOM_W * i;
      g.fillRect(x0 - 4, R.y + TOP, 8, MID - 40 - TOP).fillRect(x0 - 4, R.y + MID + 40, 8, R.h - MID - 40);
      this.cottageSolids.push(new Rect(x0 - 4, R.y + TOP, 8, MID - 40 - TOP), new Rect(x0 - 4, R.y + MID + 40, 8, R.h - MID - 40));
      this.cottagePassages.push(new Rect(x0 - 34, R.y + MID - 40, 68, 80));
    }
    g.fillStyle(0x5d4037).fillRect(R.x + 146, R.y + R.h - 26, 68, 16);
    g.fillStyle(0x795548).fillRect(R.x + 150, R.y + R.h - 22, 60, 8);
    // камин у стены главной комнаты
    this.cottageObjs.push(this.add.image(R.x + 180, R.y + TOP - 6, 'fireplace').setDepth(3));
    this.cottageSolids.push(new Rect(R.x + 144, R.y, 72, TOP + 16));
    this.cottageWallCount = this.cottageSolids.length;
    // мебель дома (абсолютные координаты относительно интерьера)
    state.furniture.forEach(f => {
      if (f.home !== 'cottage') return;
      const d = FURN[f.kind], x = R.x + f.x, y = R.y + f.y;
      this.cottageObjs.push(this.add.image(x, y, `furn-${f.kind}`).setDepth(d.solid ? 3 : 2.5));
      if (d.solid) this.cottageSolids.push(new Rect(x - d.w / 2, y - d.h / 2, d.w, d.h));
    });
  }

  enterCottage() {
    if (state.cottage !== 2) return;
    this.closeInventory();
    this.closeBuildMenu();
    this.cancelPlacing();
    this.place = 'cottage';
    this.clearVfx();
    this.treeHpBg?.setVisible(false);
    this.treeHpFill?.setVisible(false);
    this.buildCottageInterior();
    this.hero.setPosition(COTTAGE_INT.x + 180, COTTAGE_INT.y + COTTAGE_INT.h - 34).setScale(1);
    this.cameras.main.startFollow(this.hero, true, 0.1, 0.1);
    this.layoutUI();
    this.cameras.main.fadeIn(180, 12, 16, 20);
    this.applySnow();
  }

  leaveCottage() {
    this.closeInventory();
    this.closeBuildMenu();
    this.cancelPlacing();
    this.place = 'forest';
    this.clearVfx();
    this.cameras.main.setBounds(FOREST.x, FOREST.y, FOREST.w, FOREST.h).startFollow(this.hero, true, 0.1, 0.1);
    this.hero.setPosition(COTTAGE_POS.x, COTTAGE_POS.y + 84).setScale(1);
    this.cameras.main.fadeIn(180, 12, 16, 20);
    this.applySnow();
    this.layoutUI();
  }

  buyCottageRoom() {
    const n = state.cottageRooms;
    if (state.cottage !== 2 || n >= COTTAGE_ROOM_PRICES.length) return;
    const price = COTTAGE_ROOM_PRICES[n];
    if (state.money < price) { this.showToast('Недостаточно денег'); return; }
    state.money -= price;
    state.cottageRooms = n + 1;
    audio.buy();
    haptics.impact('medium');
    this.closeBuildMenu();
    if (this.place === 'cottage') { this.buildCottageInterior(); this.layoutUI(); }
    this.showToast(`Комната ${n + 2} пристроена — проход в правой стене.`);
    this.save();
  }

  cottageBuildCats(startPlacing: (k: PlaceKind, label: string) => void) {
    const n = state.cottageRooms;
    const roomItem = n < COTTAGE_ROOM_PRICES.length
      ? { name: `Комната ${n + 2} — ${fmtUsd(COTTAGE_ROOM_PRICES[n])}`, desc: 'Пристраивается справа, вход через проём в стене.', can: state.money >= COTTAGE_ROOM_PRICES[n], act: () => this.buyCottageRoom() }
      : { name: 'Все комнаты построены', desc: `В доме ${n + 1} комнаты.`, can: false, act: () => undefined };
    return [
      { title: 'Комнаты', items: [roomItem] },
      {
        title: 'Мебель',
        items: FURN_KINDS.map(fk => {
          const d = FURN[fk], have = state.furniture.filter(f => f.home === 'cottage' && f.kind === fk).length;
          return {
            name: `${d.name} — ${fmtUsd(d.price)}` + (have ? ` (есть: ${have})` : ''),
            desc: d.solid ? 'Ставится в любую комнату дома.' : 'Не мешает ходить, на него можно ставить мебель.',
            can: state.money >= d.price && state.furniture.length < 300,
            act: () => startPlacing(fk, `«${d.name}»`),
          };
        }),
      },
    ];
  }

  cottageCanPlace(x: number, y: number, kind: FurnKind) {
    const d = FURN[kind], hw = d.w / 2, hh = d.h / 2, R = this.cottageRect();
    if (x - hw < R.x || x + hw > R.x + R.w || y - hh < R.y || y + hh > R.y + R.h) return false;
    const I = Phaser.Geom.Intersects.RectangleToRectangle;
    const spot = new Phaser.Geom.Rectangle(x - hw, y - hh, d.w, d.h);
    const list = kind === 'rug' ? this.cottageSolids.slice(0, this.cottageWallCount) : this.cottageSolids;
    if (list.some(s => I(spot, s)) || this.cottagePassages.some(s => I(spot, s))) return false;
    return !I(spot, new Phaser.Geom.Rectangle(this.hero.x - 15, this.hero.y - 15, 30, 30));
  }

  updateCottagePreview(wx: number, wy: number) {
    const kind = this.placing;
    if (!kind || !isFurnKind(kind)) return;
    const d = FURN[kind], ok = this.cottageCanPlace(wx, wy, kind), tex = `furn-${kind}`;
    const g = this.benchPreview.clear().setVisible(true);
    this.benchGhost ??= this.add.image(0, 0, tex).setDepth(14);
    this.benchGhost.setTexture(tex).setPosition(wx, wy).setDisplaySize(d.w, d.h).setAlpha(0.6).setTint(ok ? 0xffffff : 0xff5252).setVisible(true);
    g.lineStyle(2, ok ? 0x00e676 : 0xff5252, 0.95).strokeRoundedRect(wx - d.w / 2, wy - d.h / 2, d.w, d.h, 5);
  }

  placeInCottage(wx: number, wy: number) {
    const kind = this.placing;
    if (!kind) return;
    if (!isFurnKind(kind)) { this.cancelPlacing(); return; }
    this.updateCottagePreview(wx, wy);
    if (!this.cottageCanPlace(wx, wy, kind)) { this.showToast('Здесь занято'); return; }
    const d = FURN[kind];
    if (state.money < d.price) { this.showToast('Недостаточно денег'); return; }
    state.money -= d.price;
    state.furniture.push({ kind, home: 'cottage', x: Math.round(wx - COTTAGE_INT.x), y: Math.round(wy - COTTAGE_INT.y) });
    audio.buy();
    this.cancelPlacing();
    this.buildCottageInterior();
    this.save();
  }

  enterDealer() {
    if (this.driving >= 0) return;
    this.closeInventory();
    this.closeBuildMenu();
    this.cancelPlacing();
    this.place = 'dealer';
    this.clearVfx();
    this.hero.setPosition(DEALER_INT.x + DEALER_INT.w / 2, DEALER_INT.y + DEALER_INT.h - 34).setScale(1);
    this.cameras.main.startFollow(this.hero, true, 0.1, 0.1);
    this.layoutUI();
    this.cameras.main.fadeIn(180, 12, 16, 20);
    this.applySnow();
  }

  leaveDealer() {
    this.closeInventory();
    this.place = 'city';
    this.clearVfx();
    this.cameras.main.setBounds(0, 0, this.W, this.H).startFollow(this.hero, true, 0.1, 0.1);
    this.hero.setPosition(DEALER_DOOR.x, DEALER_DOOR.y + 30).setScale(1);
    this.cameras.main.fadeIn(180, 12, 16, 20);
    this.applySnow();
    this.layoutUI();
  }

  enterCar(i: number) {
    const car = state.cars[i];
    if (!car || !car.out || this.place !== 'city') return;
    this.closeInventory();
    this.driving = i;
    this.carSpeed = 0;
    this.hero.setPosition(car.x, car.y).setVisible(false);
    this.placeCarSprite(i);
    const d = CAR_DEFS[car.kind];
    this.showToast(`${d.name}: багажник ${stockW(car.trunk)}/${d.trunk} кг.\nМагнит в машине не работает — наезжайте на лом.`);
    haptics.impact('light');
  }

  takeCarOut(i: number) {
    const car = state.cars[i];
    if (!car || car.out) return;
    const b = COOP_BOXES[car.box];
    const [hw, hh] = carHalf(car.kind, 'down');
    const x = b.x, y = b.y + 32 + hh + 4;
    if (this.blocked(x, y, hw, hh)) { this.showToast('Выезд из бокса загорожен.'); return; }
    car.out = true; car.x = x; car.y = y; car.dir = 'down';
    this.refreshCoop();
    this.enterCar(i);
    this.save();
  }

  exitCar(force = false) {
    const i = this.driving, car = state.cars[i];
    if (!car) { this.driving = -1; this.carSpeed = 0; this.hero.setVisible(true); return; }
    if (!force && this.carSpeed > 30) return;
    const [hw, hh] = carHalf(car.kind, car.dir);
    const horiz = car.dir === 'left' || car.dir === 'right';
    const cand: [number, number][] = horiz
      ? [[car.x, car.y + hh + 16], [car.x, car.y - hh - 16], [car.x - hw - 16, car.y], [car.x + hw + 16, car.y]]
      : [[car.x + hw + 16, car.y], [car.x - hw - 16, car.y], [car.x, car.y + hh + 16], [car.x, car.y - hh - 16]];
    const spot = cand.find(([x, y]) => x > 10 && x < this.W - 10 && y > 10 && y < this.H - 10 && !this.blocked(x, y, 10));
    if (!spot && !force) { this.showToast('Здесь не выйти — мешает стена.'); return; }
    car.out = true;
    this.driving = -1;
    this.carSpeed = 0;
    const [sx, sy] = spot ?? [HOUSE_DOOR.x, HOUSE_DOOR.y + 45];
    this.hero.setPosition(sx, sy).setVisible(true);
    this.placeCarSprite(i);
    this.save();
  }

  parkCar() {
    const i = this.driving, car = state.cars[i];
    if (!car) return;
    const b = COOP_BOXES[car.box];
    const spot = ([[b.x, b.y + 46], [b.x - 60, b.y + 46], [b.x + 60, b.y + 46], [b.x, b.y + 90]] as [number, number][])
      .find(([x, y]) => !this.blocked(x, y, 10));
    if (!spot) { this.showToast('Перед боксом нет места, чтобы выйти.'); return; }
    car.out = false; car.x = b.x; car.y = b.y; car.dir = 'down';
    this.driving = -1;
    this.carSpeed = 0;
    this.hero.setPosition(spot[0], spot[1]).setVisible(true);
    this.placeCarSprite(i);
    this.refreshCoop();
    this.showToast(`${CAR_DEFS[car.kind].name} в боксе №${car.box + 1}.`);
    this.save();
  }

  // Езда по осям: 4 направления, поворот только если машина помещается в новом положении
  updateDriving(vx: number, vy: number, dt: number) {
    const i = this.driving, car = state.cars[i];
    if (!car || !car.out) { this.driving = -1; this.carSpeed = 0; this.hero.setVisible(true); return; }
    const def = CAR_DEFS[car.kind];
    let want: HeroDir | null = null;
    if (Math.abs(vx) > 0.25 || Math.abs(vy) > 0.25) want = Math.abs(vx) >= Math.abs(vy) ? (vx > 0 ? 'right' : 'left') : (vy > 0 ? 'down' : 'up');
    let keepGoing = false;
    if (want && want !== car.dir) {
      const turn = (want === 'left' || want === 'right') !== (car.dir === 'left' || car.dir === 'right');
      if (!turn) { car.dir = want; this.carSpeed = 0; }
      else {
        const [tw, th] = carHalf(car.kind, want);
        if (!this.blocked(car.x, car.y, tw, th)) { car.dir = want; this.carSpeed *= 0.45; }
        else keepGoing = true; // поворот отложен до места, где машина развернётся
      }
    }
    if (want === car.dir) this.carSpeed = Math.min(def.speed, this.carSpeed + def.speed * 1.5 * dt / 1000);
    else if (!keepGoing) this.carSpeed = Math.max(0, this.carSpeed - def.speed * 2.6 * dt / 1000);
    const [hw, hh] = carHalf(car.kind, car.dir);
    const ux = car.dir === 'right' ? 1 : car.dir === 'left' ? -1 : 0, uy = car.dir === 'down' ? 1 : car.dir === 'up' ? -1 : 0;
    let dist = this.carSpeed * dt / 1000;
    while (dist > 0) {
      const s = Math.min(6, dist);
      dist -= s;
      const nx = Phaser.Math.Clamp(car.x + ux * s, hw, this.W - hw), ny = Phaser.Math.Clamp(car.y + uy * s, hh, this.H - hh);
      if ((nx === car.x && ny === car.y) || this.blocked(nx, ny, hw, hh)) {
        if (this.carSpeed > def.speed * 0.5) { haptics.impact('medium'); this.softShake(90, 0.002); }
        this.carSpeed = 0;
        break;
      }
      car.x = nx; car.y = ny;
    }
    this.heroAimAngle = Math.atan2(uy, ux);
    this.hero.setPosition(car.x, car.y);
    this.placeCarSprite(i);
  }

  moveStock(from: Stock, to: Stock, maxKg: number) {
    let moved = 0;
    for (const k of KEYS) {
      const n = Math.min(from[k], maxKg - moved);
      if (n <= 0) continue;
      from[k] -= n; to[k] += n; moved += n;
    }
    return moved;
  }

  renderCarModal() {
    const idx = this.activeCarIdx, car = state.cars[idx];
    if (!car) { this.closeInventory(); return; }
    const d = CAR_DEFS[car.kind];
    const win = this.panel(`${d.name} · ${d.type}`);
    win.style.width = 'min(400px, 94vw)';
    const tw = stockW(car.trunk), bw = this.bagWeight();
    const info = win.appendChild(document.createElement('div'));
    info.style.cssText = 'margin:6px 0 10px;line-height:1.55;font-size:13px';
    const parts = KEYS.filter(k => car.trunk[k] > 0).map(k => `${METALS[k].name}: ${car.trunk[k]} кг`);
    info.innerHTML = `Багажник: <b>${tw}/${d.trunk} кг</b>${parts.length ? '<br>' + parts.join(' · ') : ''}` +
      `<br>Мешок: <b>${bw}/${state.capacity} кг</b>` + (car.out ? '' : `<br>Стоит в боксе №${car.box + 1}`);
    const row = win.appendChild(document.createElement('div'));
    this.btn(row, car.out ? 'Сесть за руль' : 'Выехать из бокса', () => { if (car.out) this.enterCar(idx); else this.takeCarOut(idx); }, '#2e7d32');
    const toTrunk = this.btn(row, 'Мешок → багажник', () => {
      const n = this.moveStock(this.bag, car.trunk, d.trunk - stockW(car.trunk));
      haptics.impact('light');
      this.showToast(n > 0 ? `В багажник: ${n} кг` : 'Нечего перекладывать');
      this.save();
      this.renderCarModal();
    });
    const toBag = this.btn(row, 'Багажник → мешок', () => {
      const n = this.moveStock(car.trunk, this.bag, state.capacity - this.bagWeight());
      haptics.impact('light');
      this.showToast(n > 0 ? `В мешок: ${n} кг` : 'Нечего перекладывать');
      this.save();
      this.renderCarModal();
    });
    toTrunk.disabled = bw === 0 || tw >= d.trunk;
    toBag.disabled = tw === 0 || bw >= state.capacity;
    [toTrunk, toBag].forEach(b => { if (b.disabled) b.style.opacity = '0.45'; });
  }

  renderCoopBuy() {
    const i = state.coopBoxes;
    if (i >= COOP_BOXES.length) { this.closeInventory(); return; }
    const price = COOP_BOX_PRICES[i];
    const win = this.panel(`ГСК «Мотор» · бокс №${i + 1}`);
    win.style.width = 'min(380px, 94vw)';
    const p = win.appendChild(document.createElement('div'));
    p.style.cssText = 'margin:6px 0 12px;line-height:1.5;font-size:13px';
    p.textContent = 'В боксе хранится машина. Машины продаются в автосалоне по соседству — каждой нужен свой свободный бокс.';
    const b = this.btn(win, `Купить за ${fmtUsd(price)}`, () => {
      if (state.money < price || state.coopBoxes !== i) return;
      state.money -= price;
      state.coopBoxes = i + 1;
      audio.buy();
      haptics.impact('medium');
      this.refreshCoop();
      this.closeInventory();
      this.showToast(`Бокс №${i + 1} ваш! Теперь можно купить машину в автосалоне.`);
      this.save();
    }, '#2e7d32');
    if (state.money < price) { b.disabled = true; b.style.opacity = '0.45'; }
    this.btn(win, 'Отмена', () => this.closeInventory(), '#546e7a');
  }

  renderDealerCar() {
    const k = this.dealerSel, d = CAR_DEFS[k];
    const win = this.panel(`${d.name} · ${d.type}`);
    win.style.width = 'min(400px, 94vw)';
    const own = state.cars.filter(c => c.kind === k).length;
    const free = this.freeCoopBox();
    const info = win.appendChild(document.createElement('div'));
    info.style.cssText = 'margin:6px 0 8px;line-height:1.55;font-size:13px';
    info.innerHTML = `Цена: <b>${fmtUsd(d.price)}</b><br>Багажник: <b>${d.trunk} кг</b><br>Скорость: <b>${Math.round(d.speed / 5)} км/ч</b>` +
      `<br>Ваши деньги: <b>${fmtUsd(state.money)}</b>` + (own ? `<br>У вас таких: ${own}` : '');
    const note = win.appendChild(document.createElement('div'));
    note.style.cssText = 'margin:0 0 10px;font-size:12px;color:#ffcc80';
    note.textContent = free < 0
      ? (state.coopBoxes === 0 ? 'Сначала купите бокс в ГСК «Мотор» — он справа от салона.'
        : state.coopBoxes >= COOP_BOXES.length ? 'Все боксы ГСК заняты машинами.'
          : 'Все ваши боксы заняты. Купите ещё бокс в ГСК «Мотор».')
      : state.money < d.price ? `Не хватает ${fmtUsd(d.price - state.money)}.` : `Машину поставят в бокс №${free + 1}.`;
    const b = this.btn(win, `Купить за ${fmtUsd(d.price)}`, () => {
      const box = this.freeCoopBox();
      if (box < 0 || state.money < d.price) return;
      state.money -= d.price;
      const bx = COOP_BOXES[box];
      state.cars.push({ kind: k, trunk: emptyStock(), box, out: false, x: bx.x, y: bx.y, dir: 'down' });
      audio.buy();
      haptics.impact('medium');
      this.refreshCars();
      this.closeInventory();
      this.showToast(`${d.name} теперь ваша! Она ждёт в боксе №${box + 1} ГСК «Мотор».`);
      this.save();
    }, '#2e7d32');
    if (free < 0 || state.money < d.price) { b.disabled = true; b.style.opacity = '0.45'; }
    this.btn(win, 'Назад', () => this.closeInventory(), '#546e7a');
  }
  // ---------- Закрытые гаражи и мини-игра взлома ----------
  lockpickRaf?: number;
  lockpickKeyHandler?: (e: KeyboardEvent) => void;

  nearGarage() {
    if (this.place !== 'city') return -1;
    return GARAGES.findIndex(g => this.hero.y > g.y && Phaser.Math.Distance.Between(this.hero.x, this.hero.y, g.x, g.y + 28) < 75);
  }

  tryGarage(i: number) {
    if (state.garageCooldowns[i] > 0) {
      const sec = Math.ceil(state.garageCooldowns[i] / 1000);
      this.showToast(`Гараж уже обчищен (обновится через ${sec} сек.)`);
      return;
    }
    if (state.lockpicks < 1) {
      this.showToast('Нужна отмычка! Купите её в ларьке.');
      return;
    }
    this.openLockpick(i);
  }

  stopLockpickLoop() {
    if (this.lockpickRaf !== undefined) {
      cancelAnimationFrame(this.lockpickRaf);
      this.lockpickRaf = undefined;
    }
    if (this.lockpickKeyHandler) {
      window.removeEventListener('keydown', this.lockpickKeyHandler);
      this.lockpickKeyHandler = undefined;
    }
  }

  lockOf(garageIdx: number): LockType {
    return LOCK_TYPES[GARAGE_LOCK_IDX[garageIdx] ?? 1];
  }

  openLockpick(garageIdx: number) {
    this.openModal('lockpick');
    const lock = this.lockOf(garageIdx);
    const win = this.panel(`Гараж #${garageIdx + 1} · ${lock.name}`);
    (win.firstElementChild as HTMLElement).style.color = lock.color;
    const info = win.appendChild(document.createElement('div'));
    const nightEl = win.appendChild(document.createElement('div'));
    nightEl.style.cssText = 'font-size:13px;margin-top:4px;min-height:16px';
    const status = win.appendChild(document.createElement('p'));
    const bar = win.appendChild(document.createElement('div'));
    bar.className = 'sc-bar';
    const zone = bar.appendChild(document.createElement('div'));
    zone.className = 'sc-zone';
    let badZone: HTMLDivElement | null = null;
    if (lock.badZoneW > 0) {
      badZone = bar.appendChild(document.createElement('div'));
      badZone.className = 'sc-zone bad';
    }
    const cur = bar.appendChild(document.createElement('div'));
    cur.className = 'sc-cur';

    let hits = 0;
    let pos = 0;
    let dir = 1;
    let zStart = 35;
    const zWidth = lock.zoneW;
    let badStart = -100;
    const badW = lock.badZoneW;
    let lastT = performance.now();
    let flashTimer: number | undefined;
    let lastNightTxt = '';

    const nightMult = () => 1 + (NIGHT_RISK_MULT - 1) * this.nightAmount();
    const rainMult = () => (this.activeEvent === 'rain' ? RAIN_OWNER_MULT : 1);
    const stealthMult = () => STEALTH_SKILLS[state.stealth];
    const riskMult = () => nightMult() * rainMult() * stealthMult();
    const updateNightLine = () => {
      const nm = nightMult();
      const rm = rainMult();
      const sm = stealthMult();
      const parts: string[] = [];
      if (nm > 1.2) parts.push(`Ночь: риск ×${nm.toFixed(1)}`);
      if (rm < 1) parts.push(`Дождь: риск ×${rm.toFixed(1)}`);
      if (sm < 1) parts.push(`Скрытность: −${Math.round((1 - sm) * 100)}%`);
      const txt = parts.join(' | ');
      if (txt !== lastNightTxt) {
        lastNightTxt = txt;
        nightEl.textContent = txt;
        nightEl.style.color = nm * rm * sm > 1.2 ? '#ff5252' : '#80deea';
      }
    };

    const flash = (cls: 'hit' | 'miss') => {
      bar.classList.remove('hit', 'miss');
      bar.classList.add(cls);
      window.clearTimeout(flashTimer);
      flashTimer = window.setTimeout(() => bar.classList.remove(cls), 200);
    };

    const rollZone = () => {
      zStart = 12 + Math.random() * (76 - zWidth);
      zone.style.left = `${zStart}%`;
      zone.style.width = `${zWidth}%`;
      if (badZone && badW > 0) {
        const gap = 3;
        const leftMax = zStart - gap - badW;
        const rightMin = zStart + zWidth + gap;
        const rightMax = 92 - badW;
        const canLeft = leftMax >= 8;
        const canRight = rightMin <= rightMax;
        if (canLeft && (!canRight || Math.random() < 0.5)) {
          badStart = 8 + Math.random() * (leftMax - 8);
        } else if (canRight) {
          badStart = rightMin + Math.random() * (rightMax - rightMin);
        } else {
          badStart = -100;
        }
        badZone.style.left = `${badStart}%`;
        badZone.style.width = `${badW}%`;
      }
    };
    const updateInfo = () => {
      info.textContent = `Успехов подряд: ${hits} / ${lock.hits} | Отмычек: ${state.lockpicks}`;
    };
    rollZone();
    updateInfo();
    updateNightLine();
    status.textContent = badW > 0
      ? 'Жмите ПРОБЕЛ или кликайте по шкале в зелёной зоне (не попадайте в красную)!'
      : 'Нажмите ПРОБЕЛ или кликните по шкале, когда бегунок в зелёной зоне!';

    const triggerOwner = () => {
      this.stopLockpickLoop();
      this.closeInventory();
      state.stats.owner++;
      KEYS.forEach(k => { this.bag[k] = 0; });
      this.hero.setPosition(HOUSE_DOOR.x, HOUSE_DOOR.y + 45);
      this.piles.forEach(p => this.recyclePile(p));
      this.piles = [];
      for (let i = 0; i < PILES[state.attention]; i++) this.spawnPile(true);
      this.save();
      this.softShake(240, 0.0055);
      audio.ownerCaught();
      haptics.impact('heavy');
      this.showToast('Пришёл владелец гаража!\nОн избил вас и забрал весь металл из рюкзака.');
    };

    const checkHit = () => {
      if (!this.invOpen || this.modal !== 'lockpick') return;
      const barW = bar.clientWidth || 340;
      const halfCurPct = (cur.offsetWidth / 2 / barW) * 100 + 0.5;
      const inGood = pos + halfCurPct >= zStart && pos - halfCurPct <= zStart + zWidth;
      const inBad = badW > 0 && badStart >= 0 && pos + halfCurPct >= badStart && pos - halfCurPct <= badStart + badW;
      const isHit = inGood && !inBad;

      if (isHit) {
        hits++;
        flash('hit');
        audio.lockHit();
        haptics.impact('light');
        if (hits >= lock.hits) {
          this.stopLockpickLoop();
          this.closeInventory();
          state.garageCooldowns[garageIdx] = GARAGE_COOLDOWN_MS;
          state.stats.garages++;
          if (this.nightAmount() > 0.6) state.stats.nightGarages++;
          this.grantGarageLoot(lock);
          return;
        }
        const pOwnerHit = Math.min(NIGHT_OWNER_HIT_CAP, lock.ownerHit * riskMult());
        if (Math.random() < pOwnerHit) {
          triggerOwner();
          return;
        }
        rollZone();
        updateInfo();
        status.textContent = `Отлично! Ещё ${lock.hits - hits}.`;
      } else {
        hits = 0;
        flash('miss');
        audio.lockMiss();
        haptics.notify('error');
        const pOwnerMiss = Math.min(NIGHT_OWNER_MISS_CAP, lock.ownerMiss * riskMult());
        if (Math.random() < pOwnerMiss) {
          triggerOwner();
          return;
        }
        const pct = Math.round(lock.breakChance * 100);
        if (inBad || Math.random() < lock.breakChance) {
          state.lockpicks = Math.max(0, state.lockpicks - 1);
          this.softShake(150, 0.004);
          this.save();
          if (state.lockpicks < 1) {
            this.stopLockpickLoop();
            this.closeInventory();
            this.showToast(inBad ? 'Ловушка! Отмычка сломалась, а новых нет.' : 'Провал! Отмычка сломалась, а новых нет.');
            return;
          }
          status.textContent = inBad
            ? 'Ловушка! Отмычка гарантированно сломалась. Начинаем заново с новой отмычкой.'
            : `Провал! Отмычка сломалась (${pct}%). Начинаем заново с новой отмычкой.`;
        } else {
          status.textContent = `Провал! Отмычка уцелела — взлом начинается заново (0/${lock.hits}).`;
        }
        rollZone();
        updateInfo();
      }
    };

    bar.onpointerdown = e => { e.preventDefault(); checkHit(); };
    const hitBtn = win.appendChild(document.createElement('button'));
    hitBtn.textContent = 'Попасть (Пробел)';
    hitBtn.style.cssText = 'background:#2e7d32;margin:4px';
    hitBtn.onpointerdown = e => { e.preventDefault(); checkHit(); };
    this.btn(win, 'Отмена', () => this.closeInventory(), '#c62828');

    this.lockpickKeyHandler = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) checkHit();
      }
    };
    window.addEventListener('keydown', this.lockpickKeyHandler);

    const tick = (now: number) => {
      if (!this.invOpen || this.modal !== 'lockpick') return;
      const dt = Math.min(0.05, (now - lastT) / 1000);
      lastT = now;
      const speed = lock.baseSpeed + hits * lock.speedStep;
      pos += dir * speed * dt;
      if (pos >= 100) { pos = 100; dir = -1; }
      else if (pos <= 0) { pos = 0; dir = 1; }
      cur.style.left = `${pos}%`;
      updateNightLine();
      this.lockpickRaf = requestAnimationFrame(tick);
    };
    this.lockpickRaf = requestAnimationFrame(tick);
  }

  grantGarageLoot(lock: LockType) {
    const mult = lock.lootMult * (1 + NIGHT_LOOT_BONUS * this.nightAmount());
    const scaleKg = (v: number) => Math.max(1, Math.round(v * mult));
    let r = Math.random();
    if (lock.rollBonus > 0) r = Math.min(0.999, r + lock.rollBonus);
    audio.lockOpen();
    haptics.notify('success');
    if (r < 0.25) {
      this.save();
      this.showToast('Гараж взломан! Внутри оказалось пусто...');
    } else if (r < 0.6) {
      const kg = scaleKg(Phaser.Math.Between(3, 6));
      const taken = this.addMetalCapped('iron', kg);
      this.save();
      if (taken === 0) this.showToast(`Гараж взломан! Внутри Железо ${kg} кг, но рюкзак полон.`);
      else if (taken < kg) this.showToast(`Гараж взломан! Взято Железо ${taken} из ${kg} кг (рюкзак полон).`);
      else this.showToast(`Гараж взломан! Внутри дешёвый хлам: Железо ${taken} кг.`);
    } else if (r < 0.88) {
      const cu = scaleKg(Phaser.Math.Between(4, 9)), al = scaleKg(Phaser.Math.Between(5, 10));
      const takenCu = this.addMetalCapped('copper', cu);
      const takenAl = this.addMetalCapped('alu', al);
      this.save();
      if (takenCu === 0 && takenAl === 0) {
        this.showToast('Гараж взломан! Внутри был металл, но рюкзак полностью заполнен.');
      } else {
        const lost = (cu - takenCu) + (al - takenAl);
        const tail = lost > 0 ? ` (${lost} кг не влезло в рюкзак)` : '';
        this.showToast(`Гараж взломан! Взято: Медь ${takenCu} кг, Алюминий ${takenAl} кг${tail}.`);
      }
    } else {
      const freeHeavy = Math.max(0, MAX_HEAVY - state.heavy.length);
      const added = Math.min(3, freeHeavy);
      for (let i = 0; i < added; i++) state.heavy.push(0);
      this.save();
      this.softShake(220, 0.005);
      haptics.impact('heavy');
      this.spawnBurst(this.hero.x, this.hero.y, 0xffd54f, 16, 95);
      this.spawnPulseRing(this.hero.x, this.hero.y, 0xffd54f, 2.2, 460);
      if (added === 3) {
        this.showToast('ДЖЕКПОТ! В гараже найдено 3 холодильника! Разберите их дома на станке.');
      } else if (added > 0) {
        this.showToast(`ДЖЕКПОТ! Найдено 3 холодильника, но вы смогли унести только ${added} (лимит ${MAX_HEAVY}).`);
      } else {
        this.showToast(`В гараже 3 холодильника, но вы уже несёте максимум тяжёлых предметов (${MAX_HEAVY}/${MAX_HEAVY})!`);
      }
    }
  }

  // ---------- Разборочный станок ----------
  benchSelectedIdx = 0;

  formatBenchTimer(ms: number) {
    const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000);
    return `В работе: ${m}:${String(s).padStart(2, '0')}`;
  }

  renderBench() {
    const idx = this.activeBenchIdx;
    const bench = state.benches[idx];
    if (!bench) { this.closeInventory(); return; }
    const title = state.benches.length > 1 ? `Разборочный станок #${idx + 1}` : 'Разборочный станок';
    const win = this.panel(title);
    const job = bench.job;
    this.benchTimerEl = undefined;
    this.benchProgEl = undefined;

    const supInfo = win.appendChild(document.createElement('div'));
    const mechMult = MECHANIC_SKILLS[state.mechanic];
    supInfo.textContent = `Расходники: ${bench.supplies}/${MAX_SUPPLIES} (пополнение: $${SUPPLY_PRICE})${mechMult > 1 ? ` · Механик ×${mechMult}` : ''}`;

    const slot = win.appendChild(document.createElement('div'));
    slot.className = 'bench-slot';

    if (job) {
      const item = HEAVY[job.heavy];
      const hIco: UiIconName = job.heavy === 0 ? 'fridge' : 'rail';
      const titleRow = slot.appendChild(document.createElement('div'));
      titleRow.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:6px;margin-bottom:4px';
      titleRow.innerHTML = `${uiIcon(hIco, 20)}<b>${item.name}</b>`;
      const small = slot.appendChild(document.createElement('small'));
      const totalEst = Math.round((7.5 * 60 * 1000) / MECHANIC_SKILLS[state.mechanic]);
      const progPct = job.remainingMs <= 0 ? 100 : Math.max(4, Math.min(99, Math.round((1 - job.remainingMs / Math.max(job.remainingMs, totalEst)) * 100)));
      if (job.remainingMs > 0) {
        small.textContent = this.formatBenchTimer(job.remainingMs);
        this.benchTimerEl = small;
      } else {
        small.style.color = '#69f0ae';
        small.textContent = 'Готово! Нажмите «Забрать металл»';
      }
      const prog = slot.appendChild(document.createElement('div'));
      prog.className = 'ui-prog';
      const fill = prog.appendChild(document.createElement('i'));
      fill.style.width = `${progPct}%`;
      this.benchProgEl = fill;
    } else if (state.heavy.length > 0) {
      if (this.benchSelectedIdx >= state.heavy.length) this.benchSelectedIdx = 0;
      const hType = state.heavy[this.benchSelectedIdx];
      const item = HEAVY[hType];
      const hIco: UiIconName = hType === 0 ? 'fridge' : 'rail';
      slot.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;gap:6px;margin-bottom:2px">${uiIcon(hIco, 20)}<b>${item.name}</b></div><small>${state.heavy.length > 1 ? 'Клик — сменить предмет' : 'Готов к разбору'}</small>`;
      slot.onclick = () => {
        if (state.heavy.length > 1) {
          this.benchSelectedIdx = (this.benchSelectedIdx + 1) % state.heavy.length;
          this.renderBench();
        }
      };
    } else {
      slot.innerHTML = '<small>Слот пуст<br>Ищите холодильники и рельсы</small>';
    }

    const row = win.appendChild(document.createElement('div'));
    this.btn(row, `Пополнить расходники ($${SUPPLY_PRICE})`, () => {
      state.money -= SUPPLY_PRICE;
      bench.supplies = Math.min(MAX_SUPPLIES, bench.supplies + 1);
      this.save();
      audio.buy();
      haptics.impact('light');
      this.renderBench();
    }, '#1565c0').disabled = state.money < SUPPLY_PRICE || bench.supplies >= MAX_SUPPLIES;

    const isDone = Boolean(job && job.remainingMs <= 0);
    const canStart = !job && state.heavy.length > 0 && bench.supplies > 0;
    const procLabel = isDone ? 'Забрать металл' : job ? 'Идёт переработка...' : 'Переработать';
    this.btn(row, procLabel, () => {
      if (job && job.remainingMs <= 0) {
        const item = HEAVY[job.heavy];
        // Переполнение рюкзака при разборе на станке так и задумано
        (Object.entries(item.gives) as [MetalKey, number][]).forEach(([k, v]) => { this.bag[k] += v; });
        bench.job = null;
        state.stats.heavy++;
        this.benchNotified.delete(idx);
        this.save();
        audio.benchDone();
        haptics.notify('success');
        this.showToast(`Разобрано: ${item.name}! Металл в рюкзаке.`);
        this.renderBench();
      } else if (canStart) {
        const heavyType = state.heavy.splice(this.benchSelectedIdx, 1)[0];
        bench.supplies--;
        const durMs = Math.round((Phaser.Math.Between(5 * 60, 10 * 60) * 1000) / MECHANIC_SKILLS[state.mechanic]);
        bench.job = { heavy: heavyType, remainingMs: durMs };
        this.benchNotified.delete(idx);
        this.save();
        audio.benchStart();
        haptics.impact('medium');
        this.renderBench();
      }
    }, isDone ? '#2e7d32' : '#ef6c00').disabled = !isDone && !canStart;

    win.appendChild(document.createElement('br'));
    this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
  }

  openBuildMenu() {
    if ((this.place !== 'flat' && this.place !== 'cottage') || this.settingsOpen) return;
    this.closeInventory();
    this.cancelPlacing();
    this.buildMenuOpen = true;
    this.joyPointerId = null;
    this.joyVec = { x: 0, y: 0 };
    this.resetJoyVisual();
    this.renderBuildMenu();
    this.buildEl.style.display = 'flex';
  }

  closeBuildMenu() {
    this.buildMenuOpen = false;
    if (this.buildEl) this.buildEl.style.display = 'none';
  }

  cancelPlacing() {
    this.placing = null;
    this.benchPreview?.clear().setVisible(false);
    this.benchGhost?.setVisible(false);
    this.updateHammerBtn();
    this.updateBenchZone();
  }

  placeSize(kind: PlaceKind): [number, number] {
    if (isFurnKind(kind)) return [FURN[kind].w, FURN[kind].h];
    return kind === 'shelf' ? [40, 28] : [44, 36];
  }

  flatLivingE() { return state.flatLiving ? LIVING_E : 0; }

  // Вся площадь квартиры в мире, включая гостиную слева
  flatArea() {
    const wing = this.flatLivingE() * (this.flatG?.scaleX ?? 1);
    return { x: FLAT.x - wing, y: FLAT.y, w: FLAT.w + wing, h: FLAT.h };
  }

  // Проход из комнаты в гостиную не загораживаем
  blocksLivingDoor(x: number, y: number, hw: number, hh: number) {
    return this.flatLivingE() > 0 && Math.abs(x) < hw + 22 && Math.abs(y - this.flatLivingDoorY) < hh + 38;
  }

  resolveFurnSpot(tx0: number, ty0: number, W: number, H: number, bw: number, bh: number, wallsOnly: boolean) {
    const hw = bw / 2, hh = bh / 2, minX = -this.flatLivingE();
    const tx = Phaser.Math.Clamp(tx0, minX + hw + 1, W - hw - 1);
    const ty = Phaser.Math.Clamp(ty0, hh + 1, H - hh - 1);
    const rects = wallsOnly ? this.flatRects.slice(0, this.flatWallCount) : this.flatRects;
    const free = (x: number, y: number) => {
      if (Math.hypot(x - (this.hallX + 45), y - (H - 32)) < 48) return false;
      if (this.blocksLivingDoor(x, y, hw, hh)) return false;
      const spot = new Phaser.Geom.Rectangle(x - hw, y - hh, bw, bh);
      return !rects.some(([a, b, c, d]) => Phaser.Geom.Intersects.RectangleToRectangle(spot, new Phaser.Geom.Rectangle(a, b, c, d)));
    };
    if (free(tx, ty)) return { x: tx, y: ty };
    let best = { x: tx, y: ty }, bestD = Infinity;
    for (let gx = minX + hw + 2; gx <= W - hw - 2; gx += 12) {
      for (let gy = hh + 2; gy <= H - hh - 2; gy += 12) {
        const d = (gx - tx) * (gx - tx) + (gy - ty) * (gy - ty);
        if (d < bestD && free(gx, gy)) { bestD = d; best = { x: gx, y: gy }; }
      }
    }
    return best;
  }

  buyLivingRoom() {
    if (state.flatLiving || state.money < LIVING_PRICE) return;
    const W = FLAT.w / this.flatG.scaleX;
    // мебель квартиры хранится в долях всей ширины — пересчитываем под новую ширину с гостиной
    state.furniture.forEach(f => { if (f.home === 'flat') f.x = (f.x * W + LIVING_E) / (W + LIVING_E); });
    state.money -= LIVING_PRICE;
    state.flatLiving = true;
    audio.buy();
    haptics.impact('medium');
    this.closeBuildMenu();
    this.frameFlat();
    this.showToast('Гостиная готова! Проход — в левой стене комнаты.\nМебель покупается в меню стройки (B).');
    this.save();
  }

  canPlaceBench(x: number, y: number, W: number, H: number, kind: PlaceKind = this.placing ?? 'bench') {
    const [bw, bh] = this.placeSize(kind);
    const hw = bw / 2, hh = bh / 2;
    const k = this.flatG.scaleX;
    const hx = (this.hero.x - FLAT.x) / k, hy = (this.hero.y - FLAT.y) / k;
    const spot = new Phaser.Geom.Rectangle(x - hw, y - hh, bw, bh);
    const heroBox = new Phaser.Geom.Rectangle(hx - 15, hy - 15, 30, 30);
    const doorBlocked = Math.hypot(x - (this.hallX + 45), y - (H - 32)) < 48;
    // ковёр можно класть под мебель — для него важны только стены
    const rects = kind === 'rug' ? this.flatRects.slice(0, this.flatWallCount) : this.flatRects;
    const hitsFurniture = rects.some(([a, b, c, d]) =>
      Phaser.Geom.Intersects.RectangleToRectangle(spot, new Phaser.Geom.Rectangle(a, b, c, d)));
    const minX = isFurnKind(kind) ? -this.flatLivingE() : 0;
    return !doorBlocked && !this.blocksLivingDoor(x, y, hw, hh) && x > minX + hw && y > hh && x < W - hw && y < H - hh &&
      !Phaser.Geom.Intersects.RectangleToRectangle(spot, heroBox) && !hitsFurniture;
  }

  updateBenchPreview(worldX: number, worldY: number) {
    if (!this.placing) return;
    if (this.place === 'cottage') { this.updateCottagePreview(worldX, worldY); return; }
    if (this.place !== 'flat') return;
    const kind = this.placing;
    const [bw, bh] = this.placeSize(kind);
    const hw = bw / 2, hh = bh / 2;
    const k = this.flatG.scaleX;
    const x = (worldX - FLAT.x) / k, y = (worldY - FLAT.y) / k;
    const W = FLAT.w / k, H = FLAT.h / k;
    const ok = this.canPlaceBench(x, y, W, H, kind);
    const g = this.benchPreview.clear().setVisible(true);
    const px = FLAT.x + (x - hw) * k, py = FLAT.y + (y - hh) * k, pw = bw * k, ph = bh * k;
    const tex = isFurnKind(kind) ? `furn-${kind}` : kind;
    this.benchGhost ??= this.add.image(0, 0, tex).setDepth(14);
    this.benchGhost.setTexture(tex).setPosition(FLAT.x + x * k, FLAT.y + y * k).setDisplaySize(pw, ph).setAlpha(0.6).setTint(ok ? 0xffffff : 0xff5252).setVisible(true);
    g.lineStyle(2, ok ? 0x00e676 : 0xff5252, 0.95).strokeRoundedRect(px, py, pw, ph, 5 * k);
  }

  renderBuildMenu() {
    this.buildEl.replaceChildren();
    const head = this.buildEl.appendChild(document.createElement('div'));
    head.className = 'build-head';
    head.append('Строительство');
    this.btn(head, '✕', () => this.closeBuildMenu(), '#c62828');

    const startPlacing = (kind: PlaceKind, label: string) => {
      this.closeBuildMenu();
      this.placing = kind;
      this.updateHammerBtn();
      this.updateBenchZone();
      this.updateBenchPreview(this.input.activePointer.worldX, this.input.activePointer.worldY);
      this.showToast(`Выберите место для ${label} (ПКМ, ESC или «Отмена»)`);
    };

    const categories: { title: string; items: { name: string; desc: string; can: boolean; act: () => void }[] }[] = [
      {
        title: 'Станки',
        items: [
          {
            name: `Разборочный станок — $${BENCH_PRICE}` + (state.benches.length ? ` (есть: ${state.benches.length})` : ''),
            desc: 'Разбирает холодильники и рельсы на металл (5–10 мин). Можно ставить сколько угодно.',
            can: state.money >= BENCH_PRICE,
            act: () => startPlacing('bench', 'станка'),
          },
        ],
      },
      {
        title: 'Хранение',
        items: [
          {
            name: `Стеллаж (${SHELF_CAP} кг) — $${SHELF_PRICE}` + (state.shelves.length ? ` (есть: ${state.shelves.length})` : ''),
            desc: `Дополнительное хранилище на ${SHELF_CAP} кг. Можно ставить сколько угодно.`,
            can: state.money >= SHELF_PRICE,
            act: () => startPlacing('shelf', 'стеллажа'),
          },
        ],
      },
    ];
    if (this.place === 'cottage') {
      categories.length = 0;
      categories.push(...this.cottageBuildCats(startPlacing));
    } else categories.push({
      title: 'Ремонт',
      items: [{
        name: state.flatLiving ? 'Гостиная — построена' : `Гостиная — ${fmtUsd(LIVING_PRICE)}`,
        desc: 'Пристройка слева от комнаты: просторная гостиная под мебель.',
        can: !state.flatLiving && state.money >= LIVING_PRICE,
        act: () => this.buyLivingRoom(),
      }],
    }, {
      title: 'Мебель',
      items: FURN_KINDS.map(fk => {
        const d = FURN[fk], have = state.furniture.filter(f => f.home === 'flat' && f.kind === fk).length;
        return {
          name: `${d.name} — ${fmtUsd(d.price)}` + (have ? ` (есть: ${have})` : ''),
          desc: d.solid ? 'Ставится в любую комнату квартиры.' : 'Не мешает ходить, на него можно ставить мебель.',
          can: state.money >= d.price && state.furniture.length < 300,
          act: () => startPlacing(fk, `«${d.name}»`),
        };
      }),
    });

    categories.forEach(cat => {
      const h = this.buildEl.appendChild(document.createElement('div'));
      h.className = 'build-cat';
      h.textContent = cat.title;
      cat.items.forEach(it => {
        const b = this.buildEl.appendChild(document.createElement('button'));
        b.className = 'build-item';
        b.disabled = !it.can;
        b.innerHTML = `<b>${it.name}</b><small>${it.desc}</small>`;
        b.onclick = it.act;
      });
    });
  }

  hammerEl!: HTMLButtonElement;
  night!: Phaser.GameObjects.Rectangle;
  nightVignette?: Phaser.GameObjects.Image;
  heroLight?: Phaser.GameObjects.Image;
  heroBeam?: Phaser.GameObjects.Image;
  heroAimAngle = 0;
  heroDir: HeroDir = 'down';

  nightAmount() {
    return Math.max(0, -Math.cos(this.time.now / 240000 * Math.PI * 2));
  }

  updateNight() {
    if (!this.night) return;
    const n = this.place === 'city' ? this.nightAmount() : 0;
    const a = n * 0.56;
    if (Math.abs(this.night.alpha - a) > 0.004 || a === 0) this.night.setAlpha(a);
    this.night.setVisible(this.night.alpha > 0.005);
    this.nightVignette?.setVisible(n > 0.04).setAlpha(Math.min(0.52, n * 0.54));
    const glowOn = this.place === 'city' && n > 0.06;
    const flicker = 0.96 + Math.sin(this.time.now / 650) * 0.04;
    this.glow?.setVisible(glowOn).setAlpha(Math.min(1, n * 1.35) * flicker);
    this.heroLight?.setVisible(glowOn).setAlpha(Math.min(0.75, n * 0.85));
    this.heroBeam?.setVisible(glowOn).setAlpha(Math.min(0.68, n * 0.8));
  }

  buildExtras() {
    // ларёк
    this.add.image(KIOSK.x, KIOSK.y, 'kiosk').setDepth(3.5)
      .setInteractive({ useHandCursor: true }).on('pointerdown', () => {
        if (this.settingsOpen) return;
        if (this.nearKiosk()) this.openModal('kiosk'); else this.showToast('Подойдите к ларьку');
      });
    this.add.text(KIOSK.x, KIOSK.y, 'ЛАРЁК', { fontSize: '14px', color: '#fff' }).setOrigin(0.5).setDepth(4);

    // парк: вывеска, киоск с энергетиком и мусорные баки
    this.add.text(PARK_RECT.x + PARK_RECT.w / 2, PARK_RECT.y + 32, 'ГОРОДСКОЙ ПАРК', { fontSize: '26px', color: '#fff', stroke: '#1b5e20', strokeThickness: 5 }).setOrigin(0.5).setDepth(4);
    this.add.image(PARK_KIOSK.x, PARK_KIOSK.y, 'parkKiosk').setDepth(3.5)
      .setInteractive({ useHandCursor: true }).on('pointerdown', () => {
        if (this.settingsOpen) return;
        if (this.nearParkKiosk()) this.openModal('parkKiosk'); else this.showToast('Подойдите к киоску в парке');
      });
    this.add.text(PARK_KIOSK.x, PARK_KIOSK.y, 'КИОСК\nЭНЕРГИЯ', { fontSize: '11px', fontStyle: 'bold', align: 'center', color: '#ffe082', stroke: '#000', strokeThickness: 2 }).setOrigin(0.5).setDepth(4);
    PARK_BINS.forEach((b, i) => {
      this.add.image(b.x, b.y, 'bin').setDepth(3.5)
        .setInteractive({ useHandCursor: true }).on('pointerdown', () => {
          if (this.settingsOpen) return;
          if (Phaser.Math.Distance.Between(this.hero.x, this.hero.y, b.x, b.y) < 65) this.rummageBin(i);
          else this.showToast('Подойдите ближе к мусорному баку');
        });
      
    });

    // интерактивные ворота гаражей
    this.add.text((GARAGE_COL[0] + GARAGE_COL[1]) / 2, ROWS[1][0] - 24, 'ГАРАЖИ', { fontSize: '20px', color: '#fdd835', stroke: '#000', strokeThickness: 4 }).setOrigin(0.5).setDepth(4);
    const garages: Phaser.GameObjects.Image[] = [];
    const locks: Phaser.GameObjects.Text[] = [];
    GARAGES.forEach((gr, i) => {
      garages.push(this.add.image(gr.x, gr.y - 4, 'garageClosed').setDepth(3.5));
      garages[i].setInteractive({ useHandCursor: true }).on('pointerdown', () => {
          if (this.settingsOpen) return;
          if (this.hero.y > gr.y && Phaser.Math.Distance.Between(this.hero.x, this.hero.y, gr.x, gr.y + 28) < 75) this.tryGarage(i);
          else this.showToast('Подойдите ближе к воротам гаража');
        });
      const lk = this.lockOf(i);
      locks.push(this.add.text(gr.x, gr.y - 6, `#${i + 1} · ${lk.name}`, { fontSize: '12px', fontStyle: 'bold', color: lk.color, stroke: '#000', strokeThickness: 3 }).setOrigin(0.5).setDepth(4));
    });

    const art = (x: number, y: number, key: string) => this.add.image(x, y, key).setDepth(3.5);
    art(DEPOT.x, DEPOT.y, 'depot').setDepth(2.5);
    art(HOUSE_DOOR.x, HOUSE_DOOR.y - 10, 'door');
    this.time.addEvent({ delay: 250, loop: true, callback: () => garages.forEach((img, i) => {
      const key = state.garageCooldowns[i] > 0 ? 'garageOpen' : 'garageClosed';
      if (img.texture.key !== key) img.setTexture(key);
      locks[i].setVisible(key === 'garageClosed');
    }) });

    // день и ночь (глубокий ночной тон + мягкая виньетка по краям экрана)
    this.night = this.add.rectangle(0, 0, this.scale.width, this.scale.height, 0x07112b)
      .setOrigin(0, 0).setScrollFactor(0).setDepth(70).setAlpha(0);
    if (!this.textures.exists('night-vig')) {
      const vt = this.textures.createCanvas('night-vig', 256, 256)!;
      const vctx = vt.getContext();
      const vg = vctx.createRadialGradient(128, 128, 42, 128, 128, 146);
      vg.addColorStop(0, 'rgba(5,10,28,0)');
      vg.addColorStop(0.65, 'rgba(5,10,28,0.22)');
      vg.addColorStop(1, 'rgba(4,8,22,0.88)');
      vctx.fillStyle = vg;
      vctx.fillRect(0, 0, 256, 256);
      vt.refresh();
    }
    this.nightVignette = this.add.image(0, 0, 'night-vig')
      .setOrigin(0, 0).setDisplaySize(this.scale.width, this.scale.height)
      .setScrollFactor(0).setDepth(70.2).setVisible(false);
    this.time.addEvent({ delay: 250, loop: true, callback: () => this.updateNight() });
    this.time.addEvent({ delay: 60000, loop: true, callback: () => this.addOrder() });

    // панель строительства (1/4 экрана) и предпросмотр станка
    if (!this.buildEl) {
      this.buildEl = document.createElement('div');
      this.buildEl.className = 'build-panel';
      document.body.appendChild(this.buildEl);
    }
    this.benchPreview = this.add.graphics().setDepth(15).setVisible(false);

    if (!this.hammerEl) {
      this.hammerEl = document.createElement('button');
      this.hammerEl.className = 'hammer-btn';
      document.body.appendChild(this.hammerEl);
    }
    this.hammerEl.onclick = () => {
      if (this.settingsOpen || this.pauseOpen || this.menuOpen) return;
      if (this.placing) { this.cancelPlacing(); return; }
      if (this.buildMenuOpen) this.closeBuildMenu();
      else this.openBuildMenu();
    };
    this.updateHammerBtn();

    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if ((this.place === 'flat' || this.place === 'cottage') && this.placing) this.updateBenchPreview(p.worldX, p.worldY);
    });

    this.input.on('pointerdown', (p: Phaser.Input.Pointer, over: unknown[]) => {
      if ((this.place !== 'flat' && this.place !== 'cottage') || this.buildMenuOpen || this.settingsOpen) return;
      if (this.placing && p.rightButtonDown()) {
        this.cancelPlacing();
        return;
      }
      if (over.length) return;
      if (this.place === 'cottage') { this.placeInCottage(p.worldX, p.worldY); return; }
      const k = this.flatG.scaleX, x = (p.worldX - FLAT.x) / k, y = (p.worldY - FLAT.y) / k;
      const W = FLAT.w / k, H = FLAT.h / k;
      if (!this.placing) return;
      this.updateBenchPreview(p.worldX, p.worldY);
      if (this.canPlaceBench(x, y, W, H, this.placing)) {
        const pk = this.placing;
        if (pk === 'bench') {
          if (state.money < BENCH_PRICE) { this.showToast('Недостаточно денег'); return; }
          state.money -= BENCH_PRICE;
          state.benches.push({ x: x / W, y: y / H, supplies: 0, job: null });
        } else if (isFurnKind(pk)) {
          const fd = FURN[pk], E = this.flatLivingE();
          if (state.money < fd.price) { this.showToast('Недостаточно денег'); return; }
          state.money -= fd.price;
          state.furniture.push({ kind: pk, home: 'flat', x: (x + E) / (W + E), y: y / H });
          audio.buy();
        } else {
          if (state.money < SHELF_PRICE) { this.showToast('Недостаточно денег'); return; }
          state.money -= SHELF_PRICE;
          state.shelves.push({ x: x / W, y: y / H, stock: emptyStorage() });
        }
        this.cancelPlacing();
        this.save();
        this.frameFlat();
      } else {
        this.showToast('Здесь занято');
      }
    });
    // Завод холодильников: вывеска и ворота по уровню
    this.add.text(FACTORY_RECT.x + FACTORY_RECT.w / 2, FACTORY_RECT.y + 34, 'ЗАВОД ХОЛОДИЛЬНИКОВ', {
      fontSize: '22px', color: '#eceff1', stroke: '#263238', strokeThickness: 5,
    }).setOrigin(0.5).setDepth(4);
    this.factoryBarrier = this.add.rectangle(FACTORY_GATE.centerX, FACTORY_GATE.centerY, FACTORY_GATE.width, 10, 0xc62828)
      .setStrokeStyle(2, 0xfdd835).setDepth(5);
    this.factoryGateText = this.add.text(FACTORY_GATE.centerX, FACTORY_GATE.y - 16, `Нужен ур. ${FACTORY_LEVEL}`, {
      fontSize: '13px', color: '#fdd835', stroke: '#000', strokeThickness: 3,
    }).setOrigin(0.5).setDepth(6);
    this.updateFactoryGate();

    // Скупщик у ларька (виден во время события 'buyer')
    const buyerBg = this.add.circle(0, 0, 14, 0x2e7d32).setStrokeStyle(2, 0xfdd835);
    const buyerLbl = this.add.text(0, -22, 'СКУПЩИК +30%', {
      fontSize: '12px', color: '#69f0ae', stroke: '#000', strokeThickness: 3,
    }).setOrigin(0.5);
    this.buyerObj = this.add.container(BUYER_POS.x, BUYER_POS.y, [buyerBg, buyerLbl]).setDepth(6).setVisible(false);

    this.buildFeel();
    if (!this.skipStartMenu) this.showMenu();
    else this.maybeOpenDaily();
  }

  renderTree() {
    const sp = skillPoints();
    const win = this.panel('Дерево навыков');
    win.style.width = 'min(760px, 95vw)';
    const sub = win.appendChild(document.createElement('div'));
    sub.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:10px;font-size:13px;color:#cfd8dc;margin-top:2px';
    sub.innerHTML = `${uiIcon('star', 16)}<span>Уровень <b>${state.level}</b></span><span>·</span><span>Свободных очков: <b style="color:${sp > 0 ? '#ffd54f' : '#90a4ae'}">${sp}</b></span>`;

    const grid = win.appendChild(document.createElement('div'));
    grid.className = 'sk-grid';

    BRANCHES.forEach(branch => {
      const curLvl = state[branch.key];
      const maxLvl = branch.nodes.length - 1;
      const canNext = curLvl < maxLvl && sp >= COSTS[curLvl + 1];
      const card = grid.appendChild(document.createElement('div'));
      card.className = `sk-card${curLvl >= maxLvl ? ' maxed' : canNext ? ' can-up' : ''}`;

      const head = card.appendChild(document.createElement('div'));
      head.className = 'sk-head';
      const ttl = head.appendChild(document.createElement('div'));
      ttl.className = 'sk-title';
      ttl.innerHTML = `${uiIcon(branch.icon, 18)}<span>${branch.title}</span>`;
      const dots = head.appendChild(document.createElement('div'));
      dots.className = 'sk-dots';
      for (let d = 1; d <= maxLvl; d++) {
        const dot = dots.appendChild(document.createElement('span'));
        dot.className = `sk-dot${d <= curLvl ? ' on' : ''}`;
      }

      const nodesWrap = card.appendChild(document.createElement('div'));
      nodesWrap.className = 'sk-nodes';
      branch.nodes.forEach((name, i) => {
        if (i === 0) return;
        const b = nodesWrap.appendChild(document.createElement('button'));
        const owned = i <= curLvl;
        const can = i === curLvl + 1 && sp >= COSTS[i];
        b.className = `sk-node ${owned ? 'owned' : can ? 'can' : 'locked'}`;
        b.innerHTML = `<span>${name}</span><span>${owned ? 'OK' : `${COSTS[i]} очк.`}</span>`;
        b.disabled = !can;
        b.onclick = () => {
          state[branch.key] = i;
          if (this.place === 'city') for (let n = 0; n < 300 && this.piles.length < PILES[state.attention]; n++) this.spawnPile();
          this.save(); audio.buy(); haptics.notify('success'); this.renderTree();
        };
      });
    });

    this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
  }

  // ---------- Увольнение ----------
  fireArm = -1;
  fireTimer?: Phaser.Time.TimerEvent;
  disarmFire() {
    this.fireTimer?.remove();
    this.fireArm = -1;
  }
  fire(i: number) {
    if (this.fireArm !== i) {
      this.disarmFire();
      this.fireArm = i;
      this.fireTimer = this.time.delayedCall(3000, () => {
        this.fireArm = -1;
        if (this.modal === 'monitor' && !this.orderTab && this.treeEl.style.display === 'flex') this.renderMonitor();
      });
    } else {
      this.disarmFire();
      const [gone] = state.crew.splice(i, 1);
      state.workers--;
      if (gone?.detector) state.workerDetectors--; // детектор уходит вместе с человеком
      this.save();
    }
    this.renderMonitor();
  }

  // ---------- Второе производство: Лес и производство луков ----------
  forestSolids: Phaser.Geom.Rectangle[] = [];
  forestTrees: { x: number; y: number; hp: number; respawnMs: number; img: Phaser.GameObjects.Image; solid: Phaser.Geom.Rectangle }[] = [];
  bowBenchObjs: { img: Phaser.GameObjects.Image; lbl: Phaser.GameObjects.Text }[] = [];
  cityBusLabel?: Phaser.GameObjects.Text;
  forestSparkAcc = 0;

  pickRandomForestSpot(avoidHero = false): { x: number; y: number } {
    const pad = 115;
    for (let tries = 0; tries < 90; tries++) {
      const rx = pad + Math.random() * (FOREST.w - pad * 2);
      const ry = pad + Math.random() * (FOREST.h - pad * 2);
      // Не спавним на базе (автобус, лавка, площадка станков)
      if (rx < 650 && ry > 1360 && ry < 1940) continue;
      // Не сажаем деревья на участке лесного дома и перед крыльцом
      if (Math.abs(FOREST.x + rx - COTTAGE_POS.x) < 170 && FOREST.y + ry > COTTAGE_POS.y - 130 && FOREST.y + ry < COTTAGE_POS.y + 150) continue;
      // Не загромождаем главные лесные тропинки
      if (Math.abs(ry - 1800) < 58 && rx < FOREST.w - 180) continue;
      if (Math.abs(rx - 422) < 56 && ry > 240 && ry < FOREST.h - 240) continue;
      if (Math.abs(rx - 2436) < 52 && ry > 340 && ry < FOREST.h - 340) continue;
      const wx = FOREST.x + Math.round(rx), wy = FOREST.y + Math.round(ry);
      if (avoidHero && this.hero && Phaser.Math.Distance.Between(wx, wy, this.hero.x, this.hero.y) < 220) continue;
      let tooClose = false;
      for (let i = 0; i < this.forestTrees.length; i++) {
        const o = this.forestTrees[i];
        const dx = wx - o.x, dy = wy - o.y;
        if (dx * dx + dy * dy < 135 * 135) { tooClose = true; break; }
      }
      if (!tooClose) return { x: wx, y: wy };
    }
    return { x: FOREST.x + 800 + Math.round(Math.random() * (FOREST.w - 960)), y: FOREST.y + pad + Math.round(Math.random() * (FOREST.h - pad * 2)) };
  }

  buildForest() {
    // Автобус на западном краю города (BUS_CITY_POS)
    this.add.image(BUS_CITY_POS.x, BUS_CITY_POS.y, 'bus').setDepth(3.5)
      .setInteractive({ useHandCursor: true }).on('pointerdown', () => {
        if (this.settingsOpen || this.pauseOpen || this.invOpen) return;
        if (!this.nearCityBus()) { this.showToast('Подойдите ближе к автобусу'); return; }
        if (state.bowUnlocked) this.enterForest();
        else this.openModal('busUnlock');
      });
    this.cityBusLabel = this.add.text(BUS_CITY_POS.x, BUS_CITY_POS.y - 38, '', {
      fontSize: '12px', fontStyle: 'bold', color: '#fdd835', stroke: '#121820', strokeThickness: 3, align: 'center',
    }).setOrigin(0.5).setDepth(4);
    this.updateCityBusLabel();

    // Большая 2x2 тайловая карта Леса (4800x3600, каждый тайл 2400x1800, пиксель-арт NEAREST)
    const tw = Math.ceil(FOREST.w / 2), th = Math.ceil(FOREST.h / 2);
    const drawForestCanvas = (ctx: CanvasRenderingContext2D) => {
      const rng = new Phaser.Math.RandomDataGenerator(['forest-big-1']);
      // Базовая лесная трава
      ctx.fillStyle = '#2d5432';
      ctx.fillRect(0, 0, FOREST.w, FOREST.h);
      // Разнообразные лесные полянки и моховые пятна
      for (let i = 0; i < 48; i++) {
        const cx = 140 + rng.frac() * (FOREST.w - 280);
        const cy = 140 + rng.frac() * (FOREST.h - 280);
        const rx = 80 + rng.frac() * 190;
        const ry = 60 + rng.frac() * 140;
        ctx.fillStyle = i % 3 === 0 ? '#346139' : i % 3 === 1 ? '#26492b' : '#3b6a3e';
        ctx.fillRect(Math.round((cx - rx) / 4) * 4, Math.round((cy - ry) / 4) * 4, Math.round((rx * 2) / 4) * 4, Math.round((ry * 2) / 4) * 4);
      }
      // Текстура лесной травы и полевых цветов
      for (let i = 0; i < 2400; i++) {
        const gx = Math.round((16 + rng.frac() * (FOREST.w - 32)) / 2) * 2;
        const gy = Math.round((16 + rng.frac() * (FOREST.h - 32)) / 2) * 2;
        ctx.fillStyle = i % 19 === 0 ? '#ffd54f' : i % 3 === 0 ? '#3b6e3f' : i % 3 === 1 ? '#244528' : '#4a824a';
        ctx.fillRect(gx, gy, 4, 2);
        if (i % 19 !== 0) ctx.fillRect(gx + 2, gy - 2, 2, 2);
      }
      // Сеть грунтовых тропинок от базы вглубь огромного леса
      ctx.fillStyle = '#73583c';
      ctx.fillRect(40, 1766, FOREST.w - 220, 68);
      ctx.fillRect(380, 260, 84, FOREST.h - 520);
      ctx.fillRect(2400, 360, 72, FOREST.h - 720);
      ctx.fillStyle = '#856748';
      ctx.fillRect(48, 1774, FOREST.w - 236, 52);
      ctx.fillRect(388, 268, 68, FOREST.h - 536);
      ctx.fillRect(2408, 368, 56, FOREST.h - 736);
      // Деревянный настил площадки мастерской луков
      ctx.fillStyle = '#4e3927';
      ctx.fillRect(250, 1626, 344, 220);
      ctx.fillStyle = '#6b4f36';
      ctx.fillRect(254, 1630, 336, 212);
      ctx.fillStyle = 'rgba(24,32,44,0.22)';
      for (let sy = 1642; sy < 1840; sy += 14) ctx.fillRect(254, sy, 336, 2);
      // Пышные декоративные ели по периметру
      for (let x = 36; x < FOREST.w - 20; x += 68) {
        this.drawPixelTree(ctx, x, 36, 1.15, false);
        this.drawPixelTree(ctx, x, FOREST.h - 28, 1.15, false);
      }
      for (let y = 100; y < FOREST.h - 70; y += 68) {
        if (Math.abs(y - 1800) > 80) this.drawPixelTree(ctx, 32, y, 1.15, false);
        this.drawPixelTree(ctx, FOREST.w - 32, y, 1.15, false);
      }
    };
    for (let ty = 0; ty < 2; ty++) for (let tx = 0; tx < 2; tx++) {
      const fKey = `forest-map-${tx}-${ty}`;
      if (!this.textures.exists(fKey)) {
        const tex = this.textures.createCanvas(fKey, tw, th)!;
        const ctx = tex.getContext();
        ctx.imageSmoothingEnabled = false;
        ctx.save();
        ctx.translate(-tx * tw, -ty * th);
        drawForestCanvas(ctx);
        ctx.restore();
        tex.refresh();
        this.textures.get(fKey).setFilter(Phaser.Textures.FilterMode.NEAREST);
      }
      this.add.image(FOREST.x + tx * tw, FOREST.y + ty * th, fKey).setOrigin(0, 0).setDepth(0);
    }

    // Автобус в лесу (возврат в город)
    this.add.image(BUS_FOREST_POS.x, BUS_FOREST_POS.y, 'bus').setDepth(3.5)
      .setInteractive({ useHandCursor: true }).on('pointerdown', () => {
        if (this.place !== 'forest' || this.settingsOpen || this.pauseOpen || this.invOpen) return;
        if (!this.nearForestBus()) { this.showToast('Подойдите ближе к автобусу'); return; }
        this.leaveForest();
      });
    this.add.text(BUS_FOREST_POS.x, BUS_FOREST_POS.y - 38, 'АВТОБУС · В ГОРОД', {
      fontSize: '12px', fontStyle: 'bold', color: '#fdd835', stroke: '#121820', strokeThickness: 3,
    }).setOrigin(0.5).setDepth(4);
    this.forestSolids.push(new Phaser.Geom.Rectangle(BUS_FOREST_POS.x - 56, BUS_FOREST_POS.y - 22, 112, 44));

    // Лесная лавка (продажа луков, топоры, станки)
    this.add.image(FOREST_SHOP_POS.x, FOREST_SHOP_POS.y, 'forestShop').setDepth(3.5)
      .setInteractive({ useHandCursor: true }).on('pointerdown', () => {
        if (this.place !== 'forest' || this.settingsOpen || this.pauseOpen || this.invOpen) return;
        if (!this.nearForestShop()) { this.showToast('Подойдите ближе к Лесной лавке'); return; }
        this.openModal('forestShop');
      });
    this.add.text(FOREST_SHOP_POS.x, FOREST_SHOP_POS.y - 44, 'ЛАВКА ЛУКОВ\nТопоры · Сбыт', {
      fontSize: '11px', fontStyle: 'bold', color: '#e8f5e9', stroke: '#121820', strokeThickness: 3, align: 'center',
    }).setOrigin(0.5).setDepth(4);
    this.forestSolids.push(new Phaser.Geom.Rectangle(FOREST_SHOP_POS.x - 54, FOREST_SHOP_POS.y - 28, 108, 56));

    // Площадка до 6 станков для производства луков
    this.bowBenchObjs = [];
    for (let i = 0; i < BOW_BENCH_PRICES.length; i++) {
      const col = i % 3, row = Math.floor(i / 3);
      const bx = FOREST.x + 312 + col * 110;
      const by = FOREST.y + 1692 + row * 94;
      const img = this.add.image(bx, by, 'bowBench').setDepth(3.5).setInteractive({ useHandCursor: true });
      img.on('pointerdown', () => {
        if (this.place !== 'forest' || this.settingsOpen || this.pauseOpen || this.invOpen) return;
        if (i >= state.bowBenches.length) return;
        if (Phaser.Math.Distance.Between(this.hero.x, this.hero.y, bx, by) > 90) {
          this.showToast('Подойдите ближе к станку луков');
          return;
        }
        this.interactBowBench(i);
      });
      const lbl = this.add.text(bx, by - 26, '', {
        fontSize: '11px', fontStyle: 'bold', color: '#fff', stroke: '#121820', strokeThickness: 3,
      }).setOrigin(0.5).setDepth(4);
      this.bowBenchObjs.push({ img, lbl });
    }
    this.refreshBowBenches();

    // Случайный спавн 160 интерактивных деревьев по всему большому лесу
    this.forestTrees = [];
    for (let idx = 0; idx < FOREST_TREE_COUNT; idx++) {
      const pos = this.pickRandomForestSpot(false);
      const img = this.add.image(pos.x, pos.y, 'forestTree').setDepth(4.5).setInteractive({ useHandCursor: true });
      img.on('pointerdown', () => {
        if (this.place !== 'forest' || this.settingsOpen || this.pauseOpen || this.invOpen) return;
        const tr = this.forestTrees[idx];
        if (!tr || tr.respawnMs > 0) return;
        if (Phaser.Math.Distance.Between(this.hero.x, this.hero.y, tr.x, tr.y) > 96) {
          this.showToast('Подойдите ближе к дереву');
          return;
        }
        this.chopTree(idx);
      });
      const solid = new Phaser.Geom.Rectangle(pos.x - 14, pos.y + 4, 28, 22);
      this.forestTrees.push({ x: pos.x, y: pos.y, hp: TREE_MAX_HP, respawnMs: 0, img, solid });
      this.forestSolids.push(solid);
    }
  }

  updateCityBusLabel() {
    if (!this.cityBusLabel) return;
    this.cityBusLabel.setText(state.bowUnlocked ? 'АВТОБУС В ЛЕС' : `ЛЕС\n${fmtUsd(BOW_UNLOCK_PRICE)}`);
  }

  refreshBowBenches() {
    this.bowBenchObjs.forEach((o, i) => {
      const owned = i < state.bowBenches.length;
      o.img.setVisible(owned);
      o.lbl.setVisible(owned);
      if (!owned) return;
      const b = state.bowBenches[i];
      if (b.ready) o.lbl.setText('ЛУК ГОТОВ!').setColor('#69f0ae');
      else if (b.remainingMs > 0) {
        const s = Math.ceil(b.remainingMs / 1000);
        o.lbl.setText(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`).setColor('#ffe082');
      } else {
        o.lbl.setText('Свободен').setColor('#cfd8dc');
      }
    });
  }

  enterForest() {
    if (!state.bowUnlocked) { this.openModal('busUnlock'); return; }
    this.closeInventory();
    this.closeBuildMenu();
    this.place = 'forest';
    this.clearVfx();
    audio.busHorn();
    haptics.impact('medium');
    this.cameras.main.setBounds(FOREST.x, FOREST.y, FOREST.w, FOREST.h).startFollow(this.hero, true, 0.1, 0.1);
    this.cameras.main.fadeIn(180, 12, 16, 20);
    this.hero.setPosition(BUS_FOREST_POS.x + 86, BUS_FOREST_POS.y + 10).setScale(1);
    this.applySnow();
    this.refreshBowBenches();
    this.layoutUI();
    this.showToast('Вы приехали в Лес!\nРубите деревья и делайте луки на станках.');
  }

  leaveForest() {
    this.closeInventory();
    this.place = 'city';
    this.clearVfx();
    audio.busHorn();
    haptics.impact('medium');
    this.cameras.main.setBounds(0, 0, this.W, this.H).startFollow(this.hero, true, 0.1, 0.1);
    this.cameras.main.fadeIn(180, 12, 16, 20);
    this.treeHpBg?.setVisible(false);
    this.treeHpFill?.setVisible(false);
    this.hero.setPosition(BUS_CITY_POS.x + 86, BUS_CITY_POS.y).setScale(1);
    this.applySnow();
    this.layoutUI();
  }

  nearCityBus() {
    return this.place === 'city' && this.driving < 0 && Phaser.Math.Distance.Between(this.hero.x, this.hero.y, BUS_CITY_POS.x, BUS_CITY_POS.y) < 105;
  }
  nearForestBus() {
    return this.place === 'forest' && Phaser.Math.Distance.Between(this.hero.x, this.hero.y, BUS_FOREST_POS.x, BUS_FOREST_POS.y) < 105;
  }
  nearForestShop() {
    return this.place === 'forest' && Phaser.Math.Distance.Between(this.hero.x, this.hero.y, FOREST_SHOP_POS.x, FOREST_SHOP_POS.y) < 96;
  }
  nearBowBench(): number {
    if (this.place !== 'forest') return -1;
    let best = -1, bestD = 76;
    for (let i = 0; i < state.bowBenches.length; i++) {
      const o = this.bowBenchObjs[i];
      if (!o) continue;
      const d = Phaser.Math.Distance.Between(this.hero.x, this.hero.y, o.img.x, o.img.y);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }
  nearForestTree(): number {
    if (this.place !== 'forest') return -1;
    let best = -1, bestD = 86;
    for (let i = 0; i < this.forestTrees.length; i++) {
      const t = this.forestTrees[i];
      if (t.respawnMs > 0) continue;
      const d = Phaser.Math.Distance.Between(this.hero.x, this.hero.y, t.x, t.y);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  chopTree(idx: number) {
    const t = this.forestTrees[idx];
    if (!t || t.respawnMs > 0) return;
    const axe = AXES[state.axeLevel];
    t.hp = Math.max(0, t.hp - axe.dmg);
    const felled = t.hp <= 0;
    audio.chop(felled);
    haptics.impact(felled ? 'heavy' : 'medium');
    this.bounceHero(0.14);
    this.spawnBurst(t.x, t.y - 6, felled ? 0x66bb6a : 0xb88456, felled ? 14 : 6, 82);
    if (felled) {
      this.tweens.killTweensOf(t.img);
      this.treeHpBg?.setVisible(false);
      this.treeHpFill?.setVisible(false);
      t.respawnMs = TREE_RESPAWN_MS;
      t.img.setTexture('forestStump').setPosition(t.x, t.y + 18);
      state.wood += axe.wood;
      state.stats.treesChopped++;
      state.stats.woodCollected += axe.wood;
      this.floatText(t.x, t.y - 20, `+${axe.wood} Древесина`, '#d7a97b', true);
      this.popHud('.hud-wood');
      this.softShake(110, 0.0025);
      this.save();
      this.updateHtmlHud();
    } else {
      if (!this.treeHpBg) {
        this.treeHpBg = this.add.rectangle(0, 0, 36, 6, 0x141a20, 0.92).setStrokeStyle(1, 0x455a64).setDepth(8).setVisible(false);
        this.treeHpFill = this.add.rectangle(0, 0, 32, 4, 0x69f0ae, 1).setOrigin(0, 0.5).setDepth(8.1).setVisible(false);
      }
      const ratio = Math.max(0, t.hp / TREE_MAX_HP);
      const col = ratio > 0.55 ? 0x69f0ae : ratio > 0.25 ? 0xffca28 : 0xff7043;
      this.treeHpBg.setPosition(t.x, t.y - 36).setVisible(true);
      this.treeHpFill!.setPosition(t.x - 16, t.y - 36).setDisplaySize(Math.max(2, Math.round(32 * ratio)), 4).setFillStyle(col, 1).setVisible(true);
      this.treeHpTimer?.remove();
      this.treeHpTimer = this.time.delayedCall(2200, () => {
        this.treeHpBg?.setVisible(false);
        this.treeHpFill?.setVisible(false);
      });
      if (state.vfx) {
        this.tweens.killTweensOf(t.img);
        t.img.setX(t.x + (Math.random() < 0.5 ? -3 : 3));
        this.tweens.add({ targets: t.img, x: t.x, duration: 90, ease: 'Back.easeOut' });
      }
      this.floatText(t.x, t.y - 22, `-${axe.dmg}`, '#ffe082');
    }
  }

  interactBowBench(idx: number) {
    const b = state.bowBenches[idx];
    const obj = this.bowBenchObjs[idx];
    if (!b || !obj) return;
    if (b.ready) {
      b.ready = false;
      state.bows++;
      state.stats.bowsCrafted++;
      audio.benchDone();
      haptics.notify('success');
      this.spawnBurst(obj.img.x, obj.img.y - 10, 0xffd54f, 12, 80);
      this.floatText(obj.img.x, obj.img.y - 26, '+1 Лук', '#ffd54f', true);
      this.popHud('.hud-bows');
      this.refreshBowBenches();
      this.save();
      this.updateHtmlHud();
      return;
    }
    if (b.remainingMs > 0) {
      this.showToast(`Лук изготавливается: осталось ${Math.ceil(b.remainingMs / 1000)} сек.`);
      return;
    }
    if (state.wood < WOOD_PER_BOW) {
      audio.error();
      haptics.notify('error');
      this.showToast(`Нужно ${WOOD_PER_BOW} древесины для создания лука! Рубите деревья рядом.`);
      return;
    }
    state.wood -= WOOD_PER_BOW;
    b.remainingMs = BOW_CRAFT_MS;
    audio.benchStart();
    haptics.impact('medium');
    this.spawnBurst(obj.img.x, obj.img.y - 8, 0xd7a97b, 7, 55);
    this.floatText(obj.img.x, obj.img.y - 26, 'Лук запущен (1 мин)', '#80deea');
    this.refreshBowBenches();
    this.save();
    this.updateHtmlHud();
  }

  updateForest(dt: number) {
    for (let i = 0; i < this.forestTrees.length; i++) {
      const t = this.forestTrees[i];
      if (t.respawnMs > 0) {
        t.respawnMs = Math.max(0, t.respawnMs - dt);
        if (t.respawnMs === 0) {
          const np = this.pickRandomForestSpot(true);
          t.x = np.x;
          t.y = np.y;
          t.solid.setPosition(np.x - 14, np.y + 4);
          t.hp = TREE_MAX_HP;
          t.img.setTexture('forestTree').setPosition(t.x, t.y);
          this.spawnBurst(t.x, t.y, 0x66bb6a, 8, 55);
        }
      }
    }
    if (this.frame % 15 === 0) this.refreshBowBenches();
    if (state.vfx) {
      this.forestSparkAcc += dt;
      if (this.forestSparkAcc >= (state.ecoMode ? 650 : 380)) {
        this.forestSparkAcc = 0;
        for (let i = 0; i < state.bowBenches.length; i++) {
          const b = state.bowBenches[i];
          const o = this.bowBenchObjs[i];
          if (o && !b.ready && b.remainingMs > 0) {
            this.spawnBurst(o.img.x + (Math.random() - 0.5) * 20, o.img.y - 6, 0xd7a97b, 2, 42, 160);
          }
        }
      }
    }
  }

  renderBusUnlock() {
    const win = this.panel('Второе производство — Луки');
    win.style.width = 'min(440px,92vw)';
    const p = win.appendChild(document.createElement('p'));
    p.style.cssText = 'margin:6px 0 12px;color:#cfd8dc;line-height:1.45;font-size:14px';
    p.textContent = `Откройте лесное производство луков за ${fmtUsd(BOW_UNLOCK_PRICE)}!\n\nВы получите доступ к автобусу в Лес, 1 бесплатный станок для луков и Деревянный топор. В лесу своя экономика: рубка деревьев, прокачка топора до Карбонового и продажа луков за миллионы $.`;
    const bal = win.appendChild(document.createElement('div'));
    bal.style.cssText = 'font-weight:700;color:#69f0ae;margin-bottom:12px';
    bal.textContent = `Ваш баланс: ${fmtUsd(state.money)}`;
    const row = win.appendChild(document.createElement('div'));
    row.style.cssText = 'display:flex;gap:8px;justify-content:center;flex-wrap:wrap';
    const buyBtn = this.btn(row, `Купить за ${fmtUsd(BOW_UNLOCK_PRICE)}`, () => {
      if (state.money < BOW_UNLOCK_PRICE) return;
      state.money -= BOW_UNLOCK_PRICE;
      state.bowUnlocked = true;
      if (!state.bowBenches.length) state.bowBenches.push({ remainingMs: 0, ready: false });
      this.updateCityBusLabel();
      this.refreshBowBenches();
      this.save();
      audio.levelUp();
      haptics.notify('success');
      this.closeInventory();
      this.enterForest();
    }, '#2e7d32');
    buyBtn.disabled = state.money < BOW_UNLOCK_PRICE;
    this.btn(row, 'Закрыть', () => this.closeInventory(), '#c62828');
  }

  renderForestShop() {
    const win = this.panel('Лесная лавка луков');
    win.style.width = 'min(520px,94vw)';
    const axe = AXES[state.axeLevel];
    const nextAxe = AXES[state.axeLevel + 1];
    const nextBenchPrice = BOW_BENCH_PRICES[state.bowBenches.length];

    const summary = win.appendChild(document.createElement('div'));
    summary.className = 'ui-card';
    summary.style.cssText += ';flex-direction:column;align-items:stretch;gap:6px;font-size:13px';
    summary.innerHTML =
      `<div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:center">` +
      `<span style="display:inline-flex;align-items:center;gap:5px">${uiIcon('coins', 15)}<b style="color:#ffe082">${fmtUsd(state.money)}</b></span>` +
      `<span style="display:inline-flex;align-items:center;gap:5px">${invSlotIcon('wood', 15)}<b style="color:#d7a97b">${state.wood}</b></span>` +
      `<span style="display:inline-flex;align-items:center;gap:5px">${invSlotIcon('bows', 15)}<b style="color:#ffd54f">${state.bows}</b></span>` +
      `</div>` +
      `<div style="display:flex;align-items:center;justify-content:center;gap:6px;font-size:12px;color:#cfd8dc">${uiIcon('axe', 16, axe.color)}<b style="color:${axe.color}">${axe.name}</b><span>· урон ${axe.dmg}, +${axe.wood} древесины</span></div>`;

    // Визуальная линейка топоров (6 уровней)
    const strip = win.appendChild(document.createElement('div'));
    strip.className = 'axe-strip';
    AXES.forEach((a, i) => {
      const chip = strip.appendChild(document.createElement('div'));
      chip.className = `axe-chip${i <= state.axeLevel ? ' owned' : ''}${i === state.axeLevel ? ' cur' : ''}`;
      chip.innerHTML = `${uiIcon('axe', 20, a.color)}<span>${a.name.split(' ')[0]}</span><small style="color:${a.color}">+${a.wood}</small>`;
    });

    // 1. Продажа луков
    const sellWrap = win.appendChild(document.createElement('div'));
    sellWrap.className = `ui-card${state.bows > 0 ? ' green' : ''}`;
    const sellLeft = sellWrap.appendChild(document.createElement('div'));
    sellLeft.style.cssText = 'display:flex;align-items:center;gap:10px';
    sellLeft.innerHTML = `<span class="shop-row-ico">${invSlotIcon('bows', 20)}</span><div><b>Продажа луков</b><br><small style="color:#90a4ae">Цена 1 лука: ${fmtUsd(BOW_SELL_PRICE)}</small></div>`;
    const totalSell = state.bows * BOW_SELL_PRICE;
    const sellBtn = this.btn(sellWrap, state.bows > 0 ? `Продать ${state.bows} (${fmtUsd(totalSell)})` : 'Нет луков', () => {
      if (state.bows < 1) return;
      const soldCnt = state.bows;
      const earned = soldCnt * BOW_SELL_PRICE;
      state.money += earned;
      state.stats.sold += earned;
      state.stats.bowsSold += soldCnt;
      state.bows = 0;
      audio.sell(true);
      haptics.notify('success');
      this.save();
      this.updateHtmlHud();
      this.popHud('.hud-pill.money');
      this.showToast(`Продано луков на ${fmtUsd(earned)}!`);
      this.renderForestShop();
    }, '#2e7d32');
    sellBtn.style.margin = '0';
    sellBtn.disabled = state.bows < 1;

    // 2. Прокачка топора
    const axeWrap = win.appendChild(document.createElement('div'));
    axeWrap.className = `ui-card${nextAxe && state.money >= nextAxe.price ? ' green' : ''}`;
    const axeLeft = axeWrap.appendChild(document.createElement('div'));
    axeLeft.style.cssText = 'display:flex;align-items:center;gap:10px';
    if (nextAxe) {
      axeLeft.innerHTML = `<span class="shop-row-ico">${uiIcon('axe', 20, nextAxe.color)}</span><div><b style="color:${nextAxe.color}">${nextAxe.name}</b><br><small style="color:#90a4ae">Урон ${nextAxe.dmg} · +${nextAxe.wood} древесины с дерева</small></div>`;
      const axeBtn = this.btn(axeWrap, fmtUsd(nextAxe.price), () => {
        if (state.money < nextAxe.price) return;
        state.money -= nextAxe.price;
        state.axeLevel++;
        audio.levelUp();
        haptics.notify('success');
        this.save();
        this.updateHtmlHud();
        this.showToast(`Куплен ${nextAxe.name}!`);
        this.renderForestShop();
      }, '#1565c0');
      axeBtn.style.margin = '0';
      axeBtn.disabled = state.money < nextAxe.price;
    } else {
      axeLeft.innerHTML = `<span class="shop-row-ico">${uiIcon('axe', 20, axe.color)}</span><div><b style="color:#69f0ae">Карбоновый топор (Макс.)</b><br><small style="color:#90a4ae">Максимальный уровень топора достигнут</small></div>`;
    }

    // 3. Покупка станков для луков
    const benchWrap = win.appendChild(document.createElement('div'));
    benchWrap.className = `ui-card${nextBenchPrice !== undefined && state.money >= nextBenchPrice ? ' green' : ''}`;
    const benchLeft = benchWrap.appendChild(document.createElement('div'));
    benchLeft.style.cssText = 'display:flex;align-items:center;gap:10px';
    if (nextBenchPrice !== undefined) {
      benchLeft.innerHTML = `<span class="shop-row-ico">${uiIcon('bench', 20)}</span><div><b>Новый станок луков (${state.bowBenches.length}/${BOW_BENCH_PRICES.length})</b><br><small style="color:#90a4ae">${WOOD_PER_BOW} древесины → 1 лук за 1 мин</small></div>`;
      const benchBtn = this.btn(benchWrap, fmtUsd(nextBenchPrice), () => {
        if (state.money < nextBenchPrice) return;
        state.money -= nextBenchPrice;
        state.bowBenches.push({ remainingMs: 0, ready: false });
        this.refreshBowBenches();
        audio.buy();
        haptics.notify('success');
        this.save();
        this.updateHtmlHud();
        this.showToast(`Куплен станок луков #${state.bowBenches.length}!`);
        this.renderForestShop();
      }, '#ef6c00');
      benchBtn.style.margin = '0';
      benchBtn.disabled = state.money < nextBenchPrice;
    } else {
      benchLeft.innerHTML = `<span class="shop-row-ico">${uiIcon('bench', 20)}</span><div><b style="color:#69f0ae">Станки луков (${state.bowBenches.length}/${BOW_BENCH_PRICES.length}, Макс.)</b><br><small style="color:#90a4ae">Все станки установлены на площадке</small></div>`;
    }

    this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
  }

  // ---------- Базовый мультиплеер (Trystero P2P с авто-фолбэком на Supabase Realtime) ----------
  initMultiplayer() {
    this.mpClient?.disconnect();
    this.remotePlayers.forEach(rp => { rp.sprite.destroy(); rp.label.destroy(); rp.dot.destroy(); });
    this.remotePlayers.clear();
    this.onlineCount = 1;
    const mySafeId = () => this.getPlayerIdentity().id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    this.mpClient = new MultiplayerClient((players: MpPlayer[]) => {
      if (!this.scene.isActive() || !this.hero) return;
      const mine = mySafeId();
      const seen = new Set<string>();
      for (let i = 0; i < players.length; i++) {
        const p = players[i];
        if (!p.id || p.id === mine) continue;
        seen.add(p.id);
        const existing = this.remotePlayers.get(p.id);
        if (existing) {
          if (existing.place !== p.place || Math.hypot(p.x - existing.sprite.x, p.y - existing.sprite.y) > 700) {
            existing.sprite.setPosition(p.x, p.y);
          }
          existing.tx = p.x;
          existing.ty = p.y;
          existing.place = p.place;
          existing.dir = p.dir;
          existing.updatedAt = p.updatedAt;
          if (existing.name !== p.name || existing.level !== p.level) {
            existing.name = p.name;
            existing.level = p.level;
            existing.label.setText(`${p.name} · Ур.${p.level}`);
          }
        } else {
          const sprite = this.add.sprite(p.x, p.y, 'hero-sheet', 0).setDepth(4.9).setAlpha(0.95);
          const label = this.add.text(p.x, p.y - 26, `${p.name} · Ур.${p.level}`, {
            fontSize: '11px', fontStyle: 'bold', color: '#80deea',
            stroke: '#10161c', strokeThickness: 3,
          }).setOrigin(0.5, 1).setDepth(5.2);
          const dot = this.add.circle(0, 0, 2.5, 0x64ffda).setStrokeStyle(1, 0x10161c).setScrollFactor(0).setDepth(109.8).setVisible(false);
          this.remotePlayers.set(p.id, {
            sprite, label, dot, tx: p.x, ty: p.y, place: p.place, dir: p.dir,
            updatedAt: p.updatedAt, name: p.name, level: p.level,
          });
        }
      }
      this.remotePlayers.forEach((rp, id) => {
        if (!seen.has(id)) {
          rp.sprite.destroy();
          rp.label.destroy();
          rp.dot.destroy();
          this.remotePlayers.delete(id);
        }
      });
    }, status => {
      if (this.settingsOpen) this.renderSettings();
      if (status === 'supabase-fallback' && !this.menuOpen) {
        this.showToast('P2P недоступен — мультиплеер переключён на Supabase');
      }
    });
    const id = this.getPlayerIdentity().id;
    if (id) this.mpClient.connect(id, state.mpMode);
  }

  syncPresence() {
    if (!this.mpClient) return;
    const now = Date.now();
    const ident = this.getPlayerIdentity();
    if (!ident.id) return;
    const place = this.place;
    const inPublic = !this.menuOpen && (place === 'city' || place === 'forest');
    if (!inPublic) {
      if (this.presenceLastPlace === 'city' || this.presenceLastPlace === 'forest') {
        this.presenceLastPlace = place;
        this.mpClient.leaveWorld();
      }
      return;
    }
    const moved = Math.hypot(this.hero.x - this.presenceLastX, this.hero.y - this.presenceLastY) > 1.5;
    const changedPlace = this.presenceLastPlace !== place;
    const elapsed = now - this.presenceLastSentAt;
    const needTrack = changedPlace || now - this.presenceLastTrackAt >= 8000;
    const sendMs = this.mpClient.sendIntervalMs();
    if (changedPlace || (moved && elapsed >= sendMs) || needTrack) {
      this.presenceLastSentAt = now;
      if (needTrack) this.presenceLastTrackAt = now;
      this.presenceLastX = this.hero.x;
      this.presenceLastY = this.hero.y;
      this.presenceLastPlace = place;
      this.mpClient.sendPos({
        id: ident.id,
        name: ident.name,
        x: this.hero.x,
        y: this.hero.y,
        place,
        dir: this.heroDir,
        level: state.level,
        updatedAt: now,
      }, needTrack);
    }
  }

  updateRemotePlayers(dt: number) {
    const now = Date.now();
    const lerp = 1 - Math.exp(-14 * dt / 1000);
    const { x: mx, y: my, sx, sy } = this.miniBounds;
    const showMini = (this.place === 'city' || this.place === 'forest') && !this.menuOpen && !this.settingsOpen && !this.pauseOpen;
    let activeOthers = 0;

    this.remotePlayers.forEach((rp, id) => {
      if (now - rp.updatedAt > 28000) {
        rp.sprite.destroy();
        rp.label.destroy();
        rp.dot.destroy();
        this.remotePlayers.delete(id);
        return;
      }
      activeOthers++;
      const samePlace = !this.menuOpen && rp.place === this.place;
      rp.sprite.setVisible(samePlace);
      rp.label.setVisible(samePlace);
      if (!samePlace) {
        rp.dot.setVisible(false);
        return;
      }
      const dx = rp.tx - rp.sprite.x;
      const dy = rp.ty - rp.sprite.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 1.5) {
        rp.sprite.x += dx * lerp;
        rp.sprite.y += dy * lerp;
        rp.dir = stepHeroAnim(rp.sprite, rp.dir, dx, dy);
      } else {
        rp.sprite.x = rp.tx;
        rp.sprite.y = rp.ty;
        stepHeroAnim(rp.sprite, rp.dir, 0, 0);
      }
      rp.label.setPosition(Math.round(rp.sprite.x), Math.round(rp.sprite.y - 24));
      if (showMini && sx > 0 && sy > 0) {
        const px = this.place === 'forest' ? rp.sprite.x - FOREST.x : rp.sprite.x;
        const py = this.place === 'forest' ? rp.sprite.y - FOREST.y : rp.sprite.y;
        rp.dot.setPosition(mx + px * sx, my + py * sy).setVisible(true);
      } else {
        rp.dot.setVisible(false);
      }
    });
    this.onlineCount = 1 + activeOthers;
  }

  // ---------- Геймфил ----------
  frame = 0;
  hint!: Phaser.GameObjects.Text;
  floats: Phaser.GameObjects.Text[] = [];
  floatNext = 0;
  steps: Phaser.GameObjects.Image[] = [];
  stepNext = 0;
  stepX = 0;
  stepY = 0;
  glow!: Phaser.GameObjects.Image;
  vfxPool: { img: Phaser.GameObjects.Image; vx: number; vy: number; life: number; maxLife: number; gravity: number }[] = [];
  vfxNext = 0;
  ringPool: Phaser.GameObjects.Image[] = [];
  ringNext = 0;
  benchSparkAcc = 0;
  heroStepX = 0;
  heroStepY = 0;
  pendingHudPops = new Set<string>();

  buildFeel() {
    renderPixelArt(this, artMatrix(3, 5, '-7,0,0,3,5'), SPRITE_PALETTE, 'step', 2);
    const style = { fontSize: '13px', color: '#fff', stroke: '#000', strokeThickness: 3 };
    this.hint = this.add.text(0, 0, '', { ...style, backgroundColor: '#263238', padding: { x: 6, y: 3 } }).setOrigin(0.5, 1).setDepth(75).setVisible(false);
    this.hint.setInteractive({ useHandCursor: true }).on('pointerdown', () => {
      if (this.settingsOpen || this.invOpen) return;
      this.hint.setVisible(false);
      this.hintAct?.();
    });
    for (let i = 0; i < 12; i++) this.floats.push(this.add.text(0, 0, '', style).setOrigin(0.5).setDepth(76).setVisible(false));
    for (let i = 0; i < 20; i++) this.steps.push(this.add.image(0, 0, 'step').setDepth(4).setVisible(false));
    // Мягкие текстуры света для ночного освещения (тёплые фонари, прожекторы, луч фонарика героя)
    if (!this.textures.exists('glow')) {
      const tex = this.textures.createCanvas('glow', 128, 128)!;
      const ctx = tex.getContext();
      const grad = ctx.createRadialGradient(64, 64, 3, 64, 64, 64);
      grad.addColorStop(0, 'rgba(255,250,230,0.88)');
      grad.addColorStop(0.32, 'rgba(255,215,140,0.52)');
      grad.addColorStop(0.7, 'rgba(255,180,95,0.16)');
      grad.addColorStop(1, 'rgba(255,180,95,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);
      tex.refresh();
    }
    if (!this.textures.exists('glow-beam')) {
      const bt = this.textures.createCanvas('glow-beam', 160, 110)!;
      const bctx = bt.getContext();
      bctx.save();
      bctx.beginPath();
      bctx.moveTo(8, 55);
      bctx.lineTo(156, 8);
      bctx.lineTo(156, 102);
      bctx.closePath();
      bctx.clip();
      const bg = bctx.createRadialGradient(10, 55, 4, 10, 55, 148);
      bg.addColorStop(0, 'rgba(255,246,196,0.82)');
      bg.addColorStop(0.45, 'rgba(255,228,150,0.34)');
      bg.addColorStop(1, 'rgba(255,220,130,0)');
      bctx.fillStyle = bg;
      bctx.fillRect(0, 0, 160, 110);
      bctx.restore();
      bt.refresh();
    }

    const lights: { x: number; y: number; k: number; tint?: number; a?: number }[] = [
      { x: KIOSK.x, y: KIOSK.y + 6, k: 1.5, tint: 0xffd27a, a: 0.9 },
      { x: PARK_KIOSK.x, y: PARK_KIOSK.y + 6, k: 1.5, tint: 0xd9ff80, a: 0.85 },
      { x: HOUSE_DOOR.x, y: HOUSE_DOOR.y - 6, k: 1.4, tint: 0xffd27a, a: 0.9 },
      // Приём металла: тёплый свет из открытых ворот + зелёный отсвет знака переработки
      { x: DEPOT.x + 36, y: DEPOT.y + 28, k: 1.85, tint: 0xffc864, a: 0.95 },
      { x: DEPOT.x - 36, y: DEPOT.y - 4, k: 1.15, tint: 0x52e06e, a: 0.65 },
      // Лунный отсвет на озере и тёплые парковые фонари
      { x: PARK_POND.x, y: PARK_POND.y, k: 2.3, tint: 0x70c8ff, a: 0.42 },
      { x: 1400, y: PARK_RECT.y + 112, k: 1.35, tint: 0xffcf75, a: 0.8 },
      { x: 1800, y: PARK_RECT.y + 112, k: 1.35, tint: 0xffcf75, a: 0.8 },
      { x: 1400, y: PARK_RECT.y + PARK_RECT.h / 2, k: 1.35, tint: 0xffcf75, a: 0.78 },
      { x: 1800, y: PARK_RECT.y + PARK_RECT.h / 2, k: 1.35, tint: 0xffcf75, a: 0.78 },
      { x: 1400, y: PARK_RECT.y + PARK_RECT.h - 112, k: 1.35, tint: 0xffcf75, a: 0.78 },
      { x: 1800, y: PARK_RECT.y + PARK_RECT.h - 112, k: 1.35, tint: 0xffcf75, a: 0.78 },
    ];
    // Уличные фонари на перекрёстках
    VX.forEach(x => HY.forEach(y => lights.push({ x, y, k: 1.65, tint: 0xffcb70, a: 0.88 })));
    // Холодные промышленные прожекторы над конвейерами и зоной погрузки завода
    this.factoryConveyorDefs().forEach(ln => {
      lights.push({ x: ln.x + ln.w / 2, y: ln.y + ln.h / 2, k: 1.75, tint: 0x9be2ff, a: 0.65 });
    });
    lights.push({ x: FACTORY_RECT.x + 410, y: FACTORY_RECT.y + 600, k: 2.1, tint: 0x9be2ff, a: 0.55 });
    // Мягкий тёплый отсвет от светящихся окон фасадов зданий на тротуар
    this.buildingRects.forEach(b => {
      lights.push({ x: b.x + b.w / 2, y: b.y + b.h - 10, k: Math.min(1.8, Math.max(0.95, b.w / 115)), tint: 0xffc660, a: 0.45 });
    });

    // Запекаем все ~180 статичных ночных огней в одну лёгкую текстуру 1/4 масштаба (1 draw call вместо 180)
    const gw = Math.ceil(this.W / 4), gh = Math.ceil(this.H / 4);
    if (this.textures.exists('night-glow')) this.textures.remove('night-glow');
    const ngTex = this.textures.createCanvas('night-glow', gw, gh)!;
    const ngCtx = ngTex.getContext();
    ngCtx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i];
      const lx = l.x / 4, ly = l.y / 4;
      const r = 16 * l.k;
      const a = l.a ?? 0.85;
      const hex = l.tint ?? 0xffd27a;
      const cr = (hex >> 16) & 255, cg = (hex >> 8) & 255, cb = hex & 255;
      const gr = ngCtx.createRadialGradient(lx, ly, Math.max(0.8, r * 0.06), lx, ly, r);
      gr.addColorStop(0, `rgba(${cr},${cg},${cb},${(0.85 * a).toFixed(3)})`);
      gr.addColorStop(0.35, `rgba(${cr},${cg},${cb},${(0.46 * a).toFixed(3)})`);
      gr.addColorStop(0.72, `rgba(${cr},${cg},${cb},${(0.14 * a).toFixed(3)})`);
      gr.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
      ngCtx.fillStyle = gr;
      ngCtx.fillRect(lx - r, ly - r, r * 2, r * 2);
    }
    ngTex.refresh();
    this.glow = this.add.image(0, 0, 'night-glow')
      .setOrigin(0, 0).setDisplaySize(this.W, this.H)
      .setBlendMode(Phaser.BlendModes.ADD).setDepth(71).setVisible(false);

    // Динамический свет налобного фонарика героя ночью
    this.heroLight = this.add.image(0, 0, 'glow').setScale(1.45).setTint(0xffe6a3).setBlendMode(Phaser.BlendModes.ADD).setDepth(71.5).setVisible(false);
    this.heroBeam = this.add.image(0, 0, 'glow-beam').setOrigin(0.06, 0.5).setScale(1.15).setTint(0xfff1ba).setBlendMode(Phaser.BlendModes.ADD).setDepth(71.4).setVisible(false);
    this.buildVfx();
  }

  buildVfx() {
    if (!this.textures.exists('px-dot')) {
      renderPixelArt(this, [[1, 1, 1], [1, 1, 1], [1, 1, 1]], [0, 0xffffff], 'px-dot', 1);
    }
    if (!this.textures.exists('px-ring')) {
      const sz = 24, r = 10.5;
      const mat = Array.from({ length: sz }, (_, y) =>
        Array.from({ length: sz }, (_, x) => {
          const d = Math.hypot(x - (sz - 1) / 2, y - (sz - 1) / 2);
          return Math.abs(d - r) < 0.85 ? 1 : 0;
        })
      );
      renderPixelArt(this, mat, [0, 0xffffff], 'px-ring', 2);
    }
    this.vfxPool = [];
    for (let i = 0; i < 48; i++) {
      const img = this.add.image(0, 0, 'px-dot').setDepth(74).setVisible(false);
      this.vfxPool.push({ img, vx: 0, vy: 0, life: 0, maxLife: 1, gravity: 0 });
    }
    this.ringPool = [];
    for (let i = 0; i < 6; i++) {
      this.ringPool.push(this.add.image(0, 0, 'px-ring').setDepth(73).setVisible(false));
    }
  }

  spawnBurst(x: number, y: number, color: number, count = 7, speed = 75, gravity = 140) {
    if (!state.vfx || !this.vfxPool.length) return;
    const n = state.ecoMode ? Math.max(2, Math.floor(count / 2)) : count;
    for (let i = 0; i < n; i++) {
      const p = this.vfxPool[this.vfxNext];
      this.vfxNext = (this.vfxNext + 1) % this.vfxPool.length;
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.45 + Math.random() * 0.75);
      p.vx = Math.cos(a) * sp;
      p.vy = Math.sin(a) * sp - 28;
      p.gravity = gravity;
      p.maxLife = 260 + Math.random() * 240;
      p.life = p.maxLife;
      p.img.setPosition(x, y).setTint(color).setAlpha(1).setScale(1 + (Math.random() < 0.35 ? 0.5 : 0)).setVisible(true);
    }
  }

  spawnPulseRing(x: number, y: number, color: number, maxScale = 1.6, duration = 340) {
    if (!state.vfx || !this.ringPool.length) return;
    const ring = this.ringPool[this.ringNext];
    this.ringNext = (this.ringNext + 1) % this.ringPool.length;
    this.tweens.killTweensOf(ring);
    ring.setPosition(x, y).setTint(color).setScale(0.25).setAlpha(0.85).setVisible(true);
    this.tweens.add({
      targets: ring,
      scale: maxScale,
      alpha: 0,
      duration,
      ease: 'Quad.easeOut',
      onComplete: () => ring.setVisible(false),
    });
  }

  bounceHero(intensity = 0.12) {
    if (!state.vfx || !this.hero) return;
    const base = this.place === 'flat' && this.flatG ? this.flatG.scaleX : 1;
    this.tweens.killTweensOf(this.hero);
    this.hero.setScale(base * (1 + intensity), base * (1 - intensity * 0.75));
    this.tweens.add({
      targets: this.hero,
      scaleX: base,
      scaleY: base,
      duration: 140,
      ease: 'Back.easeOut',
    });
  }

  softShake(duration: number, intensity: number) {
    if (!state.vfx) return;
    const k = state.ecoMode ? 0.6 : 1;
    this.cameras.main.shake(duration, intensity * k);
  }

  popHud(selector: string) {
    if (!state.vfx) return;
    this.pendingHudPops.add(selector);
  }

  flushHudPops() {
    if (!this.pendingHudPops.size) return;
    if (!state.vfx) { this.pendingHudPops.clear(); return; }
    this.pendingHudPops.forEach(selector => {
      const el = document.querySelector<HTMLElement>(selector);
      if (!el) return;
      el.classList.remove('hud-pop');
      void el.offsetWidth;
      el.classList.add('hud-pop');
    });
    this.pendingHudPops.clear();
  }

  clearVfx() {
    for (let i = 0; i < this.vfxPool.length; i++) {
      this.vfxPool[i].life = 0;
      this.vfxPool[i].img.setVisible(false);
    }
    for (let i = 0; i < this.ringPool.length; i++) {
      this.tweens.killTweensOf(this.ringPool[i]);
      this.ringPool[i].setVisible(false);
    }
  }

  updateVfx(dt: number) {
    const sec = dt / 1000;
    for (let i = 0; i < this.vfxPool.length; i++) {
      const p = this.vfxPool[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.img.setVisible(false);
        continue;
      }
      p.vy += p.gravity * sec;
      p.img.x += p.vx * sec;
      p.img.y += p.vy * sec;
      p.img.setAlpha(Math.min(1, p.life / (p.maxLife * 0.65)));
    }
    if (this.place === 'flat' && state.vfx && !this.pauseOpen && !this.settingsOpen) {
      this.benchSparkAcc += dt;
      const interval = state.ecoMode ? 520 : 280;
      if (this.benchSparkAcc >= interval) {
        this.benchSparkAcc = 0;
        let anyWorking = false;
        const k = this.flatG?.scaleX || 1;
        for (let i = 0; i < state.benches.length; i++) {
          const b = state.benches[i];
          const pos = this.benchPos[i];
          if (b.job && b.job.remainingMs > 0 && pos) {
            anyWorking = true;
            const col = Math.random() < 0.5 ? 0xffd54f : 0xff8f00;
            this.spawnBurst(FLAT.x + pos.x * k + (Math.random() - 0.5) * 16 * k, FLAT.y + pos.y * k - 6 * k, col, 3, 55, 190);
          }
        }
        if (anyWorking) audio.benchSpark();
      }
    }
  }

  floatText(x: number, y: number, msg: string, color = '#fff', big = false) {
    const t = this.floats[this.floatNext];
    if (!t) return;
    this.floatNext = (this.floatNext + 1) % this.floats.length;
    this.tweens.killTweensOf(t);
    const targetScale = big ? 1.2 : 1;
    t.setText(msg).setColor(color).setPosition(x, y).setAlpha(1).setScale(state.vfx ? 0.72 : targetScale).setVisible(true);
    if (state.vfx) {
      this.tweens.add({ targets: t, scale: targetScale * 1.08, duration: 110, ease: 'Back.easeOut', yoyo: false, onComplete: () => t.setScale(targetScale) });
    }
    this.tweens.add({ targets: t, y: y - (big ? 40 : 32), alpha: 0, duration: big ? 1050 : 900, onComplete: () => t.setVisible(false) });
  }

  cachedSight(p: Pile, x: number, y: number) {
    if (this.frame - (p.losFrame ?? -9) >= 4) { p.los = this.hasLineOfSight(x, y, p.x, p.y); p.losFrame = this.frame; }
    return p.los;
  }

  updateFeel(dt: number) {
    this.frame++;
    if (!this.hint) return;
    const x = this.hero.x, y = this.hero.y;
    // следы на снегу
    for (let i = 0; i < this.steps.length; i++) {
      const f = this.steps[i];
      if (!f.visible) continue;
      f.alpha = Math.max(0, f.alpha - dt / 6000);
      if (f.alpha === 0 || this.place !== 'city' || !state.snowCover) f.setVisible(false);
    }
    if (state.snowCover && this.place === 'city' && this.driving < 0) {
      const dx = x - this.stepX, dy = y - this.stepY, d = Math.hypot(dx, dy);
      if (d > 18) {
        if (d < 80) { // после телепорта след не ставим
          const side = this.stepNext % 2 ? 4 : -4;
          this.steps[this.stepNext].setPosition(x - (dy / d) * side, y + 16 + (dx / d) * side).setRotation(Math.atan2(dy, dx) + Math.PI / 2).setAlpha(0.55).setVisible(true);
          this.stepNext = (this.stepNext + 1) % this.steps.length;
        }
        this.stepX = x; this.stepY = y;
      }
    }
    if (isPlayPlace(this.place) && this.driving < 0 && !this.menuOpen && !this.pauseOpen && !this.settingsOpen) {
      const sdx = x - this.heroStepX, sdy = y - this.heroStepY, sd = Math.hypot(sdx, sdy);
      if (sd > 26) {
        if (sd < 90) {
          const surface = (this.place === 'flat' || isInterior(this.place)) ? 'flat' : this.place === 'forest' ? 'snow' : state.snowCover ? 'snow' : this.activeEvent === 'rain' ? 'rain' : 'road';
          audio.step(surface);
        }
        this.heroStepX = x; this.heroStepY = y;
      }
    }
    if (this.frame % 6 === 0) this.updateHint();
    if (this.invOpen || this.settingsOpen || this.buildMenuOpen || this.placing) {
      this.hint.setVisible(false);
      this.hintLabelActive = '';
    }
    this.updateVfx(dt);
    if (this.heroLight && this.heroBeam && this.heroLight.visible) {
      this.heroLight.setPosition(x, y - 6);
      this.heroBeam.setPosition(x + (this.hero.flipX ? -6 : 6), y - 10).setRotation(this.heroAimAngle);
    }
    this.updateDockOnly();
  }

  updateDockOnly() {
    if (!this.dockEl) return;
    const sp = skillPoints();
    const dockSnap = `${this.isTouchUI()}|${sp}|${this.hintLabelActive}`;
    if (dockSnap === this.lastDockSnap) return;
    this.lastDockSnap = dockSnap;
    this.dockPauseBtn.style.display = this.isTouchUI() ? 'inline-flex' : 'none';
    this.dockTreeBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><path d="M3.612 15.443c-.386.198-.824-.149-.746-.592l.83-4.73L.173 6.765c-.329-.314-.158-.888.283-.95l4.898-.696L7.538.792c.197-.39.73-.39.927 0l2.184 4.327 4.898.696c.441.062.612.636.282.95l-3.522 3.356.83 4.73c.078.443-.36.79-.746.592L8 13.187l-4.389 2.256z"/></svg>Навыки (G)${sp > 0 ? `<span class="dock-badge">${sp}</span>` : ''}`;
    if (this.isTouchUI() && this.hintLabelActive) {
      this.dockActBtn.style.display = 'inline-flex';
      this.dockActBtn.textContent = this.hintLabelActive;
    } else {
      this.dockActBtn.style.display = 'none';
    }
  }

  hintAct?: () => void;
  showHint(label: string, x: number, y: number, act: () => void) {
    this.hintAct = act;
    const clean = label.replace('[E] ', '');
    this.hintLabelActive = clean;
    const touch = this.isTouchUI();
    if (touch) label = clean;
    if (this.hint.text !== label) this.hint.setPadding(touch ? 12 : 6, touch ? 10 : 3).setText(label);
    this.hint.setPosition(x, y).setVisible(true);
  }

  updateHint() {
    const ex = this.extraHint();
    if (ex) return this.showHint(ex.label, ex.x, ex.y, ex.act);
    if (this.driving >= 0) { this.hint.setVisible(false); this.hintLabelActive = ''; return; }
    if (this.place === 'city') {
      if (this.nearCityBus()) {
        return this.showHint(
          state.bowUnlocked ? '[E] Автобус в лес' : `[E] Лес (${fmtUsd(BOW_UNLOCK_PRICE)})`,
          BUS_CITY_POS.x, BUS_CITY_POS.y - 42,
          () => { if (state.bowUnlocked) this.enterForest(); else this.openModal('busUnlock'); }
        );
      }
      let i = this.nearGarage();
      if (i >= 0) return this.showHint(`[E] Взломать · ${this.lockOf(i).name}`, GARAGES[i].x, GARAGES[i].y - 36, () => { const n = this.nearGarage(); if (n >= 0) this.tryGarage(n); });
      i = this.nearBin();
      if (i >= 0) return this.showHint('[E] Порыться', PARK_BINS[i].x, PARK_BINS[i].y - 20, () => { const n = this.nearBin(); if (n >= 0) this.rummageBin(n); });
      if (this.nearKiosk()) return this.showHint('[E] Ларёк', KIOSK.x, KIOSK.y - 32, () => this.openModal('kiosk'));
      if (this.nearParkKiosk()) return this.showHint('[E] Киоск', PARK_KIOSK.x, PARK_KIOSK.y - 32, () => this.openModal('parkKiosk'));
      // вход срабатывает сам, клавиша не нужна
      if (state.level < FACTORY_LEVEL && Phaser.Math.Distance.Between(this.hero.x, this.hero.y, FACTORY_GATE.centerX, FACTORY_GATE.centerY) < 95) {
        return this.showHint(`Завод холодильников: нужен ур. ${FACTORY_LEVEL}`, FACTORY_GATE.centerX, FACTORY_GATE.y - 34, () => {
          this.showToast(`Завод холодильников откроется на уровне ${FACTORY_LEVEL} (сейчас ур. ${state.level}).`);
        });
      }
      if (Phaser.Math.Distance.Between(this.hero.x, this.hero.y, HOUSE_DOOR.x, HOUSE_DOOR.y) < 80) return this.showHint('Войти', HOUSE_DOOR.x, HOUSE_DOOR.y - 56, () => { this.hero.setPosition(HOUSE_DOOR.x, HOUSE_DOOR.y + 14); this.askEnter(); });
    } else if (this.place === 'flat') {
      const k = this.flatG.scaleX;
      const bi = this.nearBench();
      if (bi >= 0) {
        const bp = this.benchPos[bi];
        return this.showHint('[E] Станок', FLAT.x + bp.x * k, FLAT.y + bp.y * k - 20 * k, () => { this.activeBenchIdx = bi; this.openModal('bench'); });
      }
      if (this.nearMonitor()) return this.showHint('[E] Монитор', FLAT.x + this.monitorPos.x * k, FLAT.y + this.monitorPos.y * k - 12 * k, () => this.openModal('monitor'));
      const c = this.nearCabinet();
      if (c !== null) {
        const pos = this.storagePos(c)!;
        const lbl = c < 3 ? '[E] Тумбочка' : '[E] Стеллаж';
        return this.showHint(lbl, FLAT.x + pos.x * k, FLAT.y + pos.y * k - 18 * k, () => this.openInventory(c));
      }
    } else if (this.place === 'forest') {
      if (this.nearForestBus()) return this.showHint('[E] Автобус в город', BUS_FOREST_POS.x, BUS_FOREST_POS.y - 42, () => this.leaveForest());
      if (this.nearForestShop()) return this.showHint('[E] Лавка луков', FOREST_SHOP_POS.x, FOREST_SHOP_POS.y - 44, () => this.openModal('forestShop'));
      const bi = this.nearBowBench();
      if (bi >= 0) {
        const b = state.bowBenches[bi];
        const obj = this.bowBenchObjs[bi];
        const lbl = b.ready ? '[E] Забрать лук' : b.remainingMs > 0 ? `Станок (${Math.ceil(b.remainingMs / 1000)}с)` : `[E] Сделать лук (${WOOD_PER_BOW} древ.)`;
        return this.showHint(lbl, obj.img.x, obj.img.y - 32, () => this.interactBowBench(bi));
      }
      const ti = this.nearForestTree();
      if (ti >= 0) {
        const t = this.forestTrees[ti];
        return this.showHint(`[E] Рубить (${t.hp}/${TREE_MAX_HP})`, t.img.x, t.img.y - 44, () => this.chopTree(ti));
      }
    }
    this.hint.setVisible(false);
    this.hintLabelActive = '';
  }

  buildMonitor() {
    this.monitorZone = this.add.zone(0, 0, 40, 22).setInteractive({ useHandCursor: true }).on('pointerdown', () => {
      if (this.place !== 'flat' || this.placing || this.buildMenuOpen || this.settingsOpen) return;
      if (!this.nearMonitor()) this.showToast('Подойдите ближе к монитору');
      else this.openModal('monitor');
    });
    this.time.addEvent({ delay: 1000, loop: true, callback: () => {
      state.benches.forEach((b, idx) => {
        if (b.job && !this.benchNotified.has(idx) && b.job.remainingMs <= 0) {
          this.benchNotified.add(idx);
          const tag = state.benches.length > 1 ? ` #${idx + 1}` : '';
          audio.benchDone();
          haptics.notify('success');
          this.showToast(`Разборочный станок${tag} закончил работу! Заберите металл дома.`);
        }
      });
      const today = localDateStr(0);
      if (today !== this.lastDayStr) {
        this.lastDayStr = today;
        this.dailyPending = true;
      }
      if (this.dailyPending) this.maybeOpenDaily();
      if (!this.invOpen || this.treeEl.style.display !== 'flex') return;
      if (['kiosk', 'parkKiosk', 'bench'].includes(this.modal)) {
        this.treeEl.firstElementChild?.childNodes.forEach(n => {
          if (n.nodeType === 3 && n.textContent?.startsWith('Деньги:')) n.textContent = n.textContent.replace(/\$\d+/, `$${Math.floor(state.money)}`);
        });
        this.treeEl.querySelectorAll('button').forEach(b => {
          const price = /\$(\d+)/.exec(b.textContent ?? '');
          if (price) b.disabled = state.money < Number(price[1]) || (Number(price[1]) === SUPPLY_PRICE && this.modal === 'bench' && (state.benches[this.activeBenchIdx]?.supplies ?? MAX_SUPPLIES) >= MAX_SUPPLIES);
        });
      }
      if (this.modal === 'monitor') {
        if (!this.orderTab) this.treeEl.querySelectorAll<HTMLElement>('td[data-t]').forEach(td => {
          td.textContent = `$${Math.floor(state.crew[Number(td.dataset.t)]?.total ?? 0)}`;
        });
        else {
          const snap = this.ordersSnapshot();
          if (snap !== this.lastOrdersSnap) this.renderMonitor();
        }
      } else if (this.modal === 'bench') {
        const job = state.benches[this.activeBenchIdx]?.job;
        if (job && job.remainingMs > 0 && this.benchTimerEl) {
          this.benchTimerEl.textContent = this.formatBenchTimer(job.remainingMs);
          if (this.benchProgEl) {
            const totalEst = Math.round((7.5 * 60 * 1000) / MECHANIC_SKILLS[state.mechanic]);
            const pct = Math.max(4, Math.min(99, Math.round((1 - job.remainingMs / Math.max(job.remainingMs, totalEst)) * 100)));
            this.benchProgEl.style.width = `${pct}%`;
          }
        } else if (job && job.remainingMs <= 0 && this.benchTimerEl) {
          this.renderBench();
        }
      } else if (this.modal === 'parkKiosk' && this.parkTimerEl) {
        const left = Math.max(0, Math.ceil(state.energyMs / 1000));
        this.parkTimerEl.textContent = left > 0 ? `Сейчас действует ещё ${left} сек.` : '';
      }
    } });
  }

  // ---------- Уровень ----------
  levelBar?: Phaser.GameObjects.Graphics;
  levelText?: Phaser.GameObjects.Text;
  levelShown = '';

  addXp(kg: number) {
    state.xp += kg;
    while (state.xp >= xpNeeded()) {
      state.xp -= xpNeeded();
      state.level++;
      audio.levelUp();
      haptics.notify('success');
      if (this.hero) {
        this.spawnBurst(this.hero.x, this.hero.y, 0xffd54f, 18, 95);
        this.spawnPulseRing(this.hero.x, this.hero.y, 0xffd54f, 2.4, 480);
      }
      this.softShake(160, 0.003);
      this.popHud('.lvl-bar');
      this.showLevelBanner(state.level);
      if (state.level === FACTORY_LEVEL) {
        this.updateFactoryGate();
        this.showToast('Открыт Завод холодильников на юго-западе карты!');
      }
    }
  }

  showLevelBanner(lvl: number) {
    if (!this.lvlBannerEl) return;
    this.lvlBannerEl.innerHTML = `${uiIcon('star', 24)}<div><b>НОВЫЙ УРОВЕНЬ ${lvl}!</b><small>+1 очко навыков (клавиша G)</small></div>`;
    this.lvlBannerEl.classList.remove('show');
    void this.lvlBannerEl.offsetWidth;
    this.lvlBannerEl.classList.add('show');
    window.clearTimeout(this.lvlBannerTimer);
    this.lvlBannerTimer = window.setTimeout(() => {
      this.lvlBannerEl?.classList.remove('show');
    }, 2800);
  }

  drawLevel() {
    if (!this.lvlEl) return;
    const sp = skillPoints();
    const key = `${state.level}:${Math.floor(state.xp)}:${sp}`;
    if (key === this.lastLvlSnap) return;
    this.lastLvlSnap = key;
    const pct = Math.min(100, (state.xp / xpNeeded()) * 100);
    this.lvlEl.innerHTML =
      `<span class="lvl-txt">Ур. ${state.level}: ${Math.floor(state.xp)}/${xpNeeded()} кг</span>` +
      `<span class="lvl-track"><i style="width:${pct}%"></i></span>` +
      (sp > 0 ? `<span class="lvl-sp">+${sp}</span>` : '');
  }

  nearCabinet() {
    if (this.place !== 'flat') return null;
    let best: number | null = null, bestD = 60;
    const total = this.cabinets.length + this.shelfPos.length;
    for (let i = 0; i < total; i++) {
      const d = this.storageDistance(i);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  openInventory(box: number | null) {
    if (this.place === 'lift' || this.place === 'hall' || this.settingsOpen) return;
    this.closeBuildMenu();
    this.cancelPlacing();
    this.treeEl.style.display = 'none';
    this.invOpen = true;
    this.invBox = box;
    this.input.enabled = false;
    this.joyPointerId = null;
    this.joyVec = { x: 0, y: 0 };
    this.resetJoyVisual();
    this.invEl.style.display = 'flex';
    this.renderInventory();
  }

  closeInventory() {
    this.disarmFire();
    this.caseTimer?.remove();
    this.caseSpinning = false;
    this.stopLockpickLoop();
    this.dragCleanup?.();
    this.benchTimerEl = undefined;
    this.benchProgEl = undefined;
    this.parkTimerEl = undefined;
    this.invOpen = false;
    this.input.keyboard?.enableGlobalCapture();
    this.input.keyboard?.resetKeys();
    this.input.enabled = !this.menuOpen && !this.settingsOpen && !this.pauseOpen && isPlayPlace(this.place);
    this.invEl.style.display = 'none';
    this.treeEl.style.display = 'none';
    document.querySelectorAll('.inv-ghost').forEach(g => g.remove());
  }

  getInvCount(k: InvKey): number {
    if (k === 'cases') return state.cases;
    if (k === 'lockpicks') return state.lockpicks;
    if (k === 'wood') return state.wood;
    if (k === 'bows') return state.bows;
    return this.bag[k];
  }

  selectHotbar(idx: number, fromClick = false) {
    if (idx < 0 || idx >= INV_KEYS.length) return;
    const prev = this.hotbarIdx;
    this.hotbarIdx = idx;
    this.lastHotbarSnap = '';
    this.updateHotbar();
    haptics.select();
    const k = INV_KEYS[idx];
    const cnt = this.getInvCount(k);
    if (this.hotbarTipEl) {
      let extra = '';
      if (k === 'bows' && cnt > 0) extra = ` · ${fmtUsd(cnt * BOW_SELL_PRICE)}`;
      else if (k === 'cases' && cnt > 0) extra = ' · клик открыть';
      else if (k !== 'cases' && k !== 'lockpicks' && k !== 'wood' && k !== 'bows' && cnt > 0) extra = ` · ~$${Math.round(cnt * METALS[k].price)}`;
      this.hotbarTipEl.textContent = `${INV_NAMES[k]}: ${cnt}${extra}`;
      this.hotbarTipEl.style.display = 'block';
      window.clearTimeout(this.hotbarTipTimer);
      this.hotbarTipTimer = window.setTimeout(() => {
        if (this.hotbarTipEl) this.hotbarTipEl.style.display = 'none';
      }, 1500);
    }
    if (fromClick && k === 'cases' && cnt > 0 && prev === idx) {
      this.openCase();
    } else if (fromClick && k === 'bows' && this.nearForestShop()) {
      this.openModal('forestShop');
    }
  }

  updateHotbar() {
    if (!this.hotbarEl || !this.hotbarSlots.length) return;
    const counts = INV_KEYS.map(k => this.getInvCount(k));
    const snap = `${this.hotbarIdx}|${counts.join(',')}`;
    if (snap === this.lastHotbarSnap) return;
    this.lastHotbarSnap = snap;
    const fmtCnt = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
    INV_KEYS.forEach((k, idx) => {
      const b = this.hotbarSlots[idx];
      const cnt = counts[idx];
      const prev = this.hotbarPrevCounts[idx];
      const grew = prev !== undefined && cnt > prev && state.vfx;
      this.hotbarPrevCounts[idx] = cnt;
      b.className = `hb-slot${idx === this.hotbarIdx ? ' active' : ''}${cnt <= 0 ? ' empty' : ''}`;
      b.title = `${INV_NAMES[k]}: ${cnt} (${idx + 1})`;
      const cntEl = this.hotbarCntEls[idx];
      if (cntEl) cntEl.textContent = cnt > 0 ? fmtCnt(cnt) : '';
      if (grew) {
        b.classList.remove('hb-flash');
        void b.offsetWidth;
        b.classList.add('hb-flash');
      }
    });
  }

  transfer(toBox: boolean, key: InvKey, amount: number) {
    if (this.invBox === null) return;
    const box = this.storageStock(this.invBox);
    if (!box) return;
    const cap = this.storageCap(this.invBox);
    const w = itemWeight(key);
    const avail = key === 'cases'
      ? (toBox ? state.cases : box.cases)
      : key === 'lockpicks'
        ? (toBox ? state.lockpicks : box.lockpicks)
        : key === 'wood'
          ? (toBox ? state.wood : box.wood)
          : key === 'bows'
            ? (toBox ? state.bows : box.bows)
            : (toBox ? this.bag[key] : box[key]);
    let maxFit: number;
    if (toBox) {
      const freeKg = Math.max(0, cap - storageWeight(box));
      maxFit = Math.floor(freeKg / w);
    } else if (key === 'cases' || key === 'lockpicks' || key === 'wood' || key === 'bows') {
      // боксы, отмычки, древесина и луки не занимают килограммы металлолома в рюкзаке игрока
      maxFit = avail;
    } else {
      maxFit = Math.max(0, state.capacity - this.bagWeight());
    }
    const n = Math.max(0, Math.min(amount, avail, maxFit));
    if (!Number.isFinite(n) || n <= 0) return;
    if (key === 'cases') {
      if (toBox) { state.cases -= n; box.cases += n; }
      else { box.cases -= n; state.cases += n; }
    } else if (key === 'lockpicks') {
      if (toBox) { state.lockpicks -= n; box.lockpicks += n; }
      else { box.lockpicks -= n; state.lockpicks += n; }
    } else if (key === 'wood') {
      if (toBox) { state.wood -= n; box.wood += n; }
      else { box.wood -= n; state.wood += n; }
    } else if (key === 'bows') {
      if (toBox) { state.bows -= n; box.bows += n; }
      else { box.bows -= n; state.bows += n; }
    } else {
      if (toBox) { this.bag[key] -= n; box[key] += n; }
      else { box[key] -= n; this.bag[key] += n; }
    }
    this.save();
    this.updateHotbar();
    this.renderInventory();
  }

  renderInventory() {
    this.invEl.replaceChildren();
    const win = this.invEl.appendChild(document.createElement('div'));
    win.className = 'inv-win';
    const head = win.appendChild(document.createElement('div'));
    head.className = 'inv-head';
    head.appendChild(document.createElement('h3')).textContent = 'Инвентарь';
    const xBtn = head.appendChild(document.createElement('button'));
    xBtn.className = 'inv-x';
    xBtn.textContent = '✕';
    xBtn.onclick = () => this.closeInventory();

    const bagView: StorageStock = { ...this.bag, cases: state.cases, lockpicks: state.lockpicks, wood: state.wood, bows: state.bows };
    const bagValue = Math.round(KEYS.reduce((s, k) => s + this.bag[k] * METALS[k].price, 0)) + state.bows * BOW_SELL_PRICE;
    const slotHtml = (k: InvKey, count: number) =>
      `${invSlotIcon(k, 24)}<span>${INV_NAMES[k]}</span><b>${count}</b>`;
    const grid = (title: string, extra: string, stock: StorageStock, side: 'bag' | 'box') => {
      const sec = win.appendChild(document.createElement('div'));
      sec.className = 'inv-sec';
      sec.appendChild(document.createElement('span')).textContent = title;
      if (extra) sec.appendChild(document.createElement('small')).textContent = extra;
      const g = win.appendChild(document.createElement('div'));
      g.className = 'inv-grid';
      g.dataset.side = side;
      const filled = INV_KEYS.filter(k => stock[k] > 0);
      for (let i = 0; i < 8; i++) {
        const slot = g.appendChild(document.createElement('div'));
        slot.className = 'inv-slot';
        const k = filled[i];
        if (!k) continue;
        slot.innerHTML = slotHtml(k, stock[k]);
        if (k === 'cases' && side === 'bag') {
          slot.oncontextmenu = e => { e.preventDefault(); this.openCase(); };
        }
        if (this.invBox !== null) {
          slot.onpointerdown = e => this.dragStack(e, slot, side, k, stock[k]);
        } else if (k === 'cases' && side === 'bag') {
          slot.style.cursor = 'pointer';
          slot.onclick = () => this.openCase();
        }
      }
    };
    grid(`Рюкзак: ${this.bagWeight()}/${state.capacity} кг`, bagValue > 0 ? `~${fmtUsd(bagValue)}` : '', bagView, 'bag');
    const activeBox = this.invBox !== null ? this.storageStock(this.invBox) : null;
    if (this.invBox !== null && activeBox) {
      const cap = this.storageCap(this.invBox);
      grid(`${this.storageName(this.invBox)}: ${storageWeight(activeBox)}/${cap} кг`, '', activeBox, 'box');
      const hint = win.appendChild(document.createElement('p'));
      hint.style.cssText = 'font-size:12px;color:#90a4ae;margin:4px 0 8px;text-align:center';
      hint.textContent = `Тяни — вся стопка, клик — 1 шт. (бокс ${CASE_WEIGHT} кг, отмычка ${LOCKPICK_WEIGHT} кг)`;
    }
    const actions = win.appendChild(document.createElement('div'));
    actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;justify-content:center;margin-top:4px';
    if (state.cases > 0) {
      this.btn(actions, `Открыть бокс (${state.cases})`, () => this.openCase(), '#ef6c00');
    }
    if (this.invBox !== null && activeBox) {
      const cap = this.storageCap(this.invBox);
      const inBoxW = storageWeight(activeBox);
      const inBoxMetals = KEYS.reduce((a, k) => a + activeBox[k], 0);
      const inBag = this.bagWeight();
      const all = (toBox: boolean) => {
        const from = toBox ? this.bag : activeBox, to = toBox ? activeBox : this.bag;
        let free = toBox ? Math.floor(Math.max(0, cap - inBoxW)) : Math.max(0, state.capacity - inBag);
        KEYS.forEach(k => { const n = Math.max(0, Math.min(from[k], free)); from[k] -= n; to[k] += n; free -= n; });
        this.save(); this.renderInventory();
      };
      this.btn(actions, 'Сложить всё', () => all(true), '#1565c0').disabled = !inBag || cap - inBoxW < 1;
      this.btn(actions, 'Забрать всё', () => all(false), '#2e7d32').disabled = !inBoxMetals || inBag >= state.capacity;
    }
    if (state.heavy.length) {
      const hv = win.appendChild(document.createElement('div'));
      hv.style.cssText = 'margin-top:8px;font-size:12px;color:#ffe082;text-align:center';
      hv.textContent = `Тяжёлое (${state.heavy.length}/${MAX_HEAVY}): ${state.heavy.map(h => HEAVY[h].name).join(', ')}`;
    }
  }

  dragStack(e: PointerEvent, slot: HTMLElement, side: 'bag' | 'box', key: InvKey, count: number) {
    if (this.invBox === null || e.button !== 0) return;
    e.preventDefault();
    this.dragCleanup?.();
    const ghost = slot.cloneNode(true) as HTMLElement;
    ghost.classList.add('inv-ghost');
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 8) moved = true;
      ghost.style.left = `${ev.clientX}px`;
      ghost.style.top = `${ev.clientY}px`;
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      ghost.remove();
      this.dragCleanup = undefined;
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      cleanup();
      if (ev.type === 'pointercancel' || !this.invOpen) return;
      const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-side]')?.dataset.side;
      if (!moved) this.transfer(side === 'bag', key, 1);
      else if (target && target !== side) this.transfer(side === 'bag', key, count);
    };
    this.dragCleanup = cleanup;
    document.body.appendChild(ghost);
    move(e);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  // ---------- Офлайн-доход и продвижение таймеров ----------
  advanceTimers(ms: number) {
    if (ms <= 0) return;
    if (state.energyMs > 0) state.energyMs = Math.max(0, state.energyMs - ms);
    for (let i = 0; i < state.benches.length; i++) {
      const job = state.benches[i].job;
      if (job && job.remainingMs > 0) job.remainingMs = Math.max(0, job.remainingMs - ms);
    }
    for (let i = 0; i < state.garageCooldowns.length; i++) {
      if (state.garageCooldowns[i] > 0) state.garageCooldowns[i] = Math.max(0, state.garageCooldowns[i] - ms);
    }
    for (let i = 0; i < state.binCooldowns.length; i++) {
      if (state.binCooldowns[i] > 0) state.binCooldowns[i] = Math.max(0, state.binCooldowns[i] - ms);
    }
    for (let i = 0; i < state.bowBenches.length; i++) {
      const b = state.bowBenches[i];
      if (!b.ready && b.remainingMs > 0) {
        b.remainingMs = Math.max(0, b.remainingMs - ms);
        if (b.remainingMs === 0) {
          b.ready = true;
          audio.benchDone();
          haptics.notify('success');
          if (!this.menuOpen) this.showToast(`Станок луков #${i + 1} готов! Заберите лук в лесу.`);
        }
      }
    }
    // стройка лесного дома (вариант А) идёт и офлайн
    if (state.cottage === 1 && state.cottageBuildMs > 0) {
      state.cottageBuildMs = Math.max(0, state.cottageBuildMs - ms);
      if (state.cottageBuildMs === 0) {
        state.cottage = 2;
        audio.benchDone();
        haptics.notify('success');
        if (!this.menuOpen) this.showToast('Лесной дом построен! Заходите.');
        this.refreshCottage();
      }
    }
  }

  applyOffline() {
    const now = Date.now();
    if (!state.maxSeenTime) {
      state.maxSeenTime = now;
      state.lastSeen = now;
      return;
    }
    if (now < state.maxSeenTime) return;
    const elapsedMs = now - state.maxSeenTime;
    state.maxSeenTime = now;
    state.lastSeen = now;

    const cappedMs = Math.min(elapsedMs, OFFLINE_CAP_SEC * 1000);
    this.advanceTimers(cappedMs);

    const sec = cappedMs / 1000;
    if (sec < 15 || workerRate() <= 0) {
      this.save();
      return;
    }
    const earned = Math.floor(workerRate() * sec * offlineRate());
    if (earned <= 0) {
      this.save();
      return;
    }
    state.money += earned;
    state.crew.forEach((w, i) => { w.total += rateOf(i) * sec * offlineRate(); });
    this.save();
    const mins = Math.floor(sec / 60), h = Math.floor(mins / 60), m = mins % 60;
    const away = h > 0 ? `${h} ч ${m} мин` : `${Math.max(1, m)} мин`;
    this.showToast(`С возвращением!\nПока вас не было (${away}),\nсотрудники заработали $${earned}\n(${Math.round(offlineRate() * 100)}% от онлайн-дохода)`);
  }

  toastWrap?: HTMLDivElement;
  showToast(msg: string) {
    if (!this.toastWrap) {
      const w = this.toastWrap = document.body.appendChild(document.createElement('div'));
      w.className = 'toast-wrap';
    }
    Array.from(this.toastWrap.children).forEach(el => { if (el.textContent === msg) el.remove(); });
    while (this.toastWrap.children.length >= 3) this.toastWrap.firstElementChild?.remove();
    const t = this.toastWrap.appendChild(document.createElement('div'));
    t.className = 'toast-item';
    t.textContent = msg;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      t.style.opacity = '0';
      t.style.transform = 'translateY(-8px)';
      window.setTimeout(() => t.remove(), 350);
    };
    ['mousedown', 'touchstart', 'pointerdown'].forEach(n => t.addEventListener(n, e => e.stopPropagation()));
    t.onclick = close;
    window.setTimeout(close, 6500);
  }

  // ---------- Достижения и ежедневные награды ----------
  achPopWrap?: HTMLDivElement;
  lastDayStr = '';
  dailyPending = false;

  showAchToast(a: Achievement) {
    if (!this.achPopWrap) {
      const w = this.achPopWrap = document.body.appendChild(document.createElement('div'));
      w.className = 'ach-pop';
    }
    while (this.achPopWrap.children.length >= 3) this.achPopWrap.firstElementChild?.remove();
    const card = this.achPopWrap.appendChild(document.createElement('div'));
    card.className = 'ach-card';
    const b = card.appendChild(document.createElement('b'));
    b.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;gap:6px';
    b.innerHTML = `${uiIcon('trophy', 16)}<span>${a.title}</span>`;
    const s = card.appendChild(document.createElement('small'));
    s.textContent = a.reward ? `${a.desc} (+$${a.reward})` : a.desc;
    window.setTimeout(() => {
      card.style.opacity = '0';
      window.setTimeout(() => card.remove(), 350);
    }, 3500);
  }

  checkAchievements(silent = false) {
    let unlocked = 0;
    for (const a of ACHIEVEMENTS) {
      if (state.ach.includes(a.id)) continue;
      if (a.progress() >= a.goal) {
        state.ach.push(a.id);
        unlocked++;
        if (!silent) {
          if (a.reward && a.reward > 0) state.money += a.reward;
          this.showAchToast(a);
        }
      }
    }
    if (unlocked > 0 && !silent) {
      audio.achievement();
      haptics.notify('success');
    }
  }

  renderDonate() {
    const win = this.panel('Донат — Боксы');
    win.style.width = 'min(420px,92vw)';
    if (!isTgMiniApp) {
      const p = win.appendChild(document.createElement('p'));
      p.style.cssText = 'margin:8px 0 12px;color:#cfd8dc;line-height:1.4';
      p.textContent = 'Покупка боксов за Telegram Stars доступна только при запуске игры в Telegram Mini App.';
      const link = win.appendChild(document.createElement('a'));
      link.href = 'https://t.me/scrap_city_bot/play';
      link.target = '_blank';
      link.rel = 'noopener';
      link.innerHTML = `<span style="display:inline-flex;align-items:center;gap:6px">${uiIcon('star', 15)}<span>Открыть в Telegram</span></span>`;
      link.style.cssText = 'display:inline-block;padding:10px 16px;background:#1565c0;color:#fff;text-decoration:none;border-radius:6px;font-weight:bold;margin-bottom:12px';
      win.appendChild(document.createElement('br'));
      this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
      return;
    }

    let count = 1;
    const info = win.appendChild(document.createElement('div'));
    info.style.cssText = 'margin-bottom:10px;color:#cfd8dc;font-size:13px';
    info.innerHTML = `<span style="display:inline-flex;align-items:center;justify-content:center;gap:6px">У вас боксов: <b>${state.cases}</b> · Курс: 1 бокс = 1 ${uiIcon('star', 14)}</span>`;

    const presets = win.appendChild(document.createElement('div'));
    presets.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-bottom:10px';

    const row = win.appendChild(document.createElement('div'));
    row.style.cssText = 'display:flex;align-items:center;gap:8px;justify-content:center;margin-bottom:12px';
    const range = row.appendChild(document.createElement('input'));
    range.type = 'range'; range.min = '1'; range.max = '1000'; range.value = '1';
    range.style.cssText = 'flex:1;accent-color:#fdd835';
    const numIn = row.appendChild(document.createElement('input'));
    numIn.type = 'number'; numIn.min = '1'; numIn.max = '1000'; numIn.value = '1';
    numIn.style.cssText = 'width:70px;padding:6px;background:#1c252b;color:#fff;border:2px solid #546e7a;text-align:center;font:inherit';

    const buyBtn = this.btn(win, '', async () => {
      if (!tg?.openInvoice) { this.showToast('Оплата недоступна в этой версии Telegram'); return; }
      buyBtn.disabled = true;
      buyBtn.textContent = 'Создаём счёт...';
      try {
        const res = await fetch(`https://scrap-city-game.netlify.app/.netlify/functions/stars?count=${count}`);
        const data = await res.json();
        if (!res.ok || !data?.url) throw new Error(data?.error || 'Ошибка создания счёта');
        tg.openInvoice(data.url, status => {
          if (status === 'paid') {
            state.cases += count;
            this.save();
            audio.sell();
            this.showToast(`Куплено боксов: +${count}!`);
            this.renderDonate();
          } else {
            updateBuy();
          }
        });
      } catch (e) {
        this.showToast(e instanceof Error ? e.message : 'Ошибка оплаты');
        updateBuy();
      }
    }, '#2e7d32');

    const updateBuy = () => {
      buyBtn.disabled = false;
      buyBtn.innerHTML = `<span style="display:inline-flex;align-items:center;justify-content:center;gap:5px">Купить ${count} бокс. за ${count} ${uiIcon('star', 14)}</span>`;
    };
    const setCount = (v: number) => {
      count = Phaser.Math.Clamp(Math.floor(v) || 1, 1, 1000);
      range.value = String(count);
      numIn.value = String(count);
      updateBuy();
    };
    [1, 10, 50, 100, 500, 1000].forEach(n => {
      const b = presets.appendChild(document.createElement('button'));
      b.textContent = `×${n}`;
      b.style.cssText = 'padding:5px 9px;background:#37474f;font-size:12px';
      b.onclick = () => setCount(n);
    });
    range.oninput = () => setCount(Number(range.value));
    numIn.onchange = () => setCount(Number(numIn.value));
    updateBuy();

    win.appendChild(document.createElement('br'));
    this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
  }

  // ---------- Админ-панель (только @ZhdanovAlbert) ----------
  renderAdmin() {
    if (!isAdminUser()) { this.closeInventory(); return; }
    const win = this.panel('Админ-панель');
    win.style.width = 'min(380px, 92vw)';

    const sub = win.appendChild(document.createElement('p'));
    sub.style.cssText = 'color:#90a4ae;font-size:12px;margin:0 0 8px';
    sub.textContent = `Аккаунт: @${tg?.initDataUnsafe?.user?.username || 'ZhdanovAlbert'}`;

    const cur = win.appendChild(document.createElement('p'));
    cur.style.cssText = 'color:#ffd54f;font-size:16px;font-weight:700;margin:0 0 12px';
    cur.textContent = `Текущий баланс: $${Math.floor(state.money).toLocaleString('ru-RU')}`;

    const lbl = win.appendChild(document.createElement('div'));
    lbl.style.cssText = 'color:#cfd8dc;font-size:13px;margin-bottom:6px;text-align:left';
    lbl.textContent = 'Установить баланс (SET):';

    const row = win.appendChild(document.createElement('div'));
    row.style.cssText = 'display:flex;gap:8px;align-items:center;margin-bottom:14px';

    const input = row.appendChild(document.createElement('input'));
    input.type = 'number';
    input.min = '0';
    input.step = '1';
    input.inputMode = 'numeric';
    input.value = String(Math.floor(state.money));
    input.placeholder = 'Сумма в $';
    input.style.cssText = 'flex:1;min-width:0;padding:8px 10px;background:#1c252b;color:#fff;border:2px solid #546e7a;border-radius:8px;font:inherit;font-size:15px';

    const applyMoney = () => {
      const raw = input.value.trim();
      const val = Number(raw);
      if (raw === '' || !Number.isFinite(val) || val < 0) {
        this.showToast('Введите корректное число ≥ 0');
        haptics.notify('error');
        return;
      }
      state.money = Math.floor(val);
      this.save();
      this.syncLeaderboard(true);
      this.updateHtmlHud();
      if (this.menuEl && this.menuOpen) {
        const meta = this.menuEl.querySelector('.menu-meta');
        if (meta) meta.innerHTML = `Ур. ${state.level} • $${Math.floor(state.money)}<br>Бригада: ${state.workers} чел.`;
      }
      this.popHud('.hud-pill.money');
      haptics.notify('success');
      this.showToast(`Баланс установлен: $${Math.floor(state.money).toLocaleString('ru-RU')}`);
      this.renderAdmin();
    };

    input.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyMoney();
      }
    };

    const setBtn = this.btn(row, 'Установить', applyMoney, '#2e7d32');
    setBtn.style.margin = '0';

    this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
  }

  // ---------- Аккаунт Firebase (веб: почта + пароль, облачные сейвы Firestore) ----------
  authTab: 'login' | 'register' = 'login';

  applyCloudSave(rawState: unknown) {
    const res = loadAndSanitizeState(rawState);
    Object.assign(state, res.state);
    ensureCrew();
    this.bag = state.bag;
    if (!isTgMiniApp) safeSetItem(SAVE, JSON.stringify(state));
    this.lastHudSnap = '';
    this.lastShopSnap = '';
    this.lastLvlSnap = '';
    this.lastHotbarSnap = '';
    this.updateHtmlHud();
    this.updateHotbar();
    this.drawLevel();
    this.updateCityBusLabel();
    this.refreshBowBenches();
    this.updateFactoryGate();
    if (this.menuEl && this.menuOpen) this.showMenu();
  }

  renderAuth() {
    if (isTgMiniApp) { this.closeInventory(); return; }
    const win = this.panel('Облачный аккаунт');
    win.style.width = 'min(420px, 94vw)';
    const user = fbGetUser();

    if (user) {
      const card = win.appendChild(document.createElement('div'));
      card.className = 'ui-card green';
      card.style.flexDirection = 'column';
      card.style.alignItems = 'stretch';
      card.style.gap = '6px';
      card.innerHTML =
        `<div style="font-size:12px;color:#90a4ae">Выполнен вход (Firebase Cloud)</div>` +
        `<div style="font-size:15px;font-weight:800;color:#69f0ae;word-break:break-all">${user.email || user.uid}</div>` +
        `<div style="font-size:12px;color:#cfd8dc">Ур. ${state.level} · Баланс: ${fmtUsd(state.money)}</div>`;

      const status = win.appendChild(document.createElement('div'));
      status.style.cssText = 'font-size:12px;color:#90a4ae;min-height:18px;margin:4px 0 8px';
      status.textContent = 'Прогресс автоматически синхронизируется с облаком.';

      const row = win.appendChild(document.createElement('div'));
      row.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;justify-content:center;margin-bottom:8px';

      const pushBtn = this.btn(row, 'Сохранить в облако', async () => {
        pushBtn.disabled = true;
        status.textContent = 'Сохранение в облако...';
        try {
          await fbSaveCloudSaveNow(user.uid, state, user.email, { force: true });
          status.style.color = '#69f0ae';
          status.textContent = 'Сохранение успешно загружено в облако!';
          audio.buy();
          haptics.notify('success');
        } catch (err) {
          status.style.color = '#ff8a80';
          status.textContent = fbErrorText(err);
          audio.error();
        } finally {
          pushBtn.disabled = false;
        }
      }, '#2e7d32');

      const pullBtn = this.btn(row, 'Загрузить из облака', async () => {
        pullBtn.disabled = true;
        status.textContent = 'Загрузка из облака...';
        try {
          const cloud = await fbLoadCloudSave(user.uid);
          if (!cloud) {
            status.style.color = '#ffd54f';
            status.textContent = 'В облаке ещё нет сохранения для этого аккаунта.';
          } else {
            this.applyCloudSave(cloud.state);
            status.style.color = '#69f0ae';
            status.textContent = 'Облачное сохранение загружено!';
            audio.levelUp();
            haptics.notify('success');
            this.showToast('Прогресс загружен из облака!');
            this.renderAuth();
          }
        } catch (err) {
          status.style.color = '#ff8a80';
          status.textContent = fbErrorText(err);
          audio.error();
        } finally {
          pullBtn.disabled = false;
        }
      }, '#1565c0');

      const outBtn = this.btn(row, 'Выйти из аккаунта', async () => {
        outBtn.disabled = true;
        try {
          await fbSaveCloudSaveNow(user.uid, state, user.email).catch(() => {});
          await fbLogout();
          this.showToast('Вы вышли из аккаунта');
          if (this.menuEl && this.menuOpen) this.showMenu();
          if (this.settingsOpen) this.renderSettings();
          this.renderAuth();
        } catch (err) {
          status.style.color = '#ff8a80';
          status.textContent = fbErrorText(err);
          outBtn.disabled = false;
        }
      }, '#546e7a');

      this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
      return;
    }

    const tabs = win.appendChild(document.createElement('div'));
    tabs.className = 'shop-tabs';
    tabs.style.marginBottom = '10px';
    (['login', 'register'] as const).forEach(t => {
      const tb = tabs.appendChild(document.createElement('button'));
      tb.className = `shop-tab${this.authTab === t ? ' active' : ''}`;
      tb.style.padding = '8px 10px';
      tb.style.fontSize = '13px';
      tb.textContent = t === 'login' ? 'Вход' : 'Регистрация';
      tb.onclick = () => { this.authTab = t; this.renderAuth(); };
    });

    const form = win.appendChild(document.createElement('form'));
    form.style.cssText = 'display:flex;flex-direction:column;gap:8px;text-align:left;margin-bottom:8px';
    const inputCss = 'width:100%;box-sizing:border-box;padding:9px 11px;background:#141b21;color:#fff;border:1.5px solid #455a64;border-radius:7px;font:inherit;font-size:14px';

    const emailIn = form.appendChild(document.createElement('input'));
    emailIn.type = 'email';
    emailIn.required = true;
    emailIn.autocomplete = 'email';
    emailIn.placeholder = 'Почта (email)';
    emailIn.style.cssText = inputCss;

    const passIn = form.appendChild(document.createElement('input'));
    passIn.type = 'password';
    passIn.required = true;
    passIn.minLength = 6;
    passIn.autocomplete = this.authTab === 'login' ? 'current-password' : 'new-password';
    passIn.placeholder = 'Пароль (от 6 символов)';
    passIn.style.cssText = inputCss;

    let pass2In: HTMLInputElement | null = null;
    if (this.authTab === 'register') {
      pass2In = form.appendChild(document.createElement('input'));
      pass2In.type = 'password';
      pass2In.required = true;
      pass2In.minLength = 6;
      pass2In.autocomplete = 'new-password';
      pass2In.placeholder = 'Повторите пароль';
      pass2In.style.cssText = inputCss;
    }

    const errEl = form.appendChild(document.createElement('div'));
    errEl.style.cssText = 'font-size:12px;color:#ff8a80;min-height:16px;text-align:center';

    const submitBtn = form.appendChild(document.createElement('button'));
    submitBtn.type = 'submit';
    submitBtn.textContent = this.authTab === 'login' ? 'Войти' : 'Создать аккаунт';
    submitBtn.style.cssText = 'background:#2e7d32;margin:2px 0;padding:10px;font-weight:700';

    form.onsubmit = async (e) => {
      e.preventDefault();
      const email = emailIn.value.trim();
      const pass = passIn.value;
      if (!email || pass.length < 6) {
        errEl.textContent = 'Введите почту и пароль (минимум 6 символов).';
        return;
      }
      if (this.authTab === 'register' && pass2In && pass !== pass2In.value) {
        errEl.textContent = 'Пароли не совпадают.';
        return;
      }
      submitBtn.disabled = true;
      errEl.style.color = '#90a4ae';
      errEl.textContent = this.authTab === 'login' ? 'Выполняется вход...' : 'Регистрация...';
      try {
        if (this.authTab === 'register') {
          const u = await fbRegister(email, pass);
          fbCloudReady = true;
          await fbSaveCloudSaveNow(u.uid, state, u.email).catch(() => {});
          this.showToast('Аккаунт создан! Прогресс сохранён в облако.');
        } else {
          const u = await fbLogin(email, pass);
          const cloud = await fbLoadCloudSave(u.uid).catch(() => null);
          fbCloudReady = true;
          if (cloud) {
            this.applyCloudSave(cloud.state);
            this.showToast('Вход выполнен! Облачное сохранение загружено.');
          } else {
            await fbSaveCloudSaveNow(u.uid, state, u.email).catch(() => {});
            this.showToast('Вход выполнен! Текущий прогресс сохранён в облако.');
          }
        }
        audio.levelUp();
        haptics.notify('success');
        if (this.menuEl && this.menuOpen) this.showMenu();
        if (this.settingsOpen) this.renderSettings();
        this.renderAuth();
      } catch (err) {
        errEl.style.color = '#ff8a80';
        errEl.textContent = fbErrorText(err);
        audio.error();
        haptics.notify('error');
        submitBtn.disabled = false;
      }
    };

    const foot = win.appendChild(document.createElement('div'));
    foot.style.cssText = 'display:flex;gap:8px;justify-content:center;flex-wrap:wrap';
    if (this.authTab === 'login') {
      this.btn(foot, 'Забыли пароль?', async () => {
        const email = emailIn.value.trim();
        if (!email) {
          errEl.style.color = '#ff8a80';
          errEl.textContent = 'Сначала введите почту выше.';
          return;
        }
        try {
          await fbResetPassword(email);
          errEl.style.color = '#69f0ae';
          errEl.textContent = 'Письмо для сброса пароля отправлено на почту.';
        } catch (err) {
          errEl.style.color = '#ff8a80';
          errEl.textContent = fbErrorText(err);
        }
      }, '#455a64');
    }
    this.btn(foot, 'Закрыть', () => this.closeInventory(), '#c62828');
  }

  // ---------- Топ игроков (глобальный рейтинг на Netlify) ----------
  lastLbSyncAt = 0;

  getPlayerIdentity() {
    if (isTgMiniApp && tg?.initData) {
      const u = tg.initDataUnsafe?.user;
      const id = u?.id ? `tg_${u.id}` : '';
      const name = u?.username
        ? `@${u.username}`
        : `${u?.first_name || ''} ${u?.last_name || ''}`.trim() || 'Игрок Telegram';
      return { id, name, initData: tg.initData };
    }
    const fbUser = fbGetUser();
    if (fbUser) {
      const id = `fb_${fbUser.uid.slice(0, 16)}`;
      const emailNick = fbUser.email ? fbUser.email.split('@')[0].slice(0, 20) : '';
      const name = state.playerName.trim() || emailNick || `Игрок ${fbUser.uid.slice(-4)}`;
      return { id, name, initData: '' };
    }
    if (!state.playerId) {
      state.playerId = `brw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      saveState();
    }
    const name = state.playerName.trim() || `Игрок ${state.playerId.slice(-4)}`;
    return { id: state.playerId, name, initData: '' };
  }

  async syncLeaderboard(force = false): Promise<{
    top: { rank: number; id: string; name: string; money: number; level: number }[];
    me: { rank: number; id: string; name: string; money: number; level: number } | null;
    total: number;
  } | null> {
    const now = Date.now();
    if (!force && now - this.lastLbSyncAt < 60000) return null;
    this.lastLbSyncAt = now;
    const ident = this.getPlayerIdentity();
    try {
      const res = await fetch('https://scrap-city-game.netlify.app/.netlify/functions/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: ident.id,
          name: ident.name,
          initData: ident.initData,
          money: Math.floor(state.money),
          level: state.level,
        }),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  renderLeaderboard() {
    this.input.keyboard?.disableGlobalCapture();
    const win = this.panel('Топ игроков');
    win.style.width = 'min(480px,94vw)';
    const ident = this.getPlayerIdentity();
    const fmtMoney = (n: number) => `$${Math.floor(n).toLocaleString('ru-RU')}`;

    const meBox = win.appendChild(document.createElement('div'));
    meBox.className = 'lb-me';
    const meTop = meBox.appendChild(document.createElement('div'));
    meTop.className = 'lb-me-top';
    const meLeft = meTop.appendChild(document.createElement('span'));
    meLeft.textContent = `Вы: ${ident.name}`;
    const meRight = meTop.appendChild(document.createElement('span'));
    meRight.style.color = '#69f0ae';
    meRight.textContent = fmtMoney(state.money);

    if (!isTgMiniApp) {
      const nickRow = meBox.appendChild(document.createElement('div'));
      nickRow.className = 'lb-nick';
      const inp = nickRow.appendChild(document.createElement('input'));
      inp.type = 'text';
      inp.maxLength = 24;
      inp.placeholder = 'Ваш никнейм в топе';
      inp.value = state.playerName;
      const saveNick = this.btn(nickRow, 'Сохранить', () => {
        const clean = inp.value.replace(/[\r\n\t<>]/g, '').trim().slice(0, 24);
        if (clean.length < 2) { this.showToast('Введите никнейм (от 2 символов)'); return; }
        state.playerName = clean;
        this.save();
        audio.buy();
        this.renderLeaderboard();
      }, '#2e7d32');
      saveNick.style.padding = '6px 12px';
      saveNick.style.fontSize = '13px';
    }

    const listEl = win.appendChild(document.createElement('div'));
    listEl.className = 'lb-list';
    listEl.innerHTML = '<div style="text-align:center;padding:18px;color:#90a4ae">Загрузка рейтинга...</div>';

    const actions = win.appendChild(document.createElement('div'));
    actions.style.cssText = 'display:flex;gap:8px;justify-content:center;flex-wrap:wrap';
    this.btn(actions, 'Обновить', () => this.renderLeaderboard(), '#1565c0');
    this.btn(actions, 'Закрыть', () => this.closeInventory(), '#c62828');

    void this.syncLeaderboard(true).then(data => {
      if (!this.invOpen || this.modal !== 'leaderboard') return;
      listEl.replaceChildren();
      if (!data || !Array.isArray(data.top)) {
        listEl.innerHTML = '<div style="text-align:center;padding:18px;color:#ef9a9a">Не удалось загрузить рейтинг. Попробуйте позже.</div>';
        return;
      }
      if (data.me) {
        meLeft.textContent = `#${data.me.rank} • ${data.me.name} (из ${data.total})`;
        meRight.textContent = fmtMoney(data.me.money);
      }
      if (!data.top.length) {
        listEl.innerHTML = '<div style="text-align:center;padding:18px;color:#90a4ae">Рейтинг пока пуст — вы первый!</div>';
        return;
      }
      data.top.forEach(entry => {
        const row = listEl.appendChild(document.createElement('div'));
        const isMe = Boolean(data.me && entry.id === data.me.id) || (Boolean(ident.id) && entry.id === ident.id);
        row.className = `lb-row${entry.rank <= 3 ? ` r${entry.rank}` : ''}${isMe ? ' me' : ''}`;
        const rk = row.appendChild(document.createElement('span'));
        rk.className = 'lb-rank';
        if (entry.rank === 1) rk.innerHTML = uiIcon('medal1', 18);
        else if (entry.rank === 2) rk.innerHTML = uiIcon('medal2', 18);
        else if (entry.rank === 3) rk.innerHTML = uiIcon('medal3', 18);
        else rk.textContent = `#${entry.rank}`;
        const nm = row.appendChild(document.createElement('span'));
        nm.className = 'lb-name';
        nm.textContent = entry.name;
        const lv = row.appendChild(document.createElement('span'));
        lv.className = 'lb-lvl';
        lv.textContent = `Ур. ${entry.level}`;
        const mn = row.appendChild(document.createElement('span'));
        mn.className = 'lb-money';
        mn.textContent = fmtMoney(entry.money);
      });
    });
  }

  renderAchievements() {
    const win = this.panel(`Достижения (${state.ach.length}/${ACHIEVEMENTS.length})`);
    win.style.width = 'min(480px,94vw)';
    const list = win.appendChild(document.createElement('div'));
    list.className = 'ach-list';
    ACHIEVEMENTS.forEach(a => {
      const done = state.ach.includes(a.id);
      const cur = Math.min(a.goal, Math.floor(a.progress()));
      const pct = Math.min(100, Math.round((cur / a.goal) * 100));
      const row = list.appendChild(document.createElement('div'));
      row.className = done ? 'ach-row done' : 'ach-row';
      const top = row.appendChild(document.createElement('div'));
      top.style.cssText = 'display:flex;justify-content:space-between;gap:8px';
      const title = top.appendChild(document.createElement('b'));
      title.style.cssText = 'display:inline-flex;align-items:center;gap:6px';
      title.innerHTML = `${done ? uiIcon('trophy', 15) : ''}<span>${a.title}</span>`;
      const num = top.appendChild(document.createElement('span'));
      num.textContent = `${done ? a.goal : cur}/${a.goal}`;
      const desc = row.appendChild(document.createElement('div'));
      desc.style.color = '#cfd8dc';
      desc.textContent = a.reward ? `${a.desc} (награда: $${a.reward})` : a.desc;
      const bar = row.appendChild(document.createElement('div'));
      bar.className = 'ach-bar';
      const fill = bar.appendChild(document.createElement('i'));
      fill.style.width = `${done ? 100 : pct}%`;
    });
    this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
  }

  canClaimDaily(): boolean {
    return state.daily.last !== localDateStr(0) && Date.now() >= state.maxSeenTime;
  }

  nextDailyStreak(): number {
    return state.daily.last === localDateStr(-1) ? (state.daily.streak % 7) + 1 : 1;
  }

  dailyMoney(base: number): number {
    return Math.round(base * (1 + DAILY_MONEY_LEVEL_SCALE * (state.level - 1)));
  }

  dailyLabel(r: DailyRewardDef): string {
    if (r.kind === 'money') return `$${this.dailyMoney(r.amount)}`;
    if (r.kind === 'cases') return `${r.amount} бокс`;
    if (r.kind === 'lockpicks') return r.amount === 1 ? '1 отмычка' : `${r.amount} отмычки`;
    return 'Энергетик';
  }

  dailyIcon(r: DailyRewardDef): string {
    if (r.kind === 'money') return uiIcon('coins', 18);
    if (r.kind === 'cases') return invSlotIcon('cases', 18);
    if (r.kind === 'lockpicks') return invSlotIcon('lockpicks', 18);
    return uiIcon('bolt', 18);
  }

  maybeOpenDaily() {
    if (!this.canClaimDaily()) {
      this.dailyPending = false;
      return;
    }
    if (this.menuOpen || this.place !== 'city' || this.invOpen || this.settingsOpen || this.buildMenuOpen) return;
    this.dailyPending = false;
    this.openModal('daily');
  }

  claimDaily() {
    if (!this.canClaimDaily()) return;
    const day = this.nextDailyStreak();
    const r = DAILY_REWARDS[day - 1];
    if (r.kind === 'money') state.money += this.dailyMoney(r.amount);
    else if (r.kind === 'cases') state.cases += r.amount;
    else if (r.kind === 'lockpicks') state.lockpicks += r.amount;
    else if (r.kind === 'energy') state.energyMs = Math.min(ENERGY_DURATION_MS * 10, state.energyMs + ENERGY_DURATION_MS * r.amount);
    state.daily.last = localDateStr(0);
    state.daily.streak = day;
    this.dailyPending = false;
    audio.sell();
    this.save();
    this.showToast(`Ежедневная награда (день ${day}): ${this.dailyLabel(r)}!`);
    this.renderDaily();
  }

  renderDaily() {
    const win = this.panel('Ежедневная награда');
    win.style.width = 'min(520px,94vw)';
    const avail = this.canClaimDaily();
    const today = localDateStr(0);
    const claimedToday = state.daily.last === today;
    const activeDay = avail ? this.nextDailyStreak() : state.daily.streak;

    const sub = win.appendChild(document.createElement('div'));
    sub.style.cssText = 'font-size:13px;color:#cfd8dc;margin-bottom:6px';
    if (avail) sub.textContent = `День ${activeDay} из 7 — награда доступна!`;
    else if (claimedToday) sub.textContent = `Награда за сегодня получена (серия: ${state.daily.streak}/7).`;
    else sub.textContent = 'Награда временно недоступна (проверьте системное время).';

    const grid = win.appendChild(document.createElement('div'));
    grid.className = 'daily-grid';
    DAILY_REWARDS.forEach((r, idx) => {
      const day = idx + 1;
      const cell = grid.appendChild(document.createElement('div'));
      const isDone = avail ? day < activeDay : (claimedToday && day <= state.daily.streak);
      const isCur = avail && day === activeDay;
      cell.className = isCur ? 'daily-cell cur' : isDone ? 'daily-cell done' : 'daily-cell';
      cell.innerHTML = `<b>День ${day}</b><div style="margin:5px 0 3px">${this.dailyIcon(r)}</div><div style="font-size:11px">${this.dailyLabel(r)}</div>`;
    });

    const claimBtn = this.btn(win, avail ? 'Забрать' : 'Получено', () => this.claimDaily(), '#2e7d32');
    claimBtn.disabled = !avail;
    this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
  }

  // ---------- Случайные события, Завод и Экспорт/Импорт ----------
  activeEvent: CityEventKey | null = null;
  eventMs = 0;
  nextEventMs = Phaser.Math.Between(EVENT_FIRST_MIN_MS, EVENT_FIRST_MAX_MS);
  buyerObj?: Phaser.GameObjects.Container;
  rainEmitter?: Phaser.GameObjects.Particles.ParticleEmitter;
  factoryBarrier?: Phaser.GameObjects.Rectangle;
  factoryGateText?: Phaser.GameObjects.Text;

  targetPiles() {
    return PILES[state.attention] * (this.activeEvent === 'subbotnik' ? SUBBOTNIK_MULT : 1);
  }

  inFactory(x: number, y: number) {
    return x >= FACTORY_RECT.x && x <= FACTORY_RECT.x + FACTORY_RECT.w &&
      y >= FACTORY_RECT.y && y <= FACTORY_RECT.y + FACTORY_RECT.h;
  }

  updateFactoryGate() {
    const locked = state.level < FACTORY_LEVEL;
    this.factoryBarrier?.setVisible(locked);
    this.factoryGateText?.setVisible(locked);
  }

  startCityEvent(key?: CityEventKey) {
    const k = key ?? Phaser.Utils.Array.GetRandom(EVENT_KEYS);
    const ev = CITY_EVENTS[k];
    this.activeEvent = k;
    this.eventMs = ev.durMs;
    this.buyerObj?.setVisible(k === 'buyer');
    this.applyRain();
    audio.pickup('alu');
    this.showToast(`Событие: ${ev.title}!\n${ev.desc}`);
  }

  endCityEvent() {
    if (!this.activeEvent) return;
    const ended = this.activeEvent;
    this.activeEvent = null;
    this.eventMs = 0;
    this.nextEventMs = Phaser.Math.Between(EVENT_INTERVAL_MIN_MS, EVENT_INTERVAL_MAX_MS);
    this.buyerObj?.setVisible(false);
    this.applyRain();
    if (ended === 'subbotnik') {
      const normalCap = PILES[state.attention];
      const hx = this.hero?.x ?? DEPOT.x, hy = this.hero?.y ?? 830;
      const minR = this.spawnRing()[0];
      const minRSq = minR * minR;
      for (let i = this.piles.length - 1; i >= 0 && this.piles.length > normalCap; i--) {
        const p = this.piles[i];
        const dx = p.x - hx, dy = p.y - hy;
        if (dx * dx + dy * dy >= minRSq) {
          this.recyclePile(p);
          this.piles.splice(i, 1);
        }
      }
    }
  }

  updateCityEvents(dt: number) {
    if (this.menuOpen || this.pauseOpen) return;
    if (this.activeEvent) {
      this.eventMs -= dt;
      if (this.eventMs <= 0) this.endCityEvent();
    } else if (this.place === 'city' && !this.invOpen && !this.settingsOpen) {
      this.nextEventMs -= dt;
      if (this.nextEventMs <= 0) this.startCityEvent();
    }
  }

  applyRain() {
    if (!this.rainEmitter) return;
    const on = this.activeEvent === 'rain' && this.place === 'city';
    this.rainEmitter.setVisible(on);
    if (on) {
      if (!this.rainEmitter.emitting) { this.rainEmitter.start(); this.rainEmitter.fastForward(1200); }
    } else {
      this.rainEmitter.stop();
      this.rainEmitter.killAll();
    }
  }

  renderSaveIO() {
    this.save();
    const win = this.panel('Сохранение');
    win.style.width = 'min(480px,94vw)';
    const info = win.appendChild(document.createElement('div'));
    info.style.cssText = 'font-size:12px;color:#cfd8dc;margin-bottom:8px';
    info.textContent = 'Скопируйте строку для резервной копии или вставьте сохранённую строку ниже и нажмите «Импортировать».';

    const ta = win.appendChild(document.createElement('textarea'));
    ta.rows = 5;
    ta.style.cssText = 'width:100%;box-sizing:border-box;background:#1c252b;color:#e0f7fa;border:2px solid #546e7a;padding:6px;font:12px monospace;resize:vertical';
    ta.value = encodeSave(JSON.stringify(state));
    ta.onfocus = () => ta.select();

    const msg = win.appendChild(document.createElement('div'));
    msg.style.cssText = 'font-size:12px;min-height:18px;margin:6px 0';

    const row = win.appendChild(document.createElement('div'));
    this.btn(row, 'Скопировать', () => {
      const val = encodeSave(JSON.stringify(state));
      ta.value = val;
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(val).then(
          () => { msg.style.color = '#69f0ae'; msg.textContent = 'Скопировано в буфер обмена!'; },
          () => { ta.select(); document.execCommand('copy'); msg.style.color = '#69f0ae'; msg.textContent = 'Скопировано!'; },
        );
      } else {
        ta.select();
        document.execCommand('copy');
        msg.style.color = '#69f0ae';
        msg.textContent = 'Скопировано!';
      }
    }, '#1565c0');

    this.btn(row, 'Импортировать', () => {
      try {
        const decoded = decodeSave(ta.value);
        const parsed = JSON.parse(decoded);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('not object');
        }
        const keys = ['money', 'bag', 'level', 'capacity', 'workers', 'boxes'];
        if (!keys.some(k => k in parsed)) {
          throw new Error('no save keys');
        }
        this.resetting = true;
        const importedJson = JSON.stringify(parsed);
        if (isTgMiniApp) {
          cloudPush(importedJson, true, () => window.location.reload());
          return;
        }
        if (!safeSetItem(SAVE, importedJson)) {
          this.resetting = false;
          msg.style.color = '#ff5252';
          msg.textContent = 'Ошибка записи в localStorage.';
          return;
        }
        try { localStorage.removeItem(BOX_KEY); } catch { /* ignore */ }
        window.location.reload();
      } catch {
        msg.style.color = '#ff5252';
        msg.textContent = 'Неверный формат строки сохранения.';
      }
    }, '#2e7d32');

    this.btn(win, 'Закрыть', () => this.closeInventory(), '#c62828');
  }

  // ---------- Настройки (полноэкранная HTML-страница с вкладками слева) и ESC-меню ----------
  settingsOpen = false;
  setEl!: HTMLDivElement;
  setTab: 'audio' | 'gfx' | 'save' = 'audio';

  buildSettings() {
    if (!this.setEl) {
      this.setEl = document.createElement('div');
      this.setEl.className = 'set-page';
      document.body.appendChild(this.setEl);
    }

    if (!this.pauseEl) {
      this.pauseEl = document.createElement('div');
      this.pauseEl.className = 'pause-page';
      document.body.appendChild(this.pauseEl);
    }
    this.layoutSettings();
  }

  openPause() {
    this.closeBuildMenu();
    this.cancelPlacing();
    this.joyPointerId = null;
    this.joyVec = { x: 0, y: 0 };
    this.resetJoyVisual();
    this.pauseOpen = true;
    this.input.enabled = false;
    this.layoutUI();

    this.pauseEl.replaceChildren();
    const wrap = this.pauseEl.appendChild(document.createElement('div'));
    wrap.className = 'pause-wrap';
    const title = wrap.appendChild(document.createElement('h1'));
    title.className = 'pause-title';
    title.textContent = 'ПАУЗА';

    const list = wrap.appendChild(document.createElement('nav'));
    list.className = 'pause-list';

    const mk = (text: string, act: () => void) => {
      const b = list.appendChild(document.createElement('button'));
      b.className = 'pause-item';
      b.textContent = text;
      b.onclick = act;
    };
    mk('ПРОДОЛЖИТЬ', () => this.closePause());
    mk('НАСТРОЙКИ', () => {
      this.returnToPause = true;
      this.pauseOpen = false;
      this.pauseEl.style.display = 'none';
      this.openSettings();
    });
    mk('СОХРАНИТЬ ИГРУ', () => {
      this.save();
      this.showToast('Игра сохранена');
    });
    mk(`ДОСТИЖЕНИЯ (${state.ach.length}/${ACHIEVEMENTS.length})`, () => {
      this.openModal('ach');
    });
    mk('ТОП ИГРОКОВ', () => {
      this.openModal('leaderboard');
    });
    if (!isTgMiniApp) {
      mk(fbGetUser() ? 'АККАУНТ' : 'ВОЙТИ / АККАУНТ', () => {
        this.openModal('auth');
      });
    }
    if (isAdminUser()) {
      mk('АДМИН-ПАНЕЛЬ', () => {
        this.openModal('admin');
      });
    }
    mk('ВЫЙТИ В МЕНЮ', () => {
      this.save();
      this.pauseOpen = false;
      this.pauseEl.style.display = 'none';
      if (this.homeEl) this.homeEl.style.display = 'none';
      if (this.driving >= 0) this.exitCar(true);
      if (this.place === 'lift' || this.place === 'hall' || this.place === 'forest' || isInterior(this.place)) {
        this.place = 'city';
        this.floor = 1;
        this.cameras.main.setBounds(0, 0, this.W, this.H).startFollow(this.hero, true, 0.1, 0.1);
        this.hero.setPosition(HOUSE_DOOR.x, HOUSE_DOOR.y + 45).setScale(1);
      }
      this.showMenu();
    });

    this.pauseEl.style.display = 'flex';
  }

  closePause() {
    this.pauseOpen = false;
    if (this.pauseEl) this.pauseEl.style.display = 'none';
    this.input.enabled = isPlayPlace(this.place);
    this.layoutUI();
  }

  openSettings() {
    this.closeBuildMenu();
    this.cancelPlacing();
    this.joyPointerId = null;
    this.joyVec = { x: 0, y: 0 };
    this.resetJoyVisual();
    this.settingsOpen = true;
    this.cameras.main.setVisible(false);
    this.input.enabled = false;
    this.layoutUI();
    this.renderSettings();
    this.setEl.style.display = 'flex';
  }

  closeSettings() {
    this.disarmReset();
    this.settingsOpen = false;
    if (this.setEl) this.setEl.style.display = 'none';
    if (this.returnToMenu) {
      this.returnToMenu = false;
      this.showMenu();
    } else if (this.returnToPause) {
      this.returnToPause = false;
      this.cameras.main.setVisible(true);
      this.openPause();
    } else {
      this.cameras.main.setVisible(true);
      this.input.enabled = isPlayPlace(this.place);
      this.layoutUI();
    }
  }

  renderSettings() {
    if (!this.setEl) return;
    this.setEl.replaceChildren();
    const shell = this.setEl.appendChild(document.createElement('div'));
    shell.className = 'set-shell';

    const head = shell.appendChild(document.createElement('div'));
    head.className = 'set-head';
    head.appendChild(document.createElement('h2')).textContent = 'Настройки';
    const back = head.appendChild(document.createElement('button'));
    back.className = 'set-back';
    back.textContent = this.returnToMenu ? '← В меню' : '← Назад';
    back.onclick = () => this.closeSettings();

    const layout = shell.appendChild(document.createElement('div'));
    layout.className = 'set-layout';

    const tabs = layout.appendChild(document.createElement('div'));
    tabs.className = 'set-tabs';
    ([
      ['audio', 'Звук'],
      ['gfx', 'Графика'],
      ['save', 'Сохранение'],
    ] as const).forEach(([key, title]) => {
      const t = tabs.appendChild(document.createElement('button'));
      t.className = `set-tab${this.setTab === key ? ' active' : ''}`;
      t.textContent = title;
      t.onclick = () => { this.setTab = key; this.renderSettings(); };
    });

    const body = layout.appendChild(document.createElement('div'));
    body.className = 'set-body';

    const addRow = (title: string, desc: string, ctrl: HTMLElement) => {
      const r = body.appendChild(document.createElement('div'));
      r.className = 'set-row';
      const info = r.appendChild(document.createElement('div'));
      info.className = 'set-row-info';
      info.appendChild(document.createElement('b')).textContent = title;
      if (desc) info.appendChild(document.createElement('small')).textContent = desc;
      r.appendChild(ctrl);
    };

    const toggleBtn = (on: boolean, act: () => void) => {
      const b = document.createElement('button');
      b.className = `set-btn ${on ? 'on' : 'off'}`;
      b.textContent = on ? 'ВКЛ' : 'ВЫКЛ';
      b.onclick = () => { act(); this.renderSettings(); };
      return b;
    };

    if (this.setTab === 'audio') {
      addRow('Звук', 'Включить или отключить весь звук в игре', toggleBtn(!state.muted, () => {
        state.muted = !state.muted;
        audio.init();
        audio.syncVolumes();
        if (!state.muted) audio.sell();
        haptics.select();
        this.save();
      }));

      const makeVolRow = (label: string, desc: string, getVal: () => number, onChange: (v: number) => void) => {
        const volWrap = document.createElement('div');
        volWrap.className = 'set-vol';
        const cur = getVal();
        const apply = (v: number) => {
          const clamped = Phaser.Math.Clamp(Math.round(v * 10) / 10, 0, 1);
          onChange(clamped);
          haptics.select();
          this.save();
          this.renderSettings();
        };
        const minus = volWrap.appendChild(document.createElement('button'));
        minus.textContent = '−';
        minus.onclick = () => apply(getVal() - 0.1);
        const range = volWrap.appendChild(document.createElement('input'));
        range.type = 'range'; range.min = '0'; range.max = '100'; range.step = '10';
        range.value = String(Math.round(cur * 100));
        range.onchange = () => apply(Number(range.value) / 100);
        const plus = volWrap.appendChild(document.createElement('button'));
        plus.textContent = '+';
        plus.onclick = () => apply(getVal() + 0.1);
        addRow(`${label}: ${Math.round(cur * 100)}%`, desc, volWrap);
      };

      makeVolRow('Общая громкость', 'Общий уровень звука', () => state.volume, v => {
        state.volume = v;
        if (v > 0) state.muted = false;
        audio.init();
        audio.syncVolumes();
        audio.pickup('copper');
      });

      makeVolRow('Музыка', 'Фоновая музыка в меню, городе и квартире', () => state.musicVol, v => {
        state.musicVol = v;
        if (v > 0) state.muted = false;
        audio.init();
        audio.syncVolumes();
      });

      makeVolRow('Эффекты и эмбиент', 'Звуки действий, шагов, дождя и станков', () => state.sfxVol, v => {
        state.sfxVol = v;
        if (v > 0) state.muted = false;
        audio.init();
        audio.syncVolumes();
        audio.pickup('alu');
      });

      addRow('Вибрация', 'Тактильный отклик в Telegram Mini App', toggleBtn(state.haptics, () => {
        state.haptics = !state.haptics;
        if (state.haptics) haptics.select();
        this.save();
      }));
    } else if (this.setTab === 'gfx') {
      addRow('Визуальные эффекты', 'Пиксельные частицы, искры станков и тряска камеры', toggleBtn(state.vfx, () => {
        state.vfx = !state.vfx;
        if (!state.vfx) this.clearVfx();
        haptics.select();
        this.save();
      }));
      addRow('Снежный город', 'Покрыть кварталы и крыши снегом', toggleBtn(state.snowCover, () => {
        state.snowCover = !state.snowCover; this.applySnow(); this.save();
      }));
      addRow('Снегопад', 'Падающие снежинки на экране', toggleBtn(state.snowfall, () => {
        state.snowfall = !state.snowfall; this.applySnow(); this.save();
      }));
      addRow('Сглаживание текста', 'Сглаживает шрифты (спрайты всегда чёткие)', toggleBtn(state.antialias, () => {
        state.antialias = !state.antialias;
        this.applyAntialias();
        this.save();
        this.showToast(state.antialias
          ? 'Сглаживание текста включено (спрайты всегда чёткие)'
          : 'Сглаживание текста выключено (спрайты всегда чёткие)');
      }));
      addRow('Эко-режим (30 FPS)', 'Снижает нагрузку на батарею (перезагрузка)', toggleBtn(state.ecoMode, () => {
        state.ecoMode = !state.ecoMode; this.save(); window.location.reload();
      }));
    } else {
      const mpStatus = this.mpClient?.getStatus() ?? 'connecting';
      const statusTxt = mpStatus === 'trystero'
        ? 'Активен: P2P (Trystero, безлимит)'
        : mpStatus === 'supabase-fallback'
          ? 'Активен: Supabase (авто-переход)'
          : mpStatus === 'supabase'
            ? 'Активен: Supabase Realtime'
            : 'Подключение...';
      const mpBtn = document.createElement('button');
      mpBtn.className = state.mpMode === 'trystero' ? 'set-btn on' : 'set-btn';
      mpBtn.textContent = state.mpMode === 'trystero' ? 'Trystero' : 'Supabase';
      mpBtn.onclick = () => {
        state.mpMode = state.mpMode === 'trystero' ? 'supabase' : 'trystero';
        this.save();
        this.presenceLastPlace = '';
        this.initMultiplayer();
        this.renderSettings();
      };
      addRow('Мультиплеер', `${statusTxt}. По умолчанию Trystero с авто-переходом на Supabase`, mpBtn);

      if (!isTgMiniApp) {
        const fbUser = fbGetUser();
        const authBtn = document.createElement('button');
        authBtn.className = fbUser ? 'set-btn on' : 'set-btn';
        authBtn.textContent = fbUser ? 'Управление' : 'Войти';
        authBtn.onclick = () => this.openModal('auth');
        addRow(
          'Облачный аккаунт',
          fbUser ? `Вход: ${fbUser.email || fbUser.uid} (облачные сейвы включены)` : 'Войдите по почте и паролю для синхронизации между устройствами',
          authBtn,
        );

        const ioBtn = document.createElement('button');
        ioBtn.className = 'set-btn teal';
        ioBtn.textContent = 'Открыть';
        ioBtn.onclick = () => this.openModal('saveIO');
        addRow('Экспорт / импорт', 'Скопировать резервную копию или загрузить сохранение', ioBtn);
      }

      const rstBtn = document.createElement('button');
      rstBtn.className = 'set-btn warn';
      rstBtn.textContent = this.resetArmed ? 'Точно? Нажми ещё раз' : 'Сбросить';
      rstBtn.onclick = () => { this.resetProgress(); this.renderSettings(); };
      addRow('Сброс прогресса', 'Удалить весь прогресс и начать заново', rstBtn);
    }
  }

  layoutSettings() {
    if (!this.settingsOpen) this.disarmReset();
  }

  // ---------- Снег (запечён в CanvasTexture + лёгкий снегопад) ----------
  snowLayer?: Phaser.GameObjects.Image;
  snowRoofs?: Phaser.GameObjects.Container;
  buildingRects: { x: number; y: number; w: number; h: number; roofH: number }[] = [];
  treePos: { x: number; y: number; s: number }[] = [];
  benchDecor: { x: number; y: number }[] = [];
  convG?: Phaser.GameObjects.Graphics;
  convOffset = 0;
  convItems: { img: Phaser.GameObjects.Image; line: number; t: number; speed: number }[] = [];
  snowEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  snowZone = new Phaser.Geom.Rectangle(0, -10, 800, 1);

  factoryConveyorDefs() {
    const fr = FACTORY_RECT;
    return [
      { x: fr.x + 276, y: fr.y + 196, w: 184, h: 36, dir: 'right' as const },
      { x: fr.x + fr.w - 168, y: fr.y + 310, w: 36, h: 250, dir: 'down' as const },
      { x: fr.x + 256, y: fr.y + fr.h - 156, w: 264, h: 36, dir: 'right' as const },
    ];
  }

  buildFactoryConveyors() {
    if (!this.textures.exists('conv-fridge')) {
      const c = document.createElement('canvas');
      c.width = 20; c.height = 24;
      const g = c.getContext('2d')!;
      g.imageSmoothingEnabled = false;
      const px = (x: number, y: number, w: number, h: number, col: string) => {
        g.fillStyle = col; g.fillRect(x * 2, y * 2, w * 2, h * 2);
      };
      px(0, 0, 10, 12, '#18202c');
      px(1, 1, 8, 10, '#dce6f2');
      px(1, 1, 8, 2, '#f4f8ff');
      px(1, 5, 8, 1, '#7c8ea3');
      px(7, 2, 1, 2, '#54667a');
      px(7, 7, 1, 3, '#54667a');
      px(1, 10, 8, 1, '#9eb0c4');
      this.textures.addCanvas('conv-fridge', c)?.setFilter(Phaser.Textures.FilterMode.NEAREST);
    }
    if (!this.textures.exists('conv-part')) {
      const c = document.createElement('canvas');
      c.width = 18; c.height = 18;
      const g = c.getContext('2d')!;
      g.imageSmoothingEnabled = false;
      const px = (x: number, y: number, w: number, h: number, col: string) => {
        g.fillStyle = col; g.fillRect(x * 2, y * 2, w * 2, h * 2);
      };
      px(0, 0, 9, 9, '#18202c');
      px(1, 1, 7, 7, '#6b7c8f');
      px(2, 2, 5, 2, '#9db0c4');
      px(2, 5, 3, 2, '#d28640');
      px(6, 5, 1, 2, '#2b3644');
      this.textures.addCanvas('conv-part', c)?.setFilter(Phaser.Textures.FilterMode.NEAREST);
    }
    this.convG = this.add.graphics().setDepth(2.4);
    this.convItems = [];
    const lines = this.factoryConveyorDefs();
    lines.forEach((ln, idx) => {
      const count = idx === 2 ? 4 : 3;
      for (let i = 0; i < count; i++) {
        const tex = i % 3 === 1 ? 'conv-part' : 'conv-fridge';
        const img = this.add.image(ln.x, ln.y, tex).setDepth(2.6);
        this.convItems.push({ img, line: idx, t: i / count, speed: idx === 1 ? 0.16 : 0.2 });
      }
    });
    this.updateFactoryConveyors(0);
  }

  convLastStep = -1;
  convLinesCache: { x: number; y: number; w: number; h: number; dir: 'right' | 'down' }[] = [];

  updateFactoryConveyors(dt: number) {
    if (!this.convG) return;
    const vis = this.place === 'city';
    if (this.convG.visible !== vis) {
      this.convG.setVisible(vis);
      if (!vis) {
        for (let i = 0; i < this.convItems.length; i++) this.convItems[i].img.setVisible(false);
      }
    }
    if (!vis) return;
    const cam = this.cameras.main.worldView;
    const inView = cam.bottom >= FACTORY_RECT.y - 80 && cam.left <= FACTORY_RECT.x + FACTORY_RECT.w + 80;
    if (!inView && dt > 0) return;

    if (!this.convLinesCache.length) this.convLinesCache = this.factoryConveyorDefs();
    const lines = this.convLinesCache;
    this.convOffset = (this.convOffset + dt * 0.04) % 12;
    const step = Math.floor(this.convOffset);
    if (step !== this.convLastStep || dt === 0) {
      this.convLastStep = step;
      const g = this.convG.clear();
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        if (ln.dir === 'right') {
          g.fillStyle(0x232d3a, 1).fillRect(ln.x + 8, ln.y + 6, ln.w - 16, ln.h - 12);
          g.fillStyle(0x3f4f63, 1);
          for (let sx = ln.x + 8 + step; sx < ln.x + ln.w - 10; sx += 12) {
            g.fillRect(sx, ln.y + 8, 4, ln.h - 16);
          }
        } else {
          g.fillStyle(0x232d3a, 1).fillRect(ln.x + 6, ln.y + 8, ln.w - 12, ln.h - 16);
          g.fillStyle(0x3f4f63, 1);
          for (let sy = ln.y + 8 + step; sy < ln.y + ln.h - 10; sy += 12) {
            g.fillRect(ln.x + 8, sy, ln.w - 16, 4);
          }
        }
      }
    }

    for (let i = 0; i < this.convItems.length; i++) {
      const it = this.convItems[i];
      const ln = lines[it.line];
      it.t = (it.t + (dt / 1000) * it.speed) % 1;
      if (ln.dir === 'right') {
        const x = ln.x + 16 + it.t * (ln.w - 32);
        const y = ln.y + ln.h / 2 - 2;
        it.img.setPosition(Math.round(x), Math.round(y)).setVisible(true);
      } else {
        const x = ln.x + ln.w / 2;
        const y = ln.y + 16 + it.t * (ln.h - 32);
        it.img.setPosition(Math.round(x), Math.round(y)).setVisible(true);
      }
    }
  }

  drawPixelTree(ctx: CanvasRenderingContext2D, rawX: number, rawY: number, scale = 1, snowy = false) {
    const snap = (v: number) => Math.round(v / 2) * 2;
    const x = snap(rawX), y = snap(rawY);
    const u = Math.max(2, Math.round(2 * scale / 2) * 2);
    const p = (dx: number, dy: number, rw: number, rh: number, col: string) => {
      ctx.fillStyle = col;
      ctx.fillRect(x + dx * u, y + dy * u, rw * u, rh * u);
    };
    const O = '#18202c';
    // Падающая тень
    p(-6, 5, 13, 3, 'rgba(12, 18, 28, 0.3)');
    // Ствол дерева
    p(-2, 2, 4, 5, O);
    p(-1, 3, 2, 3, '#6b4a36');
    p(-1, 3, 1, 3, '#8c6348');
    // 3 яруса хвои (как на референсе)
    // Нижний ярус
    p(-8, -2, 16, 6, O);
    p(-7, -1, 14, 4, '#1b3a36');
    p(-6, -1, 12, 3, '#2b594e');
    p(-5, -1, 8, 2, '#3d7865');
    // Средний ярус
    p(-7, -6, 14, 5, O);
    p(-6, -5, 12, 4, '#1e423c');
    p(-5, -5, 10, 3, '#2f6356');
    p(-4, -5, 7, 2, '#45856f');
    // Верхний ярус
    p(-5, -10, 10, 5, O);
    p(-4, -9, 8, 4, '#244d45');
    p(-3, -9, 6, 3, '#377060');
    p(-2, -9, 4, 2, '#4f947c');
    p(-3, -11, 6, 2, O);
    p(-2, -10, 4, 1, '#4f947c');

    if (snowy) {
      // Пышные пиксельные снежные шапки на каждом ярусе (как на референсе!)
      // Верхушка
      p(-4, -10, 8, 3, '#e8f1fc');
      p(-3, -11, 6, 2, '#f7fbff');
      p(-4, -8, 8, 1, '#a9c1df');
      // Средний ярус
      p(-6, -6, 12, 2, '#e8f1fc');
      p(-5, -6, 10, 1, '#f7fbff');
      p(-6, -4, 3, 1, '#b8cde8'); p(-1, -4, 4, 1, '#b8cde8'); p(4, -4, 2, 1, '#b8cde8');
      // Нижний ярус
      p(-7, -2, 14, 2, '#e5effb');
      p(-6, -2, 12, 1, '#f5faff');
      p(-7, 0, 4, 1, '#aec5e2'); p(-1, 0, 4, 1, '#aec5e2'); p(4, 0, 3, 1, '#aec5e2');
    }
  }

  drawPixelBench(ctx: CanvasRenderingContext2D, rawX: number, rawY: number, snowy = false) {
    const x = Math.round(rawX / 2) * 2, y = Math.round(rawY / 2) * 2;
    const p = (dx: number, dy: number, rw: number, rh: number, col: string) => {
      ctx.fillStyle = col;
      ctx.fillRect(x + dx * 2, y + dy * 2, rw * 2, rh * 2);
    };
    p(-6, 4, 14, 2, 'rgba(12, 18, 28, 0.3)');
    // Тёмный контур и железные ножки/подлокотники
    p(-7, -3, 14, 7, '#18202c');
    p(-6, 3, 2, 2, '#18202c'); p(4, 3, 2, 2, '#18202c');
    // Деревянная спинка и сиденье
    p(-6, -2, 12, 2, '#a66f46');
    p(-6, -2, 12, 1, '#c48a5b');
    p(-6, 1, 12, 2, '#8a5937');
    p(-6, 1, 12, 1, '#ad744a');
    // Боковины
    p(-6, -2, 1, 5, '#2b3644'); p(5, -2, 1, 5, '#2b3644');
    if (snowy) {
      p(-6, -3, 12, 1, '#e8f1fc');
      p(-5, -2, 6, 1, '#c6d8ee');
    }
  }

  buildSnowRoofs() {
    if (this.snowRoofs) return;
    const makeCap = (key: string, w: number, h: number) => {
      if (this.textures.exists(key)) return;
      const sc = 2;
      const c = document.createElement('canvas');
      c.width = w * sc; c.height = h * sc;
      const g = c.getContext('2d')!;
      g.imageSmoothingEnabled = false;
      const px = (x: number, y: number, rw: number, rh: number, col: string) => {
        g.fillStyle = col;
        g.fillRect(x * sc, y * sc, rw * sc, rh * sc);
      };
      // Тёмный контур сверху и по бокам
      px(0, 0, w, 1, '#18202c');
      // Основная снежная шапка крыши
      px(1, 1, w - 2, h - 3, '#e9f2fc');
      px(2, 1, w - 4, 2, '#f7fbff');
      // Мягкая голубоватая тень в нижней части сугроба
      px(1, h - 4, w - 2, 2, '#b9cde6');
      px(1, h - 2, w - 2, 1, '#8ea7c9');
      // Пиксельные «фестоны» нависающего снега по нижнему краю
      for (let x = 2; x < w - 4; x += 7) {
        const drop = (x % 14 === 2) ? 2 : 1;
        px(x, h - 2, 4, drop, '#dbe7f7');
        px(x, h - 2 + drop, 4, 1, '#8ea7c9');
      }
      this.textures.addCanvas(key, c)?.setFilter(Phaser.Textures.FilterMode.NEAREST);
    };
    makeCap('snow-cap-depot', 78, 12);
    makeCap('snow-cap-kiosk', 34, 7);
    makeCap('snow-cap-park', 36, 7);
    makeCap('snow-cap-garage', 42, 9);

    const items: Phaser.GameObjects.Image[] = [];
    items.push(this.add.image(DEPOT.x, DEPOT.y - 38, 'snow-cap-depot').setOrigin(0.5, 0.5));
    items.push(this.add.image(KIOSK.x, KIOSK.y - 19, 'snow-cap-kiosk').setOrigin(0.5, 0.5));
    items.push(this.add.image(PARK_KIOSK.x, PARK_KIOSK.y - 18, 'snow-cap-park').setOrigin(0.5, 0.5));
    GARAGES.forEach(gr => {
      items.push(this.add.image(gr.x, gr.y - 23, 'snow-cap-garage').setOrigin(0.5, 0.5));
    });
    this.snowRoofs = this.add.container(0, 0, items).setDepth(3.6);
  }

  createSnowTexture() {
    if (this.snowLayer) return;
    const scale = 0.5;
    const key = 'snow-map';
    if (!this.textures.exists(key)) {
      const tw = Math.ceil(this.W * scale), th = Math.ceil(this.H * scale);
      const tex = this.textures.createCanvas(key, tw, th)!;
      const ctx = tex.getContext();
      ctx.imageSmoothingEnabled = false;
      ctx.scale(scale, scale);

      const snap = (v: number) => Math.round(v / 2) * 2;
      const rw = ROAD;
      const rng = new Phaser.Math.RandomDataGenerator(['snow-v2']);

      // 1. Заснеженные тротуары и дворы кварталов (дороги остаются тёмным контрастным асфальтом, как на референсе)
      COLS.forEach(([x0, x1]) => ROWS.forEach(([y0, y1]) => {
        const bw = x1 - x0, bh = y1 - y0;
        ctx.fillStyle = '#d8e4f5';
        ctx.fillRect(x0, y0, bw, bh);
        // Более светлый внутренний снег
        ctx.fillStyle = '#e8f0fc';
        ctx.fillRect(x0 + 6, y0 + 6, Math.max(0, bw - 12), Math.max(0, bh - 12));
        // Голубовато-серый бордюр по периметру квартала
        ctx.fillStyle = '#8fa4c2';
        ctx.fillRect(x0, y0, bw, 4);
        ctx.fillRect(x0, y1 - 4, bw, 4);
        ctx.fillRect(x0, y0, 4, bh);
        ctx.fillRect(x1 - 4, y0, 4, bh);
      }));

      // 2. Пиксельные сугробы вдоль краёв дорог (заходят на 4-8px на асфальт)
      VX.forEach(v => {
        for (let y = 0; y < CITY_AREA_H; y += 22) {
          if (HY.some(h => Math.abs(y - h) < rw * 0.72)) continue;
          const wL = 4 + Math.floor(rng.frac() * 6);
          const wR = 4 + Math.floor(rng.frac() * 6);
          ctx.fillStyle = '#dce7f7';
          ctx.fillRect(v - rw / 2, y, wL, 14);
          ctx.fillRect(v + rw / 2 - wR, y + 6, wR, 14);
          ctx.fillStyle = '#9bb2d4';
          ctx.fillRect(v - rw / 2 + wL - 2, y, 2, 14);
          ctx.fillRect(v + rw / 2 - wR, y + 6, 2, 14);
        }
      });
      HY.forEach(h => {
        for (let x = 0; x < this.W; x += 22) {
          if (VX.some(v => Math.abs(x - v) < rw * 0.72)) continue;
          const hT = 4 + Math.floor(rng.frac() * 6);
          const hB = 4 + Math.floor(rng.frac() * 6);
          ctx.fillStyle = '#dce7f7';
          ctx.fillRect(x, h - rw / 2, 14, hT);
          ctx.fillRect(x + 6, h + rw / 2 - hB, 14, hB);
          ctx.fillStyle = '#9bb2d4';
          ctx.fillRect(x, h - rw / 2 + hT - 2, 14, 2);
        }
      });

      // 3. Южная зона: парк, лес и двор завода
      const pr = PARK_RECT, fr = FACTORY_RECT;
      // Лес и фон юга
      ctx.fillStyle = '#cfe0f4';
      ctx.fillRect(0, CITY_AREA_H + rw / 2, this.W, this.H - (CITY_AREA_H + rw / 2));
      // Парк: чистый зимний снег с лёгким оттенком дорожек
      ctx.fillStyle = '#dce8f7';
      ctx.fillRect(pr.x, pr.y, pr.w, pr.h);
      ctx.fillStyle = '#c4d5ec';
      ctx.fillRect(1375, pr.y, 50, pr.h);
      ctx.fillRect(1775, pr.y, 50, pr.h);
      ctx.fillRect(pr.x + 80, pr.y + 90, pr.w - 160, 44);
      ctx.fillRect(pr.x + 80, pr.y + pr.h - 134, pr.w - 160, 44);
      ctx.fillRect(pr.x + 80, pr.y + 90, 44, pr.h - 180);
      ctx.fillRect(pr.x + pr.w - 124, pr.y + 90, 44, pr.h - 180);
      ctx.fillRect(pr.x + 80, pr.y + pr.h / 2 - 22, pr.w - 160, 44);
      // Двор завода холодильников — полностью очищаем от сплошного снега (бетон, разметка, паллеты и конвейеры остаются чёткими; снег будет только на крышах цехов)
      ctx.clearRect(fr.x, fr.y, fr.w, fr.h);

      // 4. Пиксельные складки и сугробы на снегу (ступенчатые прямоугольники вместо мутных овалов)
      for (let i = 0; i < 420; i++) {
        const sx = snap(rng.frac() * this.W), sy = snap(rng.frac() * this.H);
        const inBlock = COLS.some(([x0, x1]) => sx >= x0 + 8 && sx <= x1 - 36) && ROWS.some(([y0, y1]) => sy >= y0 + 8 && sy <= y1 - 16);
        const inFactory = sx >= fr.x - 24 && sx <= fr.x + fr.w + 24 && sy >= fr.y - 16 && sy <= fr.y + fr.h + 16;
        const inSouth = sy > CITY_AREA_H + rw / 2 + 12 && !inFactory;
        if (inBlock || inSouth) {
          const dw = snap(14 + rng.frac() * 28);
          const dh = snap(4 + rng.frac() * 6);
          ctx.fillStyle = '#f5f9ff';
          ctx.fillRect(sx, sy, dw, dh);
          ctx.fillStyle = '#b9cde6';
          ctx.fillRect(sx + 2, sy + dh, dw - 2, 2);
        }
      }

      // 5. ВЫРЕЗАЕМ ВСЕ ЗДАНИЯ, КОНВЕЙЕРЫ И ПРУД, чтобы фасады, светящиеся окна и завод были чёткими!
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000';
      this.buildingRects.forEach(b => {
        ctx.fillRect(b.x - 2, b.y - 2, b.w + 10, b.h + 10);
      });
      this.factoryConveyorDefs().forEach(ln => {
        ctx.fillRect(ln.x - 4, ln.y - 4, ln.w + 8, ln.h + 8);
      });
      // Пруд тоже не заметаем (вода + берег)
      ctx.beginPath();
      ctx.ellipse(PARK_POND.x, PARK_POND.y, PARK_POND.rx + 18, PARK_POND.ry + 18, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';

      // Лёгкий зимний иней и снежный берег у озера
      ctx.strokeStyle = '#e6f0fc';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.ellipse(PARK_POND.x, PARK_POND.y, PARK_POND.rx + 16, PARK_POND.ry + 16, 0, 0, Math.PI * 2);
      ctx.stroke();

      // 6. Кладём чёткую пиксельную снежную шапку ТОЛЬКО на крыши городских зданий (цеха внутри завода холодильников не заснежаем)
      this.buildingRects.forEach(b => {
        if (b.x >= fr.x && b.x < fr.x + fr.w && b.y >= fr.y) return;
        const rx = b.x + 4, ry = b.y + 4;
        const rw2 = Math.max(8, b.w - 8);
        const rh2 = Math.max(10, b.roofH - 6);
        // Основной покров крыши
        ctx.fillStyle = '#e7f0fc';
        ctx.fillRect(rx, ry, rw2, rh2);
        // Светлый блик сверху-слева
        ctx.fillStyle = '#f6faff';
        ctx.fillRect(rx + 2, ry + 2, Math.max(4, rw2 - 4), Math.min(6, rh2 - 4));
        // Голубоватая тень снега у нижнего и правого края крыши
        ctx.fillStyle = '#bfd2ea';
        ctx.fillRect(rx, ry + rh2 - 6, rw2, 4);
        ctx.fillStyle = '#8fa7c8';
        ctx.fillRect(rx, ry + rh2 - 2, rw2, 2);
        // Нависающие пиксельные фестоны снега по карнизу (как на референсе слева)
        for (let sx = rx + 4; sx < rx + rw2 - 10; sx += 16) {
          const drop = (sx % 32 === 4) ? 6 : 4;
          ctx.fillStyle = '#dce8f8';
          ctx.fillRect(sx, ry + rh2 - 2, 8, drop);
          ctx.fillStyle = '#8fa7c8';
          ctx.fillRect(sx, ry + rh2 - 2 + drop, 8, 2);
        }
      });

      // 7. Заснеженные пиксельные деревья и лавки (поверх снега, как на референсе!)
      this.benchDecor.forEach(b => this.drawPixelBench(ctx, b.x, b.y, true));
      this.treePos.forEach(t => this.drawPixelTree(ctx, t.x, t.y, t.s, true));

      tex.refresh();
    }
    this.snowLayer = this.add.image(0, 0, key).setOrigin(0, 0).setScale(1 / scale).setDepth(1);
    this.textures.get(key).setFilter(Phaser.Textures.FilterMode.NEAREST);
  }

  buildSnow() {
    if (!this.textures.exists('flake')) {
      const gfx = this.make.graphics({ x: 0, y: 0 }, false);
      gfx.fillStyle(0xffffff, 1).fillRect(0, 0, 3, 3);
      gfx.generateTexture('flake', 3, 3);
      gfx.destroy();
      this.textures.get('flake').setFilter(Phaser.Textures.FilterMode.NEAREST);
    }
    this.snowZone.width = this.scale.width;
    this.snowEmitter = this.add.particles(0, 0, 'flake', {
      emitZone: { type: 'random', source: this.snowZone } as Phaser.Types.GameObjects.Particles.EmitZoneData,
      lifespan: 4500,
      speedY: { min: 90, max: 160 },
      speedX: { min: -25, max: 25 },
      scale: { min: 0.4, max: 1 },
      alpha: { min: 0.6, max: 1 },
      frequency: 85,
      quantity: 1,
      maxParticles: 65,
    }).setScrollFactor(0).setDepth(80);
    if (!this.textures.exists('raindrop')) {
      const gfx = this.make.graphics({ x: 0, y: 0 }, false);
      gfx.fillStyle(0x81d4fa, 0.85).fillRect(0, 0, 2, 10);
      gfx.generateTexture('raindrop', 2, 10);
      gfx.destroy();
    }
    this.rainEmitter = this.add.particles(0, 0, 'raindrop', {
      emitZone: { type: 'random', source: this.snowZone } as Phaser.Types.GameObjects.Particles.EmitZoneData,
      lifespan: 1600,
      speedY: { min: 360, max: 480 },
      speedX: { min: -40, max: -20 },
      alpha: { min: 0.4, max: 0.85 },
      frequency: 28,
      quantity: 2,
      maxParticles: 65,
    }).setScrollFactor(0).setDepth(79).setVisible(false);
    this.rainEmitter.stop();
    this.scale.on('resize', () => { this.snowZone.width = this.scale.width; });
    this.applySnow();
  }

  applySnow() {
    if (state.snowCover && !this.snowLayer) this.createSnowTexture();
    if (state.snowCover && !this.snowRoofs) this.buildSnowRoofs();
    const coverOn = state.snowCover && this.place === 'city';
    this.snowLayer?.setVisible(coverOn);
    this.snowRoofs?.setVisible(coverOn);
    const fallOn = state.snowfall && this.place === 'city';
    this.snowEmitter.setVisible(fallOn);
    if (fallOn) {
      if (!this.snowEmitter.emitting) { this.snowEmitter.start(); this.snowEmitter.fastForward(2000); }
    } else {
      this.snowEmitter.stop();
      this.snowEmitter.killAll();
    }
    this.applyRain();
    this.layoutSettings?.();
  }

  hudText() {
    const hint = this.isTouchUI()
      ? 'Тяни по экрану — ходьба. Сдавай в зелёный пункт.'
      : 'WASD/стрелки — ходьба. E — действие/инвентарь, G — навыки.';
    const energySec = Math.max(0, Math.ceil(state.energyMs / 1000));
    const evSec = this.activeEvent ? Math.max(0, Math.ceil(this.eventMs / 1000)) : 0;
    const evBadge = this.activeEvent ? ` | ${CITY_EVENTS[this.activeEvent].hud} ${evSec}с` : '';
    return (
      `Деньги: $${Math.floor(state.money)} | Рюкзак: ${this.bagWeight()}/${state.capacity} кг | $${workerRate().toFixed(1)}/с` +
      (energySec > 0 ? ` | Энергия ${energySec}с` : '') + evBadge + '\n' +
      KEYS.map(k => `${METALS[k].name}: ${this.bag[k]}`).join('  ') +
      `\n${hint}` +
      (state.detector ? '\nМеталлоискатель: видит скрытое, выше шанс золота' : '')
    );
  }

  heavyWarnAt = 0;
  hudVals: number[] = [];
  hudI = 0;
  hudDirty = false;
  track(v: number) {
    if (this.hudVals[this.hudI] !== v) { this.hudVals[this.hudI] = v; this.hudDirty = true; }
    this.hudI++;
  }
  hudChanged() {
    this.hudI = 0; this.hudDirty = false;
    this.track(Math.floor(state.money)); this.track(state.capacity); this.track(workerRate());
    this.track(Math.ceil(state.energyMs / 1000)); this.track(state.detector ? 1 : 0); this.track(this.isTouchUI() ? 1 : 0);
    this.track(this.bag.iron); this.track(this.bag.alu); this.track(this.bag.copper); this.track(this.bag.rare);
    this.track(this.activeEvent ? EVENT_KEYS.indexOf(this.activeEvent) + 1 : 0);
    this.track(this.activeEvent ? Math.ceil(this.eventMs / 1000) : 0);
    return this.hudDirty;
  }

  recyclePile(p: Pile) {
    p.setActive(false).setVisible(false);
    p.heavy = undefined;
    this.pilePool.push(p);
  }

  spawnPile(initial = false) {
    const hidden = Math.random() < 0.35;
    const [min, max] = this.spawnRing();
    const hx = this.hero?.x ?? DEPOT.x, hy = this.hero?.y ?? 830;
    let x = 0, y = 0;

    const tryRing = (rMin: number, rMax: number, attempts: number) => {
      for (let tries = 0; tries < attempts; tries++) {
        const ang = Math.random() * Math.PI * 2;
        const dist = Math.sqrt(Phaser.Math.FloatBetween(rMin * rMin, rMax * rMax));
        const tx = Math.round(hx + Math.cos(ang) * dist);
        const ty = Math.round(hy + Math.sin(ang) * dist);
        if (tx < 30 || tx > this.W - 30 || ty < 30 || ty > this.H - 50) continue;
        if (Math.abs(tx - DEPOT.x) < 110 && Math.abs(ty - DEPOT.y) < 90) continue;
        if (Math.abs(tx - HOUSE_DOOR.x) < 50 && Math.abs(ty - HOUSE_DOOR.y - 14) < 45) continue;
        if (this.inFactory(tx, ty) && (state.level < FACTORY_LEVEL || Math.random() > FACTORY_DENSITY)) continue;
        if (!this.blocked(tx, ty, 16)) { x = tx; y = ty; return true; }
      }
      return false;
    };

    const ok = initial
      ? tryRing(70, max, 80)
      : (tryRing(min, max, 50) || tryRing(140, max, 40));

    if (!ok) return;
    const fac = this.inFactory(x, y);
    const r = Math.random();
    const rareP = fac ? Math.min(0.35, RARE[state.luck] * FACTORY_RARE_MULT) : RARE[state.luck];
    const metal: MetalKey = Math.random() < rareP
      ? 'rare'
      : fac
        ? (r < 0.30 ? 'iron' : r < 0.65 ? 'alu' : 'copper')
        : (r < 0.58 ? 'iron' : r < 0.84 ? 'alu' : 'copper');
    const heavyIdx = fac
      ? (Math.random() < FACTORY_HEAVY_CHANCE ? 0 : undefined)
      : (Math.random() < 0.012 ? Phaser.Math.Between(0, 1) : undefined);
    const texKey = heavyIdx !== undefined ? `heavy-${heavyIdx}` : `scrap-${metal}-${Phaser.Math.Between(0, SCRAP_VARIANT_COUNT - 1)}`;
    const isHidden = heavyIdx === undefined ? hidden : false;

    const p = this.pilePool.pop() ?? (this.add.image(x, y, texKey).setDepth(5) as Pile);
    p.setTexture(texKey).setPosition(x, y).setActive(true).setVisible(!isHidden);
    p.metal = metal;
    p.weight = 1;
    p.hidden = isHidden;
    p.heavy = heavyIdx;
    p.losFrame = -9; // куча из пула: старый результат не годится
    this.piles.push(p);
  }

  // ---------- Пространственная сетка коллизий ----------
  solids: Phaser.Geom.Rectangle[] = [];
  cityGrid: Map<number, Phaser.Geom.Rectangle[]> = new Map();

  addCitySolid(rect: Phaser.Geom.Rectangle) {
    this.solids.push(rect);
    const x0 = Math.floor(rect.x / GRID_CELL), x1 = Math.floor(rect.right / GRID_CELL);
    const y0 = Math.floor(rect.y / GRID_CELL), y1 = Math.floor(rect.bottom / GRID_CELL);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const key = cy * 100 + cx;
        let list = this.cityGrid.get(key);
        if (!list) { list = []; this.cityGrid.set(key, list); }
        list.push(rect);
      }
    }
  }

  blockedByPond(x: number, y: number, r = 10) {
    if (this.place !== 'city') return false;
    const rx = PARK_POND.rx + 4 + r;
    const ry = PARK_POND.ry + 4 + r;
    const dx = (x - PARK_POND.x) / rx;
    const dy = (y - PARK_POND.y) / ry;
    return dx * dx + dy * dy < 1;
  }

  // r — полуширина, ry — полувысота (для машин); по умолчанию квадрат
  blocked(x: number, y: number, r = 10, ry = r) {
    const hit = (s: Phaser.Geom.Rectangle) => x + r > s.x && x - r < s.right && y + ry > s.y && y - ry < s.bottom;
    if (this.place === 'flat') return this.flatSolids.some(hit);
    if (this.place === 'forest') return this.forestSolids.some(hit);
    if (isInterior(this.place)) return (this.place === 'dealer' ? this.dealerSolids : this.cottageSolids).some(hit);
    if (this.blockedByPond(x, y, Math.min(r, ry))) return true;
    if (state.level < FACTORY_LEVEL && hit(FACTORY_GATE)) return true;
    const x0 = Math.floor((x - r) / GRID_CELL), x1 = Math.floor((x + r) / GRID_CELL);
    const y0 = Math.floor((y - ry) / GRID_CELL), y1 = Math.floor((y + ry) / GRID_CELL);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const cell = this.cityGrid.get(cy * 100 + cx);
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) if (hit(cell[i])) return true;
      }
    }
    // припаркованные машины (кроме той, в которой сидим)
    for (let i = 0; i < state.cars.length; i++) {
      const c = state.cars[i];
      if (!c.out || i === this.driving) continue;
      const [hw, hh] = carHalf(c.kind, c.dir);
      if (x + r > c.x - hw && x - r < c.x + hw && y + ry > c.y - hh && y - ry < c.y + hh) return true;
    }
    return false;
  }

  hasLineOfSight(x1: number, y1: number, x2: number, y2: number) {
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(1, Math.ceil(dist / 20));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (this.blocked(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 4)) return false;
    }
    return true;
  }

  // ---------- Город (запечён в 2x2 CanvasTexture тайла) ----------
  drawCity() {
    const tw = Math.ceil(this.W / 2), th = Math.ceil(this.H / 2);
    let recordSolids = true;
    for (let tx = 0; tx < 2; tx++) {
      for (let ty = 0; ty < 2; ty++) {
        const key = `city-tile-${tx}-${ty}`;
        const ox = tx * tw, oy = ty * th;
        if (!this.textures.exists(key)) {
          const tex = this.textures.createCanvas(key, tw, th)!;
          const ctx = tex.getContext();
          ctx.save();
          ctx.translate(-ox, -oy);
          this.renderCityToCanvas(ctx, recordSolids);
          ctx.restore();
          tex.refresh();
        } else if (recordSolids) {
          this.renderCityToCanvas(null, true);
        }
        recordSolids = false;
        this.add.image(ox, oy, key).setOrigin(0, 0).setDepth(0);
      }
    }
  }

  renderCityToCanvas(ctx: CanvasRenderingContext2D | null, addSolids: boolean) {
    const W = this.W, cityH = CITY_AREA_H;
    const vx = VX, hy = HY, rw = ROAD, colsX = COLS, rowsY = ROWS;
    const circle = (x: number, y: number, r: number) => {
      if (!ctx) return;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    };
    const ellipse = (x: number, y: number, rx: number, ry: number) => {
      if (!ctx) return;
      ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
    };

    if (ctx) {
      ctx.fillStyle = '#334632'; ctx.fillRect(0, 0, W, this.H);
      // Тёмно-графитовый асфальт дорог с лёгкой текстурой полос
      ctx.fillStyle = '#2b3340';
      vx.forEach(v => ctx.fillRect(v - rw / 2, 0, rw, cityH + rw / 2));
      hy.forEach(v => ctx.fillRect(0, v - rw / 2, W, rw));
      ctx.fillStyle = '#242b36';
      vx.forEach(v => {
        ctx.fillRect(v - rw / 2 + 12, 0, 14, cityH + rw / 2);
        ctx.fillRect(v + rw / 2 - 26, 0, 14, cityH + rw / 2);
      });
      hy.forEach(v => {
        ctx.fillRect(0, v - rw / 2 + 12, W, 14);
        ctx.fillRect(0, v + rw / 2 - 26, W, 14);
      });
      // Жёлтая пунктирная разметка
      ctx.fillStyle = '#edc242';
      vx.forEach(v => { for (let y = 0; y < cityH; y += 40) ctx.fillRect(v - 2, y, 4, 20); });
      hy.forEach(v => { for (let x = 0; x < W; x += 40) ctx.fillRect(x, v - 2, 20, 4); });
      // Чёткие пешеходные зебры
      ctx.fillStyle = '#d8e2ee';
      vx.forEach(v => hy.forEach(h => {
        for (let i = -30; i <= 30; i += 12) {
          ctx.fillRect(v + i - 3, h - rw / 2 - 16, 6, 12);
          if (h < cityH) ctx.fillRect(v + i - 3, h + rw / 2 + 4, 6, 12);
          ctx.fillRect(v - rw / 2 - 16, h + i - 3, 12, 6);
          ctx.fillRect(v + rw / 2 + 4, h + i - 3, 12, 6);
        }
      }));
    }

    const palette = [0x8c574d, 0x6c7b8c, 0x45586e, 0x76554e, 0x8f8274, 0x5c6f7e, 0x94755b, 0x4f6458];
    const rng = new Phaser.Math.RandomDataGenerator(['city-1']);
    colsX.forEach(([x0, x1], ci) => rowsY.forEach(([y0, y1], ri) => {
      if (x1 - x0 < 60 || y1 - y0 < 60) {
        if (ctx) { ctx.fillStyle = '#3c543a'; ctx.fillRect(x0, y0, x1 - x0, y1 - y0); }
        return;
      }
      if (ctx) {
        // Плиточный тротуар с каменным бордюром
        const bw = x1 - x0, bh = y1 - y0;
        ctx.fillStyle = '#5c697a'; ctx.fillRect(x0, y0, bw, bh);
        ctx.fillStyle = '#8592a3'; ctx.fillRect(x0 + 4, y0 + 4, bw - 8, bh - 8);
        ctx.fillStyle = 'rgba(42, 52, 66, 0.22)';
        for (let sx = x0 + 20; sx < x1 - 4; sx += 20) ctx.fillRect(sx, y0 + 4, 2, bh - 8);
        for (let sy = y0 + 20; sy < y1 - 4; sy += 20) ctx.fillRect(x0 + 4, sy, bw - 8, 2);
      }
      const ix = x0 + 10, iy = y0 + 10, iw = x1 - x0 - 20, ih = y1 - y0 - 20;
      if (ci === 2 && ri === 2) {
        if (ctx) {
          ctx.fillStyle = '#5c6673'; ctx.fillRect(ix, iy, iw, ih);
          ctx.fillStyle = 'rgba(24,32,44,0.22)';
          for (let sx = ix + 24; sx < ix + iw; sx += 24) ctx.fillRect(sx, iy, 2, ih);
        }
        return;
      }
      if (ci === 1 && ri === 2) {
        this.drawBuildingCanvas(ctx, addSolids, ix + 20, iy + 20, iw - 40, ih - 50, 0x8d4c54, rng, 'home');
        return;
      }
      if (ci === GARAGE_COL_IDX && (ri === 1 || ri === 2 || ri === 3)) {
        if (ctx) { ctx.fillStyle = '#4e5866'; ctx.fillRect(ix, iy, iw, ih); }
        return;
      }
      const inBlock = (r: { x: number; y: number; w: number; h: number }) => r.x >= x0 && r.x + r.w <= x1 && r.y >= y0 && r.y + r.h <= y1;
      if (inBlock(DEALER_RECT) || inBlock(COOP_RECT)) {
        // rng расходуем как у обычного квартала, чтобы остальной город не изменился
        const nx0 = iw > 200 ? 2 : 1, ny0 = ih > 200 ? 2 : 1;
        for (let a = 0; a < nx0; a++) for (let b = 0; b < ny0; b++) {
          const cw = iw / nx0, ch = ih / ny0, m = 6 + rng.frac() * 8;
          this.drawBuildingCanvas(null, false, ix + a * cw + m, iy + b * ch + m, cw - m * 2, ch - m * 2, rng.pick(palette), rng);
        }
        this.drawCarLot(ctx, addSolids, inBlock(DEALER_RECT) ? 'dealer' : 'coop', ix, iy, iw, ih);
        return;
      }
      const nx = iw > 200 ? 2 : 1, ny = ih > 200 ? 2 : 1;
      for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) {
        const cw = iw / nx, ch = ih / ny, m = 6 + rng.frac() * 8;
        this.drawBuildingCanvas(ctx, addSolids, ix + a * cw + m, iy + b * ch + m, cw - m * 2, ch - m * 2, rng.pick(palette), rng);
      }
    }));

    if (addSolids) {
      GARAGES.forEach(gr => this.addCitySolid(new Phaser.Geom.Rectangle(gr.x - 44, gr.y - 32, 88, 56)));
      this.addCitySolid(new Phaser.Geom.Rectangle(KIOSK.x - 35, KIOSK.y - 25, 70, 50));
      this.addCitySolid(new Phaser.Geom.Rectangle(PARK_KIOSK.x - 38, PARK_KIOSK.y - 24, 76, 48));
      PARK_BINS.forEach(b => this.addCitySolid(new Phaser.Geom.Rectangle(b.x - 14, b.y - 17, 28, 34)));
    }

    const carCols = ['#c63f3b', '#3674b5', '#d9a834', '#d5dde6', '#3d8553', '#3b4452'];
    for (let i = 0; i < 120; i++) {
      const horiz = rng.frac() < 0.5;
      const road = horiz ? rng.pick(hy) : rng.pick(vx);
      const along = 40 + rng.frac() * ((horiz ? W : cityH) - 80);
      const side = rng.frac() < 0.5 ? -1 : 1;
      const off = side * (rw / 2 - 12);
      const cw = horiz ? 34 : 18, ch = horiz ? 18 : 34;
      const cx = Math.round((horiz ? along : road + off) / 2) * 2;
      const cy = Math.round((horiz ? road + off : along) / 2) * 2;
      const col = rng.pick(carCols);
      if (vx.some(v => Math.abs(cx - v) < 55 && horiz) || hy.some(h => Math.abs(cy - h) < 55 && !horiz)) continue;
      if (ctx) {
        const x0 = cx - cw / 2, y0 = cy - ch / 2;
        ctx.fillStyle = 'rgba(10,16,24,0.38)'; ctx.fillRect(x0 + 2, y0 + 2, cw, ch);
        ctx.fillStyle = '#18202c'; ctx.fillRect(x0, y0, cw, ch);
        ctx.fillStyle = col; ctx.fillRect(x0 + 2, y0 + 2, cw - 4, ch - 4);
        if (horiz) {
          ctx.fillStyle = '#253445'; ctx.fillRect(x0 + 8, y0 + 3, 18, ch - 6);
          ctx.fillStyle = col; ctx.fillRect(x0 + 12, y0 + 4, 10, ch - 8);
          ctx.fillStyle = '#6d94b8'; ctx.fillRect(x0 + 9, y0 + 4, 2, 4); ctx.fillRect(x0 + 23, y0 + 4, 2, 4);
          ctx.fillStyle = '#fff59d'; ctx.fillRect(x0 + cw - 3, y0 + 3, 2, 3); ctx.fillRect(x0 + cw - 3, y0 + ch - 6, 2, 3);
          ctx.fillStyle = '#e53935'; ctx.fillRect(x0 + 1, y0 + 3, 2, 3); ctx.fillRect(x0 + 1, y0 + ch - 6, 2, 3);
        } else {
          ctx.fillStyle = '#253445'; ctx.fillRect(x0 + 3, y0 + 8, cw - 6, 18);
          ctx.fillStyle = col; ctx.fillRect(x0 + 4, y0 + 12, cw - 8, 10);
          ctx.fillStyle = '#6d94b8'; ctx.fillRect(x0 + 4, y0 + 9, 4, 2); ctx.fillRect(x0 + 4, y0 + 23, 4, 2);
          ctx.fillStyle = '#fff59d'; ctx.fillRect(x0 + 3, y0 + ch - 3, 3, 2); ctx.fillRect(x0 + cw - 6, y0 + ch - 3, 3, 2);
          ctx.fillStyle = '#e53935'; ctx.fillRect(x0 + 3, y0 + 1, 3, 2); ctx.fillRect(x0 + cw - 6, y0 + 1, 3, 2);
        }
      }
    }
    if (ctx) {
      vx.forEach(v => hy.forEach(h => {
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy]) => {
          if (h === cityH && sy > 0) return;
          const lx = Math.round((v + sx * (rw / 2 + 7)) / 2) * 2;
          const ly = Math.round((h + sy * (rw / 2 + 7)) / 2) * 2;
          ctx.fillStyle = 'rgba(12,18,28,0.32)'; ctx.fillRect(lx - 2, ly + 2, 6, 4);
          ctx.fillStyle = '#18202c'; ctx.fillRect(lx - 3, ly - 14, 6, 16);
          ctx.fillStyle = '#5c6d80'; ctx.fillRect(lx - 1, ly - 12, 2, 12);
          ctx.fillStyle = '#18202c'; ctx.fillRect(lx - 5, ly - 16, 10, 6);
          ctx.fillStyle = '#ffe082'; ctx.fillRect(lx - 3, ly - 14, 6, 3);
        });
      }));
    }

    // ---------- БОЛЬШОЙ ПАРК И ЗАВОД ХОЛОДИЛЬНИКОВ НА ЮГЕ ----------
    const pr = PARK_RECT, fr = FACTORY_RECT;
    if (addSolids) {
      this.addCitySolid(new Phaser.Geom.Rectangle(0, pr.y, fr.x, this.H - pr.y));
      this.addCitySolid(new Phaser.Geom.Rectangle(fr.x + fr.w, pr.y, pr.x - (fr.x + fr.w), this.H - pr.y));
      this.addCitySolid(new Phaser.Geom.Rectangle(pr.x + pr.w, pr.y, W - (pr.x + pr.w), this.H - pr.y));
      this.addCitySolid(new Phaser.Geom.Rectangle(0, pr.y + pr.h, W, this.H - (pr.y + pr.h)));
    }
    if (ctx) { ctx.fillStyle = '#243a25'; ctx.fillRect(0, pr.y, W, this.H - pr.y); }
    for (let i = 0; i < 160; i++) {
      const fx = pr.x + pr.w + 32 + rng.frac() * (W - pr.x - pr.w - 44);
      const fy = pr.y + 28 + rng.frac() * (this.H - pr.y - 52);
      const ts = 0.9 + rng.frac() * 0.45;
      if (addSolids) this.treePos.push({ x: fx, y: fy, s: ts });
      if (ctx) this.drawPixelTree(ctx, fx, fy, ts, false);
    }

    // Завод холодильников
    if (ctx) {
      ctx.fillStyle = '#4c5c6a'; ctx.fillRect(fr.x, fr.y, fr.w, fr.h);
      // Бетонные плиты двора (пиксельные швы)
      ctx.fillStyle = 'rgba(24, 32, 44, 0.32)';
      for (let gx = fr.x + 84; gx < fr.x + fr.w; gx += 84) ctx.fillRect(gx, fr.y, 2, fr.h);
      for (let gy = fr.y + 84; gy < fr.y + fr.h; gy += 84) ctx.fillRect(fr.x, gy, fr.w, 2);
      // Подъездная дорога от ворот x=600 внутрь двора с бордюрами
      ctx.fillStyle = '#2e3844';
      ctx.fillRect(560, fr.y, 80, fr.h - 140);
      ctx.fillRect(fr.x + 120, fr.y + 420, fr.w - 240, 60);
      ctx.fillStyle = '#7c8ea3';
      ctx.fillRect(558, fr.y, 2, fr.h - 140); ctx.fillRect(640, fr.y, 2, fr.h - 140);
      // Жёлто-чёрная разметка зоны погрузки
      const lx = fr.x + 280, ly = fr.y + 540, lw = 260, lh = 120;
      ctx.fillStyle = '#364352'; ctx.fillRect(lx, ly, lw, lh);
      for (let sx = lx; sx < lx + lw; sx += 16) {
        ctx.fillStyle = '#fdd835'; ctx.fillRect(sx, ly, 8, 4); ctx.fillRect(sx, ly + lh - 4, 8, 4);
        ctx.fillStyle = '#18202c'; ctx.fillRect(sx + 8, ly, 8, 4); ctx.fillRect(sx + 8, ly + lh - 4, 8, 4);
      }
      for (let sy = ly; sy < ly + lh; sy += 16) {
        ctx.fillStyle = '#fdd835'; ctx.fillRect(lx, sy, 4, 8); ctx.fillRect(lx + lw - 4, sy, 4, 8);
        ctx.fillStyle = '#18202c'; ctx.fillRect(lx, sy + 8, 4, 8); ctx.fillRect(lx + lw - 4, sy + 8, 4, 8);
      }
      // Штабели паллет с готовыми холодильниками у цехов
      const pallets: [number, number][] = [[fr.x + 300, fr.y + 112], [fr.x + 300, fr.y + 148], [fr.x + fr.w - 110, fr.y + 340], [fr.x + 300, fr.y + fr.h - 230]];
      pallets.forEach(([px0, py0]) => {
        ctx.fillStyle = 'rgba(12,18,28,0.35)'; ctx.fillRect(px0 + 4, py0 + 4, 34, 24);
        ctx.fillStyle = '#18202c'; ctx.fillRect(px0, py0, 34, 24);
        ctx.fillStyle = '#8c5d3a'; ctx.fillRect(px0 + 2, py0 + 18, 30, 4);
        ctx.fillStyle = '#dce6f2'; ctx.fillRect(px0 + 4, py0 + 2, 12, 16); ctx.fillRect(px0 + 18, py0 + 2, 12, 16);
        ctx.fillStyle = '#7c8ea3'; ctx.fillRect(px0 + 4, py0 + 9, 12, 2); ctx.fillRect(px0 + 18, py0 + 9, 12, 2);
      });
    }
    const facFence: [number, number][] = [[fr.x, FACTORY_GATE.x], [FACTORY_GATE.right, fr.x + fr.w]];
    facFence.forEach(([x0, x1]) => {
      if (ctx) {
        ctx.fillStyle = '#18202c'; ctx.fillRect(x0, fr.y - 6, x1 - x0, 14);
        ctx.fillStyle = '#4e5f73'; ctx.fillRect(x0 + 2, fr.y - 4, x1 - x0 - 4, 10);
        for (let sx = x0 + 6; sx < x1 - 6; sx += 24) {
          ctx.fillStyle = '#7c8ea3'; ctx.fillRect(sx, fr.y - 4, 6, 10);
          ctx.fillStyle = '#26313e'; ctx.fillRect(sx + 8, fr.y - 2, 12, 6);
        }
      }
      if (addSolids) this.addCitySolid(new Phaser.Geom.Rectangle(x0, fr.y - 4, x1 - x0, 10));
    });
    // Конвейеры завода холодильников (стальная рама, направляющие, кожухи и коллизия)
    this.factoryConveyorDefs().forEach(ln => {
      if (addSolids) this.addCitySolid(new Phaser.Geom.Rectangle(ln.x, ln.y, ln.w, ln.h));
      if (!ctx) return;
      ctx.fillStyle = 'rgba(12, 18, 28, 0.38)';
      ctx.fillRect(ln.x + 4, ln.y + 4, ln.w, ln.h);
      ctx.fillStyle = '#18202c';
      ctx.fillRect(ln.x, ln.y, ln.w, ln.h);
      ctx.fillStyle = '#5c6e82';
      ctx.fillRect(ln.x + 2, ln.y + 2, ln.w - 4, ln.h - 4);
      ctx.fillStyle = '#8b9eb3';
      if (ln.dir === 'right') {
        ctx.fillRect(ln.x + 2, ln.y + 2, ln.w - 4, 2);
        ctx.fillRect(ln.x + 2, ln.y + ln.h - 4, ln.w - 4, 2);
        // Жёлто-чёрные торцевые кожухи конвейера
        ctx.fillStyle = '#25313e';
        ctx.fillRect(ln.x + 2, ln.y + 2, 10, ln.h - 4);
        ctx.fillRect(ln.x + ln.w - 12, ln.y + 2, 10, ln.h - 4);
        ctx.fillStyle = '#fdd835';
        ctx.fillRect(ln.x + 4, ln.y + 4, 4, ln.h - 8);
        ctx.fillRect(ln.x + ln.w - 8, ln.y + 4, 4, ln.h - 8);
      } else {
        ctx.fillRect(ln.x + 2, ln.y + 2, 2, ln.h - 4);
        ctx.fillRect(ln.x + ln.w - 4, ln.y + 2, 2, ln.h - 4);
        ctx.fillStyle = '#25313e';
        ctx.fillRect(ln.x + 2, ln.y + 2, ln.w - 4, 10);
        ctx.fillRect(ln.x + 2, ln.y + ln.h - 12, ln.w - 4, 10);
        ctx.fillStyle = '#fdd835';
        ctx.fillRect(ln.x + 4, ln.y + 4, ln.w - 8, 4);
        ctx.fillRect(ln.x + 4, ln.y + ln.h - 8, ln.w - 8, 4);
      }
    });
    // цеха завода
    this.drawBuildingCanvas(ctx, addSolids, fr.x + 36, fr.y + 90, 240, 260, 0x4b5c6b, rng, 'factory');
    this.drawBuildingCanvas(ctx, addSolids, fr.x + fr.w - 250, fr.y + 90, 210, 220, 0x586b7c, rng, 'factory');
    this.drawBuildingCanvas(ctx, addSolids, fr.x + 36, fr.y + fr.h - 260, 220, 210, 0x506273, rng, 'factory');

    // ---------- БОЛЬШОЙ ПАРК: ГАЗОН, МОЩЁНЫЕ ДОРОЖКИ, ОЗЕРО, ЛАВКИ И ДЕРЕВЬЯ ----------
    if (ctx) {
      ctx.fillStyle = '#3a6e39'; ctx.fillRect(pr.x, pr.y, pr.w, pr.h);
      // Пиксельная текстура травы
      for (let i = 0; i < 340; i++) {
        const gx = Math.round((pr.x + 12 + rng.frac() * (pr.w - 24)) / 2) * 2;
        const gy = Math.round((pr.y + 12 + rng.frac() * (pr.h - 24)) / 2) * 2;
        ctx.fillStyle = i % 2 === 0 ? '#498245' : '#2f5c2e';
        ctx.fillRect(gx, gy, 4, 2);
        ctx.fillRect(gx + 2, gy - 2, 2, 2);
      }

      // Мощёные дорожки парка с каменным бордюром
      const drawPath = (px0: number, py0: number, pw: number, ph: number) => {
        ctx.fillStyle = '#6f6450'; ctx.fillRect(px0 - 2, py0 - 2, pw + 4, ph + 4);
        ctx.fillStyle = '#b9a684'; ctx.fillRect(px0, py0, pw, ph);
        ctx.fillStyle = '#a39171';
        for (let sx = px0 + 12; sx < px0 + pw; sx += 16) ctx.fillRect(sx, py0, 2, ph);
        for (let sy = py0 + 12; sy < py0 + ph; sy += 16) ctx.fillRect(px0, sy, pw, 2);
      };
      drawPath(1375, pr.y, 50, pr.h);
      drawPath(1775, pr.y, 50, pr.h);
      drawPath(pr.x + 80, pr.y + 90, pr.w - 160, 44);
      drawPath(pr.x + 80, pr.y + pr.h - 134, pr.w - 160, 44);
      drawPath(pr.x + 80, pr.y + 90, 44, pr.h - 180);
      drawPath(pr.x + pr.w - 124, pr.y + 90, 44, pr.h - 180);
      drawPath(pr.x + 80, pr.y + pr.h / 2 - 22, pr.w - 160, 44);

      // Озеро (многослойный пиксель-арт: каменистый берег, камыш, глубина, блики, кувшинки и деревянный пирс)
      const pxL = PARK_POND.x, pyL = PARK_POND.y, rxL = PARK_POND.rx, ryL = PARK_POND.ry;
      ctx.fillStyle = '#18202c'; ellipse(pxL, pyL, rxL + 16, ryL + 16);
      ctx.fillStyle = '#6e7f94'; ellipse(pxL, pyL, rxL + 13, ryL + 13);
      ctx.fillStyle = '#97a9bf'; ellipse(pxL - 2, pyL - 2, rxL + 10, ryL + 10);
      ctx.fillStyle = '#4fc3f7'; ellipse(pxL, pyL, rxL, ryL);
      ctx.fillStyle = '#1e88c8'; ellipse(pxL, pyL + 2, rxL - 10, ryL - 8);
      ctx.fillStyle = '#145e94'; ellipse(pxL + 4, pyL + 5, rxL * 0.62, ryL * 0.56);
      // Пиксельные блики и рябь воды
      const ripples: [number, number, number][] = [
        [-48, -22, 26], [-18, -30, 18], [22, -16, 22], [-34, 14, 20], [10, 22, 28], [-6, 0, 16], [44, 6, 14],
      ];
      ripples.forEach(([dx, dy, len]) => {
        ctx.fillStyle = '#81d4fa'; ctx.fillRect(pxL + dx, pyL + dy, len, 2);
        ctx.fillStyle = '#e1f5fe'; ctx.fillRect(pxL + dx + 4, pyL + dy - 2, Math.max(4, Math.floor(len / 3)), 2);
      });
      // Кувшинки
      [[-54, 6], [-42, 16], [48, -14], [58, -4]].forEach(([dx, dy]) => {
        ctx.fillStyle = '#18202c'; ctx.fillRect(pxL + dx - 1, pyL + dy - 1, 10, 8);
        ctx.fillStyle = '#2e7d32'; ctx.fillRect(pxL + dx, pyL + dy, 8, 6);
        ctx.fillStyle = '#66bb6a'; ctx.fillRect(pxL + dx + 1, pyL + dy + 1, 5, 3);
      });
      // Камыш и камни по берегу
      for (let a = 0; a < 14; a++) {
        const ang = (a / 14) * Math.PI * 2;
        if (Math.abs(ang + Math.PI / 2) < 0.35) continue; // место для пирса сверху
        const sx = Math.round((pxL + Math.cos(ang) * (rxL + 10)) / 2) * 2;
        const sy = Math.round((pyL + Math.sin(ang) * (ryL + 10)) / 2) * 2;
        if (a % 2 === 0) {
          ctx.fillStyle = '#18202c'; ctx.fillRect(sx - 4, sy - 4, 10, 8);
          ctx.fillStyle = '#8495a8'; ctx.fillRect(sx - 2, sy - 2, 6, 4);
        } else {
          ctx.fillStyle = '#1d4d2c'; ctx.fillRect(sx, sy - 8, 2, 10); ctx.fillRect(sx + 4, sy - 6, 2, 8);
          ctx.fillStyle = '#4c9152'; ctx.fillRect(sx + 2, sy - 10, 2, 10);
        }
      }
      // Небольшой деревянный пирс на северном берегу озера
      const dockX = pxL - 18, dockY = pyL - ryL - 12;
      ctx.fillStyle = 'rgba(12,18,28,0.35)'; ctx.fillRect(dockX + 2, dockY + 2, 36, 26);
      ctx.fillStyle = '#18202c'; ctx.fillRect(dockX, dockY, 36, 24);
      for (let sy = dockY + 2; sy < dockY + 22; sy += 4) {
        ctx.fillStyle = '#9e6b43'; ctx.fillRect(dockX + 2, sy, 32, 3);
        ctx.fillStyle = '#bf8759'; ctx.fillRect(dockX + 2, sy, 32, 1);
      }
      ctx.fillStyle = '#5c3c24';
      ctx.fillRect(dockX + 2, dockY + 2, 4, 4); ctx.fillRect(dockX + 30, dockY + 2, 4, 4);
      ctx.fillRect(dockX + 2, dockY + 18, 4, 4); ctx.fillRect(dockX + 30, dockY + 18, 4, 4);
    }

    // Кованый каменный забор парка (как на референсе)
    const fenceSegs: [number, number][] = [[pr.x, 1340], [1460, 1740], [1860, pr.x + pr.w]];
    fenceSegs.forEach(([x0, x1]) => {
      if (ctx) {
        ctx.fillStyle = '#18202c'; ctx.fillRect(x0, pr.y - 6, x1 - x0, 14);
        ctx.fillStyle = '#2d3a4a'; ctx.fillRect(x0 + 2, pr.y - 4, x1 - x0 - 4, 10);
        for (let sx = x0 + 4; sx < x1 - 4; sx += 8) {
          ctx.fillStyle = '#5c6e82'; ctx.fillRect(sx, pr.y - 4, 2, 10);
        }
        for (let sx = x0; sx < x1 - 6; sx += 48) {
          ctx.fillStyle = '#18202c'; ctx.fillRect(sx, pr.y - 8, 12, 18);
          ctx.fillStyle = '#7c8ea3'; ctx.fillRect(sx + 2, pr.y - 6, 8, 14);
          ctx.fillStyle = '#aebfd4'; ctx.fillRect(sx + 2, pr.y - 6, 8, 3);
        }
      }
      if (addSolids) this.addCitySolid(new Phaser.Geom.Rectangle(x0, pr.y - 4, x1 - x0, 10));
    });

    // Парковые лавки (как на референсе справа внизу)
    const parkBenches: [number, number][] = [
      [1352, pr.y + 180], [1448, pr.y + 180],
      [1752, pr.y + 180], [1848, pr.y + 180],
      [PARK_POND.x - 110, PARK_POND.y - 96], [PARK_POND.x + 110, PARK_POND.y - 96],
      [PARK_POND.x - 110, PARK_POND.y + 98], [PARK_POND.x + 110, PARK_POND.y + 98],
      [1352, pr.y + pr.h - 175], [1848, pr.y + pr.h - 175],
    ];
    parkBenches.forEach(([bx, by]) => {
      if (addSolids) this.benchDecor.push({ x: bx, y: by });
      if (ctx) this.drawPixelBench(ctx, bx, by, false);
    });

    // Деревья в парке (многослойный пиксель-арт по референсу)
    for (let i = 0; i < 65; i++) {
      const tx = pr.x + 34 + rng.frac() * (pr.w - 68);
      const ty = pr.y + 44 + rng.frac() * (pr.h - 88);
      if (Math.abs(tx - 1400) < 52 || Math.abs(tx - 1800) < 52) continue;
      if (Math.abs(ty - (pr.y + 112)) < 50 || Math.abs(ty - (pr.y + pr.h - 112)) < 50 || Math.abs(ty - (pr.y + pr.h / 2)) < 50) continue;
      if (Math.abs(tx - (pr.x + 102)) < 50 || Math.abs(tx - (pr.x + pr.w - 102)) < 50) continue;
      if (Phaser.Math.Distance.Between(tx, ty, PARK_POND.x, PARK_POND.y) < PARK_POND.rx + 42) continue;
      if (Phaser.Math.Distance.Between(tx, ty, PARK_KIOSK.x, PARK_KIOSK.y) < 74) continue;
      if (PARK_BINS.some(b => Phaser.Math.Distance.Between(tx, ty, b.x, b.y) < 46)) continue;
      if (parkBenches.some(([bx, by]) => Phaser.Math.Distance.Between(tx, ty, bx, by) < 44)) continue;
      const ts = 0.85 + rng.frac() * 0.35;
      if (addSolids) this.treePos.push({ x: tx, y: ty, s: ts });
      if (ctx) this.drawPixelTree(ctx, tx, ty, ts, false);
    }
  }

  drawBuildingCanvas(
    ctx: CanvasRenderingContext2D | null,
    addSolids: boolean,
    rawX: number,
    rawY: number,
    rawW: number,
    rawH: number,
    color: number,
    rng: Phaser.Math.RandomDataGenerator,
    kind: 'city' | 'home' | 'factory' = 'city'
  ) {
    // Привязываем к сетке 2px для чёткого пиксель-арта
    const snap = (v: number) => Math.round(v / 2) * 2;
    const x = snap(rawX), y = snap(rawY), w = Math.max(48, snap(rawW)), h = Math.max(56, snap(rawH));
    if (addSolids) this.addCitySolid(new Phaser.Geom.Rectangle(x, y, w, h));

    const facadeH = snap(Math.min(h - 24, Math.max(32, Math.min(62, h * 0.36))));
    const roofH = h - facadeH;
    if (addSolids) this.buildingRects.push({ x, y, w, h, roofH });

    // Детерминированный выбор архитектурного типа здания (5 разных типов для города)
    // 0: Кирпичная пятиэтажка с балконами, 1: Панелька с будкой лифта, 2: Стеклянный офис/магазин, 3: Кирпичный лофт/склад, 4: Старый дом со скатной крышей
    const arch = kind === 'home' ? 0 : kind === 'factory' ? 3 : Math.floor(rng.frac() * 5);
    const awningPalIdx = Math.floor(rng.frac() * 3);
    const shinglePalIdx = Math.floor(rng.frac() * 3);
    const propCount = Math.min(4, 1 + Math.floor(rng.frac() * 3));
    const props: { kind: number; px: number; py: number }[] = [];
    for (let i = 0; i < propCount; i++) {
      const pKind = Math.floor(rng.frac() * 3); // 0: AC, 1: vent, 2: hatch/skylight
      const maxX = Math.max(2, w - 44);
      const maxY = Math.max(2, roofH - 32);
      props.push({
        kind: pKind,
        px: snap(x + 12 + rng.frac() * maxX),
        py: snap(y + 10 + rng.frac() * maxY),
      });
    }
    const winStep = arch === 1 ? 26 : arch === 2 ? 20 : 22;
    const winCols = Math.max(2, Math.floor((w - 18) / winStep));
    const winRows = facadeH >= 48 ? 2 : 1;
    const litFlags: boolean[] = [];
    for (let i = 0; i < winCols * winRows; i++) litFlags.push(rng.frac() < (kind === 'home' ? 0.55 : arch === 2 ? 0.5 : 0.42));
    const hasSideDoor = kind === 'city' && arch !== 2 && w >= 110 && rng.frac() < 0.55;
    const doorCol = Math.floor(rng.frac() * winCols);
    if (!ctx) return;

    const baseCol = Phaser.Display.Color.ValueToColor(color);
    const roofCol = cssHex(baseCol.clone().lighten(12).color);
    const roofDark = cssHex(baseCol.clone().darken(14).color);
    const parapetCol = cssHex(baseCol.clone().darken(22).color);
    const parapetHi = cssHex(baseCol.clone().lighten(24).color);
    const wallCol = cssHex(baseCol.clone().darken(10).color);
    const wallSeam = cssHex(baseCol.clone().darken(24).color);
    const wallHi = cssHex(baseCol.clone().lighten(8).color);
    const outline = '#18202c';

    // 1. Падающая пиксельная тень на землю
    ctx.fillStyle = 'rgba(12, 18, 28, 0.36)';
    ctx.fillRect(x + 6, y + 6, w, h);

    // 2. Внешний 2px тёмный пиксель-контур всего здания
    ctx.fillStyle = outline;
    ctx.fillRect(x, y, w, h);

    // 3. Крыша (разная для каждого архитектурного типа!)
    if (arch === 4) {
      // Скатная черепичная / фальцевая крыша (синий шифер, зелёный металл или терракота)
      const shPals: [string, string, string, string][] = [
        ['#546b85', '#3e5269', '#7f99b8', '#2a394a'], // шиферно-синяя
        ['#4f705e', '#3a5748', '#7ba38c', '#263b30'], // тёмно-зелёная
        ['#8f5349', '#6e3c34', '#bd7a6d', '#4d2822'], // терракотовая черепица
      ];
      const [shTop, shBot, shRidge, shLine] = shPals[shinglePalIdx];
      const midY = snap(y + roofH * 0.48);
      ctx.fillStyle = shTop;
      ctx.fillRect(x + 2, y + 2, w - 4, Math.max(4, midY - y - 2));
      ctx.fillStyle = shBot;
      ctx.fillRect(x + 2, midY, w - 4, Math.max(4, y + roofH - midY - 2));
      // Ряды черепицы
      ctx.fillStyle = shLine;
      for (let sy = y + 8; sy < y + roofH - 4; sy += 6) {
        ctx.fillRect(x + 2, sy, w - 4, 2);
        const shift = ((sy - y) % 12 === 0) ? 4 : 10;
        for (let sx = x + shift; sx < x + w - 4; sx += 12) ctx.fillRect(sx, sy - 4, 2, 4);
      }
      // Конёк крыши по центру
      ctx.fillStyle = outline; ctx.fillRect(x + 2, midY - 2, w - 4, 4);
      ctx.fillStyle = shRidge; ctx.fillRect(x + 4, midY - 2, w - 8, 2);
      // Дымоход на скатной крыше
      const chx = snap(x + w * 0.24), chy = snap(y + 8);
      if (chy + 14 < y + roofH - 4) {
        ctx.fillStyle = outline; ctx.fillRect(chx, chy, 14, 14);
        ctx.fillStyle = '#7d534b'; ctx.fillRect(chx + 2, chy + 2, 10, 10);
        ctx.fillStyle = '#252e3a'; ctx.fillRect(chx + 4, chy + 4, 6, 4);
      }
    } else {
      // Плоская крыша с парапетом
      ctx.fillStyle = parapetCol;
      ctx.fillRect(x + 2, y + 2, w - 4, roofH - 2);
      ctx.fillStyle = parapetHi;
      ctx.fillRect(x + 4, y + 4, w - 8, 2);
      ctx.fillRect(x + 4, y + 4, 2, roofH - 8);
      ctx.fillStyle = arch === 2 ? '#4d6075' : arch === 3 ? '#525c66' : roofCol;
      ctx.fillRect(x + 6, y + 6, w - 12, Math.max(4, roofH - 10));
      ctx.fillStyle = roofDark;
      ctx.fillRect(x + 6, y + 6, w - 12, 2);
      ctx.fillRect(x + 6, y + 6, 2, Math.max(4, roofH - 10));

      if (arch === 3 || kind === 'factory') {
        // Гофрированная металлическая крыша лофта/завода
        for (let sx = x + 12; sx < x + w - 10; sx += 10) {
          ctx.fillStyle = 'rgba(255,255,255,0.11)'; ctx.fillRect(sx, y + 8, 2, Math.max(4, roofH - 14));
          ctx.fillStyle = 'rgba(18,24,34,0.22)'; ctx.fillRect(sx + 4, y + 8, 2, Math.max(4, roofH - 14));
        }
      } else if (arch === 2) {
        // Двойной стеклянный световой фонарь на офисном здании
        const sw = Math.min(48, w - 28), sh = Math.min(22, roofH - 18);
        if (sw >= 24 && sh >= 12) {
          const sx = snap(x + (w - sw) / 2), sy = snap(y + (roofH - sh) / 2);
          ctx.fillStyle = outline; ctx.fillRect(sx, sy, sw, sh);
          ctx.fillStyle = '#365878'; ctx.fillRect(sx + 2, sy + 2, sw - 4, sh - 4);
          ctx.fillStyle = '#73b2de'; ctx.fillRect(sx + 4, sy + 4, sw - 8, 4);
          ctx.fillStyle = '#1e2c3a';
          for (let gx = sx + 12; gx < sx + sw - 4; gx += 12) ctx.fillRect(gx, sy + 2, 2, sh - 4);
        }
      } else {
        // Рубероидные швы на крыше
        ctx.fillStyle = 'rgba(24, 32, 44, 0.18)';
        for (let sy = y + 18; sy < y + roofH - 6; sy += 16) ctx.fillRect(x + 8, sy, w - 16, 2);
      }

      // Будка лифта на панельном доме (arch === 1)
      if (arch === 1 && w >= 96 && roofH >= 44) {
        const bx = snap(x + w * 0.54), by = snap(y + 12);
        ctx.fillStyle = 'rgba(12,18,28,0.34)'; ctx.fillRect(bx + 4, by + 4, 28, 22);
        ctx.fillStyle = outline; ctx.fillRect(bx, by, 28, 22);
        ctx.fillStyle = '#8b9cad'; ctx.fillRect(bx + 2, by + 2, 24, 10);
        ctx.fillStyle = '#5c6d7e'; ctx.fillRect(bx + 2, by + 12, 24, 8);
        ctx.fillStyle = '#25313e'; ctx.fillRect(bx + 6, by + 14, 8, 6);
      }

      // 4. Пиксельные объекты на плоской крыше (кондиционеры, вентиляция, люки)
      props.forEach(({ kind: pk, px, py }) => {
        if (arch === 2 && pk === 2) return; // у офиса уже есть большой световой фонарь
        if (py + 18 >= y + roofH - 4 || px + 24 >= x + w - 6) return;
        if (pk === 0) {
          ctx.fillStyle = 'rgba(12,18,28,0.35)'; ctx.fillRect(px + 2, py + 2, 22, 16);
          ctx.fillStyle = outline; ctx.fillRect(px, py, 22, 16);
          ctx.fillStyle = '#aebbc9'; ctx.fillRect(px + 2, py + 2, 18, 6);
          ctx.fillStyle = '#758699'; ctx.fillRect(px + 2, py + 8, 18, 6);
          ctx.fillStyle = '#25313e'; ctx.fillRect(px + 4, py + 4, 8, 8);
          ctx.fillStyle = '#4e6073'; ctx.fillRect(px + 6, py + 6, 4, 4);
          ctx.fillStyle = '#334150'; ctx.fillRect(px + 14, py + 4, 4, 2); ctx.fillRect(px + 14, py + 8, 4, 2);
        } else if (pk === 1) {
          ctx.fillStyle = 'rgba(12,18,28,0.32)'; ctx.fillRect(px + 2, py + 2, 18, 14);
          ctx.fillStyle = outline; ctx.fillRect(px, py, 18, 14);
          ctx.fillStyle = '#7c8da0'; ctx.fillRect(px + 2, py + 2, 14, 4);
          ctx.fillStyle = '#49586a'; ctx.fillRect(px + 2, py + 6, 14, 6);
          ctx.fillStyle = '#222c38'; ctx.fillRect(px + 4, py + 8, 10, 2); ctx.fillRect(px + 4, py + 4, 10, 2);
        } else {
          ctx.fillStyle = outline; ctx.fillRect(px, py, 20, 12);
          ctx.fillStyle = '#607387'; ctx.fillRect(px + 2, py + 2, 16, 8);
          ctx.fillStyle = '#334861'; ctx.fillRect(px + 4, py + 4, 12, 4);
          ctx.fillStyle = '#7ca3c7'; ctx.fillRect(px + 4, py + 4, 4, 2);
        }
      });
    }

    // 5. Карниз (переход крыша -> фасад)
    const fy = y + roofH;
    ctx.fillStyle = outline;
    ctx.fillRect(x, fy - 2, w, 2);
    ctx.fillStyle = arch === 4 ? '#b0bac7' : parapetHi;
    ctx.fillRect(x + 2, fy - 4, w - 4, 2);

    // 6. Фасад (уникальная текстура стен для каждого типа!)
    ctx.fillStyle = arch === 2 ? '#39495c' : wallCol;
    ctx.fillRect(x + 2, fy, w - 4, facadeH - 2);
    ctx.fillStyle = 'rgba(16, 22, 32, 0.42)';
    ctx.fillRect(x + 2, fy, w - 4, 4);

    if (arch === 0 || arch === 3) {
      // Кирпичная кладка (шахматные швы)
      ctx.fillStyle = wallSeam;
      for (let sy = fy + 6; sy < y + h - 6; sy += 6) {
        ctx.fillRect(x + 2, sy, w - 4, 2);
        const off = ((sy - fy) % 12 === 0) ? 6 : 12;
        for (let sx = x + off; sx < x + w - 4; sx += 12) ctx.fillRect(sx, sy - 4, 2, 4);
      }
      if (arch === 3 && kind !== 'factory') {
        // Каменные пилястры лофта по краям
        ctx.fillStyle = '#6e7b8a';
        ctx.fillRect(x + 2, fy, 6, facadeH - 6);
        ctx.fillRect(x + w - 8, fy, 6, facadeH - 6);
      }
    } else if (arch === 1) {
      // Бетонные плиты панельного дома (вертикальные и горизонтальные швы с фаской)
      for (let sx = x + 24; sx < x + w - 6; sx += 24) {
        ctx.fillStyle = wallSeam; ctx.fillRect(sx, fy + 2, 2, facadeH - 6);
        ctx.fillStyle = wallHi; ctx.fillRect(sx + 2, fy + 2, 2, facadeH - 6);
      }
      const midF = snap(fy + facadeH / 2);
      ctx.fillStyle = wallSeam; ctx.fillRect(x + 2, midF, w - 4, 2);
    } else if (arch === 2) {
      // Стальные колонны офисного здания
      for (let sx = x + 18; sx < x + w - 4; sx += 20) {
        ctx.fillStyle = '#5c7087'; ctx.fillRect(sx, fy + 2, 2, facadeH - 6);
      }
    } else {
      // Штукатурка классического дома с межэтажным пояском
      ctx.fillStyle = wallHi;
      ctx.fillRect(x + 2, snap(fy + facadeH / 2), w - 4, 2);
    }
    if (kind === 'factory') {
      // Вертикальный профлист завода
      ctx.fillStyle = wallSeam;
      for (let sx = x + 8; sx < x + w - 4; sx += 8) ctx.fillRect(sx, fy + 2, 2, facadeH - 6);
    }
    // Каменный цоколь
    ctx.fillStyle = '#25303d';
    ctx.fillRect(x + 2, y + h - 6, w - 4, 4);

    // 7. Окна, балконы, витрины и двери
    const startX = snap(x + (w - (winCols * winStep - 6)) / 2);
    const rowSpacing = winRows === 2 ? Math.floor((facadeH - 12) / 2) : 0;
    const baseWinY = winRows === 2 ? fy + 6 : fy + Math.max(6, Math.floor((facadeH - 18) / 2));

    for (let r = 0; r < winRows; r++) {
      const wy = snap(baseWinY + r * rowSpacing);
      for (let c = 0; c < winCols; c++) {
        const wx = snap(startX + c * winStep);
        if (kind === 'home' && r === winRows - 1 && Math.abs(wx + 8 - (x + w / 2)) < 32) continue;
        if (kind === 'factory' && r === winRows - 1 && Math.abs(wx + 8 - (x + w / 2)) < 34) continue;
        if (hasSideDoor && r === winRows - 1 && c === doorCol) {
          const dy = y + h - 20;
          ctx.fillStyle = outline; ctx.fillRect(wx, dy, 16, 18);
          ctx.fillStyle = '#394657'; ctx.fillRect(wx + 2, dy + 2, 12, 14);
          ctx.fillStyle = '#26313e'; ctx.fillRect(wx + 4, dy + 4, 8, 12);
          ctx.fillStyle = '#ffd56b'; ctx.fillRect(wx + 6, dy + 4, 4, 4);
          ctx.fillStyle = '#9aa8b8'; ctx.fillRect(wx - 2, dy - 2, 20, 2);
          continue;
        }
        const lit = litFlags[r * winCols + c];
        const ww = arch === 1 ? 20 : arch === 2 ? 16 : 16;
        const wh = arch === 2 ? 16 : 14;
        if (wy + wh > y + h - 6) continue;

        ctx.fillStyle = outline; ctx.fillRect(wx, wy, ww, wh);
        if (lit) {
          ctx.fillStyle = arch === 2 ? '#ffe994' : '#ffdf73';
          ctx.fillRect(wx + 2, wy + 2, ww - 4, Math.floor((wh - 4) * 0.55));
          ctx.fillStyle = '#f2a134';
          ctx.fillRect(wx + 2, wy + 2 + Math.floor((wh - 4) * 0.55), ww - 4, Math.ceil((wh - 4) * 0.45));
          ctx.fillStyle = '#fff8cf';
          ctx.fillRect(wx + 2, wy + 2, 4, 2);
        } else {
          ctx.fillStyle = arch === 2 ? '#294866' : '#283647';
          ctx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
          ctx.fillStyle = arch === 2 ? '#6caae0' : '#4e6785';
          ctx.fillRect(wx + 4, wy + 4, 4, 2);
          ctx.fillRect(wx + 6, wy + 6, 2, 2);
        }
        // Переплёт окна
        ctx.fillStyle = '#24303e';
        if (arch === 1) {
          // Трёхстворчатое окно панельки
          ctx.fillRect(wx + 6, wy + 2, 2, wh - 4);
          ctx.fillRect(wx + 12, wy + 2, 2, wh - 4);
        } else {
          ctx.fillRect(wx + Math.floor(ww / 2) - 1, wy + 2, 2, wh - 4);
          ctx.fillRect(wx + 2, wy + Math.floor(wh / 2) - 1, ww - 4, 2);
        }
        // Подоконник
        ctx.fillStyle = '#8b9cb0'; ctx.fillRect(wx, wy + wh, ww, 2);

        // Ставни на старом доме (arch === 4)
        if (arch === 4) {
          ctx.fillStyle = '#334659';
          ctx.fillRect(wx - 2, wy + 2, 2, wh - 2);
          ctx.fillRect(wx + ww, wy + 2, 2, wh - 2);
        }
        // Балконы на кирпичных пятиэтажках (arch === 0, верхний ряд через окно)
        if (arch === 0 && r === 0 && (c % 2 === 0) && wy + wh + 6 < y + h - 6) {
          ctx.fillStyle = outline; ctx.fillRect(wx - 2, wy + wh - 2, ww + 4, 8);
          ctx.fillStyle = '#7f91a6'; ctx.fillRect(wx, wy + wh, ww, 4);
          ctx.fillStyle = '#2c3947';
          for (let bx = wx + 2; bx < wx + ww - 2; bx += 4) ctx.fillRect(bx, wy + wh, 2, 4);
        }
      }
    }

    // Полосатый козырёк магазина на 1-м этаже офисного/торгового здания (arch === 2)
    if (arch === 2 && w >= 88) {
      const awPals: [string, string][] = [['#1e88e5', '#eef4fa'], ['#2e7d32', '#eef4fa'], ['#d84315', '#fff3e0']];
      const [c1, c2] = awPals[awningPalIdx];
      const ay = y + h - 22;
      ctx.fillStyle = outline; ctx.fillRect(x + 8, ay, w - 16, 8);
      for (let sx = x + 10; sx < x + w - 12; sx += 8) {
        ctx.fillStyle = c1; ctx.fillRect(sx, ay + 2, 4, 4);
        ctx.fillStyle = c2; ctx.fillRect(sx + 4, ay + 2, Math.min(4, x + w - 10 - (sx + 4)), 4);
      }
    }

    // Грузовые ворота цеха завода (с жёлто-чёрной полосой)
    if (kind === 'factory' && w >= 120) {
      const gw = 52, gh = Math.min(28, facadeH - 12);
      const gx = snap(x + (w - gw) / 2), gy = y + h - gh - 2;
      ctx.fillStyle = outline;
      ctx.fillRect(gx - 2, gy - 2, gw + 4, gh + 2);
      ctx.fillStyle = '#5c6d7e';
      ctx.fillRect(gx, gy, gw, gh);
      ctx.fillStyle = '#3c4a59';
      for (let sy = gy + 4; sy < gy + gh; sy += 4) ctx.fillRect(gx + 2, sy, gw - 4, 2);
      // Жёлто-чёрная предупреждающая полоса над воротами
      for (let sx = gx; sx < gx + gw; sx += 8) {
        ctx.fillStyle = '#fdd835';
        ctx.fillRect(sx, gy - 6, 4, 4);
        ctx.fillStyle = '#1b222c';
        ctx.fillRect(sx + 4, gy - 6, 4, 4);
      }
    }
  }

  save() {
    if (this.resetting) return;
    this.checkAchievements();
    const ok = saveState();
    if (!ok && !this.saveErrorShown) {
      this.saveErrorShown = true;
      this.showToast('Не удалось сохранить прогресс.\nПроверьте доступное место или настройки хранилища браузера.');
    } else if (ok) {
      this.saveErrorShown = false;
    }
    if (state.money > 0 || state.level > 1) void this.syncLeaderboard(false);
  }

  update(_: number, dt: number) {
    if (!this.hero) return;
    const safeDt = Math.min(dt, 100);
    if (!this.menuOpen && !this.pauseOpen) {
      this.advanceTimers(safeDt);
      this.updateCityEvents(safeDt);
    }

    const sp = (state.energyMs > 0 ? 320 : 220) * SPEED_SKILLS[state.moveSpeed];
    let vx = (this.cursors.right.isDown || this.wasd.D.isDown ? 1 : 0) - (this.cursors.left.isDown || this.wasd.A.isDown ? 1 : 0);
    let vy = (this.cursors.down.isDown || this.wasd.S.isDown ? 1 : 0) - (this.cursors.up.isDown || this.wasd.W.isDown ? 1 : 0);
    if (vx === 0 && vy === 0 && (this.joyVec.x !== 0 || this.joyVec.y !== 0)) {
      vx = this.joyVec.x;
      vy = this.joyVec.y;
    }
    if (this.invOpen || this.settingsOpen || this.pauseOpen || this.buildMenuOpen || this.menuOpen || this.place === 'lift' || this.place === 'hall') vx = vy = 0;

    // за рулём героем управляет машина (герой скрыт и едет вместе с ней)
    if (this.driving >= 0) {
      if (this.place === 'city') this.updateDriving(vx, vy, safeDt);
      vx = vy = 0;
    }
    if (this.carSprites.length !== state.cars.length) this.refreshCars();
    // анимация ходьбы и поворот спрайта (4 направления)
    if (vx !== 0 || vy !== 0) this.heroAimAngle = Math.atan2(vy, vx);
    this.heroDir = stepHeroAnim(this.hero, this.heroDir, vx, vy);

    const len = Math.hypot(vx, vy);
    const scale = len > 1 ? 1 / len : 1;
    const size = this.place === 'flat' ? this.flatScale : 1;
    const mx = vx * scale * sp * size * safeDt / 1000, my = vy * scale * sp * size * safeDt / 1000;
    const area = this.place === 'flat' ? this.flatArea() : this.place === 'forest' ? FOREST : isInterior(this.place) ? this.interiorRect() : { x: 0, y: 0, w: this.W, h: this.H };
    const prevX = this.hero.x, prevY = this.hero.y;
    const nx = Phaser.Math.Clamp(this.hero.x + mx, area.x + 10 * size, area.x + area.w - 10 * size);
    if (!this.blocked(nx, this.hero.y, 10 * size)) this.hero.x = nx;
    const ny = Phaser.Math.Clamp(this.hero.y + my, area.y + 10 * size, area.y + area.h - 10 * size);
    if (!this.blocked(this.hero.x, ny, 10 * size)) this.hero.y = ny;

    if ((this.place === 'flat' || this.place === 'cottage') && this.placing && (this.hero.x !== prevX || this.hero.y !== prevY)) {
      this.updateBenchPreview(this.input.activePointer.worldX, this.input.activePointer.worldY);
    }

    // вход в дом
    if (this.place === 'city' && this.driving < 0 && Math.abs(this.hero.x - HOUSE_DOOR.x) < 24 && Math.abs(this.hero.y - HOUSE_DOOR.y - 14) < 12) this.askEnter();
    // выход из квартиры через дверь в прихожей
    if (this.place === 'flat' && Math.abs(this.hero.x - FLAT.x - (this.hallX + 45) * this.flatG.scaleX) < 26 * this.flatG.scaleX && this.hero.y > FLAT.y + FLAT.h - 16 * this.flatScale) this.showHome('hall');

    // выход из автосалона через дверь внизу
    // выход из лесного дома через дверь внизу главной комнаты
    if (this.place === 'cottage' && this.hero.y > COTTAGE_INT.y + COTTAGE_INT.h - 18 && Math.abs(this.hero.x - COTTAGE_INT.x - 180) < 36) this.leaveCottage();
    if (this.place === 'dealer' && this.hero.y > DEALER_INT.y + DEALER_INT.h - 18 && Math.abs(this.hero.x - DEALER_INT.x - DEALER_INT.w / 2) < 40) this.leaveDealer();
    if (this.place === 'city') {
      const hx = this.hero.x, hy = this.hero.y;
      const scanRSq = state.detector ? 260 * 260 : 0;
      const car = this.driving >= 0 ? state.cars[this.driving] : undefined;
      // в машине магнит не работает, лом собирается в багажник
      const magnetR = car ? 0 : (state.magnet ? 130 : 0) + MAGNET_SKILLS[state.magnetSkill];
      const magnetRSq = magnetR * magnetR;
      const cullR = Math.max(270, magnetR + 20);
      const pickupSq = car ? Math.pow(CAR_DEFS[car.kind].wid / 2 + 16, 2) : 24 * 24;
      const heavySq = 28 * 28;
      const store = car ? car.trunk : this.bag;
      const storeCap = car ? CAR_DEFS[car.kind].trunk : state.capacity;
      let bagW = car ? stockW(car.trunk) : this.bagWeight();

      for (let i = this.piles.length - 1; i >= 0; i--) {
        const p = this.piles[i];
        let dx = hx - p.x, dy = hy - p.y;
        if (Math.abs(dx) > cullR || Math.abs(dy) > cullR) { // далёкие кучи дальше не считаем
          if (p.visible === p.hidden) p.setVisible(!p.hidden);
          continue;
        }
        let dSq = dx * dx + dy * dy;

        if (magnetR > 0 && p.heavy === undefined && p.visible && dSq < magnetRSq && dSq > 1 &&
          bagW + p.weight <= storeCap && this.cachedSight(p, hx, hy)) {
          const d = Math.sqrt(dSq);
          const step = Math.min(d, (220 + state.magnetSkill * 20 + (magnetR - d) * 2.5) * safeDt / 1000);
          const px = p.x + (dx / d) * step, py = p.y + (dy / d) * step;
          if (!this.blocked(px, py, 6)) {
            p.setPosition(px, py);
            dx = hx - px; dy = hy - py;
            dSq = dx * dx + dy * dy;
            audio.magnetPull();
            if (Math.random() < 0.12) this.spawnBurst(px, py, 0x80deea, 1, 24, 0);
          }
        }
        const shouldVis = !p.hidden || dSq < scanRSq;
        if (p.visible !== shouldVis) {
          if (!p.visible && shouldVis && p.hidden) {
            audio.detectorPing();
            this.spawnPulseRing(p.x, p.y, 0x4fc3f7, 1.15, 300);
          }
          p.setVisible(shouldVis);
        }

        if (p.heavy !== undefined) {
          if (car) {
            if (dSq < pickupSq && this.time.now > this.heavyWarnAt) {
              this.heavyWarnAt = this.time.now + 4000;
              this.showToast(`${HEAVY[p.heavy].name}: тяжёлое берут только пешком`);
            }
            continue;
          }
          if (dSq < heavySq && state.heavy.length >= MAX_HEAVY && this.time.now > this.heavyWarnAt) {
            this.heavyWarnAt = this.time.now + 4000;
            audio.error();
            haptics.notify('error');
            this.showToast(`Максимум тяжёлых предметов (${MAX_HEAVY}/${MAX_HEAVY})`);
          }
          if (dSq < heavySq && state.heavy.length < MAX_HEAVY) {
            state.heavy.push(p.heavy);
            this.showToast(`${HEAVY[p.heavy].name}! Разберите дома на станке`);
            audio.pickupHeavy();
            haptics.impact('medium');
            this.spawnBurst(p.x, p.y, 0x90a4ae, 8, 60);
            this.bounceHero(0.16);
            this.recyclePile(p);
            this.piles.splice(i, 1);
            this.save();
          }
          continue;
        }
        if (car && dSq < pickupSq && p.visible && bagW + p.weight > storeCap && this.time.now > this.carWarnAt) {
          this.carWarnAt = this.time.now + 4000;
          this.showToast('Багажник полон — сдайте лом на приёмке');
        }
        if (dSq < pickupSq && p.visible && bagW + p.weight <= storeCap) {
          let m = p.metal;
          if (state.detector && m !== 'rare' && Math.random() < 0.03 + 0.01 * state.luck) m = 'rare';
          store[m] += p.weight;
          bagW += p.weight;
          state.stats.kg += p.weight;
          if (m === 'rare') state.stats.rare += p.weight;
          this.floatText(p.x, p.y - 8, `+${p.weight} ${METALS[m].name}`, cssHex(METALS[m].color), m === 'rare');
          audio.pickup(m);
          haptics.impact(m === 'rare' ? 'medium' : 'light');
          this.spawnBurst(p.x, p.y, METALS[m].color, m === 'rare' ? 14 : 6);
          if (m === 'rare') {
            this.spawnPulseRing(p.x, p.y, 0xffd54f, 1.8, 380);
            this.softShake(110, 0.0025);
          }
          this.bounceHero(0.11);
          this.popHud('.hud-bag');
          this.recyclePile(p);
          this.piles.splice(i, 1);
        }
      }
      // сдача (приёмка или скупщик у ларька во время события)
      const dm = car ? 40 : 0;
      const atDepot = Math.abs(hx - DEPOT.x) < 90 + dm && Math.abs(hy - DEPOT.y) < 60 + dm;
      const atBuyer = this.activeEvent === 'buyer' && Phaser.Math.Distance.Between(hx, hy, BUYER_POS.x, BUYER_POS.y) < 60;
      if (atDepot || atBuyer) {
        let rawSum = 0;
        const kg = this.bagWeight() + (car ? stockW(car.trunk) : 0);
        KEYS.forEach(k => {
          rawSum += this.bag[k] * METALS[k].price; this.bag[k] = 0;
          if (car) { rawSum += car.trunk[k] * METALS[k].price; car.trunk[k] = 0; }
        });
        const mult = this.activeEvent === 'buyer' ? BUYER_SELL_MULT : 1;
        const sum = Math.round(rawSum * mult);
        if (sum) {
          const big = sum >= 200;
          state.money += sum;
          state.stats.sold += sum;
          this.addXp(kg);
          this.floatText(hx, hy - 20, mult > 1 ? `+$${sum} (+30%)` : `+$${sum}`, '#69f0ae', big);
          this.floatText(hx, hy - 40, `+${kg} XP`, '#ea80fc');
          this.spawnBurst(hx, hy, 0x69f0ae, big ? 14 : 8, 85);
          this.popHud('.hud-pill.money');
          this.save();
          audio.sell(big);
          haptics.impact('medium');
        }
      }
    }

    // пассивный доход
    this.incomeAcc += (workerRate() * safeDt) / 1000;
    state.crew.forEach((w, i) => { w.total += rateOf(i) * safeDt / 1000; });
    if (this.incomeAcc >= 1) {
      const whole = Math.floor(this.incomeAcc);
      state.money += whole; this.incomeAcc -= whole;
    }

    // обновление HTML HUD
    if ((this.place === 'city' || this.place === 'forest') && !this.menuOpen && !this.settingsOpen && !this.pauseOpen) {
      if (!this.caseSpinning) this.updateHtmlHud();
      if (this.frame % 2 === 0) this.drawMinimapDynamic();
      if (this.place === 'forest') this.updateForest(safeDt);
    }
    if (!this.caseSpinning) this.updateFullSignal();
    this.syncPresence();
    this.updateRemotePlayers(safeDt);
    this.drawLevel();
    this.updateHotbar();
    this.flushHudPops();
    this.updateFeel(safeDt);
    if (!this.menuOpen && !this.pauseOpen && !this.settingsOpen) this.updateFactoryConveyors(safeDt);
    if (this.frame % 12 === 0) {
      const nightness = this.nightAmount();
      const mood: AudioMood = this.menuOpen ? 'menu'
        : (this.pauseOpen || this.settingsOpen) ? 'paused'
        : this.place === 'forest' ? 'day'
        : this.place !== 'city' ? 'flat'
        : nightness > 0.45 ? 'night' : 'day';
      audio.setMood(mood);
      const inCityActive = this.place === 'city' && !this.menuOpen && !this.pauseOpen && !this.settingsOpen;
      audio.setAmbient({
        rain: inCityActive && this.activeEvent === 'rain',
        night: inCityActive && nightness > 0.45,
        bench: this.place === 'flat' && !this.pauseOpen && !this.settingsOpen && state.benches.some(b => b.job !== null && b.job.remainingMs > 0),
      });
    }
  }
}


// ---------- Обучение (отдельная сцена) ----------
const TUT_W = 1520, TUT_H = 600, TUT_Y0 = 150, TUT_Y1 = 450, TUT_CAP = 5;
const TUT_MOVE = { x: 250, y: 300 };
const TUT_DEPOT = { x: 780, y: 255 };
const TUT_KIOSK = { x: 1080, y: 255 };
const TUT_GARAGE = { x: 1360, y: 250 };
const TUT_FENCES = [310, 620, 940, 1220];
const TUT_PILES_DEF: { metal: MetalKey; x: number; y: number }[] = [
  { metal: 'iron', x: 390, y: 245 },
  { metal: 'iron', x: 445, y: 355 },
  { metal: 'alu', x: 495, y: 240 },
  { metal: 'alu', x: 535, y: 350 },
  { metal: 'copper', x: 575, y: 295 },
];

interface TutStep {
  id: string;
  text: { touch: string; desktop: string };
  target?: () => { x: number; y: number } | null;
  isDone: () => boolean;
  onEnter?: () => void;
  onDone?: () => void;
}

interface TutPile {
  img: Phaser.GameObjects.Image;
  metal: MetalKey;
  taken: boolean;
}

interface TutFence {
  x: number;
  active: boolean;
  gfx: Phaser.GameObjects.Graphics;
}

class TutorialScene extends Phaser.Scene {
  constructor() { super('Tutorial'); }

  hero!: Phaser.GameObjects.Sprite;
  tutHeroDir: HeroDir = 'down';
  cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  wasd!: Record<string, Phaser.Input.Keyboard.Key>;
  joyBase!: Phaser.GameObjects.Arc;
  joyKnob!: Phaser.GameObjects.Arc;
  joyPointerId: number | null = null;
  joyOrigin = { x: 80, y: 0 };
  joyVec = { x: 0, y: 0 };
  touchUI?: boolean;

  tState = { bag: emptyStock(), money: 0, picks: 0, workers: 0 };
  soldDone = false;
  garageDone = false;
  stepIdx = 0;
  stepTransitioning = false;
  steps: TutStep[] = [];
  piles: TutPile[] = [];
  fences: TutFence[] = [];
  solids: Phaser.Geom.Rectangle[] = [];
  garageImg!: Phaser.GameObjects.Image;
  garageLock!: Phaser.GameObjects.Text;

  targetRing!: Phaser.GameObjects.Arc;
  arrow!: Phaser.GameObjects.Triangle;
  hint!: Phaser.GameObjects.Text;
  hintAct?: () => void;
  fullText!: Phaser.GameObjects.Text;
  floats: Phaser.GameObjects.Text[] = [];
  floatNext = 0;
  frame = 0;
  lastHud = '';
  lastBanner = '';

  bannerEl?: HTMLDivElement;
  botEl?: HTMLDivElement;
  stepHeadEl?: HTMLSpanElement;
  stepTextEl?: HTMLDivElement;
  skipBtnEl?: HTMLButtonElement;
  hudEl?: HTMLDivElement;
  hireBtnEl?: HTMLButtonElement;
  noteEl?: HTMLDivElement;
  modalEl?: HTMLDivElement;
  modalKind: '' | 'kiosk' | 'lockpick' | 'garageResult' | 'finish' = '';

  skipArmed = false;
  skipTimer?: Phaser.Time.TimerEvent;
  stepTimer?: Phaser.Time.TimerEvent;
  noteTimer?: number;
  lockpickRaf?: number;
  lockpickFlashTimer?: number;
  lockpickKeyHandler?: (e: KeyboardEvent) => void;

  bagWeight() {
    return KEYS.reduce((s, k) => s + this.tState.bag[k], 0);
  }

  isTouchUI() {
    return this.touchUI ??= this.scale.width < 700 || window.matchMedia('(pointer: coarse)').matches;
  }

  stopDomBubble(el: HTMLElement) {
    ['mousedown', 'touchstart', 'pointerdown'].forEach(ev => el.addEventListener(ev, e => e.stopPropagation()));
  }

  create() {
    audio.setAmbient({ rain: false, night: false, bench: false });
    audio.setMood('day');
    // полный сброс локального состояния при (пере)запуске сцены
    this.tState = { bag: emptyStock(), money: 0, picks: 0, workers: 0 };
    this.soldDone = false;
    this.garageDone = false;
    this.stepIdx = 0;
    this.stepTransitioning = false;
    this.joyPointerId = null;
    this.joyVec = { x: 0, y: 0 };
    this.touchUI = undefined;
    this.piles = [];
    this.fences = [];
    this.solids = [];
    this.floats = [];
    this.floatNext = 0;
    this.frame = 0;
    this.lastHud = '';
    this.lastBanner = '';
    this.modalKind = '';
    this.skipArmed = false;
    this.hintAct = undefined;

    ensureSprites(this);
    injectUiStyles();
    this.game.canvas.style.imageRendering = state.antialias ? 'auto' : 'pixelated';
    this.textures.each((tex: Phaser.Textures.Texture) => {
      if (tex.key && !tex.key.startsWith('__')) tex.setFilter(Phaser.Textures.FilterMode.NEAREST);
    }, this);
    this.cameras.main.setBackgroundColor('#3b4a35');

    this.input.once('pointerdown', () => audio.init());
    this.input.enabled = true;
    this.input.keyboard!.once('keydown', () => audio.init());
    this.input.addPointer(2);
    this.input.mouse?.disableContextMenu();

    this.buildMap();
    this.hero = this.add.sprite(100, 300, 'hero-sheet', 0).setDepth(10);
    this.cameras.main.startFollow(this.hero, true, 0.12, 0.12);

    this.cursors = this.input.keyboard!.createCursorKeys();
    this.wasd = this.input.keyboard!.addKeys('W,A,S,D') as Record<string, Phaser.Input.Keyboard.Key>;

    this.buildWorldUI();
    this.buildDomUI();
    this.buildControls();
    this.buildSteps();

    this.scale.on('resize', this.onResize, this);
    this.events.once('shutdown', () => this.cleanup());

    this.onResize();
    this.enterStep(0);
  }

  buildMap() {
    const g = this.add.graphics().setDepth(0);
    // трава и дорожка
    g.fillStyle(0x3b4a35).fillRect(0, 0, TUT_W, TUT_H);
    g.fillStyle(0x7d8578).fillRect(40, TUT_Y0, TUT_W - 80, TUT_Y1 - TUT_Y0);
    g.fillStyle(0x2c2c33).fillRect(40, 260, TUT_W - 80, 80);
    g.fillStyle(0xe0c040);
    for (let x = 60; x < TUT_W - 60; x += 44) g.fillRect(x, 298, 22, 4);
    // верхний и нижний бордюры коридора
    g.fillStyle(0x37474f)
      .fillRect(32, TUT_Y0 - 12, TUT_W - 64, 12)
      .fillRect(32, TUT_Y1, TUT_W - 64, 12)
      .fillRect(28, TUT_Y0 - 12, 12, TUT_Y1 - TUT_Y0 + 24)
      .fillRect(TUT_W - 40, TUT_Y0 - 12, 12, TUT_Y1 - TUT_Y0 + 24);

    // точка старта
    g.fillStyle(0x2e7d32, 0.25).fillCircle(TUT_MOVE.x, TUT_MOVE.y, 26);
    g.lineStyle(2, 0x69f0ae, 0.9).strokeCircle(TUT_MOVE.x, TUT_MOVE.y, 26);

    // 5 куч лома (не пропадают и не удаляются)
    TUT_PILES_DEF.forEach(d => {
      const img = this.add.image(d.x, d.y, `scrap-${d.metal}-${this.piles.length % SCRAP_VARIANT_COUNT}`).setDepth(5);
      this.piles.push({ img, metal: d.metal, taken: false });
    });

    // пункт приёма
    this.add.image(TUT_DEPOT.x, TUT_DEPOT.y, 'depot').setDepth(2.5);
    this.add.rectangle(TUT_DEPOT.x, TUT_DEPOT.y - 60, 160, 16, 0xfdd835).setDepth(2);
    this.add.text(TUT_DEPOT.x, TUT_DEPOT.y, 'ПРИЁМ\nМЕТАЛЛА', { fontSize: '18px', align: 'center', color: '#fff' })
      .setOrigin(0.5).setDepth(3);

    // ларёк
    this.solids.push(new Phaser.Geom.Rectangle(TUT_KIOSK.x - 35, TUT_KIOSK.y - 25, 70, 50));
    this.add.image(TUT_KIOSK.x, TUT_KIOSK.y, 'kiosk').setDepth(3.5)
      .setInteractive({ useHandCursor: true }).on('pointerdown', () => {
        if (this.modalKind || this.stepIdx < 4) return;
        if (this.nearKiosk()) this.openKioskModal();
        else this.showNote('Подойдите ближе к ларьку');
      });
    this.add.text(TUT_KIOSK.x, TUT_KIOSK.y, 'ЛАРЁК', { fontSize: '14px', color: '#fff' }).setOrigin(0.5).setDepth(4);

    // гараж
    this.solids.push(new Phaser.Geom.Rectangle(TUT_GARAGE.x - 44, TUT_GARAGE.y - 32, 88, 56));
    this.garageImg = this.add.image(TUT_GARAGE.x, TUT_GARAGE.y - 4, 'garageClosed').setDepth(3.5)
      .setInteractive({ useHandCursor: true }).on('pointerdown', () => {
        if (this.modalKind || this.stepIdx < 5 || this.garageDone) return;
        if (this.nearGarage()) this.openLockpickModal();
        else this.showNote('Подойдите ближе к воротам гаража');
      });
    this.garageLock = this.add.text(TUT_GARAGE.x, TUT_GARAGE.y - 6, 'ЗАКРЫТО', { fontSize: '11px', fontStyle: 'bold', color: '#fdd835', stroke: '#000', strokeThickness: 2 })
      .setOrigin(0.5).setDepth(4);

    // заборы между зонами
    TUT_FENCES.forEach(fx => {
      const fg = this.add.graphics().setDepth(6);
      fg.fillStyle(0xc62828).fillRect(fx - 4, TUT_Y0, 8, TUT_Y1 - TUT_Y0);
      fg.fillStyle(0xffffff);
      for (let y = TUT_Y0 + 8; y < TUT_Y1 - 8; y += 28) fg.fillRect(fx - 4, y, 8, 14);
      fg.fillStyle(0x263238);
      for (let y = TUT_Y0; y <= TUT_Y1; y += 60) fg.fillRect(fx - 6, y - 4, 12, 8);
      this.fences.push({ x: fx, active: true, gfx: fg });
    });
  }

  openFence(idx: number) {
    const f = this.fences[idx];
    if (!f || !f.active) return;
    f.active = false;
    f.gfx.setVisible(false);
  }

  buildWorldUI() {
    this.targetRing = this.add.circle(0, 0, 24, 0xfdd835, 0.16)
      .setStrokeStyle(3, 0xfdd835, 0.95).setDepth(9).setVisible(false);
    this.arrow = this.add.triangle(0, 0, 0, 0, 20, 10, 0, 20, 0xfdd835)
      .setStrokeStyle(2, 0x1a1a2e).setDepth(11).setVisible(false);

    const style = { fontSize: '13px', color: '#fff', stroke: '#000', strokeThickness: 3 };
    this.hint = this.add.text(0, 0, '', { ...style, backgroundColor: '#263238', padding: { x: 6, y: 3 } })
      .setOrigin(0.5, 1).setDepth(75).setVisible(false);
    this.hint.setInteractive({ useHandCursor: true }).on('pointerdown', () => {
      if (this.modalKind) return;
      this.hint.setVisible(false);
      this.hintAct?.();
    });

    this.fullText = this.add.text(0, 0, 'Рюкзак полон!\nНеси металл в приём', {
      fontSize: '16px', color: '#fff', align: 'center', backgroundColor: '#c62828', padding: { x: 12, y: 8 },
    }).setOrigin(0.5).setScrollFactor(0).setDepth(105).setVisible(false);

    for (let i = 0; i < 8; i++) {
      this.floats.push(this.add.text(0, 0, '', style).setOrigin(0.5).setDepth(76).setVisible(false));
    }
  }

  buildDomUI() {
    const wrap = this.bannerEl = document.body.appendChild(document.createElement('div'));
    wrap.className = 'tut-top';

    const box = wrap.appendChild(document.createElement('div'));
    box.className = 'tut-box';
    this.stopDomBubble(box);

    const head = box.appendChild(document.createElement('div'));
    head.className = 'tut-head';
    this.stepHeadEl = head.appendChild(document.createElement('span'));
    this.skipBtnEl = head.appendChild(document.createElement('button'));
    this.skipBtnEl.className = 'tut-skip';
    this.skipBtnEl.textContent = 'Пропустить обучение';
    this.skipBtnEl.onclick = () => {
      audio.init();
      if (!this.skipArmed) {
        this.skipArmed = true;
        this.skipBtnEl!.textContent = 'Точно?';
        this.skipBtnEl!.classList.add('armed');
        this.skipTimer?.remove();
        this.skipTimer = this.time.delayedCall(3500, () => {
          this.skipArmed = false;
          if (this.skipBtnEl) {
            this.skipBtnEl.textContent = 'Пропустить обучение';
            this.skipBtnEl.classList.remove('armed');
          }
        });
      } else {
        this.finishTutorial();
      }
    };

    this.stepTextEl = box.appendChild(document.createElement('div'));
    this.stepTextEl.className = 'tut-text';

    const bot = this.botEl = document.body.appendChild(document.createElement('div'));
    bot.className = 'tut-bot';

    this.hudEl = bot.appendChild(document.createElement('div'));
    this.hudEl.className = 'tut-hud';

    this.hireBtnEl = bot.appendChild(document.createElement('button'));
    this.hireBtnEl.className = 'tut-hire';
    this.hireBtnEl.textContent = 'Нанять сотрудника (в обучении бесплатно)';
    this.hireBtnEl.style.display = 'none';
    this.stopDomBubble(this.hireBtnEl);
    this.hireBtnEl.onclick = () => {
      audio.init();
      if (this.tState.workers > 0) return;
      this.tState.workers = 1;
      audio.sell();
      this.hireBtnEl!.style.display = 'none';
      this.updateHud(true);
    };

    this.noteEl = bot.appendChild(document.createElement('div'));
    this.noteEl.className = 'tut-note';
    this.noteEl.style.display = 'none';
    this.stopDomBubble(this.noteEl);
    this.noteEl.onclick = () => {
      window.clearTimeout(this.noteTimer);
      if (this.noteEl) this.noteEl.style.display = 'none';
    };

    this.modalEl = document.body.appendChild(document.createElement('div'));
    this.modalEl.className = 'inv';
  }

  buildControls() {
    this.joyBase = this.add.circle(80, this.scale.height - 80, 48, 0xffffff, 0.14)
      .setStrokeStyle(2, 0xffffff, 0.35).setScrollFactor(0).setDepth(110);
    this.joyKnob = this.add.circle(80, this.scale.height - 80, 22, 0xffffff, 0.45)
      .setScrollFactor(0).setDepth(111);

    this.input.on('pointerdown', (p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) => {
      if (this.modalKind || over.length > 0 || this.joyPointerId !== null) return;
      if (!p.wasTouch && this.scale.width >= 700) return;
      this.joyPointerId = p.id;
      this.joyOrigin = { x: p.x, y: p.y };
      this.joyBase.setPosition(p.x, p.y).setVisible(true);
      this.joyKnob.setPosition(p.x, p.y).setVisible(true);
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (p.id !== this.joyPointerId) return;
      const maxR = 48;
      const dx = p.x - this.joyOrigin.x, dy = p.y - this.joyOrigin.y;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(dist, maxR);
      const ang = Math.atan2(dy, dx);
      this.joyKnob.setPosition(this.joyOrigin.x + Math.cos(ang) * clamped, this.joyOrigin.y + Math.sin(ang) * clamped);
      if (dist > 6) {
        const power = clamped / maxR;
        this.joyVec = { x: Math.cos(ang) * power, y: Math.sin(ang) * power };
      } else {
        this.joyVec = { x: 0, y: 0 };
      }
    });
    const endJoy = (p: Phaser.Input.Pointer) => {
      if (p.id !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.joyVec = { x: 0, y: 0 };
      this.resetJoyVisual();
    };
    this.input.on('pointerup', endJoy);
    this.input.on('pointerupoutside', endJoy);

    this.input.keyboard!.on('keydown-E', (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (this.modalKind === 'kiosk') { this.closeModal(); return; }
      if (this.modalKind) return;
      if (this.stepIdx >= 4 && this.nearKiosk()) { this.openKioskModal(); return; }
      if (this.stepIdx >= 5 && !this.garageDone && this.nearGarage()) { this.openLockpickModal(); return; }
    });
    this.input.keyboard!.on('keydown-ESC', () => {
      if (this.modalKind === 'garageResult') {
        this.garageDone = true;
        this.closeModal();
      } else if (this.modalKind === 'kiosk' || this.modalKind === 'lockpick') {
        this.closeModal();
      }
    });
  }

  buildSteps() {
    this.steps = [
      {
        id: 'move',
        text: { touch: 'Тяни пальцем, чтобы идти', desktop: 'WASD или стрелки — ходьба' },
        target: () => TUT_MOVE,
        isDone: () => Phaser.Math.Distance.Between(this.hero.x, this.hero.y, TUT_MOVE.x, TUT_MOVE.y) < 34,
        onDone: () => this.openFence(0),
      },
      {
        id: 'collect',
        text: { touch: 'Наступай на лом, чтобы подобрать (0/5)', desktop: 'Наступай на лом, чтобы подобрать (0/5)' },
        target: () => {
          let best: { x: number; y: number } | null = null, bestD = Infinity;
          for (const p of this.piles) {
            if (p.taken) continue;
            const d = (p.img.x - this.hero.x) ** 2 + (p.img.y - this.hero.y) ** 2;
            if (d < bestD) { bestD = d; best = { x: p.img.x, y: p.img.y }; }
          }
          return best;
        },
        isDone: () => this.bagWeight() >= TUT_CAP,
        onDone: () => {
          audio.tone(330, 0, 0.15, 'square', 0.12);
          audio.tone(247, 0.18, 0.25, 'square', 0.12);
          this.fullText.setVisible(true);
          this.openFence(1);
        },
      },
      {
        id: 'sell',
        text: {
          touch: 'Иди в зелёную зону ПРИЁМ МЕТАЛЛА,\nметалл сдаётся сам',
          desktop: 'Иди в зелёную зону ПРИЁМ МЕТАЛЛА,\nметалл сдаётся сам',
        },
        target: () => TUT_DEPOT,
        isDone: () => this.soldDone,
      },
      {
        id: 'worker',
        text: {
          touch: 'Сотрудники зарабатывают сами.\nНажми кнопку ниже',
          desktop: 'Сотрудники зарабатывают сами.\nНажми кнопку ниже',
        },
        onEnter: () => { if (this.hireBtnEl) this.hireBtnEl.style.display = 'block'; },
        isDone: () => this.tState.workers >= 1,
        onDone: () => {
          if (this.hireBtnEl) this.hireBtnEl.style.display = 'none';
          this.openFence(2);
        },
      },
      {
        id: 'kiosk',
        text: {
          touch: `Возьми отмычку в ларьке\n(в игре стоит $${LOCKPICK_PRICE})`,
          desktop: `Подойди к ларьку и возьми отмычку\n(в игре стоит $${LOCKPICK_PRICE})`,
        },
        target: () => TUT_KIOSK,
        isDone: () => this.tState.picks >= 1,
        onDone: () => this.openFence(3),
      },
      {
        id: 'garage',
        text: {
          touch: 'Подойди к воротам гаража и нажми\nпо нему, чтобы взломать',
          desktop: 'Подойди к воротам гаража — жми E\nили кликни по воротам',
        },
        target: () => ({ x: TUT_GARAGE.x, y: TUT_GARAGE.y + 28 }),
        isDone: () => this.garageDone,
      },
      {
        id: 'finish',
        text: { touch: 'Обучение пройдено!', desktop: 'Обучение пройдено!' },
        onEnter: () => this.openFinishCard(),
        isDone: () => false,
      },
    ];
  }

  enterStep(idx: number) {
    this.stepIdx = Math.min(idx, this.steps.length - 1);
    this.updateBanner(true);
    this.steps[this.stepIdx].onEnter?.();
  }

  updateBanner(force = false) {
    const step = this.steps[this.stepIdx];
    if (!step || !this.stepHeadEl || !this.stepTextEl) return;
    let body = this.isTouchUI() ? step.text.touch : step.text.desktop;
    if (step.id === 'collect') body = body.replace('(0/5)', `(${this.bagWeight()}/${TUT_CAP})`);
    const snap = `${this.stepIdx}:${body}`;
    if (!force && snap === this.lastBanner) return;
    this.lastBanner = snap;
    this.stepHeadEl.textContent = `Шаг ${this.stepIdx + 1}/${this.steps.length}`;
    this.stepTextEl.textContent = body;
  }

  updateHud(force = false) {
    if (!this.hudEl) return;
    const rate = this.tState.workers > 0 ? ' | $0.8/с' : '';
    const picks = this.tState.picks > 0 ? ` | Отмычек: ${this.tState.picks}` : '';
    const txt = `Деньги: $${Math.floor(this.tState.money)} | Рюкзак: ${this.bagWeight()}/${TUT_CAP} кг${rate}${picks}`;
    if (!force && txt === this.lastHud) return;
    this.lastHud = txt;
    this.hudEl.textContent = txt;
  }

  showNote(msg: string, ms = 6500) {
    if (!this.noteEl) return;
    this.noteEl.textContent = msg;
    this.noteEl.style.display = 'block';
    window.clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => {
      if (this.noteEl) this.noteEl.style.display = 'none';
    }, ms);
  }

  floatText(x: number, y: number, msg: string, color = '#fff') {
    const t = this.floats[this.floatNext];
    if (!t) return;
    this.floatNext = (this.floatNext + 1) % this.floats.length;
    this.tweens.killTweensOf(t);
    t.setText(msg).setColor(color).setPosition(x, y).setAlpha(1).setVisible(true);
    this.tweens.add({ targets: t, y: y - 32, alpha: 0, duration: 900, onComplete: () => t.setVisible(false) });
  }

  nearKiosk() {
    return Phaser.Math.Distance.Between(this.hero.x, this.hero.y, TUT_KIOSK.x, TUT_KIOSK.y) < 85;
  }

  nearGarage() {
    return this.hero.y > TUT_GARAGE.y && Phaser.Math.Distance.Between(this.hero.x, this.hero.y, TUT_GARAGE.x, TUT_GARAGE.y + 28) < 75;
  }

  openModalWin(kind: 'kiosk' | 'lockpick' | 'garageResult' | 'finish', title: string) {
    this.stopLockpick();
    this.modalKind = kind;
    this.input.enabled = false;
    this.joyPointerId = null;
    this.joyVec = { x: 0, y: 0 };
    this.resetJoyVisual();
    this.hint.setVisible(false);
    this.modalEl!.innerHTML = `<div class="inv-win" style="max-width:94vw;text-align:center;box-sizing:border-box"><div class="inv-head"><h3>${title}</h3></div></div>`;
    this.modalEl!.style.display = 'flex';
    return this.modalEl!.firstElementChild as HTMLElement;
  }

  closeModal() {
    this.stopLockpick();
    this.modalKind = '';
    this.input.enabled = true;
    if (this.modalEl) {
      this.modalEl.style.display = 'none';
      this.modalEl.replaceChildren();
    }
  }

  modalBtn(parent: Element, text: string, act: () => void, bg = '#1565c0') {
    const b = parent.appendChild(document.createElement('button'));
    b.textContent = text;
    b.style.cssText = `background:${bg};margin:4px`;
    b.onclick = () => { audio.init(); act(); };
    return b;
  }

  openKioskModal() {
    const win = this.openModalWin('kiosk', 'Ларёк');
    const p = win.appendChild(document.createElement('p'));
    if (this.tState.picks > 0) {
      p.textContent = 'Отмычка уже у тебя! Иди к воротам гаража.';
    } else {
      p.textContent = `Возьми отмычку (в игре стоит $${LOCKPICK_PRICE})`;
      this.modalBtn(win, 'Взять отмычку (бесплатно)', () => {
        this.tState.picks = 1;
        audio.pickup('copper');
        this.updateHud(true);
        this.closeModal();
      }, '#2e7d32');
    }
    this.modalBtn(win, 'Закрыть', () => this.closeModal(), '#c62828');
  }

  stopLockpick() {
    if (this.lockpickRaf !== undefined) {
      cancelAnimationFrame(this.lockpickRaf);
      this.lockpickRaf = undefined;
    }
    if (this.lockpickFlashTimer !== undefined) {
      window.clearTimeout(this.lockpickFlashTimer);
      this.lockpickFlashTimer = undefined;
    }
    if (this.lockpickKeyHandler) {
      window.removeEventListener('keydown', this.lockpickKeyHandler);
      this.lockpickKeyHandler = undefined;
    }
  }

  openLockpickModal() {
    const win = this.openModalWin('lockpick', 'Взлом гаража');
    const info = win.appendChild(document.createElement('div'));
    const status = win.appendChild(document.createElement('p'));
    const bar = win.appendChild(document.createElement('div'));
    bar.className = 'sc-bar';
    const zone = bar.appendChild(document.createElement('div'));
    zone.className = 'sc-zone';
    const cur = bar.appendChild(document.createElement('div'));
    cur.className = 'sc-cur';

    let hits = 0;
    let pos = 0;
    let dir = 1;
    let zStart = 35;
    const zWidth = 20;
    let lastT = performance.now();

    const flash = (cls: 'hit' | 'miss') => {
      bar.classList.remove('hit', 'miss');
      bar.classList.add(cls);
      window.clearTimeout(this.lockpickFlashTimer);
      this.lockpickFlashTimer = window.setTimeout(() => bar.classList.remove(cls), 200);
    };
    const rollZone = () => {
      zStart = 12 + Math.random() * (76 - zWidth);
      zone.style.left = `${zStart}%`;
      zone.style.width = `${zWidth}%`;
    };
    const updateInfo = () => { info.textContent = `Успехов подряд: ${hits} / 3`; };

    rollZone();
    updateInfo();
    status.textContent = 'Жми ПРОБЕЛ (или кнопку), когда бегунок в зелёной зоне';

    const checkHit = () => {
      if (this.modalKind !== 'lockpick') return;
      audio.init();
      const barW = bar.clientWidth || 340;
      const halfCurPct = (cur.offsetWidth / 2 / barW) * 100 + 0.5;
      const isHit = pos + halfCurPct >= zStart && pos - halfCurPct <= zStart + zWidth;
      if (isHit) {
        hits++;
        flash('hit');
        audio.lockHit();
        haptics.impact('light');
        if (hits >= 3) {
          this.stopLockpick();
          this.garageImg.setTexture('garageOpen');
          this.garageLock.setVisible(false);
          this.tState.bag.copper += 3;
          this.tState.bag.alu += 2;
          this.updateHud(true);
          audio.sell();
          const res = this.openModalWin('garageResult', 'Гараж взломан!');
          res.appendChild(document.createElement('p')).textContent = 'Найдено: Медь 3 кг, Алюминий 2 кг';
          const warn = res.appendChild(document.createElement('p'));
          warn.style.cssText = 'max-width:360px;font-size:13px;color:#cfd8dc';
          warn.textContent = 'В настоящей игре промах может сломать отмычку, а владелец отберёт металл из рюкзака. Гараж обновляется через 5 минут.';
          this.modalBtn(res, 'Дальше', () => { this.garageDone = true; this.closeModal(); }, '#2e7d32');
          return;
        }
        rollZone();
        updateInfo();
        status.textContent = `Отлично! Ещё ${3 - hits}.`;
      } else {
        hits = 0;
        flash('miss');
        audio.tone(220, 0, 0.18, 'square', 0.12);
        rollZone();
        updateInfo();
        status.textContent = 'Промах! Счётчик сброшен (0/3). В обучении отмычка не ломается.';
      }
    };

    bar.onpointerdown = e => { e.preventDefault(); checkHit(); };
    const hitBtn = win.appendChild(document.createElement('button'));
    hitBtn.textContent = 'Попасть (Пробел)';
    hitBtn.style.cssText = 'background:#2e7d32;margin:4px';
    hitBtn.onpointerdown = e => { e.preventDefault(); checkHit(); };
    this.modalBtn(win, 'Отмена', () => this.closeModal(), '#c62828');

    this.lockpickKeyHandler = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) checkHit();
      }
    };
    window.addEventListener('keydown', this.lockpickKeyHandler);

    const tick = (now: number) => {
      if (this.modalKind !== 'lockpick') return;
      const dt = Math.min(0.05, (now - lastT) / 1000);
      lastT = now;
      pos += dir * 72 * dt;
      if (pos >= 100) { pos = 100; dir = -1; }
      else if (pos <= 0) { pos = 0; dir = 1; }
      cur.style.left = `${pos}%`;
      this.lockpickRaf = requestAnimationFrame(tick);
    };
    this.lockpickRaf = requestAnimationFrame(tick);
  }

  openFinishCard() {
    const win = this.openModalWin('finish', 'Обучение пройдено!');
    const p = win.appendChild(document.createElement('p'));
    p.style.cssText = 'max-width:340px;white-space:pre-line';
    p.textContent = 'Копи деньги: рюкзак, сотрудники, металлоискатель.\nВ ДОМЕ 7 есть станок для тяжёлого лома.';
    this.modalBtn(win, 'В город', () => this.finishTutorial(), '#2e7d32');
  }

  finishTutorial() {
    state.tutorialDone = true;
    saveState();
    this.scene.start('Main', { fromTutorial: true });
  }

  resetJoyVisual() {
    const showIdle = this.isTouchUI();
    const compact = this.scale.width < 420;
    const x = compact ? 64 : 76;
    const y = this.scale.height - (compact ? 74 : 76);
    this.joyBase.setPosition(x, y).setVisible(showIdle);
    this.joyKnob.setPosition(x, y).setVisible(showIdle);
  }

  onResize() {
    this.touchUI = undefined;
    const sw = this.scale.width, sh = this.scale.height;
    const bx = Math.min(0, (TUT_W - sw) / 2);
    const by = Math.min(0, (TUT_H - sh) / 2);
    this.cameras.main.setBounds(bx, by, Math.max(TUT_W, sw), Math.max(TUT_H, sh));
    this.fullText.setPosition(sw / 2, sh - (sw < 420 ? 150 : 120));
    if (this.joyPointerId === null) this.resetJoyVisual();
    tg?.BackButton?.hide?.();
    this.updateBanner(true);
  }

  blocked(x: number, y: number, r = 10) {
    return this.solids.some(s => x + r > s.x && x - r < s.right && y + r > s.y && y - r < s.bottom);
  }

  updateHint() {
    if (this.modalKind) { this.hint.setVisible(false); return; }
    const show = (label: string, x: number, y: number, act: () => void) => {
      this.hintAct = act;
      const touch = this.isTouchUI();
      if (touch) label = label.replace('[E] ', '');
      if (this.hint.text !== label) this.hint.setPadding(touch ? 12 : 6, touch ? 10 : 3).setText(label);
      this.hint.setPosition(x, y).setVisible(true);
    };
    if (this.stepIdx >= 5 && !this.garageDone && this.nearGarage()) {
      show('[E] Взломать', TUT_GARAGE.x, TUT_GARAGE.y - 36, () => { if (this.nearGarage()) this.openLockpickModal(); });
      return;
    }
    if (this.stepIdx >= 4 && this.tState.picks === 0 && this.nearKiosk()) {
      show('[E] Ларёк', TUT_KIOSK.x, TUT_KIOSK.y - 32, () => { if (this.nearKiosk()) this.openKioskModal(); });
      return;
    }
    this.hint.setVisible(false);
  }

  update(_: number, dt: number) {
    const safeDt = Math.min(dt, 100);
    this.frame++;

    // упрощённое движение героя
    let vx = (this.cursors.right.isDown || this.wasd.D.isDown ? 1 : 0) - (this.cursors.left.isDown || this.wasd.A.isDown ? 1 : 0);
    let vy = (this.cursors.down.isDown || this.wasd.S.isDown ? 1 : 0) - (this.cursors.up.isDown || this.wasd.W.isDown ? 1 : 0);
    if (vx === 0 && vy === 0 && (this.joyVec.x !== 0 || this.joyVec.y !== 0)) {
      vx = this.joyVec.x;
      vy = this.joyVec.y;
    }
    if (this.modalKind) vx = vy = 0;

    this.tutHeroDir = stepHeroAnim(this.hero, this.tutHeroDir, vx, vy);

    const len = Math.hypot(vx, vy);
    const k = len > 1 ? 1 / len : 1;
    const mx = vx * k * 220 * safeDt / 1000;
    const my = vy * k * 220 * safeDt / 1000;
    const prevX = this.hero.x;

    let nx = Phaser.Math.Clamp(this.hero.x + mx, 50, TUT_W - 50);
    // заборы блокируют только движение вперёд
    if (nx > prevX) {
      for (const f of this.fences) {
        if (f.active && prevX <= f.x - 10 && nx + 14 > f.x) nx = Math.min(nx, f.x - 14);
      }
    }
    if (!this.blocked(nx, this.hero.y, 10)) this.hero.x = nx;

    const ny = Phaser.Math.Clamp(this.hero.y + my, TUT_Y0 + 12, TUT_Y1 - 12);
    if (!this.blocked(this.hero.x, ny, 10)) this.hero.y = ny;

    // сбор лома (шаг 2)
    if (this.stepIdx >= 1) {
      for (const p of this.piles) {
        if (p.taken) continue;
        const dx = this.hero.x - p.img.x, dy = this.hero.y - p.img.y;
        if (dx * dx + dy * dy < 26 * 26 && this.bagWeight() < TUT_CAP) {
          p.taken = true;
          p.img.setVisible(false);
          this.tState.bag[p.metal]++;
          audio.pickup(p.metal);
          this.floatText(p.img.x, p.img.y - 8, `+1 ${METALS[p.metal].name}`);
          this.updateBanner();
        }
      }
    }

    // сдача в приёмку (шаг 3)
    if (this.stepIdx >= 2 && this.bagWeight() > 0 &&
      Math.abs(this.hero.x - TUT_DEPOT.x) < 90 && Math.abs(this.hero.y - TUT_DEPOT.y) < 60) {
      let sum = 0;
      KEYS.forEach(m => { sum += this.tState.bag[m] * METALS[m].price; this.tState.bag[m] = 0; });
      if (sum > 0) {
        this.tState.money += sum;
        this.fullText.setVisible(false);
        audio.sell();
        this.floatText(this.hero.x, this.hero.y - 20, `+$${sum}`, '#69f0ae');
        this.showNote(`Железо $${METALS.iron.price}, алюминий $${METALS.alu.price}, медь $${METALS.copper.price}.\nЧем реже металл, тем дороже`);
        this.soldDone = true;
      }
    }

    // пассивный доход от нанятого сотрудника в обучении (шаг 4+)
    if (this.tState.workers > 0) {
      this.tState.money += 0.8 * this.tState.workers * safeDt / 1000;
    }

    // пульсирующая метка и стрелка к цели
    const curStep = this.steps[this.stepIdx];
    const tgt = !this.stepTransitioning && !this.modalKind ? curStep?.target?.() ?? null : null;
    if (tgt) {
      const pulse = 1 + 0.18 * Math.sin(this.time.now / 180);
      this.targetRing.setPosition(tgt.x, tgt.y).setScale(pulse).setVisible(true);
      const dx = tgt.x - this.hero.x, dy = tgt.y - this.hero.y;
      const far = dx * dx + dy * dy > 60 * 60;
      const a = Math.atan2(dy, dx);
      this.arrow.setPosition(this.hero.x + Math.cos(a) * 36, this.hero.y + Math.sin(a) * 36).setRotation(a).setVisible(far);
    } else {
      this.targetRing.setVisible(false);
      this.arrow.setVisible(false);
    }

    // движок шагов с паузой 0.6 с
    if (!this.stepTransitioning && curStep && curStep.isDone()) {
      this.stepTransitioning = true;
      curStep.onDone?.();
      audio.pickup('alu');
      this.stepTimer?.remove();
      this.stepTimer = this.time.delayedCall(600, () => {
        this.stepTransitioning = false;
        this.enterStep(this.stepIdx + 1);
      });
    }

    if (this.frame % 6 === 0) this.updateHint();
    this.updateHud();
  }

  cleanup() {
    this.stopLockpick();
    this.stepTimer?.remove();
    this.skipTimer?.remove();
    window.clearTimeout(this.noteTimer);
    this.scale.off('resize', this.onResize, this);
    this.bannerEl?.remove();
    this.bannerEl = undefined;
    this.botEl?.remove();
    this.botEl = undefined;
    this.modalEl?.remove();
    this.modalEl = undefined;
  }
}

const bootSplash = document.createElement('div');
bootSplash.style.cssText = 'position:fixed;inset:0;z-index:999;display:flex;align-items:center;justify-content:center;background:#12171c;color:#cfd8dc;font:600 15px "Segoe UI",system-ui,sans-serif;letter-spacing:.5px';
bootSplash.textContent = 'Загрузка сохранения...';
document.body.appendChild(bootSplash);

const bootGame = () => {
  bootSplash.remove();
  new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    width: window.innerWidth,
    height: window.innerHeight,
    render: { antialias: state.antialias, pixelArt: false },
    scene: [Main, TutorialScene],
    fps: { limit: state.ecoMode ? 30 : 0 },
    scale: { mode: Phaser.Scale.RESIZE },
  });
};

if (isTgMiniApp && tg?.CloudStorage?.getItems) {
  let started = false;
  const startOnce = () => {
    if (started) return;
    started = true;
    bootGame();
  };
  const fallback = window.setTimeout(() => {
    if (!tgCloudReady) tgCloudLoadFailed = true;
    startOnce();
  }, 12000);
  const loadWithRetry = async () => {
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return await tgLoadCloud(); } catch (e) { lastErr = e; await new Promise(r => window.setTimeout(r, 700)); }
    }
    throw lastErr;
  };
  void loadWithRetry().then(res => {
    if (started) return;
    if (res.json) {
      const parsed = JSON.parse(res.json);
      const st = loadAndSanitizeState(parsed);
      Object.assign(state, st.state);
      ensureCrew();
      saveWasRepaired = st.repaired;
    }
    tgHead = res.head;
    tgCloudReady = true;
  }).catch(() => {
    // Битый/неполный ответ — не разрешаем перезаписывать облако пустым сейвом!
    tgCloudLoadFailed = true;
  }).finally(() => {
    window.clearTimeout(fallback);
    startOnce();
  });
} else {
  let started = false;
  const startOnce = () => {
    if (started) return;
    started = true;
    bootGame();
  };
  const fallback = window.setTimeout(startOnce, 4500);
  void fbWaitInitialAuth(2500)
    .then(async user => {
      if (started || !user) return;
      try {
        const cloud = await fbLoadCloudSave(user.uid);
        if (started) return;
        fbCloudReady = true;
        if (!cloud) return;
        const res = loadAndSanitizeState(cloud.state);
        const localEmpty = isEmptyProgress(state);
        const cloudEmpty = isEmptyProgress(res.state);
        const cloudNewer = typeof cloud.updatedAt === 'number' && cloud.updatedAt >= state.lastSeen;
        if (localEmpty || (cloudNewer && !cloudEmpty)) {
          Object.assign(state, res.state);
          ensureCrew();
          saveWasRepaired = res.repaired;
          safeSetItem(SAVE, JSON.stringify(state));
        }
      } catch { /* offline or firestore rules not configured yet — fbCloudReady stays false */ }
    })
    .finally(() => {
      window.clearTimeout(fallback);
      startOnce();
    });
}