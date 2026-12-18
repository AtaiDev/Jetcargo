/**
 * Сугробы: зимой снег оседает на верхних гранях блоков и кнопок и лежит «шапками».
 *
 *  • У каждой поверхности — карта высот по столбцам в 3 px. Снег копится сам (тихий снегопад)
 *    и от хлопьев, которые падают поверх интерфейса и приземляются на грань.
 *  • Форма шапки: толще на плоской части, тоньше на скруглении угла (на крутом склоне снег
 *    не держится), лёгкие бугры; если склон между соседними столбцами круче естественного — снег осыпается.
 *  • Клик/тап по кнопке или блоку стряхивает снег — комья летят по баллистике и падают вниз.
 *    Изредка с края крупной шапки сам срывается комок.
 *  • Шапка рисуется заранее в отдельный холст (заливка, мягкая тень, зерно, кромка), а каждый кадр
 *    только переносится к текущему положению элемента — прокрутка остаётся плавной.
 *  • Шапки блоков страницы рисуются в холсте внутри прокручиваемой области (он едет вместе со
 *    страницей — при прокрутке снег не отстаёт от блоков); шапка и док — в верхнем холсте вместе
 *    с хлопьями и комьями; модальные окна и меню — в своём, над затемнением.
 *  • Снег появляется и исчезает вместе с блоком: прозрачность шапки = прозрачность блока и его
 *    предков (анимации появления), новые блоки подхватываются сразу (MutationObserver).
 *  • Хлопья: мягкие, кристаллы (кружатся и переворачиваются) и размытые ближние «боке»; их сносит
 *    ветер и завихрения, курсор раздувает воздух. Приземлившись, хлопья тают в шапке.
 *  • На крупных блоках со временем нарастают сосульки, с них изредка срывается капля.
 *  • Высота шапки не больше свободного места над элементом; участки грани, закрытые чем-то
 *    сверху, не рисуются. Уровень снега растёт за сессию и помнится до закрытия вкладки.
 */
import { useEffect, useRef } from "react";
import { usePrefs } from "./prefs";
import {
  acornSprite,
  airAt,
  blossomSprite,
  crystalSprite,
  FLOWER_N,
  flowerSprite,
  glowSprite,
  LEAF_N,
  laySprite,
  leafSprite,
  sakuraSprite,
  SAKURA,
  seasonOf,
  seedSprite,
  softSprite,
  windAt,
  wingSprite,
  type Season,
} from "./SeasonFx";

type Zone = 0 | 1 | 2 | 3; // 0 — страница (.ch-main, вход), 1 — шапка, 2 — док, 3 — модальные окна
type Glint = { u: number; d: number; ph: number; sp: number };
type Ice = { u: number; len: number; w: number; bend: number; ph: number; per: number };
// весна: лепесток в горке — место (доля ширины), слой (0 — у самой грани), наклон, сплющенность, зеркально, вид, размер
// lo — может лежать сверху «на весу»: такой рисуется отдельно каждый кадр и трепещет на ветру
// лето: тот же Pet — цветок (u — место, l — когда распустится, q — высота стебля, v — вид);
// hx/hy/ha/hb/hs — где головка была в последнем кадре (на неё садятся бабочки), gone — одуванчик облетел
type Pet = { u: number; l: number; a: number; q: number; f: number; v: number; z: number; lo: boolean; hx?: number; hy?: number; ha?: number; hb?: number; hs?: number; gone?: number };
type Drift = {
  el: Element;
  zone: Zone;
  w: number; // ширина, под которую посчитаны столбцы
  eh: number; // высота элемента
  cut: boolean; // углы срезаны по диагонали (маска), а не скруглены
  holes: number[]; // круглые вырезы на верхней грани (центры, локально) — как у карточки-билета
  hr: number; // радиус выреза
  r1: number; // скругление (или срез) левого верхнего угла
  r2: number; // скругление правого верхнего угла
  Mmax: number; // предельная толщина для такого элемента
  M: number; // толщина с учётом места сверху
  Mt: number; // к какой толщине плавно идёт M (место сверху изменилось)
  fresh: boolean; // место сверху ещё не замерялось
  n: number;
  h: Float32Array; // толщина снега по столбцам
  env: Float32Array; // форма полной шапки
  base: Float32Array; // глубина выреза под столбцом (снег сначала засыпает яму)
  ph1: number;
  ph2: number;
  seed: number;
  acc: number; // насколько вырос снег с последней отрисовки
  cache: HTMLCanvasElement | null;
  cw: number;
  ch: number;
  ty: number; // где в кэше верхняя грань элемента
  rd: number; // dpr кэша
  rk: boolean; // тема кэша
  dirty: boolean;
  urgent: boolean;
  fade: number;
  glints: Glint[];
  anc: [Element, boolean][]; // предки с обрезкой: [элемент, прокручиваемый]
  ops: CSSStyleDeclaration[]; // живые стили элемента и предков — прозрачность для синхронного появления
  op: number;
  ice: Ice[];
  pets: Pet[];
  live: Pet[]; // верхние лёгкие лепестки — трепещут (рисуются поверх кэша)
  stir: number; // когда курсор последний раз сдувал лепестки (летом — когда трава вздрогнула)
  sx: number; // где вздрогнула трава (локально)
  gr: Float32Array; // лето: травинки по 5 чисел — место, высота, наклон, ширина, слой (4+ — качается каждый кадр)
  vis: boolean; // в пределах экрана
  mask: number[]; // закрытые участки грани: пары x0, x1 (локально)
  sampled: number;
  L: number;
  T: number;
  W: number;
  on: boolean;
};
// k: 0 — мягкая, 1 — кристалл, 2 — ближнее размытое «боке» (пролетает мимо, не оседает)
type Flake = { x: number; y: number; d: number; vy: number; vx: number; pv: number; ph: number; vph: number; amp: number; z: number; a: number; by: number; k: number; v: number; rot: number; vr: number };
type Puff = { x: number; y: number; s: number; t: number; k: number; rot: number; vx: number };
type Fly = { x: number; y: number; vx: number; vy: number; th: number; ph: number; k: number; st: number; s: Drift | null; p: Pet | null; tt: number; ff: boolean; ox: number; oy: number; sp: number };
type Chunk = { x: number; y: number; vx: number; vy: number; s: number; t: number; life: number; rot: number; vr: number; v: number };
type Style = { at: number; boxy: boolean; card: boolean; solid: boolean; cut: number; r1: string; r2: string; anc: [Element, boolean][] | null };
// pf — лепестки в полёте (последний — цветок), pl — они же лежащие, с тенью, pb — размытые ближние
type Sprites = { flake: HTMLCanvasElement; bokeh: HTMLCanvasElement; crystal: HTMLCanvasElement[]; glint: HTMLCanvasElement; clump: HTMLCanvasElement[]; pf: HTMLCanvasElement[]; pl: HTMLCanvasElement[]; pb: HTMLCanvasElement[]; tile: HTMLCanvasElement; seed: HTMLCanvasElement; fl: HTMLCanvasElement[]; wing: HTMLCanvasElement[]; glow: HTMLCanvasElement };

const BIN = 3;
const PAD = 10;
const RATE = 1 / 140; // доля полной шапки в секунду
const MAX_DRIFTS = 120;
// холст страницы выше и ниже экрана на столько: при быстрой прокрутке снег уже нарисован
const PADV = 160;
// снег — на всём, что стоит само по себе (шапка, док, блоки страницы, кнопки вне блоков);
// внутри блока — только на больших кнопках действий
const TOP_SEL = ".ch-top .ch-brand-mark, .ch-top .ch-tabs, .ch-top .ch-ibtn, .ch-top .ch-cta, .ch-top .ch-me, .ch-dock";
// блоки страницы (карточки, панели) и отдельно стоящие панели вкладок
const BLOCK_SEL = "section, .ov-card, .ov-kpi, .wx-board, .wx-seg";
// панели инструментов над списками (вкладки-фильтры, поиск, «Новый заказ») — без снега
const TOOLBAR = ".od-tools, .wx-bar, [role=toolbar]";
// карточка-билет: корешок с датой и круглые вырезы на линии отрыва
const TICKET_SEL = ".od-card";
// переключатели, вкладки, выпадающие кнопки, плитки выбора — это части интерфейса, а не самостоятельные кнопки
const ROLE_SKIP = /^(tab|radio|switch|checkbox|option|menuitem|menuitemradio|menuitemcheckbox)$/;
const isToggle = (el: Element) =>
  el.hasAttribute("aria-pressed") ||
  el.hasAttribute("aria-checked") ||
  el.hasAttribute("aria-selected") ||
  el.hasAttribute("aria-expanded") ||
  ROLE_SKIP.test(el.getAttribute("role") || "");
// внутри блока снег держится только на больших кнопках действий со сплошной заливкой («Выйти из панели»)
const isActionButton = (r: DOMRect, st: Style) => r.width >= 150 && r.height >= 34 && st.solid;
const SKIP = ".md-overlay, [role=dialog], [role=listbox], [role=menu], [role=tooltip]";
/** Всплывающие слои: лежат поверх снега, поэтому сугробы под ними не прячут и не урезают. */
const FLOAT = SKIP + ", .ch-menu, .ch-finder, .ch-tip";
/** Модальные окна и меню профиля: свой слой над затемнением и шапкой (z 72), но под выпадающими списками (z 95). */
const MODAL = ".md-overlay > [role=dialog], .ch-menu";
/**
 * Подсказки, всплывающие окошки (календарь, время), меню и списки: холсты снега лежат поверх
 * страницы и окон, поэтому на месте каждого открытого такого слоя снег вырезается (см. cutPops).
 * Берутся только слои с position: absolute/fixed; подсказки на ::after — по атрибуту data-tip.
 * Сами модальные окна (POP_SKIP) — нет: снег на них лежит шапкой, как на блоках страницы.
 */
const POP_SEL =
  "[role=tooltip], [role=menu], [role=listbox], [role=dialog], [role=status], [role=alert], [class*='tip'], [class*='pop'], [class*='toast'], [class*='drop'], [class*='menu']";
const POP_SKIP = MODAL + ", .md-overlay, .md-dialog, .ch-finder";
type Pop = { el: Element; cs: CSSStyleDeclaration; pseudo: boolean };
const LVL_KEY = "rb_snow_lvl";

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function alphaOf(c: string): number {
  if (!c || c === "transparent") return 0;
  const sl = c.match(/\/\s*([\d.]+)(%?)\s*\)$/);
  if (sl) return sl[2] ? +sl[1] / 100 : +sl[1];
  const ra = c.match(/^rgba\((?:[^,]+,){3}\s*([\d.]+)\)$/);
  if (ra) return +ra[1];
  return 1;
}

function shadowy(bs: string): boolean {
  if (!bs || bs === "none") return false;
  for (const m of bs.match(/(?:rgba?|color|oklab|oklch|lab|lch|hsla?)\([^)]*\)/g) ?? []) if (alphaOf(m) > 0.05) return true;
  return false;
}

function rad(v: string, w: number): number {
  const n = parseFloat(v) || 0;
  return v.trim().split(" ")[0].endsWith("%") ? (n / 100) * w : n;
}

function canvasOf(size: number, dpr: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = c.height = Math.ceil(size * dpr);
  const x = c.getContext("2d")!;
  x.scale(dpr, dpr);
  return [c, x];
}

/** Хлопья перед интерфейсом: на тёмном — белые со свечением, на светлом — мягкий серый диск (белое на белом не видно). */
function flakeSprite(dark: boolean, dpr: number): HTMLCanvasElement {
  const S = 24;
  const m = S / 2;
  const [c, x] = canvasOf(S, dpr);
  const g = x.createRadialGradient(m, m, 0, m, m, m);
  if (dark) {
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.3, "rgba(255,255,255,.96)");
    g.addColorStop(0.48, "rgba(255,255,255,.26)");
    g.addColorStop(1, "rgba(255,255,255,0)");
  } else {
    g.addColorStop(0, "rgba(160,162,166,1)");
    g.addColorStop(0.3, "rgba(160,162,166,.95)");
    g.addColorStop(0.46, "rgba(160,162,166,.2)");
    g.addColorStop(1, "rgba(160,162,166,0)");
  }
  x.fillStyle = g;
  x.fillRect(0, 0, S, S);
  return c;
}

/** Ближнее «боке»: крупный мягкий диск с чуть более плотным краем (как вне фокуса объектива). */
function bokehSprite(dark: boolean, dpr: number): HTMLCanvasElement {
  const S = 40;
  const m = S / 2;
  const [c, x] = canvasOf(S, dpr);
  const col = dark ? "255,255,255" : "150,156,168";
  const g = x.createRadialGradient(m, m, 0, m, m, m);
  g.addColorStop(0, `rgba(${col},${dark ? 0.34 : 0.2})`);
  g.addColorStop(0.72, `rgba(${col},${dark ? 0.42 : 0.24})`);
  g.addColorStop(0.86, `rgba(${col},${dark ? 0.2 : 0.1})`);
  g.addColorStop(1, `rgba(${col},0)`);
  x.fillStyle = g;
  x.fillRect(0, 0, S, S);
  return c;
}

/** Блик на снегу: короткие лучи-крест и мягкое ядро. */
function glintSprite(dark: boolean, dpr: number): HTMLCanvasElement {
  const S = 18;
  const m = S / 2;
  const [c, x] = canvasOf(S, dpr);
  const col = dark ? "255,255,255" : "150,154,164";
  const ray = (ang: number, len: number, wd: number, al: number) => {
    x.save();
    x.translate(m, m);
    x.rotate(ang);
    const g = x.createLinearGradient(-len, 0, len, 0);
    g.addColorStop(0, `rgba(${col},0)`);
    g.addColorStop(0.5, `rgba(${col},${al})`);
    g.addColorStop(1, `rgba(${col},0)`);
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(-len, 0);
    x.quadraticCurveTo(0, -wd, len, 0);
    x.quadraticCurveTo(0, wd, -len, 0);
    x.fill();
    x.restore();
  };
  ray(0, m, 1.1, 0.9);
  ray(Math.PI / 2, m, 1.1, 0.9);
  ray(Math.PI / 4, m * 0.5, 0.8, 0.6);
  ray(-Math.PI / 4, m * 0.5, 0.8, 0.6);
  const r = x.createRadialGradient(m, m, 0, m, m, 3);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.45, `rgba(${col},.5)`);
  r.addColorStop(1, `rgba(${col},0)`);
  x.fillStyle = r;
  x.fillRect(0, 0, S, S);
  return c;
}

/** Комок снега: несколько слипшихся шаров с объёмом и мягкой тенью. */
function clumpSprite(dark: boolean, dpr: number, seed: number): HTMLCanvasElement {
  const S = 24;
  const [c, x] = canvasOf(S, dpr);
  const R = rng(seed);
  x.shadowColor = dark ? "rgba(0,0,0,.5)" : "rgba(30,34,44,.22)";
  x.shadowBlur = 2.5 * dpr;
  x.shadowOffsetY = 0.8 * dpr;
  const g = x.createLinearGradient(0, 5, 0, 19);
  g.addColorStop(0, "#FFFFFF");
  g.addColorStop(1, dark ? "#C8CCD3" : "#E1E4E8");
  x.fillStyle = g;
  x.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = R() * Math.PI * 2;
    const d = i === 0 ? 0 : 2.4 + R() * 2;
    const r = i === 0 ? 5.4 : 2.6 + R() * 2;
    x.moveTo(12 + Math.cos(a) * d + r, 12 + Math.sin(a) * d);
    x.arc(12 + Math.cos(a) * d, 12 + Math.sin(a) * d, r, 0, Math.PI * 2);
  }
  x.fill();
  return c;
}

