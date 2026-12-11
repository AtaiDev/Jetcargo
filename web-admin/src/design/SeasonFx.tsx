/**
 * Сезонная анимация на фоне приложения (canvas за всеми блоками, над полем точек).
 *
 *  • зима — снег: мелкие чёткие хлопья, мягкие средние и крупные размытые «боке» вблизи;
 *  • весна — лепестки: падают, кружатся и переворачиваются (3D-флип), их несёт ветер;
 *  • лето — тёплые искры: медленно всплывают и мерцают (в тёмной теме — как светлячки);
 *  • осень — листья: качаются маятником, переворачиваются, опускаются.
 *
 * Сезон «Авто» берётся по дате и сам меняется со временем (плавное перетекание одного в другой).
 * Ветер — сумма медленных синусов с порывами; у дальних частиц меньше размер, скорость и снос.
 * Спрайты рисуются заранее под devicePixelRatio — частицы чёткие. Вкладка скрыта — кадры не
 * рисуются; «Уменьшить движение» или «Выкл» в настройках — холст пустой.
 */
import { useEffect, useRef } from "react";
import { usePrefs, type SeasonPref } from "./prefs";

export type Season = "winter" | "spring" | "summer" | "autumn";

/** Сезон по дате: декабрь–февраль зима, март–май весна, июнь–август лето, сентябрь–ноябрь осень. */
export function seasonOf(d = new Date()): Season {
  const m = d.getMonth();
  return m === 11 || m <= 1 ? "winter" : m <= 4 ? "spring" : m <= 7 ? "summer" : "autumn";
}

/** Ветер, px/с: медленные волны и редкие порывы. Общий для фона и сугробов — хлопья летят согласованно. */
export function windAt(t: number): number {
  return 13 * Math.sin(t * 0.00013) + 8 * Math.sin(t * 0.00031 + 1.7) + 7 * Math.max(0, Math.sin(t * 0.00047 + 0.4)) ** 6;
}

/**
 * Завихрения воздуха, px/с: плавно меняются по экрану и во времени — соседние хлопья летят
 * по-разному, то сносит в сторону, то чуть приподнимает. Общие для фона и хлопьев перед интерфейсом.
 */
export function airAt(x: number, y: number, t: number, out: number[]): number[] {
  const T = t * 0.001;
  out[0] = 11 * Math.sin(y * 0.0105 + T * 0.55 + Math.sin(x * 0.004 + T * 0.2) * 1.6) + 6 * Math.sin(x * 0.017 - T * 0.9 + y * 0.006);
  out[1] = 7 * Math.sin(x * 0.0125 + T * 0.7 + Math.cos(y * 0.006 - T * 0.3) * 1.3) + 3 * Math.sin(y * 0.03 + T * 1.6);
  return out;
}

/**
 * Снежинка-кристалл: шесть лучей с веточками (у каждой — свой рисунок). На тёмном — белая со
 * свечением, на светлом — холодный серо-голубой (белое на белом не видно).
 */
export function crystalSprite(dark: boolean, dpr: number, seed: number): HTMLCanvasElement {
  const S = 34;
  const m = S / 2;
  const [c, x] = canvasOf(S, dpr);
  let a = seed >>> 0;
  const R = () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
  const col = dark ? "255,255,255" : "118,128,146";
  x.translate(m, m);
  x.lineCap = "round";
  x.lineJoin = "round";
  if (dark) {
    x.shadowColor = "rgba(205,225,255,.9)";
    x.shadowBlur = 3 * dpr;
  }
  x.strokeStyle = `rgba(${col},${dark ? 0.95 : 0.8})`;
  const L = 12.5;
  const br: [number, number][] = [
    [0.34 + R() * 0.12, 3.2 + R() * 1.8],
    [0.6 + R() * 0.12, 2 + R() * 1.4],
  ];
  if (R() < 0.5) br.push([0.84, 1.2 + R() * 0.6]);
  x.lineWidth = 1.3;
  x.beginPath();
  for (let k = 0; k < 6; k++) {
    const ang = (k * Math.PI) / 3;
    const cs = Math.cos(ang);
    const sn = Math.sin(ang);
    const P = (px: number, py: number): [number, number] => [px * cs - py * sn, px * sn + py * cs];
    x.moveTo(0, 0);
    x.lineTo(...P(0, -L));
    for (const [p, l] of br) {
      const y = -L * p;
      x.moveTo(...P(0, y));
      x.lineTo(...P(-l * 0.87, y - l * 0.5));
      x.moveTo(...P(0, y));
      x.lineTo(...P(l * 0.87, y - l * 0.5));
    }
  }
  x.stroke();
  x.shadowBlur = 0;
  x.fillStyle = `rgba(${col},1)`;
  x.beginPath();
  for (let k = 0; k < 6; k++) {
    const ang = (k * Math.PI) / 3;
    const px = Math.sin(ang) * 2.4;
    const py = -Math.cos(ang) * 2.4;
    if (k) x.lineTo(px, py);
    else x.moveTo(px, py);
  }
  x.closePath();
  x.fill();
  return c;
}

type P = { x: number; y: number; z: number; s: number; vy: number; ph: number; vph: number; amp: number; rot: number; vr: number; v: number; a: number };
type Sys = { kind: Season; ps: P[]; k: number; to: number };
type Sprites = { snow: HTMLCanvasElement[]; crystal: HTMLCanvasElement[]; petal: HTMLCanvasElement[]; leaf: HTMLCanvasElement[]; mote: HTMLCanvasElement };

// площадь экрана на одну частицу, минимум и максимум частиц
const DENSITY: Record<Season, [number, number, number]> = {
  winter: [8500, 36, 170],
  spring: [17000, 16, 62],
  summer: [15000, 18, 72],
  autumn: [21000, 12, 44],
};
// насколько частицы этого сезона поддаются ветру
const WIND_K: Record<Season, number> = { winter: 1, spring: 1.7, summer: 0.5, autumn: 1.3 };

/** Лепестки сакуры: основание (глубже), середина, кончик (почти белый). */
export const SAKURA: [string, string, string][] = [
  ["#E27C9A", "#F5B6C8", "#FFEDF2"],
  ["#EC93AD", "#F9C8D6", "#FFF6F8"],
  ["#D96A8C", "#F0A2B9", "#FDE0E8"],
  ["#F0AFC2", "#FADBE4", "#FFFFFF"],
  ["#E58AA6", "#F7C1D0", "#FFF1F5"],
  ["#D45F84", "#EE98B2", "#FBD9E3"],
];
/**
 * Осенние листья: форма (0 — клён, 1 — берёза, 2 — дуб, 3 — вяз) и цвета
 * [светлый, основной, глубокий, жилки].
 */
export const FOLIAGE: { k: 0 | 1 | 2 | 3; c: [string, string, string, string] }[] = [
  { k: 0, c: ["#FF8E4E", "#E2482B", "#A2221A", "#FFC889"] },
  { k: 0, c: ["#FFC75A", "#F28D30", "#BA4F1E", "#FFE6A8"] },
  { k: 1, c: ["#FFE987", "#F4C334", "#C2861B", "#FFF4C6"] },
  { k: 2, c: ["#E6AE62", "#B97431", "#7A421F", "#F6D49C"] },
  { k: 3, c: ["#F8A955", "#DE6D2B", "#A3401E", "#FFD8A0"] },
  { k: 1, c: ["#E9D86C", "#C7AB3E", "#857426", "#F6EEB8"] },
  { k: 0, c: ["#F26A4A", "#C92F2A", "#86171C", "#FFB08A"] },
];
export const LEAF_N = FOLIAGE.length;

