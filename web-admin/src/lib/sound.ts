/**
 * Звуки сканера. Синтезируются Web Audio — без файлов и сети.
 *
 * Тембры собраны из нескольких голосов: маримба, калимба, колокол (FM), стекло, электропиано,
 * «фетровое» пианино, щипок струны, мягкие «попы». Атака 2–6 мс — без щелчка, верхние
 * обертоны гаснут быстрее основного тона, как у живого инструмента. Общая шина: мягкий срез
 * верхов, компрессор и лёгкая реверберация — звук «воздушный», а не писк.
 * Один AudioContext на всё приложение: без задержки на создание при каждом скане.
 *
 * У каждого события скана — свой характер, чтобы статус было понятно на слух:
 * «принят» — светлые, мажорные, вверх; «повтор» — короткие, на одной ноте;
 * «уже выдан» — спокойные, две-три ноты вниз; «не найден» — низкие, минор и диссонанс.
 * Выбор, громкость и вкл/выкл — в «Настройках»; хранятся в этом браузере.
 */
import { useSyncExternalStore } from "react";

let ctx: AudioContext | null = null;
let bus: GainNode | null = null;

/** Ограничитель: до 0.7 — без изменений, выше — плавно прижимает к 1 (без треска, когда звуки наложились). */
function softClip() {
  const N = 2048;
  const c = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const x = (i / (N - 1)) * 2 - 1;
    const ax = Math.abs(x);
    c[i] = Math.sign(x) * (ax <= 0.7 ? ax : 0.7 + 0.3 * Math.tanh((ax - 0.7) / 0.3));
  }
  return c;
}

/** Импульс для реверберации: затухающий шум — «комната» без файлов. */
function impulse(c: BaseAudioContext, sec: number, decay: number) {
  const len = Math.floor(c.sampleRate * sec);
  const buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

function audio(): { ctx: AudioContext; out: GainNode } | null {
  try {
    if (!ctx) {
      ctx = new AudioContext();
      bus = ctx.createGain();
      // Мягкий срез верхов → немного «зала» → мягкий ограничитель. Компрессор не берём: он «раскачивается»
      // первые ~200 мс, и короткий одиночный звук выходит вдвое тише длинного.
      const tone = ctx.createBiquadFilter();
      tone.type = "lowpass";
      tone.frequency.value = 9000;
      tone.Q.value = 0.5;
      const comp = ctx.createWaveShaper();
      comp.curve = softClip();
      const verb = ctx.createConvolver();
      verb.buffer = impulse(ctx, 1.2, 3.5);
      const warm = ctx.createBiquadFilter();
      warm.type = "lowpass";
      warm.frequency.value = 5000;
      const wet = ctx.createGain();
      wet.gain.value = 0.18;
      bus.connect(tone);
      tone.connect(comp);
      tone.connect(verb).connect(warm).connect(wet).connect(comp);
      comp.connect(ctx.destination);
    }
    if (ctx.state === "suspended") void ctx.resume();
    return { ctx, out: bus! };
  } catch {
    return null;
  }
}

export interface Note {
  freq: number;
  /** Скольжение высоты к этой частоте. */
  to?: number;
  /** За сколько секунд доскользить (по умолчанию — 70% длины). */
  glide?: number;
  /** Сдвиг начала, сек. */
  at: number;
  /** Длина затухания, сек. */
  len: number;
  vol: number;
  type?: OscillatorType;
  /** Атака, сек. */
  atk?: number;
  /** Обертоны: [множитель частоты, громкость относительно ноты]. Гаснут быстрее основного тона. */
  h?: [number, number][];
  /** FM-окраска (колокол, электропиано): глубина и отношение частоты модулятора. Яркость уходит к концу ноты. */
  fm?: number;
  fmr?: number;
  /** Фильтр низких частот: срез в начале и (если задан) к середине ноты — «щипок». */
  lp?: number;
  lpTo?: number;
}

function voice(c: BaseAudioContext, out: AudioNode, n: Note, t0: number) {
  const t = t0 + n.at;
  const end = t + n.len;
  const atk = n.atk ?? 0.005;
  let dest: AudioNode = out;
  if (n.lp) {
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.Q.value = 0.7;
    f.frequency.setValueAtTime(n.lp, t);
    if (n.lpTo) f.frequency.exponentialRampToValueAtTime(n.lpTo, t + n.len * 0.6);
    f.connect(out);
    dest = f;
  }
  const osc = (mult: number, type: OscillatorType) => {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(n.freq * mult, t);
    if (n.to) o.frequency.exponentialRampToValueAtTime(n.to * mult, t + (n.glide ?? n.len * 0.7));
    o.start(t);
    o.stop(end + 0.05);
    return o;
  };
  const env = (vol: number, until: number) => {
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, Math.max(t + atk + 0.02, until));
    g.connect(dest);
    return g;
  };
  const main = osc(1, n.type ?? "sine");
  main.connect(env(n.vol, end));
  if (n.fm) {
    const m = osc(n.fmr ?? 1, "sine");
    const depth = c.createGain();
    depth.gain.setValueAtTime(n.freq * n.fm, t);
    depth.gain.exponentialRampToValueAtTime(n.freq * n.fm * 0.03 + 0.01, t + n.len * 0.5);
    m.connect(depth).connect(main.frequency);
  }
  for (const [mult, rel] of n.h ?? []) osc(mult, "sine").connect(env(n.vol * rel, t + n.len * (mult > 2.5 ? 0.3 : 0.6)));
}