const sprites = (dark: boolean, dpr: number, season: Season): Sprites => {
  const snow = {
    flake: flakeSprite(dark, dpr),
    bokeh: bokehSprite(dark, dpr),
    crystal: [3, 5, 8].map((k) => crystalSprite(dark, dpr * 1.25, k * 6151)),
    glint: glintSprite(dark, dpr),
    clump: [1, 2, 3].map((s) => clumpSprite(dark, dpr, s * 7919)),
  };
  const blank = document.createElement("canvas");
  if (season === "summer") {
    // лето: цветы луга, летучки одуванчика, крылья бабочек, свечение светлячка
    const seed = seedSprite(dpr * 1.5, dark);
    return {
      ...snow,
      pf: [],
      pl: [],
      pb: [softSprite(seed, dpr, 1.5, 0.75)],
      tile: blank,
      seed,
      fl: Array.from({ length: FLOWER_N }, (_, i) => flowerSprite(dpr * 1.5, i, dark)),
      wing: [0, 1, 2, 3].map((k) => wingSprite(dpr * 1.5, k)),
      glow: glowSprite(dpr),
    };
  }
  const fall = season === "autumn";
  const np = fall ? LEAF_N : SAKURA.length;
  // весна — лепестки и изредка цветок; осень — листья и изредка жёлудь
  const pf = fall
    ? [...Array.from({ length: LEAF_N }, (_, i) => leafSprite(dpr * 1.5, i, dark)), acornSprite(dpr * 1.5, dark)]
    : [...SAKURA.map((p) => sakuraSprite(dpr * 1.5, p, dark)), blossomSprite(dpr * 1.5, dark)];
  // лепесток/лист ложится боком (кончиком вправо), цветок — сплющен, как лежащий плашмя, жёлудь — на боку
  const tint = fall ? "110,48,12" : "150,52,86";
  const pl = pf.map((c, i) =>
    i < np ? laySprite(c, dpr * 1.5, dark, Math.PI / 2, 1, tint) : laySprite(c, dpr * 1.5, dark, fall ? 1.25 : 0, fall ? 0.9 : 0.55, tint)
  );
  return {
    ...snow,
    pf,
    pl,
    pb: pf.slice(0, 3).map((c) => softSprite(c, dpr, 1.6, 0.75)),
    tile: petalTile(pl, np, dark, dpr, fall),
    seed: blank,
    fl: [],
    wing: [],
    glow: blank,
  };
};

// --- форма шапки ---------------------------------------------------------------------------------

/** Насколько верхняя грань ниже прямой в точке x — из-за скругления (или диагонального среза) угла. */
function dip(s: Drift, x: number): number {
  const { r1, r2, w } = s;
  for (const cx of s.holes) {
    const d = x - cx;
    if (d > -s.hr && d < s.hr) return Math.sqrt(s.hr * s.hr - d * d);
  }
  if (s.cut) return x < r1 ? r1 - Math.max(0, x) : w - x < r2 ? r2 - Math.max(0, w - x) : 0;
  if (x < r1) {
    const d = r1 - Math.max(0, x);
    return r1 - Math.sqrt(Math.max(0, r1 * r1 - d * d));
  }
  const xr = w - x;
  if (xr < r2) {
    const d = r2 - Math.max(0, xr);
    return r2 - Math.sqrt(Math.max(0, r2 * r2 - d * d));
  }
  return 0;
}

function hAt(s: Drift, x: number): number {
  const u = clamp((x / s.w) * (s.n - 1), 0, s.n - 1);
  const i = Math.floor(u);
  const f = u - i;
  return s.h[i] * (1 - f) + s.h[Math.min(s.n - 1, i + 1)] * f;
}

function buildEnv(s: Drift) {
  const { n, w, M, r1, r2 } = s;
  const env = new Float32Array(n);
  const base = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * w;
    let e: number;
    if (s.cut) {
      // диагональный срез: снег лежит и на скосе — чуть тоньше, чем на плоской части,
      // с округлым краем у самого угла
      const side = (d: number, r: number) => {
        const end = clamp(d / (M * 1.1 + 2), 0, 1);
        return (1 - Math.pow(1 - end, 2.2)) * (d >= r ? 1 : 0.7 + 0.3 * (d / r));
      };
      e = Math.min(side(x, r1), side(w - x, r2));
    } else {
      // скругление: на крутой части снег не держится — дальше плавно набирает толщину
      const tl = clamp((x - 0.24 * r1) / (0.5 * r1 + M * 1.35), 0, 1);
      const tr = clamp((w - x - 0.24 * r2) / (0.5 * r2 + M * 1.35), 0, 1);
      e = 1 - Math.pow(1 - Math.min(tl, tr), 2.2);
    }
    // круглый вырез: снег засыпает яму доверху, а над ней поверхность чуть проседает — мягкая впадина
    let fill = 0;
    let sag = 0;
    for (const cx of s.holes) {
      const d = Math.abs(x - cx);
      if (d < s.hr) fill = Math.max(fill, Math.sqrt(s.hr * s.hr - d * d));
      const R = s.hr + M * 0.9;
      if (d < R) {
        const t = 1 - d / R;
        sag = Math.max(sag, 0.4 * M * t * t * (3 - 2 * t));
      }
    }
    // бугры разного масштаба + мелкая зернистость поверхности (одинаковая при пересчёте)
    const nz = Math.sin((i + (s.seed % 997)) * 12.9898) * 43758.5453;
    const bump =
      0.74 + 0.15 * Math.sin(x / 47 + s.ph1) + 0.08 * Math.sin(x / 19 + s.ph2) + 0.03 * Math.sin(x / 7.3 + s.ph1 * 2.7) + 0.04 * (nz - Math.floor(nz) - 0.5);
    base[i] = fill;
    env[i] = Math.max(0, M * e * bump - sag) + fill;
  }
  s.env = env;
  s.base = base;
}

/**
 * Новая форма (ширина или толщина изменились) с той же заполненностью: горка растёт и сжимается
 * вместе с блоком. Иначе блок, впервые замеренный маленьким (данные ещё грузятся), остался бы
 * с тонкой полоской и набирал бы высоту минутами.
 */
function refit(s: Drift, w = s.w) {
  const oh = s.h;
  const oe = s.env;
  const on = s.n;
  let sh = 0;
  let se = 0;
  for (let i = 0; i < on; i++) {
    sh += oh[i];
    se += oe[i];
  }
  const avg = se > 0.5 ? Math.min(1, sh / se) : 0;
  const n = Math.max(4, Math.round(w / BIN) + 1);
  s.w = w;
  s.n = n;
  buildEnv(s);
  const h = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * (on - 1);
    const j = Math.floor(u);
    const f = u - j;
    const j2 = Math.min(on - 1, j + 1);
    const e = oe[j] * (1 - f) + oe[j2] * f;
    const r = e > 0.6 ? Math.min(1.12, (oh[j] * (1 - f) + oh[j2] * f) / e) : avg;
    h[i] = s.env[i] * r;
  }
  s.h = h;
  settle(s);
  s.dirty = true;
}

/** Осыпание: склон между соседями не круче естественного, лёгкое сглаживание, предел по форме. */
function settle(s: Drift) {
  const { h, env, base, n } = s;
  const lim = BIN * 0.85;
  // склон считается по поверхности снега: в яме выреза толщина больше на её глубину — это не обрыв
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n - 1; i++) {
      const d = h[i] - base[i] - (h[i + 1] - base[i + 1]);
      if (d > lim) {
        const m = (d - lim) / 2;
        h[i] -= m;
        h[i + 1] += m;
      } else if (-d > lim) {
        const m = (-d - lim) / 2;
        h[i + 1] -= m;
        h[i] += m;
      }
    }
  }
  let prev = h[0] - base[0];
  for (let i = 1; i < n - 1; i++) {
    const cur = h[i] - base[i];
    h[i] = base[i] + cur + 0.12 * (prev + (h[i + 1] - base[i + 1]) - 2 * cur);
    prev = cur;
  }
  for (let i = 0; i < n; i++) {
    const m = base[i] + (env[i] - base[i]) * 1.12;
    if (h[i] > m) h[i] = m;
    else if (h[i] < 0) h[i] = 0;
  }
}

function grow(s: Drift, k: number) {
  const { h, env, n } = s;
  let ch = 0;
  for (let i = 0; i < n; i++) {
    const e = env[i];
    if (h[i] < e) {
      const v = Math.min(e, h[i] + e * k * (0.25 + 1.5 * Math.random()));
      ch = Math.max(ch, v - h[i]);
      h[i] = v;
    }
  }
  if (ch > 0) {
    settle(s);
    s.acc += ch;
  }
}

function deposit(s: Drift, lx: number, size: number) {
  const st = s.w / (s.n - 1);
  const i0 = lx / st;
  const sg = 2.2;
  const amt = (0.5 + size * 0.12) * clamp(s.M / 8, 0.4, 1.2);
  for (let i = Math.max(0, Math.floor(i0 - sg * 3)); i <= Math.min(s.n - 1, Math.ceil(i0 + sg * 3)); i++) {
    const d = i - i0;
    s.h[i] = Math.min(s.env[i] * 1.12, s.h[i] + amt * Math.exp(-(d * d) / (2 * sg * sg)));
  }
  s.dirty = true;
}

function topPath(x: CanvasRenderingContext2D, s: Drift) {
  const { n, w, h } = s;
  const st = w / (n - 1);
  x.beginPath();
  x.moveTo(0, dip(s, 0) - h[0]);
  for (let i = 1; i < n - 1; i++) {
    const xi = i * st;
    const yi = dip(s, xi) - h[i];
    const xn = (i + 1) * st;
    const yn = dip(s, xn) - h[i + 1];
    x.quadraticCurveTo(xi, yi, (xi + xn) / 2, (yi + yn) / 2);
  }
  x.lineTo(w, dip(s, w) - h[n - 1]);
}

/** Кромка — только там, где снег есть: по пустым скруглениям и вырезам не тянется «обводка». */
function rimPath(x: CanvasRenderingContext2D, s: Drift) {
  const { n, w, h } = s;
  const st = w / (n - 1);
  x.beginPath();
  let seg: [number, number][] = [];
  const flush = () => {
    if (seg.length > 1) {
      x.moveTo(seg[0][0], seg[0][1]);
      for (let i = 1; i < seg.length - 1; i++) x.quadraticCurveTo(seg[i][0], seg[i][1], (seg[i][0] + seg[i + 1][0]) / 2, (seg[i][1] + seg[i + 1][1]) / 2);
      x.lineTo(seg[seg.length - 1][0], seg[seg.length - 1][1]);
    }
    seg = [];
  };
  for (let i = 0; i < n; i++) {
    if (h[i] > 0.6) seg.push([i * st, dip(s, i * st) - h[i]]);
    else flush();
  }
  flush();
}

function capPath(x: CanvasRenderingContext2D, s: Drift) {
  topPath(x, s);
  const { w, r1, r2 } = s;
  // низ шапки — по самой грани (и по дуге скругления), чуть внутрь, чтобы не было шва;
  // где снега почти нет, нахлёст сходит на нет — иначе по скруглению тянется светлая «обводка»
  const lap = (xx: number) => dip(s, xx) + Math.min(1, hAt(s, xx) * 0.7);
  if (!s.holes.length) {
    for (let xx = w; xx > w - r2; xx -= 1) x.lineTo(xx, lap(xx));
    x.lineTo(w - r2, lap(w - r2));
    x.lineTo(r1, lap(r1));
    for (let xx = r1; xx > 0; xx -= 1) x.lineTo(xx, lap(xx));
  } else {
    // с вырезами: точно по дугам углов и вырезов, на ровных участках — шагом столбца
    for (let xx = w; xx > 0; ) {
      x.lineTo(xx, lap(xx));
      const fine = xx > w - r2 - 1 || xx < r1 + 1 || s.holes.some((cx) => Math.abs(xx - cx) < s.hr + 2);
      xx -= fine ? 1 : BIN;
    }
  }
  x.lineTo(0, lap(0));
  x.closePath();
}

/** Где сосулька и какой она длины сейчас: растёт только там, где снега уже много. */
function iceAt(s: Drift, i: Ice): [number, number] {
  const a = s.r1 + s.M * 2;
  const b = s.w - s.r2 - s.M * 2;
  const lx = a + i.u * Math.max(0, b - a);
  const g = clamp((hAt(s, lx) - 0.45 * s.Mmax) / (0.4 * s.Mmax), 0, 1);
  return [lx, i.len * g];
}

/** Сосульки: полупрозрачный лёд от снежной кромки вниз, к кончику тоньше и прозрачнее, с бликом. */
function drawIce(x: CanvasRenderingContext2D, s: Drift, dark: boolean) {
  for (const i of s.ice) {
    const [lx, L] = iceAt(s, i);
    if (L < 1.5) continue;
    const y0 = dip(s, lx) + 0.4;
    const hw = i.w / 2;
    const tx = lx + (i.bend * L) / 8;
    x.beginPath();
    x.moveTo(lx - hw - 1.2, y0 - 0.6);
    x.quadraticCurveTo(lx - hw * 0.6, y0 + L * 0.45, tx, y0 + L);
    x.quadraticCurveTo(lx + hw * 0.6, y0 + L * 0.45, lx + hw + 1.2, y0 - 0.6);
    x.closePath();
    const g = x.createLinearGradient(0, y0, 0, y0 + L);
    g.addColorStop(0, dark ? "rgba(244,248,255,.95)" : "rgba(255,255,255,1)");
    g.addColorStop(0.55, dark ? "rgba(214,230,250,.7)" : "rgba(236,242,250,.94)");
    g.addColorStop(1, dark ? "rgba(190,214,245,.3)" : "rgba(214,226,242,.75)");
    x.fillStyle = g;
    x.fill();
    if (!dark) {
      x.strokeStyle = "rgba(80,96,124,.3)";
      x.lineWidth = 0.6;
      x.stroke();
    }
    x.beginPath();
    x.moveTo(lx - hw * 0.25, y0 + 0.8);
    x.quadraticCurveTo(lx - hw * 0.15, y0 + L * 0.45, tx - 0.2, y0 + L * 0.82);
    x.strokeStyle = "rgba(255,255,255,.9)";
    x.lineWidth = 0.55;
    x.stroke();
  }
}

function render(s: Drift, dark: boolean, dpr: number) {
  const ty = PAD + s.M + 2;
  const rr = Math.max(s.r1, s.r2);
  const cw = s.w + PAD * 2;
  let iceH = 0;
  for (const i of s.ice) iceH = Math.max(iceH, i.len);
  const ch = ty + Math.max(rr, iceH ? iceH + 3 : 0) + PAD;
  const c = s.cache ?? (s.cache = document.createElement("canvas"));
  const pw = Math.ceil(cw * dpr);
  const ph = Math.ceil(ch * dpr);
  if (c.width !== pw || c.height !== ph) {
    c.width = pw;
    c.height = ph;
  }
  const x = c.getContext("2d")!;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, pw, ph);
  x.setTransform(dpr, 0, 0, dpr, PAD * dpr, ty * dpr);

  // тело: белый к лёгкой тени у основания + мягкая падающая тень на грань
  capPath(x, s);
  x.save();
  x.shadowColor = dark ? "rgba(0,6,22,.55)" : "rgba(28,40,66,.17)";
  x.shadowBlur = (dark ? 8 : 6) * dpr;
  x.shadowOffsetY = 1.6 * dpr;
  // объём: белая верхушка, к основанию — холодная тень; на скруглении/срезе — ещё глубже.
  // На светлой теме это главное, что отделяет белый снег от белой карточки.
  const span = s.M + rr + 1;
  const at = (y: number) => clamp((y + s.M) / span, 0, 1);
  const g = x.createLinearGradient(0, -s.M, 0, rr + 1);
  g.addColorStop(0, "#FFFFFF");
  g.addColorStop(at(-s.M * 0.45), dark ? "#F3F6FA" : "#F6F8FB");
  // в засыпанной яме выреза снег светлый почти до дна — иначе она читается как серая «пробка»
  g.addColorStop(at(s.holes.length ? s.hr * 0.85 : 0), dark ? "#C8D2DF" : "#E2E8F0");
  g.addColorStop(1, dark ? "#B6C1D0" : "#D2DAE5");
  x.fillStyle = g;
  x.fill();
  x.restore();

  x.save();
  x.clip();
  // затенение там, где снег касается поверхности
  const ao0 = -Math.min(4, s.M * 0.5);
  const ao = x.createLinearGradient(0, ao0, 0, 1.5);
  ao.addColorStop(0, "rgba(34,48,76,0)");
  ao.addColorStop(1, dark ? "rgba(10,18,34,.32)" : "rgba(34,48,76,.13)");
  x.fillStyle = ao;
  // только полоса у грани: ниже неё (снег на скруглениях и в яме выреза) не затеняем
  x.fillRect(-1, ao0, s.w + 2, 1.5 - ao0);
  // зерно — одинаковое при каждой перерисовке (своё зерно у каждой шапки)
  const R = rng(s.seed);
  const cnt = Math.min(260, (s.w * s.M) / 30) | 0;
  for (let i = 0; i < cnt; i++) {
    const gx = R() * s.w;
    const gy = -R() * s.M;
    const lt = R() < 0.45;
    const sz = 0.5 + R() * 0.7;
    x.fillStyle = lt ? "rgba(255,255,255,.95)" : dark ? "rgba(70,78,92,.18)" : "rgba(70,78,92,.08)";
    x.fillRect(gx, gy, sz, sz);
  }
  x.restore();

  drawIce(x, s, dark);

  // кромка: на светлом фоне — тонкий серый контур, на тёмном — светлый блик сверху
  rimPath(x, s);
  x.lineJoin = "round";
  x.lineCap = "round";
  x.strokeStyle = dark ? "rgba(255,255,255,1)" : "rgba(34,38,48,.17)";
  x.lineWidth = dark ? 1 : 0.9;
  x.stroke();

  s.cw = cw;
  s.ch = ch;
  s.ty = ty;
  s.rd = dpr;
  s.rk = dark;
  s.dirty = false;
  s.urgent = false;
  s.acc = 0;
}