function canvasOf(size: number, dpr: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = c.height = Math.ceil(size * dpr);
  const x = c.getContext("2d")!;
  x.scale(dpr, dpr);
  return [c, x];
}

/** Снежинка: 0 — чёткая, 1 — мягкая, 2 — крупное размытое «боке». На светлом фоне — с тонким серым ореолом. */
function snowSprite(dark: boolean, dpr: number, kind: 0 | 1 | 2): HTMLCanvasElement {
  const S = 32;
  const m = S / 2;
  const [c, x] = canvasOf(S, dpr);
  // светлая тема — тёплый серый (белое на светлом фоне не видно), тёмная — белый с лёгким свечением
  const col = dark ? "255,255,255" : "150,150,145";
  const g = x.createRadialGradient(m, m, 0, m, m, m);
  if (kind === 2) {
    g.addColorStop(0, `rgba(${col},${dark ? 0.9 : 0.5})`);
    g.addColorStop(0.5, `rgba(${col},${dark ? 0.45 : 0.22})`);
    g.addColorStop(1, `rgba(${col},0)`);
  } else {
    const hard = kind === 0;
    g.addColorStop(0, `rgba(${col},1)`);
    g.addColorStop(hard ? 0.36 : 0.24, `rgba(${col},${dark ? 1 : 0.95})`);
    g.addColorStop(hard ? 0.5 : 0.56, `rgba(${col},${dark ? 0.22 : 0.12})`);
    g.addColorStop(1, `rgba(${col},0)`);
  }
  x.fillStyle = g;
  x.fillRect(0, 0, S, S);
  return c;
}

/** Контур лепестка: гладкий овал с узким основанием внизу и круглым кончиком, чуть несимметричный. */
function petalPath(x: CanvasRenderingContext2D) {
  x.beginPath();
  x.moveTo(0, 12);
  x.bezierCurveTo(-4.6, 9.6, -8.4, 3.4, -8.2, -3.2);
  x.bezierCurveTo(-8, -9.2, -4.4, -12.2, 0.2, -12);
  x.bezierCurveTo(4.8, -11.8, 7.9, -8.6, 7.7, -2.8);
  x.bezierCurveTo(7.5, 3.6, 4, 9.6, 0, 12);
  x.closePath();
}

/**
 * Лепесток: градиент от розового основания к светлому кончику; выпуклая «чашечка» (середина светлее,
 * края глубже), пятнышко у основания, тонкие жилки веером, светлая складка и полупрозрачный край.
 */
function paintPetal(x: CanvasRenderingContext2D, [base, mid, tip]: [string, string, string], dark: boolean) {
  petalPath(x);
  const g = x.createLinearGradient(0, 12, 0, -12);
  g.addColorStop(0, base);
  g.addColorStop(0.4, mid);
  g.addColorStop(1, tip);
  x.fillStyle = g;
  x.fill();
  x.save();
  x.shadowColor = "transparent";
  petalPath(x);
  x.clip();
  const fill = (gr: CanvasGradient) => {
    x.fillStyle = gr;
    x.fillRect(-12, -14, 24, 28);
  };
  const cup = x.createRadialGradient(-0.6, -2.6, 1.5, -0.4, -2, 12.5);
  cup.addColorStop(0, "rgba(255,255,255,.32)");
  cup.addColorStop(0.55, "rgba(255,255,255,0)");
  cup.addColorStop(1, "rgba(160,36,80,.24)");
  fill(cup);
  const bs = x.createRadialGradient(0, 11.5, 0, 0, 11.5, 6.5);
  bs.addColorStop(0, "rgba(190,40,92,.42)");
  bs.addColorStop(1, "rgba(190,40,92,0)");
  fill(bs);
  const sd = x.createLinearGradient(10, 0, -1, 0);
  sd.addColorStop(0, "rgba(176,52,92,.18)");
  sd.addColorStop(1, "rgba(176,52,92,0)");
  fill(sd);
  const hl = x.createRadialGradient(-3.4, -5.2, 0, -3.4, -5.2, 7.5);
  hl.addColorStop(0, "rgba(255,255,255,.62)");
  hl.addColorStop(1, "rgba(255,255,255,0)");
  fill(hl);
  x.lineCap = "round";
  x.lineWidth = 0.4;
  x.strokeStyle = "rgba(190,58,104,.1)";
  for (const k of [-2, -1, 1, 2]) {
    x.beginPath();
    x.moveTo(0, 11);
    x.quadraticCurveTo(k * 2.1, 2, k * 3.3, -8.2 + Math.abs(k) * 1.5);
    x.stroke();
  }
  x.lineWidth = 0.6;
  x.strokeStyle = "rgba(255,255,255,.4)";
  x.beginPath();
  x.moveTo(0, 10);
  x.quadraticCurveTo(0.5, 0, 0, -9.5);
  x.stroke();
  // тонкий край светлее — лепесток просвечивает
  petalPath(x);
  x.lineWidth = 1.5;
  x.strokeStyle = "rgba(255,255,255,.36)";
  x.stroke();
  x.restore();
  x.save();
  x.shadowColor = "transparent";
  petalPath(x);
  x.lineWidth = 0.55;
  x.strokeStyle = dark ? "rgba(255,214,228,.28)" : "rgba(186,66,106,.3)";
  x.stroke();
  x.restore();
}

/** Размытая копия спрайта — ближний лепесток вне фокуса. */
export function softSprite(src: HTMLCanvasElement, dpr: number, blur: number, alpha: number): HTMLCanvasElement {
  const S = 34;
  const [c, x] = canvasOf(S, dpr);
  x.filter = `blur(${blur * dpr}px)`;
  x.globalAlpha = alpha;
  x.drawImage(src, 0, 0, S, S);
  return c;
}

/** Лепесток сакуры в полёте (кончик вверху). */
export function sakuraSprite(dpr: number, pal: [string, string, string], dark: boolean): HTMLCanvasElement {
  const S = 34;
  const [c, x] = canvasOf(S, dpr);
  x.translate(S / 2, S / 2);
  paintPetal(x, pal, dark);
  return c;
}