function play(notes: Note[], volume: number) {
  if (!notes.length || volume <= 0) return;
  const a = audio();
  if (!a) return;
  a.out.gain.value = 0.9 * Math.min(1, volume / 100);
  const t0 = a.ctx.currentTime + 0.01;
  for (const n of notes) voice(a.ctx, a.out, n, t0);
}

// --- Инструменты ---------------------------------------------------------------------------------

/** MIDI-нота → Гц (60 = до первой октавы, 69 = ля 440). */
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
type Opt = Partial<Note>;
const inst =
  (base: Opt) =>
  (m: number, at = 0, o: Opt = {}): Note => ({ len: 0.4, vol: 0.28, ...base, ...o, freq: hz(m), at });

/** Маримба: тёплый «тук» с деревянным призвуком. */
const mar = inst({ len: 0.34, vol: 0.32, atk: 0.002, h: [[3.93, 0.28], [9.2, 0.05]] });
/** Калимба: мягкий металлический язычок. */
const kal = inst({ len: 0.55, vol: 0.28, atk: 0.002, h: [[2, 0.1], [5.95, 0.09]] });
/** Колокол (FM): яркий удар, уходит в чистый тон. */
const bell = inst({ len: 0.95, vol: 0.2, atk: 0.003, fm: 1.6, fmr: 3.5, h: [[2.76, 0.12]] });
/** Стекло/челеста: высокий прозрачный звон. */
const glass = inst({ len: 0.8, vol: 0.18, atk: 0.003, h: [[2, 0.08], [4, 0.2]] });
/** Электропиано: круглое, тёплое. */
const ep = inst({ len: 0.55, vol: 0.26, atk: 0.004, fm: 0.9, fmr: 1, h: [[2, 0.06]] });
/** «Фетровое» пианино: приглушённое, мягкое. */
const felt = inst({ len: 0.6, vol: 0.3, atk: 0.006, type: "triangle", lp: 1800, h: [[2, 0.2]] });
/** Щипок струны: яркое начало, быстро темнеет. */
const pluck = inst({ len: 0.4, vol: 0.3, atk: 0.002, type: "triangle", lp: 5000, lpTo: 700, h: [[2, 0.15]] });
/** Короткий приглушённый стук. */
const tap = inst({ len: 0.1, vol: 0.32, atk: 0.001, type: "triangle", lp: 2200 });
/** Чистый мягкий тон. */
const soft = inst({ len: 0.18, vol: 0.26, atk: 0.004 });
/** Низкий мягкий бас. */
const bass = inst({ len: 0.26, vol: 0.34, atk: 0.004, type: "triangle", lp: 700 });
/** «Поп»: короткий тон, скользящий вверх (ratio > 1) или вниз (< 1). */
const pop = (m: number, at = 0, ratio = 1.5, o: Opt = {}): Note => ({ len: 0.11, vol: 0.32, atk: 0.002, glide: 0.035, ...o, freq: hz(m), to: hz(m) * ratio, at });
/** Одна и та же нота несколько раз. */
const times = (count: number, step: number, f: (at: number) => Note) => Array.from({ length: count }, (_, i) => f(i * step));