/** Где лежит лепесток поверхности горки: на склоне, слегка утоплен (на разную глубину — край неровный). */
function petY(s: Drift, p: Pet, lx: number): number {
  const hh = hAt(s, lx);
  return dip(s, lx) - hh + 1 + p.l * Math.min(hh, 4);
}
/** Наклон лепестка — по склону горки (и по дуге скругления там, где слой тонкий). */
function petAng(s: Drift, p: Pet, lx: number): number {
  const y1 = dip(s, lx + 2) - hAt(s, lx + 2);
  const y0 = dip(s, lx - 2) - hAt(s, lx - 2);
  return p.a + Math.atan((y1 - y0) / 4);
}

/** Низ горки по самой грани (как у сугроба), верх — поверхность, утопленная на inset. */
function bodyPath(x: CanvasRenderingContext2D, s: Drift, inset: number, sc = 1, cap = Infinity) {
  const { n, w, h, r1, r2 } = s;
  const st = w / (n - 1);
  const top = (i: number) => dip(s, i * st) - Math.min(cap, Math.max(0, h[i] * sc - inset));
  x.beginPath();
  x.moveTo(0, top(0));
  for (let i = 1; i < n - 1; i++) {
    const xi = i * st;
    const xn = (i + 1) * st;
    x.quadraticCurveTo(xi, top(i), (xi + xn) / 2, (top(i) + top(i + 1)) / 2);
  }
  x.lineTo(w, top(n - 1));
  const lap = (xx: number) => dip(s, xx) + Math.min(1, Math.min(cap, Math.max(0, hAt(s, xx) * sc - inset)) * 0.7);
  for (let xx = w; xx > w - r2; xx -= 1) x.lineTo(xx, lap(xx));
  x.lineTo(w - r2, lap(w - r2));
  x.lineTo(r1, lap(r1));
  for (let xx = r1; xx > 0; xx -= 1) x.lineTo(xx, lap(xx));
  x.lineTo(0, lap(0));
  x.closePath();
}

/** Плитка «толщи» горки: плотно уложенные лежащие лепестки на розовой подложке (бесшовно по краям). */
function petalTile(lie: HTMLCanvasElement[], np: number, dark: boolean, dpr: number, fall: boolean): HTMLCanvasElement {
  const TW = 72;
  const TH = 40;
  const c = document.createElement("canvas");
  c.width = Math.round(TW * dpr);
  c.height = Math.round(TH * dpr);
  const x = c.getContext("2d")!;
  x.scale(dpr, dpr);
  x.fillStyle = fall ? (dark ? "#6E3418" : "#A9592A") : dark ? "#D7879F" : "#F0AFC2";
  x.fillRect(0, 0, TW, TH);
  x.imageSmoothingQuality = "high";
  const R = rng(dark ? 4242 : 1717);
  for (let i = 0; i < (fall ? 46 : 34); i++) {
    const px = R() * TW;
    const py = R() * TH;
    const z = fall ? 16 + R() * 9 : 13 + R() * 7;
    const a = (R() - 0.5) * (fall ? 2.4 : 1.1);
    const q = 0.45 + R() * 0.45;
    const f = R() < 0.5 ? -1 : 1;
    const v = (R() * np) | 0;
    for (const ox of [-TW, 0, TW])
      for (const oy of [-TH, 0, TH]) {
        const X = px + ox;
        const Y = py + oy;
        if (X < -z || X > TW + z || Y < -z || Y > TH + z) continue;
        x.save();
        x.translate(X, Y);
        x.rotate(a);
        x.scale(f, q);
        x.drawImage(lie[v], -z / 2, -z / 2, z, z);
        x.restore();
      }
  }
  return c;
}

/**
 * Весна: горка лепестков — как сугроб. Толща — плотно уложенные лепестки (текстура) с объёмом
 * и тенью, растёт со временем; по поверхности — отдельные лепестки по склону, край неровный.
 * Где слой ещё тонкий — только редкие лепестки.
 */
function renderPetals(s: Drift, dark: boolean, dpr: number, lie: HTMLCanvasElement[], tile: HTMLCanvasElement, fall: boolean) {
  const ty = PAD + s.M + 8;
  const rr = Math.max(s.r1, s.r2);
  const cw = s.w + PAD * 2;
  const ch = ty + Math.max(rr, 6) + PAD;
  const c = s.cache ?? (s.cache = document.createElement("canvas"));
  const pw = Math.ceil(cw * dpr);
  const ph = Math.ceil(ch * dpr);
  if (c.width !== pw || c.height !== ph) {
    c.width = pw;
    c.height = ph;
  }
  const x = c.getContext("2d")!;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, pw, ph);
  x.imageSmoothingQuality = "high";
  x.setTransform(dpr, 0, 0, dpr, PAD * dpr, ty * dpr);

  // толща: тот же силуэт, что у сугроба, чуть ниже поверхности — сверху её закрывают лепестки
  const inset = 2.2;
  bodyPath(x, s, inset);
  x.save();
  x.shadowColor = dark ? "rgba(0,0,0,.5)" : fall ? "rgba(110,48,12,.26)" : "rgba(150,52,86,.24)";
  x.shadowBlur = (dark ? 7 : 5) * dpr;
  x.shadowOffsetY = 1.5 * dpr;
  x.fillStyle = fall ? (dark ? "#6E3418" : "#A9592A") : dark ? "#D7879F" : "#F0AFC2";
  x.fill();
  x.restore();
  x.save();
  x.clip();
  const pat = x.createPattern(tile, "repeat");
  if (pat) {
    pat.setTransform(new DOMMatrix().translateSelf(-(s.seed % 72), -(s.seed % 40)).scaleSelf(1 / dpr));
    x.fillStyle = pat;
    x.fillRect(-PAD, -s.M - 4, s.w + PAD * 2, s.M + rr + 8);
  }
  // объём: верх светлее, к грани — глубже (там лепестки в тени друг друга)
  const g = x.createLinearGradient(0, -s.M, 0, 1.5);
  g.addColorStop(0, "rgba(255,255,255,.2)");
  g.addColorStop(0.5, "rgba(255,255,255,0)");
  g.addColorStop(1, fall ? (dark ? "rgba(30,8,0,.45)" : "rgba(96,34,6,.26)") : dark ? "rgba(46,6,24,.42)" : "rgba(150,36,80,.22)");
  x.fillStyle = g;
  x.fillRect(-PAD, -s.M - 4, s.w + PAD * 2, s.M + rr + 8);
  x.restore();

  // поверхность: отдельные лепестки по склону, глубже — раньше (сверху ложатся те, что ближе к краю)
  s.live = [];
  for (const p of s.pets) {
    const lx = p.u * s.w;
    const hh = hAt(s, lx);
    if (hh < 0.5 + p.l * 1.5) continue;
    // лёгкий лепесток у самой поверхности — трепещет, рисуется каждый кадр
    if (p.lo && p.l < 0.45 && s.live.length < 14) {
      s.live.push(p);
      continue;
    }
    const ang = petAng(s, p, lx);
    const cs = Math.cos(ang) * dpr;
    const sn = Math.sin(ang) * dpr;
    x.setTransform(cs * p.f, sn * p.f, -sn * p.q, cs * p.q, (PAD + lx) * dpr, (ty + petY(s, p, lx)) * dpr);
    x.drawImage(lie[p.v], -p.z / 2, -p.z / 2, p.z, p.z);
  }
  s.cw = cw;
  s.ch = ch;
  s.ty = ty;
  s.rd = dpr;
  s.rk = dark;
  s.dirty = false;
  s.urgent = false;
  s.acc = 0;
}

// лето: травинки по слоям — дальние темнее, ближние светлее
const GRASS_L = ["#3F7D2C", "#559A38", "#6FB144", "#8BC452"];
const GRASS_D = ["#285A1E", "#367029", "#4A8A33", "#62A33E"];

/** Травинка: узкий изогнутый лист от основания к острому кончику. */
function bladeTo(p: CanvasPath, lx: number, y0: number, H: number, lean: number, wd: number) {
  const tx = lx + lean * H;
  p.moveTo(lx - wd / 2, y0);
  p.quadraticCurveTo(lx - wd * 0.15 + lean * H * 0.3, y0 - H * 0.55, tx, y0 - H);
  p.quadraticCurveTo(lx + wd * 0.15 + lean * H * 0.3, y0 - H * 0.55, lx + wd / 2, y0);
  p.closePath();
}

/**
 * Лето: на блоке растёт луг — дёрн у самой грани и густая трава в несколько слоёв, кончики на солнце.
 * Высокие травинки и цветы качаются — их рисует кадр (поверх кэша).
 */
function renderMeadow(s: Drift, dark: boolean, dpr: number) {
  const ty = PAD + s.M * 1.25 + 4;
  const rr = Math.max(s.r1, s.r2);
  const cw = s.w + PAD * 2;
  const ch = ty + Math.max(rr, 6) + PAD;
  const c = s.cache ?? (s.cache = document.createElement("canvas"));
  const pw = Math.ceil(cw * dpr);
  const ph = Math.ceil(ch * dpr);
  if (c.width !== pw || c.height !== ph) {
    c.width = pw;
    c.height = ph;
  }
  const x = c.getContext("2d")!;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, pw, ph);
  x.setTransform(dpr, 0, 0, dpr, PAD * dpr, ty * dpr);
  bodyPath(x, s, 0, 0.24, 2.6);
  x.save();
  x.shadowColor = dark ? "rgba(0,0,0,.5)" : "rgba(40,80,20,.25)";
  x.shadowBlur = 4 * dpr;
  x.shadowOffsetY = 1 * dpr;
  x.fillStyle = dark ? "#2A5520" : "#4A8233";
  x.fill();
  x.restore();
  const cols = dark ? GRASS_D : GRASS_L;
  const ps = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
  const gr = s.gr;
  for (let i = 0; i < gr.length; i += 5) {
    const ly = gr[i + 4];
    if (ly >= 4) continue;
    const lx = gr[i] * s.w;
    const H = hAt(s, lx) * gr[i + 1];
    if (H < 0.7) continue;
    bladeTo(ps[ly], lx, dip(s, lx) + 0.8, H, gr[i + 2], gr[i + 3]);
  }
  for (let l = 0; l < 4; l++) {
    x.fillStyle = cols[l];
    x.fill(ps[l]);
  }
  // солнце на кончиках, тень у корней
  x.save();
  x.globalCompositeOperation = "source-atop";
  const g = x.createLinearGradient(0, -s.M * 1.25, 0, 0);
  g.addColorStop(0, dark ? "rgba(220,240,120,.2)" : "rgba(255,236,130,.42)");
  g.addColorStop(0.55, "rgba(255,236,130,0)");
  g.addColorStop(1, dark ? "rgba(0,20,0,.3)" : "rgba(20,60,10,.18)");
  x.fillStyle = g;
  x.fillRect(-PAD, -s.M * 1.25 - 4, s.w + PAD * 2, s.M * 1.25 + rr + 8);
  x.restore();
  s.cw = cw;
  s.ch = ch;
  s.ty = ty;
  s.rd = dpr;
  s.rk = dark;
  s.dirty = false;
  s.urgent = false;
  s.acc = 0;
}

// --- компонент ---------------------------------------------------------------------------------