/** Цветок сакуры: пять лепестков с выемками, розовая серединка и тычинки с жёлтыми пыльниками. */
export function blossomSprite(dpr: number, dark: boolean): HTMLCanvasElement {
  const S = 34;
  const [c, x] = canvasOf(S, dpr);
  x.translate(S / 2, S / 2);
  for (let i = 0; i < 5; i++) {
    x.save();
    x.rotate((i * Math.PI * 2) / 5);
    x.translate(0, -7.4);
    x.scale(0.56, 0.6);
    paintPetal(x, SAKURA[i % 2 ? 1 : 0], dark);
    x.restore();
  }
  const cg = x.createRadialGradient(0, 0, 0, 0, 0, 4.2);
  cg.addColorStop(0, "rgba(214,70,112,.95)");
  cg.addColorStop(1, "rgba(234,120,156,0)");
  x.fillStyle = cg;
  x.beginPath();
  x.arc(0, 0, 4.2, 0, Math.PI * 2);
  x.fill();
  x.lineCap = "round";
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.3;
    const r = 3.4 + (i % 3) * 0.9;
    x.strokeStyle = "rgba(208,84,122,.75)";
    x.lineWidth = 0.45;
    x.beginPath();
    x.moveTo(0, 0);
    x.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    x.stroke();
    x.fillStyle = "#F2BE58";
    x.beginPath();
    x.arc(Math.cos(a) * r, Math.sin(a) * r, 0.75, 0, Math.PI * 2);
    x.fill();
  }
  return c;
}

/**
 * Лежащий лепесток (или цветок): повёрнут/сплющен как лежащий на поверхности, с мягкой тенью
 * вниз — тень запечена в спрайт, при отрисовке горки не нужна.
 */
export function laySprite(src: HTMLCanvasElement, dpr: number, dark: boolean, rot: number, sy: number, tint = "150,52,86"): HTMLCanvasElement {
  const S = 34;
  const [c, x] = canvasOf(S, dpr);
  x.shadowColor = dark ? "rgba(0,0,0,.55)" : `rgba(${tint},.3)`;
  x.shadowBlur = 2.4 * dpr;
  x.shadowOffsetY = 1.3 * dpr;
  x.translate(S / 2, S / 2);
  x.scale(1, sy);
  x.rotate(rot);
  x.drawImage(src, -S / 2, -S / 2, S, S);
  return c;
}

/** Контур листа (кончик вверху, черешок внизу), с лёгким изгибом и несимметричностью. */
function leafOutline(k: number, R: () => number): [number, number][] {
  const pts: [number, number][] = [];
  if (k === 0) {
    // клён: пять заострённых лопастей с зубчиками, вырезы между ними
    const cy = 3.6;
    const lobes: [number, number, number][] = [
      [0, 11.4, 0.78],
      [-0.98 - R() * 0.08, 9.8 + R(), 0.74],
      [0.98 + R() * 0.08, 9.8 + R(), 0.74],
      [-1.9, 5.6 + R() * 0.8, 0.62],
      [1.9, 5.6 + R() * 0.8, 0.62],
    ];
    const N = 200;
    for (let i = 0; i < N; i++) {
      const th = -Math.PI + (i / N) * Math.PI * 2;
      let m = 0;
      for (const [a, L, wd] of lobes) {
        const d = Math.abs(th - a);
        if (d < wd) m = Math.max(m, L * (1 - d / wd) ** 1.2);
      }
      const r = (5 + m) * (m > 2.5 ? 1 - 0.06 * Math.abs(Math.sin(th * 12)) : 1);
      pts.push([Math.sin(th) * r, cy - Math.cos(th) * r]);
    }
    return pts;
  }
  // остальные — по средней жилке: полуширина w(t), t от черешка (0) к кончику (1)
  const y0 = k === 2 ? 9.5 : 8.5;
  const y1 = -12.5;
  const bend = (R() - 0.5) * 2.4;
  const asym = (R() - 0.5) * 0.16;
  const wOf = (t: number): number => {
    if (k === 1) return 8.6 * Math.sin(Math.PI * Math.pow(t, 0.62)) ** 0.85 * (1 - 0.06 * Math.abs(Math.sin(t * Math.PI * 10)));
    if (k === 2) return 6.8 * Math.sin(Math.PI * Math.pow(t, 0.9)) ** 0.6 * (0.56 + 0.44 * Math.abs(Math.sin(t * Math.PI * 3.6 + 0.35)));
    return 7.4 * Math.sin(Math.PI * Math.pow(t, 0.8)) ** 0.85 * (1 - 0.045 * Math.abs(Math.sin(t * Math.PI * 14)));
  };
  const N = 70;
  const at = (t: number, side: number): [number, number] => {
    const y = y0 + (y1 - y0) * t;
    const mid = bend * Math.sin(Math.PI * t);
    return [mid + side * wOf(t) * (1 + side * asym), y];
  };
  for (let i = 0; i <= N; i++) pts.push(at(i / N, -1));
  for (let i = N; i >= 0; i--) pts.push(at(i / N, 1));
  return pts;
}

/**
 * Осенний лист: тёплый градиент от середины к краю, пятна «увядания», крапинки, складка по средней
 * жилке, светлые жилки, подсохший тёмный край и черешок.
 */