export interface SoundDef {
  id: string;
  label: string;
  hint: string;
  notes: Note[];
}
/** k — подгонка громкости, чтобы звуки одного набора звучали ровно (короткие и низкие слышны хуже). */
const S = (id: string, label: string, hint: string, notes: Note[], k = 1): SoundDef => ({ id, label, hint, notes: k === 1 ? notes : notes.map((m) => ({ ...m, vol: m.vol * k })) });
const NONE = S("none", "Без звука", "тишина на это событие", []);

export type ScanEvent = "arrived" | "repeat" | "issued" | "not_found";

export const SOUND_SETS: Record<ScanEvent, SoundDef[]> = {
  // Принят — светлые, мажорные, вверх: «всё хорошо».
  arrived: [
    S("a_success", "Успех", "три ноты вверх — «готово»", [kal(81), kal(85, 0.07), kal(88, 0.14, { len: 0.7 }), glass(100, 0.14, { vol: 0.06 })]),
    S("a_spark", "Искра", "быстрое «ди-ли-линь»", [mar(84), mar(88, 0.05), mar(91, 0.1), mar(96, 0.15, { len: 0.45 })]),
    S("a_chime", "Звон", "два колокольчика вверх", [bell(91, 0, { len: 0.5 }), bell(96, 0.09)], 1.2),
    S("a_done", "Готово", "стеклянное «дзинь-дзинь»", [glass(88, 0, { len: 0.35 }), glass(92, 0.11, { len: 0.7 })], 1.35),
    S("a_kalimba", "Калимба", "две ноты вверх", [kal(86), kal(93, 0.1, { len: 0.7 })]),
    S("a_drops", "Капли", "два «попа» вверх", [pop(84, 0, 1.4), pop(91, 0.09, 1.4)], 1.6),
    S("a_crystal", "Хрусталь", "высокий чистый звон", [glass(96, 0, { len: 0.9 }), glass(100, 0.05, { len: 0.9, vol: 0.12 })], 1.2),
    S("a_harp", "Арфа", "арпеджио струной", [pluck(79), pluck(83, 0.04), pluck(86, 0.08), pluck(91, 0.12, { len: 0.6 })]),
    S("a_soft", "Мягко", "две тёплые ноты вверх", [felt(81, 0, { len: 0.3 }), felt(88, 0.12)]),
    S("a_twinkle", "Мерцание", "три высоких блика", [soft(100, 0, { len: 0.12, vol: 0.16 }), soft(95, 0.07, { len: 0.12, vol: 0.16 }), soft(103, 0.14, { len: 0.35, vol: 0.16, h: [[2, 0.1]] })], 1.6),
    S("a_level", "Уровень", "игровое «ап»", [84, 88, 91, 96].map((m, i) => inst({ type: "square", lp: 3200, len: i === 3 ? 0.3 : 0.1, vol: 0.1, atk: 0.002 })(m, i * 0.05)), 1.8),
    S("a_bubbles", "Пузырьки", "три пузырька вверх", [pop(79, 0, 1.35, { vol: 0.26 }), pop(84, 0.07, 1.35, { vol: 0.26 }), pop(88, 0.14, 1.35, { vol: 0.28 })], 1.7),
    S("a_halo", "Ореол", "мягкий светлый аккорд", [ep(84, 0, { len: 0.7, vol: 0.18 }), ep(91, 0.02, { len: 0.7, vol: 0.14 }), glass(96, 0.05, { vol: 0.08 })], 1.3),
    S("a_tada", "Та-да", "короткое «та-даам»", [ep(79, 0, { len: 0.15 }), ep(84, 0.12, { len: 0.7 }), ep(88, 0.12, { len: 0.7, vol: 0.18 })], 0.75),
    NONE,
  ],
  // Повтор (уже на складе) — короткие, на одной ноте: «уже было».
  repeat: [
    S("r_taptap", "Тук-тук", "два мягких удара", [mar(76), mar(76, 0.12, { vol: 0.24 })]),
    S("r_tap", "Тап", "один мягкий удар", [mar(74, 0, { len: 0.25 })]),
    S("r_pop", "Поп", "короткий «поп»", [pop(72)], 1.3),
    S("r_wood", "Дерево", "глухой деревянный", [tap(69, 0, { len: 0.12, lp: 1800, vol: 0.38 })], 1.3),
    S("r_tick", "Тик", "очень короткий", [tap(93, 0, { len: 0.045, lp: 4000, vol: 0.26 })], 1.8),
    S("r_blip", "Блип", "мягкая точка", [soft(81, 0, { len: 0.1 })], 1.5),
    S("r_glass", "Тихий звон", "еле слышное стекло", [glass(88, 0, { vol: 0.1, len: 0.5 })], 1.6),
    S("r_echo", "Эхо", "нота и два отзвука", [kal(81), kal(81, 0.14, { vol: 0.12 }), kal(81, 0.28, { vol: 0.06 })]),
    S("r_key", "Клавиша", "одна тёплая нота", [ep(76, 0, { len: 0.35 })]),
    S("r_click", "Щелчок", "сухой клик", [soft(98, 0, { len: 0.025, vol: 0.2 }), soft(86, 0.01, { len: 0.03, vol: 0.14 })], 1.8),
    S("r_gulp", "Бульк", "«поп» вниз", [pop(70, 0, 0.6, { glide: 0.06, len: 0.14 })]),
    S("r_double", "Дубль", "«блип-блип»", [soft(79, 0, { len: 0.08 }), soft(79, 0.1, { len: 0.08 })], 1.6),
    S("r_felt", "Фетр", "приглушённая нота", [felt(74, 0, { len: 0.35 })]),
    S("r_pulse", "Пульс", "три тихих тика", times(3, 0.07, (at) => tap(84, at, { len: 0.05, vol: 0.2 })), 2.2),
    NONE,
  ],
  // Уже выдан — спокойно, две-три ноты вниз: «этот товар уже отдали».
  issued: [
    S("i_dingdong", "Дин-дон", "колокольчик вниз", [bell(88, 0, { len: 0.5 }), bell(84, 0.2, { len: 0.8 })], 1.3),
    S("i_fall3", "Три вниз", "маримба вниз", [mar(79), mar(76, 0.09), mar(72, 0.18, { len: 0.45 })]),
    S("i_bong", "Бонг", "низкий круглый колокол", [bell(67, 0, { len: 1, vol: 0.24 })]),
    S("i_notice", "Сигнал", "стекло вниз", [glass(83, 0, { len: 0.35 }), glass(76, 0.13, { len: 0.6 })], 1.4),
    S("i_kal", "Калимба вниз", "две ноты вниз", [kal(81), kal(76, 0.12, { len: 0.6 })]),
    S("i_felt", "Фетр вниз", "две мягкие ноты вниз", [felt(72), felt(67, 0.16)]),
    S("i_tap3", "Три тапа", "«тук-тук-тук»", times(3, 0.13, (at) => mar(72, at, { len: 0.22 }))),
    S("i_slide", "Скольжение", "тон скользит вниз", [soft(88, 0, { to: hz(83), len: 0.35, h: [[2, 0.1]] })]),
    S("i_question", "Вопрос", "интонация «а?»", [soft(72, 0, { to: hz(79), len: 0.3, vol: 0.24, h: [[2, 0.08]] })], 1.3),
    S("i_gong", "Гонг", "долгий низкий звон", [inst({ type: "triangle", lp: 2000, len: 1, vol: 0.22, atk: 0.004, h: [[2.76, 0.25], [5.4, 0.1]] })(55)], 1.4),
    S("i_pluck", "Струна", "две струны вниз", [pluck(74), pluck(69, 0.14, { len: 0.5 })]),
    S("i_soft2", "Два мягких", "две тёплые ноты", [ep(69), ep(69, 0.17)]),
    S("i_wave", "Волна", "вверх и вниз", [kal(76), kal(79, 0.09), kal(74, 0.18, { len: 0.5 })]),
    S("i_chord", "Аккорд", "спокойный аккорд", [ep(69, 0, { vol: 0.16, len: 0.6 }), ep(72, 0.025, { vol: 0.16, len: 0.6 }), ep(76, 0.05, { vol: 0.16, len: 0.6 })]),
    NONE,
  ],
  // Не найден — низкие, минор и диссонанс: «внимание, что-то не так».
  not_found: [
    S("n_error", "Ошибка", "две низкие ноты вниз", [felt(70, 0, { len: 0.22, vol: 0.34, lp: 1400 }), felt(64, 0.16, { len: 0.45, vol: 0.34, lp: 1200 }), bass(52, 0.16, { len: 0.3, vol: 0.2 })]),
    S("n_down", "Вниз", "три ноты вниз", [mar(72), mar(69, 0.1), mar(66, 0.2, { len: 0.45 })]),
    S("n_buzz", "Зуммер", "мягкий низкий гул", [inst({ type: "sawtooth", lp: 600, len: 0.3, vol: 0.22, atk: 0.01 })(45)], 2),
    S("n_bassbass", "Бас-бас", "два низких удара", [bass(57), bass(57, 0.15)], 1.4),
    S("n_thud", "Глухо", "тяжёлый удар", [soft(50, 0, { to: hz(43), len: 0.25, vol: 0.5, glide: 0.2 })]),
    S("n_clash", "Диссонанс", "две ноты вразнобой", [felt(65, 0, { len: 0.45, vol: 0.24 }), felt(66, 0, { len: 0.45, vol: 0.24 })]),
    S("n_fall", "Падение", "тон падает вниз", [soft(76, 0, { to: hz(55), glide: 0.4, len: 0.45, vol: 0.28, lp: 2000 })]),
    S("n_warn", "Внимание", "три низких сигнала", times(3, 0.12, (at) => bass(64, at, { len: 0.09, vol: 0.28, lp: 1200 })), 2.2),
    S("n_minor", "Минор", "грустное арпеджио вниз", [felt(76), felt(72, 0.1), felt(69, 0.2, { len: 0.5 })]),
    S("n_lowbell", "Низкий колокол", "тёмный удар", [bell(50, 0, { len: 1, vol: 0.26 })]),
    S("n_tremble", "Дрожь", "низкое дрожание", times(5, 0.05, (at) => bass(57, at, { len: 0.06, vol: 0.26 })), 2.5),
    S("n_deny", "Отказ", "три ноты по полутону вниз", [ep(72), ep(71, 0.1), ep(70, 0.2, { len: 0.4 })]),
    S("n_drum", "Барабан", "два глухих удара", times(2, 0.14, (at) => soft(55, at, { to: hz(48), glide: 0.12, len: 0.18, vol: 0.5 }))),
    S("n_horn", "Гудок", "протяжный низкий", [inst({ type: "triangle", lp: 1200, len: 0.55, vol: 0.24, atk: 0.01 })(60), soft(48, 0, { len: 0.55, vol: 0.18 })]),
    NONE,
  ],
};