export default function SnowDrift() {
  const { season: pref } = usePrefs();
  const loRef = useRef<HTMLCanvasElement>(null);
  const hiRef = useRef<HTMLCanvasElement>(null);
  const mdRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const lo = loRef.current;
    const hi = hiRef.current;
    const md = mdRef.current;
    const a = lo?.getContext("2d");
    const b = hi?.getContext("2d");
    const m = md?.getContext("2d");
    if (!lo || !hi || !md || !a || !b || !m) return;
    const still = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (pref === "off" || still) return;

    // холст шапок страницы — внутри прокручиваемой области: прокрутку двигает сам браузер,
    // и снег едет вместе с блоками кадр в кадр (фиксированный холст отставал бы на кадр-два)
    const pg = document.createElement("canvas");
    pg.className = "app-drift pg";
    pg.setAttribute("aria-hidden", "true");
    const q = pg.getContext("2d")!;
    let pgTop = -1;
    let pgW = 0;
    let pgH = 0;
    let pgD = 0;
    let pgX = 0;
    let pgY = 0;
    let pgPadB = 0;

    const isDark = () => document.documentElement.getAttribute("data-theme") === "dark";
    const resolve = (): Season => (pref === "auto" ? seasonOf() : (pref as Season));

    let dark = isDark();
    let dpr = Math.min(2, window.devicePixelRatio || 1);
    let vw = 0;
    let vh = 0;
    let spr = sprites(dark, dpr, resolve());
    let states = new WeakMap<Element, Drift>();
    let styles = new WeakMap<Element, Style>();
    const ovf = new WeakMap<Element, [number, string]>();
    let list: Drift[] = [];
    const flakes: Flake[] = [];
    const chunks: Chunk[] = [];
    let main: HTMLElement | null = null;
    let dockEl: Element | null = null;
    let pops: Pop[] = [];
    // компьютерная раскладка: снег и на мелочи вне блоков (панели инструментов, поиск, чипы)
    let desk = false;
    // открыто модальное окно — хлопья рисуются поверх затемнения
    let modal = false;
    // зима — снег, весна — лепестки сакуры (смена — через затухание и чистый старт)
    const want0 = resolve();
    let mode: Season = want0 === "spring" || want0 === "autumn" || want0 === "summer" ? want0 : "winter";
    // весна и осень — горки из лепестков/листьев; лето — луг; зима — снег
    const pile = () => mode === "spring" || mode === "autumn";
    const np = () => (mode === "autumn" ? LEAF_N : SAKURA.length);
    const lvlKey = () => (mode === "spring" ? "rb_petal_lvl" : mode === "autumn" ? "rb_leaf_lvl" : mode === "summer" ? "rb_grass_lvl" : LVL_KEY);
    let lvl = 0.38;
    const loadLvl = () => {
      try {
        lvl = clamp(parseFloat(sessionStorage.getItem(lvlKey()) || "") || 0.38, 0.38, 1);
      } catch {
        lvl = 0.38; // без sessionStorage — с начального уровня
      }
    };
    loadLvl();
    let active = false;
    let alpha = 0;
    let running = false;
    let raf = 0;
    let last = 0;
    let lastCollect = -1e9;
    let lastGrow = 0;
    let lastSave = 0;
    let kick = 0;
    // DOM изменился (открылось/закрылось окно, меню) — перекрытия граней перепроверить сразу
    let resample = false;
    const puffs: Puff[] = [];
    const A = [0, 0];
    // курсор раздувает воздух: положение и сглаженная скорость
    let mx = -1e4;
    let my = -1e4;
    let mvx = 0;
    let mvy = 0;
    let mt = 0;
    // ветер текущего кадра (трепет лепестков в горках)
    let windNow = 0;
    const A2 = [0, 0];

    const spawnFlake = (f: Flake, initial: boolean) => {
      const z = Math.random();
      f.z = z;
      if (mode === "summer") {
        // летучка одуванчика: парит медленно, широко качается, иногда приподнимается на потоке
        const near = z > 0.95;
        f.k = near ? 2 : 0;
        f.v = 0;
        f.d = near ? 30 + Math.random() * 12 : 12 + z * 9;
        f.vy = near ? 40 + Math.random() * 20 : 7 + z * 11;
        f.vx = 0;
        f.pv = 0;
        f.ph = Math.random() * Math.PI * 2;
        f.vph = 0.5 + Math.random() * 0.7;
        f.amp = 16 + z * 22;
        f.a = near ? 0.6 : 0.75 + z * 0.25;
        f.rot = (Math.random() - 0.5) * 0.5;
        f.vr = (Math.random() - 0.5) * 0.3;
        f.x = -vw * 0.1 + Math.random() * vw * 1.2;
        f.y = initial ? Math.random() * vh : -20 - Math.random() * 60;
        f.by = f.y;
        return;
      }
      if (mode === "autumn") {
        // лист: крупнее и тяжелее лепестка — чаще качается маятником, широко скользит из стороны в сторону
        const near = z > 0.95;
        f.k = near ? 2 : 0;
        f.v = near ? (Math.random() * 3) | 0 : (Math.random() * LEAF_N) | 0;
        f.d = near ? 40 + Math.random() * 16 : 19 + z * 12;
        f.vy = near ? 74 + Math.random() * 30 : 24 + z * 22;
        f.vx = 0;
        f.pv = 0;
        f.ph = Math.random() * Math.PI * 2;
        f.vph = 0.75 + Math.random() * 0.8;
        f.amp = 18 + z * 26;
        f.a = near ? 0.72 : 0.86 + z * 0.14;
        f.rot = Math.random() * Math.PI * 2;
        f.vr = Math.random() < 0.6 ? (Math.random() - 0.5) * 0.6 : (Math.random() < 0.5 ? -1 : 1) * (0.8 + Math.random() * 1.1);
        f.x = -vw * 0.1 + Math.random() * vw * 1.2;
        f.y = initial ? Math.random() * vh : -24 - Math.random() * 60;
        f.by = f.y;
        return;
      }
      if (mode === "spring") {
        // лепесток (изредка целый цветок): кружится, переворачивается, порхает
        // ближние (z > 0.95) — крупные размытые, пролетают мимо и не оседают
        const near = z > 0.95;
        f.k = near ? 2 : Math.random() < 0.07 ? 4 : 0;
        f.v = near ? (Math.random() * 3) | 0 : (Math.random() * SAKURA.length) | 0;
        f.d = near ? 34 + Math.random() * 16 : (f.k === 4 ? 19 : 16) + z * 10;
        f.vy = near ? 70 + Math.random() * 30 : 20 + z * 24;
        f.vx = 0;
        f.pv = 0;
        f.ph = Math.random() * Math.PI * 2;
        f.vph = 1 + Math.random() * 1.1;
        f.amp = 12 + z * 20;
        f.a = near ? 0.7 : 0.82 + z * 0.18;
        f.rot = Math.random() * Math.PI * 2;
        // почти половина качается маятником (|vr| мал), остальные кувыркаются
        f.vr = Math.random() < 0.45 ? (Math.random() - 0.5) * 0.6 : (Math.random() < 0.5 ? -1 : 1) * (0.9 + Math.random() * 1.2);
        f.x = -vw * 0.1 + Math.random() * vw * 1.2;
        f.y = initial ? Math.random() * vh : -20 - Math.random() * 60;
        f.by = f.y;
        return;
      }
      // глубина: ближние крупнее и быстрее; самые ближние — размытое «боке»; часть — кристаллы
      const bokeh = z > 0.94;
      const crystal = !bokeh && z > 0.45 && Math.random() < 0.4;
      f.k = bokeh ? 2 : crystal ? 1 : 0;
      f.v = (Math.random() * 3) | 0;
      f.d = bokeh ? 18 + Math.random() * 14 : crystal ? 9 + z * 7 : 5 + z * 6;
      f.vy = bokeh ? 90 + Math.random() * 40 : crystal ? 26 + z * 26 : 34 + z * 34;
      f.vx = 0;
      f.pv = 0;
      f.ph = Math.random() * Math.PI * 2;
      f.vph = 0.5 + Math.random() * 0.9;
      f.amp = bokeh ? 4 : 6 + z * 12;
      f.a = bokeh ? 0.55 + Math.random() * 0.3 : 0.7 + z * 0.3;
      f.rot = Math.random() * Math.PI * 2;
      f.vr = crystal ? (Math.random() - 0.5) * 1.8 : 0;
      f.x = -vw * 0.1 + Math.random() * vw * 1.2;
      f.y = initial ? Math.random() * vh : -12 - Math.random() * 60 - (bokeh ? 30 : 0);
      f.by = f.y;
    };

    const size = () => {
      const nd = Math.min(2, window.devicePixelRatio || 1);
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w === vw && h === vh && nd === dpr) return;
      if (nd !== dpr) {
        dpr = nd;
        spr = sprites(dark, dpr, mode);
      }
      vw = w;
      vh = h;
      for (const c of [lo, hi, md]) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      const n = Math.round(mode === "summer" ? clamp((w * h) / 60000, 6, 16) : mode === "autumn" ? clamp((w * h) / 62000, 6, 18) : mode === "spring" ? clamp((w * h) / 52000, 7, 22) : clamp((w * h) / 30000, 12, 38));
      while (flakes.length < n) {
        const f = {} as Flake;
        spawnFlake(f, true);
        flakes.push(f);
      }
      if (flakes.length > n) flakes.length = n;
    };

    const make = (el: Element, zone: Zone, w: number, eh: number, r1: number, r2: number, Mmax: number, cut: boolean, holes: number[]): Drift => {
      const n = Math.max(4, Math.round(w / BIN) + 1);
      const s: Drift = {
        el, zone, w, eh, cut, holes, hr: 7, r1, r2, Mmax, M: Mmax, Mt: Mmax, fresh: true, n,
        h: new Float32Array(n), env: new Float32Array(n), base: new Float32Array(n),
        ph1: Math.random() * 6.28, ph2: Math.random() * 6.28, seed: (Math.random() * 1e9) | 0,
        acc: 0, cache: null, cw: 0, ch: 0, ty: 0, rd: 0, rk: dark, dirty: true, urgent: false, fade: 0,
        glints: [], anc: [], mask: [], sampled: 0, L: 0, T: 0, W: w, on: false,
        ops: [], op: 1, ice: [], pets: [], live: [], stir: 0, sx: 0, gr: new Float32Array(0), vis: false,
      };
      if (pile()) {
        // лепестки (листья) поверхности горки: примерно по одному на 5–7 px грани; изредка — целый цветок
        const R = rng(s.seed ^ 0x2545f491);
        const fall = mode === "autumn";
        const N = clamp(Math.round(w * (fall ? 0.1 + 0.006 * Mmax : 0.09 + 0.006 * Mmax)), 3, 260);
        const sc = clamp(0.8 + Mmax / 36, 0.86, 1.2) * (fall ? 1.18 : 1);
        const P = np();
        for (let i = 0; i < N; i++) {
          const bl = R() < (fall ? 0.03 : 0.035);
          s.pets.push({
            u: 0.01 + R() * 0.98,
            l: R(),
            a: (R() - 0.5) * (bl ? 0.3 : fall ? 1.5 : 0.8),
            q: bl ? 0.9 + R() * 0.15 : 0.45 + R() * 0.4,
            f: R() < 0.5 ? -1 : 1,
            v: bl ? P : (R() * P) | 0,
            z: (bl ? (fall ? 13 : 17) : 14 + R() * 6) * sc,
            lo: !bl && R() < 0.16,
          });
        }
        // глубже утопленные — раньше: поверх них ложатся лепестки у самой поверхности
        s.pets.sort((p, q) => q.l - p.l);
      }
      if (mode === "summer") {
        const R = rng(s.seed ^ 0x51ed27);
        // трава кустиками: травинки пучка расходятся веером, у каждого пучка своя высота;
        // четыре слоя по глубине, часть ближних высоких качается каждый кадр
        const nt = clamp(Math.round(w / 4.2), 2, 420);
        const per = 6;
        const gr = new Float32Array(nt * per * 5);
        let nl = 0;
        let o = 0;
        for (let t = 0; t < nt; t++) {
          const cu = (t + 0.5 + (R() - 0.5) * 0.8) / nt;
          const th = 0.6 + R() * 0.5;
          const ly0 = (R() * 4) | 0;
          for (let j = 0; j < per; j++) {
            const ly = R() < 0.6 ? ly0 : (R() * 4) | 0;
            const hk = th * (0.62 + R() * 0.5) + (ly === 3 ? 0.06 : 0);
            const live = ly >= 2 && hk > 0.92 && nl < w * 0.1;
            if (live) nl++;
            gr[o] = clamp(cu + ((R() - 0.5) * 3.2) / w, 0, 1);
            gr[o + 1] = hk;
            gr[o + 2] = (j / (per - 1) - 0.5) * 0.85 + (R() - 0.5) * 0.25;
            gr[o + 3] = 1.2 + R() * 1.1;
            gr[o + 4] = live ? ly + 4 : ly;
            o += 5;
          }
        }
        s.gr = gr;
        // цветы: ромашки, лютики, маки, клевер, колокольчики, одуванчики-пушки
        const nf = clamp(Math.round(w * 0.034), 1, 48);
        const wt = [0.3, 0.2, 0.13, 0.14, 0.1, 0.13];
        const zs = [14, 12.5, 15.5, 12, 12.5, 17];
        for (let i = 0; i < nf; i++) {
          let r = R();
          let v = 0;
          while (v < 5 && r > wt[v]) {
            r -= wt[v];
            v++;
          }
          s.pets.push({ u: 0.03 + R() * 0.94, l: R(), a: (R() - 0.5) * 0.35, q: R(), f: R() < 0.5 ? -1 : 1, v, z: zs[v] * (0.85 + R() * 0.3), lo: false });
        }
      }
      // сосульки — только зимой на крупных блоках страницы, и не на каждом
      if (mode === "winter" && zone === 0 && eh >= 90 && w >= 200 && Math.random() < 0.65) {
        const cnt = clamp(Math.round(w / 240), 1, 4);
        for (let i = 0; i < cnt; i++) {
          const per = 5 + Math.random() * 7;
          s.ice.push({ u: (i + 0.2 + Math.random() * 0.6) / cnt, len: 4 + Math.random() * 6, w: 2.2 + Math.random() * 1.6, bend: (Math.random() - 0.5) * 1.2, per, ph: Math.random() * per });
        }
      }
      buildEnv(s);
      for (let i = 0; i < n; i++) s.h[i] = s.env[i] * lvl * (0.86 + 0.14 * Math.random());
      settle(s);
      const g = mode === "winter" ? clamp(Math.round(w / 64), 1, 14) : 0;
      for (let i = 0; i < g; i++) s.glints.push({ u: 0.08 + Math.random() * 0.84, d: 0.15 + Math.random() * 0.45, ph: Math.random() * 6.28, sp: 0.6 + Math.random() * 0.8 });
      return s;
    };

    const clipAnc = (el: Element, now: number): [Element, boolean][] => {
      const out: [Element, boolean][] = [];
      for (let p = el.parentElement; p && p !== main; p = p.parentElement) {
        let o = ovf.get(p);
        if (!o || now - o[0] > 5000) {
          const cs = getComputedStyle(p);
          o = [now, cs.overflowX + " " + cs.overflowY];
          ovf.set(p, o);
        }
        // точная обрезка сверху — только у того, что прокручивается по вертикали (таблицы, списки);
        // у горизонтальной ленты (билеты партий) шапке можно выступать над верхним краем
        if (o[1] !== "visible visible") out.push([p, /auto|scroll/.test(o[1]) && p.scrollHeight > p.clientHeight + 1]);
      }
      return out;
    };

    const styleOf = (el: Element, now: number): Style => {
      let st = styles.get(el);
      if (!st || now - st.at > 3000) {
        const cs = getComputedStyle(el);
        // прозрачность не важна: блок может как раз проявляться — снег проявляется вместе с ним
        const vis = cs.visibility !== "hidden";
        // фигурная маска: понятна только «билетная» со срезанными углами (--c); иначе форма неизвестна — без снега
        const mk = cs.getPropertyValue("-webkit-mask-image") || cs.getPropertyValue("mask-image");
        // зубчатый «чек» снизу (маска «at bottom» / «at 50% 100%», на компе) — верхняя грань целая, снег лежит как обычно
        const masked = !!mk && mk !== "none" && !(desk && /\bat (?:[\w.%-]+ )?(?:bottom|100%)[ ,)]/.test(mk));
        // градиент под 135° отрезает треугольник на расстоянии --c от угла: катеты — c·√2
        const cut = masked ? (parseFloat(cs.getPropertyValue("--c")) || 0) * Math.SQRT2 : 0;
        const bgA = alphaOf(cs.backgroundColor);
        const img = cs.backgroundImage !== "none";
        const sh = shadowy(cs.boxShadow);
        const solid = bgA >= 0.5 || img;
        const boxy =
          vis &&
          (!masked || cut > 0) &&
          (alphaOf(cs.backgroundColor) > 0.05 ||
            cs.backgroundImage !== "none" ||
            // рамка — только со всех сторон: верхняя линия-разделитель (как у «Подробнее») — не поверхность
            (parseFloat(cs.borderTopWidth) > 0.4 && parseFloat(cs.borderLeftWidth) > 0.4 && alphaOf(cs.borderTopColor) > 0.06) ||
            shadowy(cs.boxShadow));
        // карточка: сплошной фон (или лёгкий фон с тенью) и скругление либо тень
        const card = boxy && (solid || (bgA > 0.05 && sh)) && ((parseFloat(cs.borderTopLeftRadius) || 0) >= 8 || sh);
        // невидимый (ещё проявляется) — перепроверить скоро
        st = { at: vis ? now : now - 2500, boxy, card, solid, cut, r1: cs.borderTopLeftRadius, r2: cs.borderTopRightRadius, anc: null };
        styles.set(el, st);
      }
      return st;
    };

    /** Живые стили элемента и предков: по ним каждый кадр — итоговая прозрачность (анимации появления). */
    const chainOf = (el: Element, stop: Element | null): CSSStyleDeclaration[] => {
      const out: CSSStyleDeclaration[] = [];
      for (let p: Element | null = el; p && p !== stop && p !== document.body && out.length < 16; p = p.parentElement) out.push(getComputedStyle(p));
      return out;
    };
    const opOf = (s: Drift): number => {
      let o = 1;
      for (const cs of s.ops) {
        o *= +cs.opacity;
        if (o < 0.01) return 0;
      }
      return s.ops.length && s.ops[0].visibility === "hidden" ? 0 : o;
    };

    const blocked = (x: number, y: number, s: Drift): boolean => {
      if (x < 0 || y < 0 || x >= vw || y >= vh) return false;
      const e = document.elementFromPoint(x, y);
      if (!e || e === lo || e === hi) return false;
      const el = s.el;
      if (e === el || el.contains(e) || e.contains(el)) return false;
      if (s.zone === 0 && e.closest(".ch-top, .ch-dock")) return false;
      // меню, окно или его затемнение сверху — снег под ними и так закрыт, грань не трогаем
      const fl = e.closest(FLOAT);
      if (fl && !fl.contains(el)) return false;
      return true;
    };

    /** Окклюзия грани и свободное место над ней — по очереди, самые давние замеры первыми. */
    const sample = (now: number) => {
      // идёт смена темы (view transition): попадание по любой точке — <html>, замеры неверны — подождать
      if (document.elementFromPoint(vw / 2, vh / 2) === document.documentElement) return;
      let budget = 380;
      const order = list.filter((s) => now - s.sampled > 1500).sort((p, q) => p.sampled - q.sampled);
      // верх ленты страницы: горке из листьев/лепестков над первым рядом блоков столько места, сколько
      // есть до края (иначе её срежет по шапке); по положению в ленте — при прокрутке не меняется
      const top0 = main && mode !== "winter" ? main.getBoundingClientRect().top - main.scrollTop : -1e9;
      const up = (m: number) => m + 1;
      for (const s of order) {
        if (budget <= 0) break;
        const r = s.el.getBoundingClientRect();
        const span = Math.max(1, r.width - s.r1 - s.r2);
        const k = clamp(Math.round(span / 36), 1, 14);
        const half = span / k / 2 + 1;
        const mask: number[] = [];
        for (let j = 0; j <= k; j++) {
          const lx = s.r1 + (span * j) / k;
          budget--;
          if (!blocked(r.left + lx, r.top + 2, s)) continue;
          const x0 = j === 0 ? -PAD : lx - half;
          const x1 = j === k ? s.w + PAD : lx + half;
          if (mask.length && mask[mask.length - 1] >= x0) mask[mask.length - 1] = x1;
          else mask.push(x0, x1);
        }
        let M = s.Mmax;
        // на странице входа карточка наезжает на тёмный блок — это фон, место для снега есть
        // у окон и меню сверху — затемнение или шапка, место для снега есть
        if (s.zone === 0 && main) {
          const hit = (yy: number) => [0.2, 0.5, 0.8].some((u) => (budget--, blocked(r.left + r.width * u, yy, s)));
          if (hit(r.top - up(M))) {
            M = Math.max(3, M * 0.5);
            if (hit(r.top - up(M))) M = 2.5;
          }
          const room = r.top - top0;
          const lim = mode === "summer" ? (room - 7) / 1.2 : room - (mode === "autumn" ? 8 : 6);
          if (lim < M) M = Math.max(3, lim);
        }
        // первый замер — сразу; дальше толщина меняется плавно (в такте роста), без скачка горки
        if (s.fresh) {
          s.fresh = false;
          if (Math.abs(M - s.M) > 0.3) {
            s.M = M;
            refit(s);
          }
        }
        s.Mt = M;
        s.mask = mask;
        s.sampled = now;
      }
    };

    const collect = (now: number) => {
      lastCollect = now;
      const mainEl = document.querySelector<HTMLElement>(".ch-main");
      main = mainEl;
      dockEl = document.querySelector(".ch-dock");
      if (mainEl && pg.parentElement !== mainEl) {
        mainEl.appendChild(pg);
        pgTop = -1;
      } else if (!mainEl && pg.parentElement) pg.remove();
      if (mainEl) pgPadB = parseFloat(getComputedStyle(mainEl).paddingBottom) || 0;
      // на странице снег готовят заранее и за краем экрана (на ~пол-экрана) — при прокрутке он уже лежит
      const VM = mainEl ? Math.max(PADV, vh * 0.6) : 0;
      // без панели — страница входа
      const root = mainEl ?? document.querySelector<HTMLElement>(".lg");
      desk = mainEl ? !!document.querySelector(".ch.desk") : vw > 900;
      if (!root) {
        list = [];
        modal = false;
        return;
      }
      const next: Drift[] = [];

      const accept = (el: Element, r: DOMRect, st: Style, zone: Zone, Mmax: number, holes: number[] = []) => {
        // лепестки собираются горкой выше снежной шапки — видно, как она растёт
        if (pile()) Mmax *= mode === "autumn" ? 1.35 : 1.3;
        else if (mode === "summer") Mmax *= 1.25;
        const cut = st.cut > 0;
        const lim = Math.min(r.width / 2, r.height / 2);
        const r1 = Math.min(cut ? st.cut : rad(st.r1, r.width), lim);
        const r2 = Math.min(cut ? st.cut : rad(st.r2, r.width), lim);
        let s = states.get(el);
        if (!s) {
          s = make(el, zone, r.width, r.height, r1, r2, Mmax, cut, holes);
          states.set(el, s);
        } else if (
          Math.abs(s.w - r.width) > 1.5 ||
          Math.abs(s.r1 - r1) > 0.5 ||
          Math.abs(s.r2 - r2) > 0.5 ||
          s.Mmax !== Mmax ||
          s.cut !== cut ||
          s.holes.length !== holes.length ||
          s.holes.some((h, i) => Math.abs(h - holes[i]) > 1)
        ) {
          s.cut = cut;
          s.holes = holes;
          s.r1 = r1;
          s.r2 = r2;
          if (s.Mmax !== Mmax) {
            // блок вырос (дорисовался) — толщина сразу под него; уменьшился — не больше нового предела
            s.M = s.Mmax < Mmax && s.M >= s.Mmax - 0.3 ? Mmax : Math.min(s.M, Mmax);
            s.Mt = s.Mmax < Mmax && s.Mt >= s.Mmax - 0.3 ? Mmax : Math.min(s.Mt, Mmax);
          }
          s.Mmax = Mmax;
          refit(s, r.width);
        }
        s.zone = zone;
        s.eh = r.height;
        if (zone === 0 || zone === 3) st.anc ??= clipAnc(el, now);
        s.anc = st.anc ?? [];
        s.ops = chainOf(el, zone === 0 ? main : null);
        next.push(s);
      };
      const onScreen = (r: DOMRect) => r.width >= 24 && r.height >= 14 && r.top >= -24 - VM && r.top <= vh + 2 + VM && r.right > 0 && r.left < vw;

      // шапка и док
      for (const el of document.querySelectorAll(TOP_SEL)) {
        const r = el.getBoundingClientRect();
        if (!onScreen(r)) continue;
        const st = styleOf(el, now);
        if (!st.boxy) continue;
        const dock = el.classList.contains("ch-dock");
        accept(el, r, st, dock ? 2 : 1, dock ? clamp(r.width * 0.035, 6, 9) : el.classList.contains("ch-tabs") ? clamp(r.width * 0.03, 5, 10) : 6);
      }

      /**
       * Внутри главного блока — только большие кнопки действий со сплошной заливкой, стоящие с отступом
       * (как «Выйти из панели»). Кнопка-ячейка или полоса во всю ширину блока («Сообщить 22 клиентам») — часть блока.
       */
      const inner = (block: Element, br: DOMRect, zone: Zone = 0) => {
        // на компе кнопки в строке заголовка блока («Добавить принятые») — часть шапки блока, без снега
        const head = desk ? 44 : 10;
        for (const b of block.querySelectorAll("button, a[class]")) {
          if (next.length >= MAX_DRIFTS) return;
          const r = b.getBoundingClientRect();
          // главная кнопка формы («Войти») может быть повыше обычной
          const tall = b.getAttribute("type") === "submit" ? 64 : 52;
          if (!onScreen(r) || r.top - br.top < head || r.width < 150 || r.height < 34 || r.height > tall) continue;
          if (r.left - br.left < 4 || br.right - r.right < 4) continue;
          if (isToggle(b) || b.closest(TOOLBAR)) continue;
          const sk = b.closest(SKIP);
          if (sk && sk !== block && block.contains(sk)) continue;
          const st = styleOf(b, now);
          if (st.boxy && isActionButton(r, st)) accept(b, r, st, zone, clamp(r.width * 0.06, 3, 6.5));
        }
      };

      /**
       * Обход страницы сверху вниз. Главный блок — карточка (сплошной фон со скруглением или тенью)
       * или известный блок (section, .ov-card…): снег на нём, внутрь — только за большими кнопками.
       * Вне блоков снег получают кнопки и отдельные панели вкладок; панели инструментов — нет.
       */
      const walk = (el: Element) => {
        if (next.length >= MAX_DRIFTS) return;
        const tag = el.tagName;
        if (tag === "svg" || tag === "SVG" || tag === "CANVAS" || tag === "IMG" || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "SCRIPT" || tag === "STYLE") return;
        if (el.matches(SKIP)) return;
        const r = el.getBoundingClientRect();
        const sized = r.width > 0 || r.height > 0;
        // целиком за пределами экрана — всё поддерево тоже
        if (sized && (r.bottom < -24 - VM || r.top > vh + 2 + VM || r.right < 0 || r.left > vw)) return;
        const role = el.getAttribute("role") || "";
        const isBtn = tag === "BUTTON" || (tag === "A" && el.hasAttribute("class"));
        if (isBtn) {
          // на телефоне — только заметные кнопки и не в панели инструментов; на компе — все кнопки вне блоков
          const tb = !!el.closest(TOOLBAR);
          if (onScreen(r) && r.height >= (desk ? 30 : 38) && (desk || !tb)) {
            const st = styleOf(el, now);
            // крупная плитка-карточка (билет партии, плитка сводки клиентов) — как блок, даже если это переключатель
            if (r.height >= 56 && r.width >= 100 && st.card) accept(el, r, st, 0, clamp(r.width * 0.05, 4, 12));
            // обычные кнопки; переключатель — если это отдельная «карточка» («с прошлым периодом»)
            // или кнопка панели инструментов на компе («Лежат 7+ дней», «Фильтр», «Дольше ждут»)
            else if (st.boxy && (!isToggle(el) || st.card || tb)) accept(el, r, st, 0, clamp(r.width * 0.06, 3, 6.5));
          }
          return;
        }
        // поле поиска вне блоков (на компе) — «Имя, телефон или код…»
        if (tag === "LABEL" && el.querySelector("input")) {
          // поле-карточка («Адрес выдачи») — как блок, и на компе, и на телефоне
          if (r.height > 64 && r.width >= 120) {
            const st = styleOf(el, now);
            if (st.card && onScreen(r)) accept(el, r, st, 0, clamp(r.width * 0.05, 4, 15));
            return;
          }
          if (desk && onScreen(r) && r.height >= 30 && r.width >= 120) {
            const st = styleOf(el, now);
            if (st.boxy) accept(el, r, st, 0, clamp(r.width * 0.03, 3, 6.5));
          }
          return;
        }
        if (role === "tablist") {
          const st = styleOf(el, now);
          if (st.boxy && onScreen(r)) accept(el, r, st, 0, clamp(r.width * 0.03, 5, 10));
          return;
        }
        if (role === "radiogroup" || role === "group") return;
        // панель-переключатель без role (как вкладки «Все / Приняты / Повторы»): подложка со скруглением
        // и хотя бы две кнопки внутри — снег на всю панель, а не на активную кнопку
        if (sized && r.height >= 26 && r.height <= 64 && r.width >= 80) {
          let btns = 0;
          for (let c = el.firstElementChild; c && btns < 2; c = c.nextElementSibling) if (c.tagName === "BUTTON") btns++;
          if (btns >= 2) {
            const st = styleOf(el, now);
            if (st.boxy && (parseFloat(st.r1) || 0) >= 8) {
              if (onScreen(r)) accept(el, r, st, 0, clamp(r.width * 0.03, 5, 10));
              return;
            }
          }
        }
        // чип вне блоков на компе («сегодня +0 с поступило»): небольшая карточка 30–48 px высотой
        if (desk && sized && r.height >= 30 && r.height < 48 && r.width >= 90) {
          const st = styleOf(el, now);
          if (st.card) {
            if (onScreen(r)) accept(el, r, st, 0, clamp(r.width * 0.03, 3, 6.5));
            return;
          }
        }
        // карточка-билет заказа: фон у частей, а не у самой карточки; вырез — на стыке корешка и основной части
        if (sized && r.width >= 120 && r.height >= 48 && el.matches(TICKET_SEL)) {
          const stub = el.querySelector(":scope > .od-date");
          if (stub) {
            if (onScreen(r)) {
              const st = styleOf(el, now);
              accept(el, r, st, 0, clamp(r.width * 0.05, 4, 15), [stub.getBoundingClientRect().right - r.left]);
            }
            inner(el, r);
            return;
          }
        }
        if (sized && r.width >= 120 && r.height >= 48) {
          const st = styleOf(el, now);
          if (st.card || (st.boxy && el.matches(BLOCK_SEL))) {
            if (onScreen(r)) accept(el, r, st, 0, clamp(r.width * 0.05, 4, 15));
            inner(el, r);
            return;
          }
        }
        for (let c = el.firstElementChild; c; c = c.nextElementSibling) walk(c);
      };
      for (let c = root.firstElementChild; c; c = c.nextElementSibling) walk(c);

      // модальные окна (и на телефоне, и на компе): само окно и крупные кнопки в нём — на своём слое
      let mz = false;
      for (const d of document.querySelectorAll(MODAL)) {
        if (next.length >= MAX_DRIFTS) break;
        const r = d.getBoundingClientRect();
        if (r.width < 120 || r.height < 48) continue;
        const st = styleOf(d, now);
        if (!st.boxy) continue;
        mz = true;
        if (onScreen(r)) accept(d, r, st, 3, clamp(r.width * 0.035, 5, 12));
        inner(d, r, 3);
      }
      modal = mz;

      pops = [];
      for (const el of document.querySelectorAll(POP_SEL)) {
        if (pops.length >= 80) break;
        if (el.matches(POP_SKIP) || el.closest(".ch-menu, .app-drift")) continue;
        const cs = getComputedStyle(el);
        if (cs.position === "absolute" || cs.position === "fixed") pops.push({ el, cs, pseudo: false });
      }
      for (const el of document.querySelectorAll("[data-tip]")) pops.push({ el, cs: getComputedStyle(el, "::after"), pseudo: true });

      list = next;
      if (resample) {
        resample = false;
        for (const s of next) s.sampled = 0;
      }
      sample(now);
    };

    const knock = (s: Drift, cx: number, rad0: number, str: number, pop: boolean, pvx = 0, pvy = 0) => {
      if (mode === "summer") {
        // луг не осыпается: трава вздрагивает волной, одуванчики рядом отпускают летучки
        const t = performance.now();
        s.stir = t;
        s.sx = cx;
        const R = Math.random;
        for (const p of s.pets) {
          if (p.v !== 5 || !p.hs || t - p.hs > 200 || p.gone) continue;
          const lx = p.u * s.w;
          if (Math.abs(lx - cx) > Math.min(rad0, pop ? 160 : 60)) continue;
          const cnt = pop ? 10 : 2 + ((R() * 2) | 0);
          if (pop) p.gone = t;
          const dir = lx >= cx ? 1 : -1;
          for (let j = 0; j < cnt && chunks.length < 220; j++)
            chunks.push({
              x: p.hx! + (R() - 0.5) * 7,
              y: p.hy! + (R() - 0.5) * 7,
              vx: (R() - 0.5) * 40 + (pop ? dir * (15 + R() * 35) : 0) + pvx * (0.4 + R() * 0.5),
              vy: -(8 + R() * (pop ? 45 : 16)) + pvy * 0.3,
              s: 11 + R() * 5,
              t: 0,
              life: 4.5 + R() * 3.5,
              rot: (R() - 0.5) * 0.6,
              vr: (R() - 0.5) * 0.7,
              v: 40,
            });
        }
        return;
      }
      const { h, n, w } = s;
      const st = w / (n - 1);
      const k = s.W / s.w;
      for (let i = 0; i < n; i++) {
        const x = i * st;
        const d = Math.abs(x - cx);
        const f = d < rad0 * 0.55 ? 1 : d < rad0 ? 1 - (d - rad0 * 0.55) / (rad0 * 0.45) : 0;
        if (f <= 0) continue;
        const rem = h[i] * f * str * 0.95;
        if (rem <= 0.05) continue;
        const top = dip(s, x) - h[i];
        h[i] -= rem;
        if (pile()) {
          // лепестки (листья) срываются по одному и кружатся по ветру
          if (chunks.length < 220 && Math.random() < Math.min(0.9, rem / (s.M * 0.3 + 0.5)) * 0.42) {
            const dir = rad0 > 1e6 ? (x - w / 2) / (w / 2) : clamp((x - cx) / rad0, -1, 1);
            const R = Math.random;
            chunks.push({
              x: s.L + x * k,
              y: s.T + dip(s, x) - (h[i] + rem) + 1,
              vx: (pop ? dir * (30 + R() * 70) + (R() - 0.5) * 30 : dir * 8 + (R() - 0.5) * 16) + pvx * (0.6 + R() * 0.6),
              vy: (pop ? -(30 + R() * 100) : -R() * 14) + pvy * (0.4 + R() * 0.6) - Math.abs(pvx) * 0.15 * R(),
              s: 15 + R() * 6,
              t: 0,
              life: 2.6 + R() * 1.6,
              rot: R() * 6.28,
              vr: (R() - 0.5) * 5,
              v: 10 + (mode === "spring" && R() < 0.05 ? np() : (R() * np()) | 0),
            });
          }
          continue;
        }
        if (chunks.length < 260 && Math.random() < Math.min(1, rem / 2.2) * (i % 2 ? 1 : 0.55)) {
          const dir = rad0 > 1e6 ? (x - w / 2) / (w / 2) : clamp((x - cx) / rad0, -1, 1);
          chunks.push({
            x: s.L + x * k,
            y: s.T + top + rem * 0.5,
            vx: pop ? dir * (40 + Math.random() * 70) + (Math.random() - 0.5) * 30 : dir * (10 + Math.random() * 25),
            vy: pop ? -(40 + Math.random() * 120) * Math.min(1, 0.35 + rem / 5) : Math.random() * 20,
            s: clamp(4 + rem * 1.4 + Math.random() * 3, 4, 14),
            t: 0,
            life: 1.4 + Math.random() * 0.7,
            rot: Math.random() * 6.28,
            vr: (Math.random() - 0.5) * 8,
            v: (Math.random() * 3) | 0,
          });
          // мелкая снежная пыль — медленно оседает и тает
          for (let j = 0; j < 2 && chunks.length < 300; j++)
            chunks.push({
              x: s.L + x * k + (Math.random() - 0.5) * 6,
              y: s.T + top + rem * 0.4,
              vx: (pop ? dir * (20 + Math.random() * 50) : dir * 12) + (Math.random() - 0.5) * 40,
              vy: -(pop ? 20 + Math.random() * 70 : Math.random() * 15),
              s: 2 + Math.random() * 3,
              t: 0,
              life: 0.7 + Math.random() * 0.7,
              rot: 0,
              vr: 0,
              v: 3,
            });
        }
      }
      settle(s);
      s.dirty = true;
      s.urgent = true;
    };

    /** Изредка с края крупной шапки срывается комок. */
    const slide = () => {
      if (mode === "summer") {
        // ветер срывает с одуванчика пару летучек
        const c: [Drift, Pet][] = [];
        for (const s of list) if (s.vis && s.on) for (const p of s.pets) if (p.v === 5 && p.hs && !p.gone) c.push([s, p]);
        if (!c.length) return;
        const [s, p] = c[(Math.random() * c.length) | 0];
        knock(s, p.u * s.w, 20, 0.3, false, windNow * 0.6, 0);
        return;
      }
      if (pile()) {
        // порыв ветра сдувает несколько лепестков с верха блока
        const c = list.filter((s) => s.on && s.vis && s.W > 60 && s.zone !== 2);
        if (!c.length) return;
        const s = c[(Math.random() * c.length) | 0];
        const lx = s.r1 + Math.random() * Math.max(1, s.w - s.r1 - s.r2);
        if (hAt(s, lx) < s.M * 0.3) return;
        knock(s, lx, 8 + s.M * 0.6, 0.35, false);
        return;
      }
      const c = list.filter((s) => s.on && s.W > 90 && s.zone !== 2);
      if (!c.length) return;
      const s = c[(Math.random() * c.length) | 0];
      const left = Math.random() < 0.5;
      const cx = left ? s.r1 * 0.6 + s.M * 1.4 : s.w - s.r2 * 0.6 - s.M * 1.4;
      if (hAt(s, cx) < s.M * 0.45) return;
      knock(s, cx, 14 + s.M, 0.75, false);
    };

    const onDown = (e: PointerEvent) => {
      if (!running || !active) return;
      const px = e.clientX;
      const py = e.clientY;
      const hit = (s: Drift) => s.on && s.op > 0.3 && px >= s.L && px <= s.L + s.W && py >= s.T - s.M - 10 && py <= s.T + s.eh;
      let inner: Drift | null = null;
      let ia = Infinity;
      for (const s of list) {
        if (!hit(s)) continue;
        const ar = s.W * s.eh;
        if (ar < ia) {
          ia = ar;
          inner = s;
        }
      }
      for (const s of list) {
        if (!hit(s)) continue;
        const lx = (px - s.L) * (s.w / s.W);
        if (s === inner && s.W < 240) knock(s, s.w / 2, 1e9, 1, true);
        else if (py < s.T + 60) knock(s, lx, 64, 1, true);
        else if (s === inner) knock(s, lx, 48, 0.35, true);
      }
      // могло открыться всплывающее окно — пересобрать грани чуть позже
      kick = performance.now() + 120;
    };

    const onScroll = () => {
      if (!kick) kick = performance.now() + 50;
    };

    const seen = (s: Drift, lx: number, y: number, x: number): boolean => {
      for (let i = 0; i < s.mask.length; i += 2) if (lx >= s.mask[i] && lx <= s.mask[i + 1]) return false;
      if (s.zone === 0) {
        if (main) {
          const r = main.getBoundingClientRect();
          if (y < r.top || y > r.bottom) return false;
        }
        if (dockEl) {
          const d = dockEl.getBoundingClientRect();
          if (x >= d.left && x <= d.right && y >= d.top && y <= d.bottom) return false;
        }
      }
      return true;
    };

    const land = (f: Flake, sx: number, by: number): boolean => {
      for (const s of list) {
        if (!s.on || s.op < 0.5 || sx <= s.L + 1 || sx >= s.L + s.W - 1) continue;
        const lx = (sx - s.L) * (s.w / s.W);
        const spring = pile();
        const yt = s.T + dip(s, lx) - hAt(s, lx);
        if (f.by < yt && by >= yt && seen(s, lx, yt, sx)) {
          deposit(s, lx, mode === "summer" ? f.d * 0.25 : f.d);
          if (puffs.length < 90)
            puffs.push(
              mode === "summer"
                ? { x: sx, y: yt, s: f.d, t: 0, k: 40, rot: 0, vx: 0 }
                : spring
                ? { x: sx, y: yt, s: f.d * 0.85, t: 0, k: 10 + (f.k === 4 ? np() : f.v), rot: (Math.random() - 0.5) * 0.5, vx: clamp(f.vx * 0.5, -40, 40) }
                : { x: sx, y: yt, s: f.d, t: 0, k: f.k, rot: f.rot, vx: 0 }
            );
          return true;
        }
      }
      return false;
    };

    /** Лето: живая часть луга — высокие травинки и цветы качаются на ветру, расступаются перед курсором, вздрагивают от клика. */
    const meadowLive = (ctx: CanvasRenderingContext2D, s: Drift, t: number, k: number) => {
      airAt(s.L + s.W / 2, s.T, t, A2);
      const g = clamp((Math.abs(windNow) + Math.abs(A2[0])) / 22, 0.35, 1.4);
      const wd = clamp((windNow + A2[0]) / 40, -1, 1) * 0.1;
      const st = t - s.stir;
      const bo = st < 1800 ? Math.exp(-st / 500) : 0;
      const near = t - mt < 400 && mx > s.L - 50 && mx < s.L + s.W + 50 && my > s.T - s.M * 1.6 - 30 && my < s.T + 12;
      const mlx = (mx - s.L) / k;
      const sway = (lx: number, ph: number) => {
        let a = (Math.sin(t * 0.0017 + lx * 0.03 + ph) * 0.08 + Math.sin(t * 0.0043 + lx * 0.09 + ph * 2) * 0.028) * g + wd;
        if (bo) {
          const d = Math.abs(lx - s.sx);
          if (d < 110) a += Math.sin(st * 0.017 + d * 0.06) * bo * 0.42 * (1 - d / 110);
        }
        if (near) {
          const d = lx - mlx;
          if (d > -44 && d < 44) a += (d < 0 ? -1 : 1) * (1 - Math.abs(d) / 44) * 0.5;
        }
        return a;
      };
      ctx.save();
      ctx.translate(s.L, s.T);
      ctx.scale(k, 1);
      const gr = s.gr;
      ctx.beginPath();
      for (let i = 0; i < gr.length; i += 5) {
        if (gr[i + 4] < 4) continue;
        const lx = gr[i] * s.w;
        const H = hAt(s, lx) * gr[i + 1];
        if (H < 1) continue;
        bladeTo(ctx, lx, dip(s, lx) + 0.8, H, gr[i + 2] + sway(lx, gr[i] * 30) * 1.2, gr[i + 3]);
      }
      ctx.fillStyle = dark ? GRASS_D[3] : GRASS_L[3];
      ctx.fill();
      // цветы: распускаются, когда трава доросла; стебли одним путём, потом головки
      ctx.beginPath();
      for (const p of s.pets) {
        const lx = p.u * s.w;
        const hh = hAt(s, lx);
        const bl = clamp((hh - 1.5 - p.l * s.M * 0.3) / 3, 0, 1);
        if (bl <= 0) {
          p.hs = 0;
          continue;
        }
        const L = hh * (0.9 + p.q * 0.3) * (0.45 + 0.55 * bl);
        const a = p.a + sway(lx, p.u * 30);
        const by = dip(s, lx) + 0.8;
        const tx = lx + Math.sin(a) * L;
        const ty = by - Math.cos(a) * L;
        ctx.moveTo(lx, by);
        ctx.quadraticCurveTo(lx + Math.sin(a * 0.35) * L * 0.5, by - L * 0.55, tx, ty);
        p.hx = s.L + tx * k;
        p.hy = s.T + ty;
        p.ha = a;
        p.hb = bl;
        p.hs = t;
      }
      ctx.strokeStyle = dark ? "#3D7A2A" : "#4A8A31";
      ctx.lineWidth = 0.85;
      ctx.stroke();
      for (const p of s.pets) {
        if (p.hs !== t) continue;
        let z = p.z * (p.hb ?? 1);
        if (p.v === 5 && p.gone) {
          // облетевший одуванчик постепенно снова становится пушистым
          const rg = clamp((t - p.gone - 5000) / 15000, 0, 1);
          if (rg >= 1) p.gone = 0;
          if (rg <= 0) continue;
          z *= rg;
        }
        ctx.save();
        ctx.translate((p.hx! - s.L) / k, p.hy! - s.T);
        ctx.rotate((p.ha ?? 0) * 0.7);
        ctx.scale(p.f, 1);
        // колокольчик висит под концом стебля
        ctx.drawImage(spr.fl[p.v], -z / 2, p.v === 4 ? -z * 0.22 : -z / 2, z, z);
        ctx.restore();
      }
      ctx.restore();
    };

    const drawCap = (ctx: CanvasRenderingContext2D, s: Drift, t: number, box: DOMRect | null, ancR: Map<Element, DOMRect>) => {
      const cache = s.cache;
      if (!cache) return;
      // снег проявляется и гаснет вместе с блоком
      const fa = alpha * s.fade * s.op;
      if (fa < 0.01) return;
      const k = s.W / s.w;
      const x0 = s.L - PAD * k;
      const y0 = s.T - s.ty;
      const w = s.cw * k;
      const h = s.ch;
      const vm = s.zone === 0 ? PADV : 0;
      if (x0 > vw || x0 + w < 0 || y0 > vh + vm || y0 + h < -vm) return;
      ctx.save();
      if (s.zone === 0 || s.zone === 3) {
        const bx = s.zone === 0 ? box : null;
        if ((bx && (x0 < bx.left || y0 < bx.top || x0 + w > bx.right || y0 + h > bx.bottom)) || s.anc.length) {
          if (bx) {
            ctx.beginPath();
            ctx.rect(bx.left, bx.top, bx.width, bx.height);
            ctx.clip();
          }
          for (const [el, scroll] of s.anc) {
            let ar = ancR.get(el);
            if (!ar) {
              ar = el.getBoundingClientRect();
              ancR.set(el, ar);
            }
            // обычная обрезка (overflow:hidden) — шапке над верхним краем можно выступать; у прокрутки —
            // только пока она в самом верху (иначе сверху уехавшая часть, и снег режется по краю)
            const ex = !scroll || (el as HTMLElement).scrollTop < 1 ? 20 : 0;
            ctx.beginPath();
            ctx.rect(ar.left, ar.top - ex, ar.width, ar.height + ex);
            ctx.clip();
          }
        }
      }
      if (s.mask.length) {
        ctx.beginPath();
        let px = -PAD;
        for (let i = 0; i < s.mask.length; i += 2) {
          if (s.mask[i] > px) ctx.rect(s.L + px * k, y0, (s.mask[i] - px) * k, h);
          px = s.mask[i + 1];
        }
        if (px < s.w + PAD) ctx.rect(s.L + px * k, y0, (s.w + PAD - px) * k, h);
        ctx.clip();
      }
      ctx.globalAlpha = fa;
      ctx.drawImage(cache, x0, y0, w, h);
      // весна: верхние лёгкие лепестки дрожат и чуть приподнимаются на порывах
      if (mode === "summer") meadowLive(ctx, s, t, k);
      else if (s.live.length) {
        airAt(s.L + s.W / 2, s.T, t, A2);
        const g = clamp((Math.abs(windNow) + Math.abs(A2[0])) / 20, 0.3, 1.3);
        for (const p of s.live) {
          const lx = p.u * s.w;
          const ph = t * 0.001 * (2 + p.z * 0.06) + p.u * 40 + p.l * 7;
          const wob = (Math.sin(ph) * 0.15 + Math.sin(ph * 2.3 + 1) * 0.05) * g;
          const lift = Math.max(0, Math.sin(ph * 0.6 + p.u * 13)) ** 3 * 1.6 * g;
          const ang = petAng(s, p, lx) + wob;
          ctx.save();
          ctx.translate(s.L + lx * k, s.T + petY(s, p, lx) - lift);
          ctx.rotate(ang);
          ctx.scale(p.f * k, p.q * (1 - lift * 0.06));
          ctx.drawImage(spr.pl[p.v], -p.z / 2, -p.z / 2, p.z, p.z);
          ctx.restore();
        }
      }
      // блики: короткие вспышки в толще снега
      for (const g of s.glints) {
        const v = Math.sin(t * 0.0012 * g.sp + g.ph);
        if (v < 0.93) continue;
        const lx = g.u * s.w;
        const hh = hAt(s, lx);
        if (hh < 2.2) continue;
        const q = (v - 0.93) / 0.07;
        const sz = (dark ? 7 : 5) + (dark ? 6 : 4) * q;
        ctx.globalAlpha = fa * q;
        ctx.drawImage(spr.glint, s.L + lx * k - sz / 2, s.T + dip(s, lx) - hh * (1 - g.d) - sz / 2, sz, sz);
      }
      // капли с сосулек: набухают на кончике и срываются вниз
      for (const i of s.ice) {
        const [lx, L] = iceAt(s, i);
        if (L < i.len * 0.6) continue;
        const cy = (((t * 0.001 + i.ph) % i.per) + i.per) % i.per / i.per;
        const gx = s.L + (lx + (i.bend * L) / 8) * k;
        const tip = s.T + dip(s, lx) + 0.4 + L;
        let r: number;
        let yy: number;
        let al: number;
        let st = 1;
        if (cy < 0.86) {
          const u = cy / 0.86;
          r = 0.35 + 1.05 * u * u;
          yy = tip + r * 0.7;
          al = 0.9;
        } else {
          const u = (cy - 0.86) / 0.14;
          r = 1.3;
          yy = tip + 1.2 + u * u * 30;
          al = 0.9 * (1 - u * 0.85);
          st = 1.5;
        }
        ctx.globalAlpha = fa * al;
        ctx.fillStyle = dark ? "rgb(214,232,255)" : "rgb(140,166,204)";
        ctx.beginPath();
        ctx.ellipse(gx, yy, r, r * st, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(gx - r * 0.3, yy - r * 0.35 * st, r * 0.35, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    /** Холст страницы: под размер области прокрутки с запасом сверху и снизу, но не ниже содержимого. */
    const placePg = (): boolean => {
      const mn = main;
      if (!mn || pg.parentElement !== mn) return false;
      const cw = mn.clientWidth;
      const chh = mn.clientHeight;
      if (!cw || !chh) return false;
      // низ содержимого без нашего холста — иначе холст сам удлинял бы прокрутку
      let bottom = 0;
      for (let e = mn.firstElementChild; e; e = e.nextElementSibling) {
        if (e === pg) continue;
        const he = e as HTMLElement;
        bottom = Math.max(bottom, he.offsetTop + he.offsetHeight);
      }
      const full = Math.max(chh, bottom + pgPadB);
      const H = Math.min(chh + PADV * 2, full);
      const top = clamp(Math.round(mn.scrollTop - PADV), 0, Math.max(0, full - H));
      if (cw !== pgW || H !== pgH || dpr !== pgD) {
        pgW = cw;
        pgH = H;
        pgD = dpr;
        pg.width = Math.round(cw * dpr);
        pg.height = Math.round(H * dpr);
        pg.style.width = cw + "px";
        pg.style.height = H + "px";
      }
      if (top !== pgTop) {
        pgTop = top;
        pg.style.top = top + "px";
      }
      const r = mn.getBoundingClientRect();
      pgX = r.left + mn.clientLeft;
      pgY = r.top + mn.clientTop + top - mn.scrollTop;
      return true;
    };

    const paint = (s: Drift) => (mode === "summer" ? renderMeadow(s, dark, dpr) : pile() ? renderPetals(s, dark, dpr, spr.pl, spr.tile, mode === "autumn") : render(s, dark, dpr));

    /** Лето: бабочки порхают и садятся на цветы; в тёмной теме у травы мерцают светлячки. */
    const flies: Fly[] = [];
    const flowerPick = (t: number): Pet | null => {
      const c: Pet[] = [];
      for (const s of list) {
        if (!s.vis || s.zone !== 0) continue;
        for (const p of s.pets) if (p.hs === t && p.v !== 5 && (p.hb ?? 0) > 0.9 && p.hy! > 70 && p.hy! < vh - 30 && p.hx! > 10 && p.hx! < vw - 10) c.push(p);
      }
      return c.length ? c[(Math.random() * c.length) | 0] : null;
    };
    const anchorOf = (): Drift | null => {
      const c = list.filter((s) => s.vis && s.on && s.zone === 0 && s.W > 80 && s.T > 40 && s.T < vh - 10);
      return c.length ? c[(Math.random() * c.length) | 0] : null;
    };
    const newFly = (ff: boolean, t: number): Fly => {
      const R = Math.random;
      const left = R() < 0.5;
      return { x: left ? -16 : vw + 16, y: 90 + R() * Math.max(60, vh * 0.55), vx: 0, vy: 0, th: left ? 0 : Math.PI, ph: R() * 6.28, k: (R() * 4) | 0, st: 0, s: null, p: null, tt: t + 4000 + R() * 8000, ff, ox: 0, oy: 0, sp: 0.7 + R() * 0.6 };
    };
    const flyTick = (fx: CanvasRenderingContext2D, dt: number, t: number) => {
      const nb = dark ? 2 : Math.round(clamp(vw / 420, 2, 4));
      const nf = dark ? Math.round(clamp(vw / 110, 6, 14)) : 0;
      let cb = 0;
      let cf = 0;
      for (const f of flies) {
        if (f.ff) cf++;
        else cb++;
      }
      for (; cb < nb; cb++) flies.push(newFly(false, t));
      for (; cf < nf; cf++) flies.push(newFly(true, t));
      const R = Math.random;
      const moving = t - mt < 300 && Math.hypot(mvx, mvy) > 160;
      for (const f of flies) {
        if (f.ff) {
          // светлячок держится у травы своего блока, медленно плавает и мерцает
          const s = f.s;
          if (!s || !s.vis || !s.on || !list.includes(s)) {
            const a = anchorOf();
            if (!a) continue;
            f.s = a;
            f.ox = R() * a.W;
            f.oy = -(3 + R() * (a.M * 1.5 + 24));
            f.ph = R() * 6.28;
            continue;
          }
          f.vx += (Math.sin(t * 0.0004 * f.sp + f.ph) * 12 - f.vx) * Math.min(1, dt * 0.8);
          f.vy += (Math.cos(t * 0.00055 * f.sp + f.ph * 1.7) * 7 - f.vy) * Math.min(1, dt * 0.8);
          f.ox += f.vx * dt;
          f.oy += f.vy * dt;
          if (f.ox < -10 || f.ox > s.W + 10) {
            f.vx = -f.vx;
            f.ox = clamp(f.ox, -10, s.W + 10);
          }
          const top = -(s.M * 1.8 + 34);
          if (f.oy < top || f.oy > -2) {
            f.vy = -f.vy;
            f.oy = clamp(f.oy, top, -2);
          }
          const x = s.L + f.ox;
          const y = s.T + f.oy;
          const b = Math.max(0, Math.sin(t * 0.0011 * f.sp + f.ph));
          const gl = 0.06 + 0.94 * b * b * b;
          fx.globalCompositeOperation = "lighter";
          fx.globalAlpha = alpha * gl * s.op;
          fx.drawImage(spr.glow, x - 11, y - 11, 22, 22);
          fx.globalCompositeOperation = "source-over";
          fx.globalAlpha = alpha * Math.min(1, 0.25 + gl) * s.op;
          fx.fillStyle = gl > 0.3 ? "#F4FFB8" : "#6B6A3A";
          fx.beginPath();
          fx.arc(x, y, 0.9, 0, Math.PI * 2);
          fx.fill();
          continue;
        }
        // бабочка: курсор рядом — вспархивает и улетает
        const dm = Math.hypot(f.x - mx, f.y - my);
        if (moving && dm < 90) {
          if (f.st !== 0) {
            f.st = 0;
            f.p = null;
            f.tt = t + 3000 + R() * 4000;
          }
          f.vx += ((f.x - mx) / (dm || 1)) * 260 * dt;
          f.vy += ((f.y - my) / (dm || 1)) * 200 * dt;
        }
        if (f.st === 2) {
          const p = f.p;
          if (!p || p.hs !== t || t > f.tt) {
            f.st = 0;
            f.p = null;
            f.vy = -50;
            f.vx = (R() - 0.5) * 70;
            f.tt = t + 5000 + R() * 8000;
          } else {
            // сидит на цветке и качается вместе с ним, изредка медленно складывает крылья
            f.x = p.hx!;
            f.y = p.hy! - (p.v === 4 ? -1 : 2);
            f.ph += dt * (Math.sin(t * 0.0013 + f.sp * 9) > 0.55 ? 6 : 0.5);
          }
        }
        if (f.st !== 2) {
          f.ph += dt * 15;
          let tx = 0;
          let ty = 0;
          let spd = 0;
          if (f.st === 1) {
            const p = f.p;
            if (!p || p.hs !== t) {
              f.st = 0;
              f.p = null;
              f.tt = t + 3000;
            } else {
              const dx = p.hx! - f.x;
              const dy = p.hy! - 2 - f.y;
              const d = Math.hypot(dx, dy);
              if (d < 3.5) {
                f.st = 2;
                f.tt = t + 2500 + R() * 5000;
                f.vx = 0;
                f.vy = 0;
              } else {
                tx = dx / d;
                ty = dy / d;
                spd = Math.min(70, 14 + d * 1.6);
              }
            }
          }
          if (f.st === 0) {
            f.th += (Math.sin(t * 0.0006 * f.sp + f.k * 2.1) * 1.6 + (R() - 0.5) * 3) * dt;
            // у краёв экрана разворачивается к середине
            if (f.x < 40 || f.x > vw - 40 || f.y < 70 || f.y > vh - 50) f.th += Math.sin(Math.atan2(vh * 0.45 - f.y, vw / 2 - f.x) - f.th) * dt * 3;
            tx = Math.cos(f.th);
            ty = Math.sin(f.th) * 0.7;
            spd = 42 + 16 * Math.sin(t * 0.0011 + f.k);
            if (t > f.tt) {
              const p = flowerPick(t);
              if (p) {
                f.st = 1;
                f.p = p;
              } else f.tt = t + 3000;
            }
          }
          if (f.st !== 2) {
            f.vx += (tx * spd + (f.st === 0 ? windNow * 0.4 : 0) - f.vx) * Math.min(1, dt * 2.2);
            f.vy += (ty * spd - f.vy) * Math.min(1, dt * 2.2);
            f.x += f.vx * dt;
            f.y += (f.vy + Math.sin(f.ph) * 16) * dt;
          }
        }
        if (f.x < -60 || f.x > vw + 60 || f.y < -60 || f.y > vh + 60) {
          Object.assign(f, newFly(false, t));
          continue;
        }
        // крылья: взмах — ширина ~ |cos|; тело и усики поверх
        const fl = 0.14 + 0.86 * Math.abs(Math.cos(f.ph));
        const sz = 17 + f.k * 0.5;
        const tilt = f.st === 2 && f.p ? (f.p.ha ?? 0) * 0.7 : clamp(f.vx / 140, -0.45, 0.45);
        const cs = Math.cos(tilt);
        const sn = Math.sin(tilt);
        fx.globalAlpha = alpha;
        for (const sd of [-1, 1]) {
          fx.setTransform(cs * sd * fl * dpr, sn * sd * fl * dpr, -sn * dpr, cs * dpr, f.x * dpr, f.y * dpr);
          fx.drawImage(spr.wing[f.k], 0, -sz / 2, sz, sz);
        }
        fx.setTransform(cs * dpr, sn * dpr, -sn * dpr, cs * dpr, f.x * dpr, f.y * dpr);
        fx.fillStyle = "#2A2019";
        fx.beginPath();
        fx.ellipse(0, 0.4, 0.85, 3.8, 0, 0, Math.PI * 2);
        fx.fill();
        fx.strokeStyle = "#2A2019";
        fx.lineWidth = 0.4;
        fx.beginPath();
        fx.moveTo(-0.3, -3);
        fx.quadraticCurveTo(-1.2, -5.5, -2.2, -6.6);
        fx.moveTo(0.3, -3);
        fx.quadraticCurveTo(1.2, -5.5, 2.2, -6.6);
        fx.stroke();
        fx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      fx.globalAlpha = 1;
    };

    const reset = () => {
      // хлопья пересоздаст size() под текущий режим
      flakes.length = 0;
      flies.length = 0;
      vw = 0;
      list = [];
      states = new WeakMap();
      chunks.length = 0;
      puffs.length = 0;
      for (const f of flakes) spawnFlake(f, true);
      q.setTransform(1, 0, 0, 1, 0, 0);
      q.clearRect(0, 0, pg.width, pg.height);
      for (const [c, x] of [[lo, a], [hi, b], [md, m]] as const) {
        x.setTransform(1, 0, 0, 1, 0, 0);
        x.clearRect(0, 0, c.width, c.height);
      }
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      alpha = active ? Math.min(1, alpha + dt / 0.8) : Math.max(0, alpha - dt / 0.8);
      if (!active && alpha <= 0) {
        stop();
        reset();
        return;
      }
      size();
      windNow = windAt(now);
      // новые блоки на странице (MutationObserver ставит kick) — сразу, но не чаще ~10 раз в секунду
      if (now - lastCollect > 900 || (kick && now >= kick && now - lastCollect > 90)) {
        kick = 0;
        collect(now);
      }
      if (now - lastGrow > 250) {
        const k = Math.min(0.5, (now - lastGrow) / 1000);
        lastGrow = now;
        if (active) {
          lvl = Math.min(1, lvl + RATE * k);
          for (const s of list) {
            if (Math.abs(s.Mt - s.M) > 0.05) {
              s.M += (s.Mt - s.M) * Math.min(1, k * 1.4);
              refit(s);
            }
            grow(s, RATE * k);
            if (s.acc > 0.35) s.dirty = true;
          }
          // весной ветер сдувает лепестки часто, зимой комья срываются редко
          if (Math.random() < k * (mode === "summer" ? 0.3 : pile() ? 0.12 : 1 / 12)) slide();
        }
        if (now - lastSave > 5000) {
          lastSave = now;
          try {
            sessionStorage.setItem(lvlKey(), lvl.toFixed(3));
          } catch {
            /* не критично */
          }
        }
      }

      for (const s of list) {
        const r = s.el.getBoundingClientRect();
        s.L = r.left;
        s.T = r.top;
        s.W = r.width;
        s.on = r.width > 0 && r.height > 0 && s.el.isConnected;
        s.vis = s.on && r.bottom > -40 && r.top < vh + 40 + s.Mmax;
        // прозрачность блока и предков — только у тех, что рядом с экраном
        s.op = s.on && r.bottom > -PADV - 40 && r.top < vh + PADV + 40 ? opOf(s) : 0;
        if (s.cache && s.fade < 1) s.fade = Math.min(1, s.fade + dt / 0.25);
      }
      // перерисовка шапок по времени, а не по штукам: кадр не проседает даже при смене страницы.
      // Сначала новые и стряхнутые на экране, потом остальные новые, потом выросшие.
      const t0 = performance.now();
      const over = (ms: number) => performance.now() - t0 > ms;
      for (const s of list) {
        if (over(6)) break;
        if ((!s.cache || s.urgent) && s.vis) paint(s);
      }
      for (const s of list) {
        if (over(6)) break;
        if (!s.cache || s.urgent) paint(s);
      }
      for (const s of list) {
        if (over(3.5)) break;
        if (s.dirty || s.rd !== dpr || s.rk !== dark) paint(s);
      }

      a.setTransform(1, 0, 0, 1, 0, 0);
      a.clearRect(0, 0, lo.width, lo.height);
      b.setTransform(1, 0, 0, 1, 0, 0);
      b.clearRect(0, 0, hi.width, hi.height);
      m.setTransform(1, 0, 0, 1, 0, 0);
      m.clearRect(0, 0, md.width, md.height);
      a.setTransform(dpr, 0, 0, dpr, 0, 0);
      b.setTransform(dpr, 0, 0, dpr, 0, 0);
      m.setTransform(dpr, 0, 0, dpr, 0, 0);
      a.imageSmoothingQuality = "high";
      b.imageSmoothingQuality = "high";
      m.imageSmoothingQuality = "high";

      let box: DOMRect | null = null;
      if (main) {
        const r = main.getBoundingClientRect();
        box = new DOMRect(r.left + main.clientLeft, r.top + main.clientTop, main.clientWidth, main.clientHeight);
      }
      const ancR = new Map<Element, DOMRect>();
      const pgOn = placePg();
      if (pgOn) {
        q.setTransform(1, 0, 0, 1, 0, 0);
        q.clearRect(0, 0, pg.width, pg.height);
        // рисуем в координатах экрана: холст сдвинут на своё место в прокрутке
        q.setTransform(dpr, 0, 0, dpr, -pgX * dpr, -pgY * dpr);
        q.imageSmoothingQuality = "high";
      }
      for (const s of list) {
        if (!s.on) continue;
        if (s.zone === 0) drawCap(pgOn ? q : a, s, now, pgOn ? null : box, ancR);
        else drawCap(s.zone === 3 ? m : b, s, now, box, ancR);
      }

      // хлопья перед интерфейсом (при открытом окне — и перед затемнением): приземляются на грани и пополняют шапки
      const fx = modal ? m : b;
      const wind = windNow;
      const mv = Math.hypot(mvx, mvy);
      const dec = Math.exp(-dt * 5);
      mvx *= dec;
      mvy *= dec;
      for (const f of flakes) {
        airAt(f.x, f.y, now, A);
        // курсор: рядом с ним хлопья подхватывает поток воздуха и отталкивает в стороны
        if (mv > 30) {
          const dx = f.x - mx;
          const dy = f.y - my;
          const R = 110 + f.z * 40;
          const d2 = dx * dx + dy * dy;
          if (d2 < R * R) {
            const d = Math.sqrt(d2) || 1;
            const kk = (1 - d / R) ** 2 * Math.min(1, mv / 600) * dt * 8;
            f.vx += (mvx * 0.55 + (dx / d) * 120) * kk;
            f.pv += (mvy * 0.4 + (dy / d) * 80) * kk;
          }
        }
        // скорость по горизонтали тянется к ветру с завихрениями — плавно, без рывков
        const wk = mode === "spring" ? 1.5 : mode === "autumn" ? 1.3 : mode === "summer" ? 1.25 : 1;
        f.vx += ((wind * (0.5 + 0.6 * f.z) + A[0] * (0.5 + 0.7 * f.z)) * wk - f.vx) * Math.min(1, dt * 1.4);
        f.pv *= Math.exp(-dt * 2.4);
        f.ph += f.vph * dt;
        f.rot += f.vr * dt;
        f.y += (f.vy * (1 + (mode === "spring" ? 0.38 : mode === "autumn" ? 0.5 : mode === "summer" ? 0.7 : 0.16) * Math.sin(f.ph * 1.7)) + A[1] * (0.4 + 0.5 * f.z) + f.pv) * dt;
        f.x += f.vx * dt;
        if (f.x > vw * 1.15) f.x -= vw * 1.3;
        else if (f.x < -vw * 0.15) f.x += vw * 1.3;
        if (f.y > vh + 40 || f.y < -200) {
          spawnFlake(f, false);
          continue;
        }
        const sx = f.x + Math.sin(f.ph) * f.amp;
        const by = f.y + f.d * 0.2;
        if (active && f.k !== 2 && land(f, sx, by)) {
          spawnFlake(f, false);
          continue;
        }
        f.by = by;
        fx.globalAlpha = alpha * f.a;
        if (pile()) {
          // лепесток/лист: поворот + переворот (ширина ~ cos) — объёмное кружение
          // маятник: наклон по ходу качания (как падающий лист); кувырок: вращение и переворот
          const pend = Math.abs(f.vr) < 0.5;
          const fl = Math.cos(f.ph * (pend ? 0.9 : 1.3) + f.rot * 0.3);
          const fs = Math.sign(fl || 1) * (0.28 + 0.72 * Math.abs(fl));
          const ang = pend ? f.rot * 0.2 + 0.75 * Math.cos(f.ph) : f.rot + 0.3 * Math.sin(f.ph * 0.7);
          const cs = Math.cos(ang);
          const sn = Math.sin(ang);
          fx.globalAlpha = alpha * f.a * (0.8 + 0.2 * Math.abs(fl));
          fx.setTransform(cs * fs * dpr, sn * fs * dpr, -sn * dpr, cs * dpr, sx * dpr, f.y * dpr);
          fx.drawImage(f.k === 2 ? spr.pb[f.v % 3] : spr.pf[f.k === 4 ? np() : f.v], -f.d / 2, -f.d / 2, f.d, f.d);
          fx.setTransform(dpr, 0, 0, dpr, 0, 0);
        } else if (mode === "summer") {
          // летучка: покачивается зонтиком, почти не вращается
          const ang = f.rot + 0.25 * Math.sin(f.ph * 0.8);
          const cs = Math.cos(ang);
          const sn = Math.sin(ang);
          fx.setTransform(cs * dpr, sn * dpr, -sn * dpr, cs * dpr, sx * dpr, f.y * dpr);
          fx.drawImage(f.k === 2 ? spr.pb[0] : spr.seed, -f.d / 2, -f.d / 2, f.d, f.d);
          fx.setTransform(dpr, 0, 0, dpr, 0, 0);
        } else if (f.k === 1) {
          // кристалл кружится и переворачивается
          const fl = 0.45 + 0.55 * Math.abs(Math.cos(f.ph * 0.8));
          const cs = Math.cos(f.rot);
          const sn = Math.sin(f.rot);
          fx.setTransform(cs * fl * dpr, sn * fl * dpr, -sn * dpr, cs * dpr, sx * dpr, f.y * dpr);
          fx.drawImage(spr.crystal[f.v], -f.d / 2, -f.d / 2, f.d, f.d);
          fx.setTransform(dpr, 0, 0, dpr, 0, 0);
        } else fx.drawImage(f.k === 2 ? spr.bokeh : spr.flake, sx - f.d / 2, f.y - f.d / 2, f.d, f.d);
      }

      // приземлившиеся хлопья не исчезают разом — оседают в снег и тают
      for (let i = puffs.length - 1; i >= 0; i--) {
        const u = puffs[i];
        u.t += dt;
        const qq = u.t / (u.k === 40 ? 1.2 : u.k >= 10 ? 0.4 : 0.5);
        if (qq >= 1) {
          puffs.splice(i, 1);
          continue;
        }
        if (u.k === 40) {
          // летучка застревает в траве и тает
          fx.globalAlpha = alpha * (1 - qq) * 0.9;
          fx.drawImage(spr.seed, u.x - u.s / 2, u.y - u.s * 0.75 + qq * 2, u.s, u.s);
          continue;
        }
        if (u.k >= 10) {
          // лепесток ложится: укладывается плашмя и растворяется в горке
          const cs = Math.cos(u.rot);
          const sn = Math.sin(u.rot);
          const sq = 1 - 0.35 * qq;
          fx.globalAlpha = alpha * (1 - qq) * (1 - qq) * 0.9;
          // скользит по горке и тормозит
          const gx = u.x + u.vx * 0.4 * (1 - (1 - qq) * (1 - qq));
          fx.setTransform(cs * dpr, sn * dpr, -sn * sq * dpr, cs * sq * dpr, gx * dpr, (u.y - 2) * dpr);
          fx.drawImage(spr.pl[u.k - 10], -u.s / 2, -u.s / 2, u.s, u.s);
          fx.setTransform(dpr, 0, 0, dpr, 0, 0);
          continue;
        }
        const d = u.s * (1 - 0.6 * qq);
        fx.globalAlpha = alpha * (1 - qq) * (1 - qq) * 0.95;
        const yy = u.y + qq * 1.6;
        if (u.k === 1) {
          const cs = Math.cos(u.rot);
          const sn = Math.sin(u.rot);
          fx.setTransform(cs * dpr, sn * dpr, -sn * dpr, cs * dpr, u.x * dpr, yy * dpr);
          fx.drawImage(spr.crystal[0], -d / 2, -d / 2, d, d);
          fx.setTransform(dpr, 0, 0, dpr, 0, 0);
        } else fx.drawImage(spr.flake, u.x - d / 2, yy - d / 2, d, d);
      }

      // стряхнутые комья: подлетают, вращаются, падают
      for (let i = chunks.length - 1; i >= 0; i--) {
        const c = chunks[i];
        c.t += dt;
        if (c.v === 40) {
          // летучка одуванчика: поднимается на потоке, её уносит ветер
          airAt(c.x, c.y, now, A);
          c.vx += (wind * 1.4 + A[0] * 1.1 - c.vx) * Math.min(1, dt * 1.1);
          c.vy += (-4 + A[1] * 0.7 - c.vy) * Math.min(1, dt * 0.7);
          c.x += c.vx * dt;
          c.y += c.vy * dt;
          c.rot += c.vr * dt;
          if (c.t > c.life || c.y < -40 || c.y > vh + 30) {
            chunks.splice(i, 1);
            continue;
          }
          const fo = c.t > c.life - 1 ? c.life - c.t : Math.min(1, c.t / 0.2);
          const ang = c.rot + 0.2 * Math.sin(c.t * 2);
          const cs = Math.cos(ang);
          const sn = Math.sin(ang);
          fx.globalAlpha = alpha * fo * 0.95;
          fx.setTransform(cs * dpr, sn * dpr, -sn * dpr, cs * dpr, c.x * dpr, c.y * dpr);
          fx.drawImage(spr.seed, -c.s / 2, -c.s / 2, c.s, c.s);
          continue;
        }
        if (c.v >= 10) {
          // сорванный лепесток: парит, его несёт ветер и завихрения, кружится и переворачивается
          airAt(c.x, c.y, now, A);
          c.vx += (wind * 1.3 + A[0] * 0.9 - c.vx) * Math.min(1, dt * 1.5);
          c.vy = Math.min(c.vy + 120 * dt, 26 + c.s * 0.9);
          c.x += c.vx * dt;
          c.y += (c.vy + A[1] * 0.5) * dt;
          c.rot += c.vr * dt;
          if (c.y > vh + 30 || c.t > c.life) {
            chunks.splice(i, 1);
            continue;
          }
          const fo = c.t > c.life - 0.5 ? (c.life - c.t) / 0.5 : Math.min(1, c.t / 0.15);
          const fl = Math.cos(c.t * 3.1 + c.rot * 0.7);
          const fs = Math.sign(fl || 1) * (0.28 + 0.72 * Math.abs(fl));
          const cs = Math.cos(c.rot);
          const sn = Math.sin(c.rot);
          fx.globalAlpha = alpha * fo;
          fx.setTransform(cs * fs * dpr, sn * fs * dpr, -sn * dpr, cs * dpr, c.x * dpr, c.y * dpr);
          fx.drawImage(spr.pf[c.v - 10], -c.s / 2, -c.s / 2, c.s, c.s);
          continue;
        }
        // пыль парит и медленно оседает, комья падают
        const dust = c.v === 3;
        c.vy += (dust ? 140 : 1100) * dt;
        c.vx *= 1 - (dust ? 2.6 : 1.4) * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.rot += c.vr * dt;
        if (c.y > vh + 20 || c.t > c.life) {
          chunks.splice(i, 1);
          continue;
        }
        const fo = c.t > c.life - 0.3 ? (c.life - c.t) / 0.3 : 1;
        const cs = Math.cos(c.rot) * dpr;
        const sn = Math.sin(c.rot) * dpr;
        fx.globalAlpha = alpha * fo;
        fx.setTransform(cs, sn, -sn, cs, c.x * dpr, c.y * dpr);
        if (dust) {
          fx.globalAlpha = alpha * fo * 0.8;
          fx.drawImage(spr.flake, -c.s / 2, -c.s / 2, c.s, c.s);
        } else fx.drawImage(spr.clump[c.v], -c.s / 2, -c.s / 2, c.s, c.s);
      }
      fx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (mode === "summer" && alpha > 0) flyTick(fx, dt, now);
      cutPops(pgOn);
    };

    /** Открытые подсказки и всплывающие окошки — поверх снега: вырезаем их место из всех холстов. */
    const holes: [number, number, number, number, number][] = [];
    const cutPops = (pgOn: boolean) => {
      holes.length = 0;
      for (const { el, cs, pseudo } of pops) {
        if (!el.isConnected) continue;
        let x: number, y: number, w: number, h: number;
        if (pseudo) {
          // подсказка на ::after: видна при наведении или фокусе; left/top — от внутреннего края
          // ближайшего позиционированного предка (сама кнопка или выше)
          if (cs.content === "none" || cs.display === "none" || !el.matches(":hover, :focus-visible")) continue;
          let cb: Element = el;
          for (let p: Element | null = el; p; p = p.parentElement) {
            const st = getComputedStyle(p);
            cb = p;
            if (st.position !== "static" || st.transform !== "none") break;
          }
          const r = cb.getBoundingClientRect();
          // width/height в стилях — без отступов и рамки (box-sizing: content-box)
          const px = (v: string) => parseFloat(v) || 0;
          const box = cs.boxSizing !== "border-box";
          w = px(cs.width) + (box ? px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth) : 0);
          h = px(cs.height) + (box ? px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.borderTopWidth) + px(cs.borderBottomWidth) : 0);
          x = r.left + cb.clientLeft + parseFloat(cs.left);
          y = r.top + cb.clientTop + parseFloat(cs.top);
          if (!(w > 0 && h > 0 && isFinite(x) && isFinite(y))) continue;
        } else {
          const r = el.getBoundingClientRect();
          if (r.width < 8 || r.height < 8 || r.bottom < 0 || r.top > vh || (r.width > vw * 0.9 && r.height > vh * 0.6)) continue;
          if (cs.visibility !== "visible") continue;
          // прозрачный слой или его обёртка (показ по наведению через opacity) — не открыт
          let hidden = false;
          for (let p: Element | null = el, i = 0; p && i < 4 && !hidden; p = p.parentElement, i++) if (+getComputedStyle(p).opacity < 0.1) hidden = true;
          if (hidden) continue;
          x = r.left;
          y = r.top;
          w = r.width;
          h = r.height;
        }
        if (+cs.opacity < 0.1) continue;
        holes.push([x - 1, y - 1, w + 2, h + 2, Math.min(parseFloat(cs.borderTopLeftRadius) || 0, h / 2, w / 2)]);
      }
      if (!holes.length) return;
      const cut = (x: CanvasRenderingContext2D) => {
        x.save();
        x.globalCompositeOperation = "destination-out";
        x.globalAlpha = 1;
        x.beginPath();
        for (const [hx, hy, hw, hh, hr] of holes) x.roundRect(hx, hy, hw, hh, hr);
        x.fill();
        x.restore();
      };
      for (const x of [a, b, m]) {
        x.setTransform(dpr, 0, 0, dpr, 0, 0);
        cut(x);
      }
      if (pgOn) {
        q.setTransform(dpr, 0, 0, dpr, -pgX * dpr, -pgY * dpr);
        cut(q);
      }
    };

    const start = () => {
      if (running || document.hidden) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(raf);
    };

    const check = () => {
      const k = resolve();
      const want = k === "winter" || k === "spring" || k === "autumn" || k === "summer";
      if (want && k !== mode) {
        // зима ↔ весна: старое гаснет, потом всё заново под новый сезон
        if (running && alpha > 0) active = false;
        else {
          mode = k;
          spr = sprites(dark, dpr, mode);
          loadLvl();
          reset();
          active = true;
        }
      } else active = want;
      const d = isDark();
      if (d !== dark) {
        dark = d;
        spr = sprites(dark, dpr, mode);
        styles = new WeakMap();
        flies.length = 0;
      }
      if (active) start();
    };
    check();
    const iv = window.setInterval(check, 1000);
    const onVis = () => (document.hidden ? stop() : active || alpha > 0 ? start() : undefined);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pointerdown", onDown, { capture: true, passive: true });
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    // движение курсора: скорость сглажена, резкий взмах раздувает хлопья
    const onMove = (e: PointerEvent) => {
      const t = performance.now();
      const gap = t - mt;
      if (mt && gap < 120) {
        const k = Math.max(8, gap) / 1000;
        mvx = mvx * 0.5 + ((e.clientX - mx) / k) * 0.5;
        mvy = mvy * 0.5 + ((e.clientY - my) / k) * 0.5;
      }
      mx = e.clientX;
      my = e.clientY;
      mt = t;
      // весна: быстрый взмах мышью над горкой сдувает с неё лепестки
      if ((pile() || mode === "summer") && active && running && e.pointerType === "mouse" && Math.hypot(mvx, mvy) > 650) {
        for (const s of list) {
          if (!s.on || !s.vis || s.op < 0.5 || t - s.stir < 140) continue;
          if (mx < s.L || mx > s.L + s.W || my < s.T - s.M - 18 || my > s.T + 8) continue;
          const lx = (mx - s.L) * (s.w / s.W);
          if (hAt(s, lx) < 1) continue;
          s.stir = t;
          knock(s, lx, 10 + s.M * 0.6, 0.3, false, clamp(mvx * 0.22, -160, 160), clamp(mvy * 0.12, -80, 40));
        }
      }
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    // новые или убранные блоки — пересобрать грани сразу, чтобы снег появился вместе с блоком
    const mo = new MutationObserver((recs) => {
      if (!running || resample) return;
      const hit = () => {
        resample = true;
        if (!kick) kick = performance.now();
      };
      for (const r of recs) {
        for (const n of r.addedNodes) if (n.nodeType === 1 && n !== pg) return hit();
        for (const n of r.removedNodes) if (n.nodeType === 1 && n !== pg) return hit();
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });

    return () => {
      stop();
      window.clearInterval(iv);
      mo.disconnect();
      pg.remove();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pointerdown", onDown, { capture: true });
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("scroll", onScroll, { capture: true });
      for (const [c, x] of [[lo, a], [hi, b], [md, m]] as const) {
        x.setTransform(1, 0, 0, 1, 0, 0);
        x.clearRect(0, 0, c.width, c.height);
      }
    };
  }, [pref]);

  return (
    <>
      <canvas ref={loRef} className="app-drift lo" aria-hidden />
      <canvas ref={hiRef} className="app-drift hi" aria-hidden />
      <canvas ref={mdRef} className="app-drift md" aria-hidden />
    </>
  );
}