function paintLeaf(x: CanvasRenderingContext2D, idx: number, dark: boolean) {
  const { k, c: [light, main, deep, vein] } = FOLIAGE[idx];
  const R = mulberry(idx * 7919 + 17);
  const pts = leafOutline(k, R);
  const path = () => {
    x.beginPath();
    x.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) x.lineTo(pts[i][0], pts[i][1]);
    x.closePath();
  };
  // черешок — под листом, из основания вниз с изгибом
  const sy = k === 0 ? 3.6 : k === 2 ? 9.5 : 8.5;
  x.lineCap = "round";
  x.strokeStyle = deep;
  x.lineWidth = 1.1;
  x.beginPath();
  x.moveTo(0, sy - 2);
  x.quadraticCurveTo(0.3, sy + 3.5, 1.6, sy + 6.8);
  x.stroke();

  path();
  const g = x.createRadialGradient(-1.5, -2.5, 0.5, 0, 0, 17);
  g.addColorStop(0, light);
  g.addColorStop(0.5, main);
  g.addColorStop(1, deep);
  x.fillStyle = g;
  x.fill();
  x.save();
  path();
  x.clip();
  const box = (gr: CanvasGradient | string) => {
    x.fillStyle = gr;
    x.fillRect(-18, -18, 36, 36);
  };
  // пятна: где-то лист ещё светлее, где-то уже побурел
  for (let i = 0; i < 3; i++) {
    const px = (R() - 0.5) * 14;
    const py = (R() - 0.5) * 16;
    const rr = 3 + R() * 5;
    const bl = x.createRadialGradient(px, py, 0, px, py, rr);
    const col = i === 0 ? light : deep;
    bl.addColorStop(0, col);
    bl.addColorStop(1, col + "00");
    x.globalAlpha = i === 0 ? 0.45 : 0.32;
    box(bl);
  }
  x.globalAlpha = 1;
  // складка: одна половина в тени
  const fold = x.createLinearGradient(-1, 0, 13, 0);
  fold.addColorStop(0, "rgba(50,14,0,0)");
  fold.addColorStop(1, "rgba(50,14,0,.2)");
  box(fold);
  const hl = x.createRadialGradient(-5, -6, 0, -5, -6, 9);
  hl.addColorStop(0, "rgba(255,248,226,.34)");
  hl.addColorStop(1, "rgba(255,248,226,0)");
  box(hl);
  // крапинки
  x.fillStyle = "rgba(76,26,6,.3)";
  for (let i = 0; i < 6; i++) {
    x.beginPath();
    x.arc((R() - 0.5) * 14, (R() - 0.5) * 16, 0.35 + R() * 0.65, 0, Math.PI * 2);
    x.fill();
  }
  // жилки
  x.strokeStyle = vein;
  if (k === 0) {
    const tips: [number, number][] = [[0, -12], [-11, -5.6], [11, -5.6], [-8.3, 5.4], [8.3, 5.4]];
    x.globalAlpha = 0.7;
    x.lineWidth = 0.7;
    for (const [tx, ty] of tips) {
      x.beginPath();
      x.moveTo(0, 3.6);
      x.lineTo(tx * 0.9, 3.6 + (ty - 3.6) * 0.9);
      x.stroke();
      // боковые жилки к краям лопасти
      x.globalAlpha = 0.38;
      x.lineWidth = 0.4;
      for (const f of [0.38, 0.62]) {
        const bx = tx * f;
        const by = 3.6 + (ty - 3.6) * f;
        const nx = -(ty - 3.6);
        const ny = tx;
        const nl = Math.hypot(nx, ny) || 1;
        for (const sd of [-1, 1]) {
          x.beginPath();
          x.moveTo(bx, by);
          x.lineTo(bx + (sd * nx * 3) / nl + tx * 0.12, by + (sd * ny * 3) / nl + (ty - 3.6) * 0.12);
          x.stroke();
        }
      }
      x.globalAlpha = 0.7;
      x.lineWidth = 0.7;
    }
  } else {
    const y0 = k === 2 ? 9.5 : 8.5;
    const mid = (t: number): [number, number] => {
      const p0 = pts[Math.round(t * 70)];
      const p1 = pts[pts.length - 1 - Math.round(t * 70)];
      return [(p0[0] + p1[0]) / 2, y0 + (-12.5 - y0) * t];
    };
    x.globalAlpha = 0.72;
    x.lineWidth = 0.75;
    x.beginPath();
    for (let i = 0; i <= 20; i++) {
      const [mx, my] = mid((i / 20) * 0.94);
      if (i) x.lineTo(mx, my);
      else x.moveTo(mx, my);
    }
    x.stroke();
    x.globalAlpha = 0.4;
    x.lineWidth = 0.42;
    const cnt = k === 2 ? 5 : 6;
    for (let i = 0; i < cnt; i++) {
      const t = 0.12 + (i / cnt) * 0.74;
      const [mx, my] = mid(t);
      const wd = Math.abs(pts[Math.round((t + 0.08) * 70)][0] - mx);
      for (const sd of [-1, 1]) {
        x.beginPath();
        x.moveTo(mx, my);
        x.quadraticCurveTo(mx + sd * wd * 0.45, my - 1.4, mx + sd * wd * 0.88, my - 3.4);
        x.stroke();
      }
    }
  }
  x.globalAlpha = 1;
  // подсохший край
  path();
  x.lineWidth = 1.8;
  x.strokeStyle = "rgba(92,30,6,.26)";
  x.stroke();
  x.restore();
  path();
  x.lineWidth = 0.55;
  x.strokeStyle = dark ? "rgba(40,10,0,.55)" : "rgba(98,34,10,.42)";
  x.stroke();
}