export const SCAN_EVENTS: { key: ScanEvent; label: string; hint: string; def: string }[] = [
  { key: "arrived", label: "Товар принят", hint: "код найден — товар «На складе»", def: "a_success" },
  { key: "repeat", label: "Повтор", hint: "уже на складе — скан ещё раз", def: "r_taptap" },
  { key: "issued", label: "Уже выдан", hint: "товар уже отдали клиенту", def: "i_dingdong" },
  { key: "not_found", label: "Не найден", hint: "кода нет в заказах или ошибка", def: "n_error" },
];

const soundOf = (event: ScanEvent, id: string): SoundDef | undefined => SOUND_SETS[event].find((s) => s.id === id);

// --- Настройки (в этом браузере) -----------------------------------------------------------------

export interface SoundPrefs {
  on: boolean;
  /** 0–100 */
  volume: number;
  /** id звука из набора этого события. */
  map: Record<ScanEvent, string>;
}

const KEY = "rb_sounds";
const DEFAULTS: SoundPrefs = { on: true, volume: 80, map: Object.fromEntries(SCAN_EVENTS.map((e) => [e.key, e.def])) as Record<ScanEvent, string> };

function read(): SoundPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<SoundPrefs> | null;
    if (!raw) return DEFAULTS;
    const map = { ...DEFAULTS.map };
    // Звук, которого нет в наборе события (старые настройки), — заменяется звуком по умолчанию.
    for (const e of SCAN_EVENTS) if (raw.map?.[e.key] && soundOf(e.key, raw.map[e.key])) map[e.key] = raw.map[e.key];
    return { on: raw.on !== false, volume: typeof raw.volume === "number" ? Math.max(0, Math.min(100, raw.volume)) : DEFAULTS.volume, map };
  } catch {
    return DEFAULTS;
  }
}