/** Небольшой детерминированный генератор — у каждого вида листа своя форма. */
function mulberry(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Лист в полёте (кончик вверху). */
export function leafSprite(dpr: number, idx: number, dark: boolean): HTMLCanvasElement {
  const S = 36;
  const [c, x] = canvasOf(S, dpr);
  x.translate(S / 2, S / 2);
  paintLeaf(x, idx, dark);
  return c;
}

/** Жёлудь: глянцевый орешек и шершавая шляпка с хвостиком. */
export function acornSprite(dpr: number, dark: boolean): HTMLCanvasElement {
  const S = 36;
  const [c, x] = canvasOf(S, dpr);
  x.translate(S / 2, S / 2 + 1);
  x.rotate(-0.35);
  // орешек
  x.beginPath();
  x.moveTo(-5.6, -2.5);
  x.bezierCurveTo(-6.2, 4.5, -2.6, 9.6, 0, 10.4);
  x.bezierCurveTo(2.6, 9.6, 6.2, 4.5, 5.6, -2.5);
  x.closePath();
  const g = x.createLinearGradient(-6, 0, 6, 0);
  g.addColorStop(0, "#E3A24C");
  g.addColorStop(0.45, "#B9702A");
  g.addColorStop(1, "#7A3E16");
  x.fillStyle = g;
  x.fill();
  x.save();
  x.clip();
  const hl = x.createRadialGradient(-2.6, 1.2, 0, -2.6, 1.2, 4.2);
  hl.addColorStop(0, "rgba(255,240,206,.75)");
  hl.addColorStop(1, "rgba(255,240,206,0)");
  x.fillStyle = hl;
  x.fillRect(-8, -4, 16, 16);
  x.restore();
  x.strokeStyle = dark ? "rgba(30,10,0,.6)" : "rgba(92,40,12,.45)";
  x.lineWidth = 0.5;
  x.stroke();
  // шляпка
  x.beginPath();
  x.moveTo(-7, -1.6);
  x.bezierCurveTo(-7.4, -6.8, -3.6, -8.6, 0, -8.6);
  x.bezierCurveTo(3.6, -8.6, 7.4, -6.8, 7, -1.6);
  x.bezierCurveTo(4, -0.2, -4, -0.2, -7, -1.6);
  x.closePath();
  const cg = x.createLinearGradient(0, -9, 0, -1);
  cg.addColorStop(0, "#9C6A3A");
  cg.addColorStop(1, "#5E3A1C");
  x.fillStyle = cg;
  x.fill();
  x.save();
  x.clip();
  x.strokeStyle = "rgba(240,206,150,.35)";
  x.lineWidth = 0.45;
  for (let i = -8; i <= 8; i += 1.8) {
    x.beginPath();
    x.moveTo(i, -9);
    x.lineTo(i + 5, -1);
    x.moveTo(i, -9);
    x.lineTo(i - 5, -1);
    x.stroke();
  }
  x.restore();
  x.strokeStyle = "rgba(50,24,8,.55)";
  x.lineWidth = 0.5;
  x.stroke();
  x.strokeStyle = "#5E3A1C";
  x.lineWidth = 1.2;
  x.lineCap = "round";
  x.beginPath();
  x.moveTo(0, -8.4);
  x.quadraticCurveTo(0.4, -11, 2, -12);
  x.stroke();
  return c;
}

// --- лето: луг -------------------------------------------------------------------------------------

/** Летние цветы: 0 ромашка, 1 лютик, 2 мак, 3 клевер, 4 колокольчик, 5 одуванчик-пушок. */
export const FLOWER_N = 6;

/** Цветок (вид чуть сверху): головка по центру спрайта, стебель рисуется отдельно. */
export function flowerSprite(dpr: number, kind: number, dark: boolean): HTMLCanvasElement {
  const S = 28;
  const [c, x] = canvasOf(S, dpr);
  x.translate(S / 2, S / 2);
  const R = mulberry(kind * 131 + 7);
  const line = dark ? "rgba(0,0,0,.3)" : "rgba(110,100,80,.4)";
  if (kind === 0) {
    // ромашка: белые лепестки по кругу (наклонена к зрителю) и жёлтая выпуклая серединка
    const n = 15;
    for (const back of [true, false])
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + (R() - 0.5) * 0.16;
        if (Math.sin(a) < 0 !== back) continue;
        x.save();
        x.scale(1, 0.6);
        x.rotate(a);
        x.translate(6.6, 0);
        x.beginPath();
        x.ellipse(0, 0, 4.7, 1.6, 0, 0, Math.PI * 2);
        const g = x.createLinearGradient(-4.7, 0, 4.7, 0);
        g.addColorStop(0, back ? "#E4E0D4" : "#F3F1E8");
        g.addColorStop(1, "#FFFFFF");
        x.fillStyle = g;
        x.fill();
        x.lineWidth = 0.45;
        x.strokeStyle = line;
        x.stroke();
        x.restore();
      }
    const cg = x.createRadialGradient(-0.9, -1.4, 0.3, 0, -0.5, 3.5);
    cg.addColorStop(0, "#FFF4A8");
    cg.addColorStop(0.5, "#FFCB28");
    cg.addColorStop(1, "#DD8A0A");
    x.beginPath();
    x.ellipse(0, -0.5, 3.3, 2.5, 0, 0, Math.PI * 2);
    x.fillStyle = cg;
    x.fill();
    x.fillStyle = "rgba(160,84,0,.35)";
    for (let i = 0; i < 14; i++) {
      const a = R() * Math.PI * 2;
      const r = Math.sqrt(R()) * 2.6;
      x.beginPath();
      x.arc(Math.cos(a) * r, -0.5 + Math.sin(a) * r * 0.72, 0.32, 0, Math.PI * 2);
      x.fill();
    }
  } else if (kind === 1) {
    // лютик: пять глянцевых жёлтых лепестков чашечкой
    for (const back of [true, false])
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
        if (Math.sin(a) < 0 !== back) continue;
        x.save();
        x.scale(1, 0.7);
        x.rotate(a);
        x.translate(3.5, 0);
        const g = x.createRadialGradient(-1, -0.6, 0.2, 0, 0, 3.7);
        g.addColorStop(0, "#FFF6A0");
        g.addColorStop(0.55, "#FFD21E");
        g.addColorStop(1, "#D9970A");
        x.beginPath();
        x.arc(0, 0, 3.6, 0, Math.PI * 2);
        x.fillStyle = g;
        x.fill();
        x.lineWidth = 0.4;
        x.strokeStyle = "rgba(150,96,0,.45)";
        x.stroke();
        x.fillStyle = "rgba(255,255,255,.55)";
        x.beginPath();
        x.ellipse(-0.8, -0.9, 1.2, 0.6, -0.4, 0, Math.PI * 2);
        x.fill();
        x.restore();
      }
    x.beginPath();
    x.arc(0, -0.3, 1.7, 0, Math.PI * 2);
    x.fillStyle = "#C9A01A";
    x.fill();
    x.fillStyle = "#8A6A0E";
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      x.beginPath();
      x.arc(Math.cos(a) * 1.1, -0.3 + Math.sin(a) * 0.8, 0.3, 0, Math.PI * 2);
      x.fill();
    }
  } else if (kind === 2) {
    // мак: четыре широких алых лепестка, тёмная серединка с коробочкой
    const angs = [-Math.PI / 2 + 0.25, -0.15, Math.PI + 0.15, Math.PI / 2 - 0.1];
    for (const back of [true, false])
      for (const a of angs) {
        if (Math.sin(a) < 0 !== back) continue;
        x.save();
        x.scale(1, 0.72);
        x.rotate(a);
        x.translate(4, 0);
        const g = x.createRadialGradient(-3.4, 0, 0.5, -1, 0, 6.2);
        g.addColorStop(0, back ? "#E8442E" : "#FF7A52");
        g.addColorStop(0.55, back ? "#C81D18" : "#EC2B1E");
        g.addColorStop(1, "#9E0E10");
        x.beginPath();
        x.ellipse(0, 0, 5.4, 4.8, 0, 0, Math.PI * 2);
        x.fillStyle = g;
        x.fill();
        x.strokeStyle = "rgba(110,0,0,.22)";
        x.lineWidth = 0.35;
        for (let j = -2; j <= 2; j++) {
          x.beginPath();
          x.moveTo(-4.4, 0);
          x.quadraticCurveTo(0, j * 1.2, 4.6, j * 1.9);
          x.stroke();
        }
        x.strokeStyle = "rgba(120,0,0,.4)";
        x.lineWidth = 0.4;
        x.beginPath();
        x.ellipse(0, 0, 5.4, 4.8, 0, 0, Math.PI * 2);
        x.stroke();
        x.restore();
      }
    x.beginPath();
    x.ellipse(0, -0.3, 2.7, 1.9, 0, 0, Math.PI * 2);
    x.fillStyle = "#1C1310";
    x.fill();
    x.fillStyle = "#2A2018";
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      x.beginPath();
      x.arc(Math.cos(a) * 2.6, -0.3 + Math.sin(a) * 1.9, 0.45, 0, Math.PI * 2);
      x.fill();
    }
    const og = x.createRadialGradient(-0.4, -0.8, 0.1, 0, -0.4, 1.5);
    og.addColorStop(0, "#9DB07A");
    og.addColorStop(1, "#4E6034");
    x.beginPath();
    x.ellipse(0, -0.4, 1.4, 1, 0, 0, Math.PI * 2);
    x.fillStyle = og;
    x.fill();
  } else if (kind === 3) {
    // клевер: розово-лиловый шарик из мелких трубчатых цветков
    x.fillStyle = "#5C9A3C";
    for (const sd of [-1, 1]) {
      x.beginPath();
      x.ellipse(sd * 2.6, 4.8, 2.4, 1, sd * 0.5, 0, Math.PI * 2);
      x.fill();
    }
    const g = x.createRadialGradient(-1.6, -2, 0.4, 0, 0, 5.6);
    g.addColorStop(0, "#F8CDE6");
    g.addColorStop(0.55, "#D97EB6");
    g.addColorStop(1, "#9A3D7C");
    x.beginPath();
    x.arc(0, 0, 5.2, 0, Math.PI * 2);
    x.fillStyle = g;
    x.fill();
    const cols = ["#FCE6F2", "#EDA6D0", "#C95FA0", "#F5C2DF"];
    for (let i = 0; i < 40; i++) {
      const a = R() * Math.PI * 2;
      const r = Math.sqrt(R()) * 4.7;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r * 0.92 - 0.3;
      x.save();
      x.translate(px, py);
      x.rotate(Math.atan2(py, px) + Math.PI / 2);
      x.beginPath();
      x.ellipse(0, 0, 0.62, 1.5, 0, 0, Math.PI * 2);
      x.fillStyle = cols[i % 4];
      x.globalAlpha = 0.92;
      x.fill();
      x.restore();
    }
    x.globalAlpha = 1;
  } else if (kind === 4) {
    // колокольчик: сиреневый колокол раструбом вниз, пять зубчиков по краю
    x.beginPath();
    x.moveTo(-1.2, -6);
    x.bezierCurveTo(-4.2, -4.6, -4.6, -0.6, -4.6, 3.4);
    x.lineTo(-6, 5.6);
    x.lineTo(-3.4, 4.7);
    x.lineTo(-2.1, 6.5);
    x.lineTo(0, 5.1);
    x.lineTo(2.1, 6.5);
    x.lineTo(3.4, 4.7);
    x.lineTo(6, 5.6);
    x.lineTo(4.6, 3.4);
    x.bezierCurveTo(4.6, -0.6, 4.2, -4.6, 1.2, -6);
    x.closePath();
    const g = x.createLinearGradient(-5, 0, 5, 0);
    g.addColorStop(0, "#DCC6F6");
    g.addColorStop(0.45, "#AE86E0");
    g.addColorStop(1, "#7A50B6");
    x.fillStyle = g;
    x.fill();
    x.save();
    x.clip();
    x.strokeStyle = "rgba(84,44,140,.3)";
    x.lineWidth = 0.4;
    for (const k of [-2.4, 0, 2.4]) {
      x.beginPath();
      x.moveTo(k * 0.3, -6);
      x.quadraticCurveTo(k, 0, k * 1.2, 6);
      x.stroke();
    }
    const hl = x.createRadialGradient(-2.2, -2, 0, -2.2, -2, 4);
    hl.addColorStop(0, "rgba(255,255,255,.45)");
    hl.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = hl;
    x.fillRect(-7, -7, 14, 14);
    x.restore();
    x.strokeStyle = "rgba(70,36,120,.45)";
    x.lineWidth = 0.45;
    x.stroke();
    x.beginPath();
    x.ellipse(0, 5.3, 3.6, 0.9, 0, 0, Math.PI * 2);
    x.fillStyle = "rgba(70,30,120,.55)";
    x.fill();
    x.fillStyle = "#5C9A3C";
    x.beginPath();
    x.moveTo(-2, -5.6);
    x.lineTo(0, -8);
    x.lineTo(2, -5.6);
    x.quadraticCurveTo(0, -4.6, -2, -5.6);
    x.fill();
  } else {
    // одуванчик-пушок: прозрачный шар из летучек
    const fg = x.createRadialGradient(0, 0, 0.5, 0, 0, 8);
    fg.addColorStop(0, dark ? "rgba(255,255,255,.2)" : "rgba(255,255,255,.75)");
    fg.addColorStop(1, dark ? "rgba(255,255,255,.04)" : "rgba(255,255,255,.2)");
    x.beginPath();
    x.arc(0, 0, 8, 0, Math.PI * 2);
    x.fillStyle = fg;
    x.fill();
    const col = dark ? "rgba(255,255,255,.78)" : "rgba(124,120,106,.6)";
    x.strokeStyle = col;
    x.fillStyle = col;
    x.lineWidth = 0.3;
    for (let i = 0; i < 64; i++) {
      const a = R() * Math.PI * 2;
      const r = 6.8 + R() * 1.1;
      x.beginPath();
      x.moveTo(Math.cos(a) * 1.2, Math.sin(a) * 1.2);
      x.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      x.stroke();
      x.beginPath();
      x.arc(Math.cos(a) * r, Math.sin(a) * r, 0.5, 0, Math.PI * 2);
      x.fill();
    }
    x.beginPath();
    x.arc(0, 0, 1.4, 0, Math.PI * 2);
    x.fillStyle = "#A08F5E";
    x.fill();
  }
  return c;
}

/** Летучка одуванчика: семечко внизу, тонкий носик и зонтик из пушинок. */
export function seedSprite(dpr: number, dark: boolean): HTMLCanvasElement {
  const S = 28;
  const [c, x] = canvasOf(S, dpr);
  x.translate(S / 2, S / 2 + 2);
  const R = mulberry(4049);
  const col = dark ? "rgba(255,255,255,.88)" : "rgba(118,112,98,.78)";
  const gl = x.createRadialGradient(0, -4, 0, 0, -4, 9);
  gl.addColorStop(0, dark ? "rgba(255,255,255,.22)" : "rgba(255,255,255,.7)");
  gl.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = gl;
  x.fillRect(-12, -14, 24, 20);
  x.strokeStyle = col;
  x.lineCap = "round";
  x.lineWidth = 0.38;
  x.beginPath();
  x.moveTo(0, 5);
  x.lineTo(0, -1.4);
  x.stroke();
  const n = 22;
  for (let i = 0; i < n; i++) {
    const a = Math.PI + ((i + 0.5) / n) * Math.PI;
    const L = 7.6 + R() * 1.6;
    const ex = Math.cos(a) * L;
    const ey = -1.4 + Math.sin(a) * L * 0.9;
    x.beginPath();
    x.moveTo(0, -1.4);
    x.quadraticCurveTo(ex * 0.5, -1.4 + Math.sin(a) * L * 0.55 - 0.8, ex, ey);
    x.stroke();
    for (const k of [-0.5, 0, 0.5]) {
      x.beginPath();
      x.moveTo(ex, ey);
      x.lineTo(ex + Math.cos(a + k) * 1.3, ey + Math.sin(a + k) * 1.3);
      x.stroke();
    }
  }
  x.beginPath();
  x.ellipse(0, 6.8, 0.85, 2.1, 0, 0, Math.PI * 2);
  x.fillStyle = dark ? "#C8A870" : "#8A6A3A";
  x.fill();
  return c;
}