let current = read();
const listeners = new Set<() => void>();

export function getSoundPrefs(): SoundPrefs {
  return current;
}

export function setSoundPrefs(patch: Partial<SoundPrefs>) {
  current = { ...current, ...patch, map: { ...current.map, ...(patch.map ?? {}) } };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* хранилище недоступно — настройки действуют до перезагрузки */
  }
  listeners.forEach((l) => l());
}

export function resetSoundPrefs() {
  setSoundPrefs({ ...DEFAULTS, map: { ...DEFAULTS.map } });
}

export const isDefaultSounds = (p: SoundPrefs) => p.on === DEFAULTS.on && p.volume === DEFAULTS.volume && SCAN_EVENTS.every((e) => p.map[e.key] === e.def);

/** Настройки звука с подпиской: меняются в «Настройках» — сразу видны на «Приёме», и наоборот. */
export function useSoundPrefs(): SoundPrefs {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      const onStorage = (e: StorageEvent) => {
        if (e.key === KEY) {
          current = read();
          cb();
        }
      };
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(cb);
        window.removeEventListener("storage", onStorage);
      };
    },
    getSoundPrefs
  );
}

/** Прослушать звук (в настройках) — играет даже при выключенном звуке приёма. */
export function previewSound(event: ScanEvent, id: string, volume = current.volume) {
  play(soundOf(event, id)?.notes ?? [], volume);
}

/** Звук события скана — по выбору в настройках; ничего, если звук выключен. */
export function scanSound(event: ScanEvent) {
  if (!current.on) return;
  play(soundOf(event, current.map[event])?.notes ?? [], current.volume);
}

export const soundLabel = (event: ScanEvent, id: string) => soundOf(event, id)?.label ?? id;