/** Правое крыло бабочки (тело — у левого края): 0 оранжевая, 1 лимонница, 2 белянка, 3 крапивница. */
export function wingSprite(dpr: number, kind: number): HTMLCanvasElement {
  const S = 28;
  const [c, x] = canvasOf(S, dpr);
  x.translate(0.5, S / 2);
  const fore = () => {
    x.beginPath();
    x.moveTo(1, -1.2);
    x.bezierCurveTo(4, -9, 10, -12.8, 13.8, -10.8);
    x.bezierCurveTo(15.4, -8.2, 14, -3.6, 11.6, -1.4);
    x.bezierCurveTo(8, 0.2, 4, 0.4, 1, 0);
    x.closePath();
  };
  const hind = () => {
    x.beginPath();
    x.moveTo(1, 0.6);
    x.bezierCurveTo(5, 0.4, 10.6, 1.6, 11.2, 5);
    x.bezierCurveTo(11.8, 8.8, 8, 11.6, 4.8, 10.8);
    x.bezierCurveTo(2.4, 9.8, 1.2, 5, 1, 0.6);
    x.closePath();
  };
  const pal: [string, string, string][] = [
    ["#FFB54A", "#EE7A1C", "#2A1E16"],
    ["#FFF3A0", "#F4CF38", "#B8962A"],
    ["#FFFDF6", "#EFE5D2", "#5A5048"],
    ["#F5873E", "#C8421E", "#2A1A14"],
  ];
  const [a0, a1, edge] = pal[kind];
  for (const part of [hind, fore]) {
    part();
    const g = x.createLinearGradient(1, 0, 13, part === fore ? -9 : 8);
    g.addColorStop(0, a1);
    g.addColorStop(0.45, a0);
    g.addColorStop(1, a1);
    x.fillStyle = g;
    x.fill();
    x.save();
    x.clip();
    // тёмная кайма и жилки
    x.strokeStyle = edge;
    const lw = kind === 0 || kind === 3 ? 2.4 : kind === 2 ? 0 : 0.9;
    if (lw > 0) {
      x.lineWidth = lw;
      part();
      x.stroke();
    }
    x.lineWidth = 0.35;
    x.strokeStyle = kind === 2 ? "rgba(90,80,70,.25)" : "rgba(40,20,10,.35)";
    for (let i = 0; i < 5; i++) {
      const a = part === fore ? -1.25 + i * 0.22 : 0.15 + i * 0.26;
      x.beginPath();
      x.moveTo(1, 0);
      x.lineTo(1 + Math.cos(a) * 15, Math.sin(a) * 15);
      x.stroke();
    }
    if (kind === 0 || kind === 3) {
      // белые (у крапивницы — жёлтые) точки по кайме
      x.fillStyle = kind === 0 ? "rgba(255,255,255,.9)" : "#FFD86A";
      const pts = part === fore ? [[12.6, -9.6], [13.6, -6.6], [12.6, -3.2]] : [[10.2, 6], [8.4, 9.4]];
      for (const [px, py] of pts) {
        x.beginPath();
        x.arc(px, py, 0.6, 0, Math.PI * 2);
        x.fill();
      }
    }
    if (kind === 3 && part === fore) {
      x.fillStyle = "#24140E";
      for (const [px, py, r] of [[5, -6.4, 1.3], [8.2, -8.6, 1.2], [6.4, -2.6, 1]] as const) {
        x.beginPath();
        x.arc(px, py, r, 0, Math.PI * 2);
        x.fill();
      }
    }
    if (kind === 2 && part === fore) {
      // белянка: тёмный кончик крыла и пятнышко
      x.fillStyle = "#4A423C";
      x.beginPath();
      x.arc(14.2, -10.6, 3.4, 0, Math.PI * 2);
      x.fill();
      x.beginPath();
      x.arc(8.6, -4.8, 0.9, 0, Math.PI * 2);
      x.fill();
    }
    if (kind === 1) {
      x.fillStyle = "#F08A1E";
      x.beginPath();
      x.arc(part === fore ? 7.4 : 6.4, part === fore ? -5.4 : 5.2, 0.7, 0, Math.PI * 2);
      x.fill();
    }
    const hl = x.createRadialGradient(4, part === fore ? -4 : 3, 0, 4, part === fore ? -4 : 3, 7);
    hl.addColorStop(0, "rgba(255,255,255,.28)");
    hl.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = hl;
    x.fillRect(0, -14, 16, 28);
    x.restore();
    part();
    x.strokeStyle = kind === 2 ? "rgba(90,80,70,.5)" : "rgba(30,16,8,.5)";
    x.lineWidth = 0.45;
    x.stroke();
  }
  return c;
}

/** Светлячок: тёплое жёлто-зелёное свечение. */
export function glowSprite(dpr: number): HTMLCanvasElement {
  const S = 32;
  const m = S / 2;
  const [c, x] = canvasOf(S, dpr);
  const g = x.createRadialGradient(m, m, 0, m, m, m);
  g.addColorStop(0, "rgba(255,255,220,1)");
  g.addColorStop(0.14, "rgba(236,255,140,.9)");
  g.addColorStop(0.4, "rgba(196,240,90,.28)");
  g.addColorStop(1, "rgba(170,230,70,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, S, S);
  return c;
}

/** Тёплая искра: яркое ядро и мягкое свечение (на светлом фоне — глубже по тону). */
function moteSprite(dark: boolean, dpr: number): HTMLCanvasElement {
  const S = 24;
  const m = S / 2;
  const [c, x] = canvasOf(S, dpr);
  const g = x.createRadialGradient(m, m, 0, m, m, m);
  if (dark) {
    g.addColorStop(0, "rgba(255,244,210,1)");
    g.addColorStop(0.16, "rgba(255,216,128,.95)");
    g.addColorStop(0.42, "rgba(255,186,72,.26)");
    g.addColorStop(1, "rgba(255,170,60,0)");
  } else {
    g.addColorStop(0, "rgba(196,128,24,1)");
    g.addColorStop(0.18, "rgba(210,148,40,.8)");
    g.addColorStop(0.48, "rgba(224,168,62,.18)");
    g.addColorStop(1, "rgba(224,168,62,0)");
  }
  x.fillStyle = g;
  x.fillRect(0, 0, S, S);
  return c;
}

function buildSprites(dark: boolean, dpr: number): Sprites {
  return {
    snow: [snowSprite(dark, dpr, 0), snowSprite(dark, dpr, 1), snowSprite(dark, dpr, 2)],
    crystal: [1, 2, 3].map((k) => crystalSprite(dark, dpr * 1.25, k * 977)),
    petal: [...SAKURA.map((t) => sakuraSprite(dpr * 1.5, t, dark)), blossomSprite(dpr * 1.5, dark)],
    leaf: FOLIAGE.map((_, i) => leafSprite(dpr * 1.5, i, dark)),
    mote: moteSprite(dark, dpr),
  };
}

function countOf(kind: Season, w: number, h: number): number {
  const [per, min, max] = DENSITY[kind];
  return Math.round(Math.min(max, Math.max(min, (w * h) / per)));
}

function spawn(kind: Season, p: P, w: number, h: number, initial: boolean) {
  const z = Math.random();
  p.z = z;
  p.ph = Math.random() * Math.PI * 2;
  p.rot = Math.random() * Math.PI * 2;
  p.vr = 0;
  p.v = 0;
  if (kind === "winter") {
    // глубина: дальние — мелкие и медленные, ближние — крупнее; самые ближние — размытое «боке»;
    // часть средних — кристаллы, они кружатся и парят медленнее
    const bokeh = z > 0.94;
    const crystal = !bokeh && z > 0.5 && Math.random() < 0.3;
    p.v = bokeh ? 2 : crystal ? 3 : z > 0.55 ? 1 : 0;
    p.s = bokeh ? 7 + Math.random() * 6 : crystal ? 2.2 + z * 1.5 : 1.1 + Math.pow(z, 1.5) * 3.4;
    p.vy = bokeh ? 36 + Math.random() * 18 : crystal ? 12 + z * 26 : 14 + z * 46;
    p.vph = 0.35 + Math.random() * 0.9;
    p.amp = 5 + z * 15;
    p.vr = crystal ? (Math.random() - 0.5) * 1.6 : 0;
    p.a = bokeh ? 0.3 : 0.5 + z * 0.5;
  } else if (kind === "spring") {
    // изредка — целый цветок
    p.v = Math.random() < 0.07 ? SAKURA.length : Math.floor(Math.random() * SAKURA.length);
    p.s = 0.55 + z * 0.65;
    p.vy = 16 + z * 26;
    p.vph = 1.1 + Math.random() * 1.5;
    p.amp = 16 + z * 22;
    p.vr = (Math.random() - 0.5) * 1.8;
    p.a = 0.55 + z * 0.45;
  } else if (kind === "summer") {
    p.s = 1.3 + z * 2.6;
    p.vy = -(5 + z * 13);
    p.vph = 0.25 + Math.random() * 0.55;
    p.amp = 10 + z * 18;
    p.vr = 1 + Math.random() * 2.2;
    p.a = 0.45 + z * 0.55;
  } else {
    p.v = Math.floor(Math.random() * LEAF_N);
    p.s = 0.7 + z * 0.65;
    p.vy = 20 + z * 30;
    p.vph = 0.6 + Math.random() * 0.7;
    p.amp = 24 + z * 30;
    p.vr = 0.5 + Math.random() * 1.1;
    p.a = 0.7 + z * 0.3;
  }
  p.x = -w * 0.1 + Math.random() * w * 1.2;
  if (initial) p.y = Math.random() * h;
  else p.y = kind === "summer" ? h + 30 : -40;
}

export default function SeasonFx() {
  const { season: pref } = usePrefs();
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    const still = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (pref === "off" || still) {
      ctx.clearRect(0, 0, cv.width, cv.height);
      return;
    }
    const isDark = () => document.documentElement.getAttribute("data-theme") === "dark";
    const resolve = (): Season => (pref === "auto" ? seasonOf() : (pref as Season));

    let w = 0;
    let h = 0;
    let dpr = 1;
    let dark = isDark();
    let sprites = buildSprites(dark, 1);
    const systems: Sys[] = [];
    const A = [0, 0];
    let raf = 0;
    let last = performance.now();
    let lastCheck = 0;

    const fill = (s: Sys, initial: boolean) => {
      const n = countOf(s.kind, w, h);
      while (s.ps.length < n) {
        const p = {} as P;
        spawn(s.kind, p, w, h, initial);
        s.ps.push(p);
      }
      if (s.ps.length > n) s.ps.length = n;
    };

    const resize = () => {
      const r = cv.getBoundingClientRect();
      const nd = Math.min(2, window.devicePixelRatio || 1);
      if (r.width === w && r.height === h && nd === dpr) return;
      const dprChanged = nd !== dpr;
      w = r.width;
      h = r.height;
      dpr = nd;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      if (dprChanged) sprites = buildSprites(dark, dpr);
      for (const s of systems) fill(s, true);
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(cv);

    const draw = (s: Sys, dt: number, wind: number, t: number) => {
      const wk = WIND_K[s.kind];
      ctx.globalAlpha = 1;
      const winter = s.kind === "winter";
      for (const p of s.ps) {
        p.ph += p.vph * dt;
        if (winter) {
          // снег: ветер + завихрения (ближние сносит сильнее), лёгкое «порхание» по вертикали
          airAt(p.x, p.y, t, A);
          p.y += (p.vy * (1 + 0.15 * Math.sin(p.ph * 1.7)) + A[1] * (0.3 + 0.5 * p.z)) * dt;
          p.x += (wind * (0.3 + 0.7 * p.z) + A[0] * (0.35 + 0.65 * p.z)) * dt;
        } else {
          p.y += p.vy * dt;
          p.x += wind * wk * (0.3 + 0.7 * p.z) * dt;
        }
        const out = s.kind === "summer" ? p.y < -30 : p.y > h + 40;
        if (out) {
          spawn(s.kind, p, w, h, false);
          continue;
        }
        if (p.x > w * 1.15) p.x -= w * 1.3;
        else if (p.x < -w * 0.15) p.x += w * 1.3;

        const sx = p.x + Math.sin(p.ph) * p.amp;
        const a = s.k * p.a;
        if (a <= 0.01) continue;

        if (winter && p.v === 3) {
          // кристалл: вращается и переворачивается (ширина ~ cos) — как настоящая снежинка в воздухе
          p.rot += p.vr * dt;
          const img = sprites.crystal[((p.s * 100) | 0) % 3];
          const d = p.s * 4.4;
          const fl = 0.45 + 0.55 * Math.abs(Math.cos(p.ph * 0.8));
          const c = Math.cos(p.rot);
          const sn = Math.sin(p.rot);
          ctx.globalAlpha = a;
          ctx.setTransform(c * fl * dpr, sn * fl * dpr, -sn * dpr, c * dpr, sx * dpr, p.y * dpr);
          ctx.drawImage(img, -d / 2, -d / 2, d, d);
        } else if (winter) {
          const img = sprites.snow[p.v];
          const d = p.v === 2 ? p.s * 2 : p.s * 4;
          ctx.globalAlpha = a;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.drawImage(img, sx - d / 2, p.y - d / 2, d, d);
        } else if (s.kind === "summer") {
          p.rot += p.vr * dt;
          const tw = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(p.rot));
          const d = p.s * 6;
          ctx.globalAlpha = a * tw;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.drawImage(sprites.mote, sx - d / 2, p.y - d / 2 + Math.sin(t * 0.0007 + p.ph) * 4, d, d);
        } else {
          // лепесток / лист: поворот + переворот (scaleX = cos) — объёмное кружение
          const leaf = s.kind === "autumn";
          const img = leaf ? sprites.leaf[p.v] : sprites.petal[p.v];
          const base = leaf ? 36 : 34;
          let ang: number;
          let flip: number;
          if (leaf) {
            p.rot += p.vr * dt;
            ang = 0.75 * Math.cos(p.ph) + 0.35 * Math.sin(p.rot * 0.5);
            flip = Math.cos(p.rot);
          } else {
            ang = p.rot + p.vr * t * 0.001;
            flip = Math.cos(p.ph * 1.35);
          }
          const sc = p.s;
          // переворот без «ребра»: ширина не меньше 35% — частица всегда читается
          const fx = Math.sign(flip || 1) * (0.35 + 0.65 * Math.abs(flip)) * sc;
          const c = Math.cos(ang);
          const sn = Math.sin(ang);
          ctx.globalAlpha = a * (0.82 + 0.18 * Math.abs(flip));
          ctx.setTransform(c * fx * dpr, sn * fx * dpr, -sn * sc * dpr, c * sc * dpr, sx * dpr, p.y * dpr);
          ctx.drawImage(img, -base / 2, -base / 2, base, base);
        }
      }
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (now - lastCheck > 1000) {
        lastCheck = now;
        const d = isDark();
        if (d !== dark) {
          dark = d;
          sprites = buildSprites(dark, dpr);
        }
        const kind = resolve();
        const cur = systems[systems.length - 1];
        if (!cur || cur.kind !== kind) {
          if (cur) cur.to = 0;
          const s: Sys = { kind, ps: [], k: 0, to: 1 };
          fill(s, true);
          systems.push(s);
        }
      }
      // ветер: медленные волны и редкие порывы, px/с
      const t = now;
      const wind = windAt(t);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.imageSmoothingQuality = "high";
      for (let i = systems.length - 1; i >= 0; i--) {
        const s = systems[i];
        const step = dt / 1.6;
        s.k = s.to > s.k ? Math.min(s.to, s.k + step) : Math.max(s.to, s.k - step);
        if (s.to === 0 && s.k <= 0) {
          systems.splice(i, 1);
          continue;
        }
        draw(s, dt, wind, t);
      }
    };

    const start = () => {
      cancelAnimationFrame(raf);
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const onVis = () => (document.hidden ? cancelAnimationFrame(raf) : start());
    document.addEventListener("visibilitychange", onVis);
    if (!document.hidden) start();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
    };
  }, [pref]);

  return <canvas ref={ref} className="app-season" aria-hidden />;
}

export const SEASON_LABEL: Record<Exclude<SeasonPref, "auto" | "off">, string> = {
  winter: "Зима",
  spring: "Весна",
  summer: "Лето",
  autumn: "Осень",
};
