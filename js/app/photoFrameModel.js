// 写真フレームの「決まりと計算」を担当するファイル（2026-12-03新設・推しフォトスタジオ／聖地巡礼の共通部品）。
// DOM を使わない（テストで計算だけを確かめられる）。描くのは js/photoFrameRender.js、編集の画面は js/photoFrameEditor.js。
//
// 考え方：
// ・元の写真は変えない。フレームの設定（この下の settings）を別に持ち、描くたびに「写真＋設定」から作り直す（何度でもやり直せる）
// ・写真は勝手に切らない。最初は写真の全体が見える大きさ（contain）。切るのは利用者が拡大・移動したときだけ
// ・比率（元の写真・1:1・4:5・9:16・16:9）は「できあがりの画像の全体」の比率。元の写真のときは、写真がぴったり入る大きさにする
// ・大きさの単位 u は「できあがりの短い辺の 1/100」。フレームの余白・線・文字はこの u で決める（大きさが変わっても見た目が同じ）
// ・書き出しの上限：長い辺 2048px・合計 420万画素（古い iPhone の canvas の上限とメモリー不足を避ける）

export const FRAME_SETTINGS_VERSION = 1;
export const EXPORT_MAX_EDGE = 2048;
export const EXPORT_MAX_PIXELS = 4_200_000;
export const EXPORT_MIN_EDGE = 1080; // 小さな写真でも、文字と飾りがぼやけない大きさ
export const TITLE_MAX_LENGTH = 40; // 【v437】24 → 40（公演名が長いため。描くときは字を小さくして収める）
export const SUB_MAX_LENGTH = 40;
export const PLACE_MAX_LENGTH = 40;
export const MEMBER_TEXT_MAX_LENGTH = 30;
export const NOTE_MAX_LENGTH = 60;
export const ZOOM_MAX = 4;

// フレームの種類。どれもアプリのオリジナルの絵（公式のロゴ・グッズの意匠・メンバーの画像は使わない）。
// 【v437】用途のデザイン（purpose）を5つ足した：ライブ参戦記念・推しメンカード・聖地巡礼の記念・グッズの記録・推し活まとめ。
//   album：保存するときの初めのアルバム（利用者があとで変えられる）。textPos：文字の欄の位置が決まっているデザイン
export const FRAMES = Object.freeze([
  { id: "live", label: "ライブ参戦記念", hint: "公演名・会場・参戦日", color: "#ff5fa2", bg: "#2a0f33", border: 2, space: 2, text: true, purpose: "live", album: "live", textPos: "bottom" },
  { id: "oshicard", label: "推しメンカード", hint: "推しカラー・名前", color: "#ff6fa3", bg: "", border: 2, space: 2, text: true, purpose: "oshi", album: "other", textPos: "bottom" },
  { id: "seichi", label: "聖地巡礼の記念", hint: "場所・訪問日・曲", color: "#3a9fb5", bg: "#fbf6ec", border: 2, space: 2, text: true, purpose: "seichi", album: "seichi", textPos: "bottom" },
  { id: "goods", label: "グッズの記録", hint: "グッズ名・購入日", color: "#ff7fb0", bg: "#fffafc", border: 2, space: 2, text: true, purpose: "goods", album: "goods", textPos: "bottom" },
  { id: "matome", label: "推し活まとめ", hint: "1日の写真2〜4枚", color: "#ff6fa3", bg: "#fff0f6", border: 2, space: 2, text: true, purpose: "matome", album: "event", textPos: "top" },
  { id: "simple", label: "シンプル", hint: "白・黒・余白なし", color: "#f2c6d9", bg: "#ffffff", border: 0, space: 2, text: false },
  { id: "pink", label: "ピンク", hint: "パール・ハート・リボン", color: "#ff6fa3", bg: "#ffe1ee", border: 2, space: 2, text: false },
  { id: "stage", label: "ステージライト", hint: "紫とピンクの光・きらめき", color: "#c56bff", bg: "#170b2e", border: 1, space: 2, text: false },
  { id: "oshi", label: "推しカラー", hint: "好きな色・メンバーの色", color: "#ff6fa3", bg: "", border: 2, space: 2, text: false },
  { id: "film", label: "フィルム", hint: "日付・場所・メモ", color: "#ff9b3d", bg: "#1c1a1f", border: 1, space: 2, text: true },
  { id: "card", label: "フォトカード", hint: "タイトル・名前・記念日", color: "#c9a063", bg: "#fffaf4", border: 1, space: 2, text: true },
]);
export const FRAME_IDS = FRAMES.map((frame) => frame.id);
export const PURPOSE_FRAME_IDS = FRAMES.filter((frame) => frame.purpose).map((frame) => frame.id);
// v436 までの6種類（並べる順・テストで使う）
export const CLASSIC_FRAME_IDS = FRAMES.filter((frame) => !frame.purpose).map((frame) => frame.id);

export function isPurposeFrame(frameId) {
  return PURPOSE_FRAME_IDS.includes(frameId);
}

// 比率は「何に使うか」で選ぶ（数字は小さく添える）。id は v436 までと同じ（保存してある作品の設定がそのまま読める）
export const RATIOS = Object.freeze([
  { id: "original", label: "元の比率", use: "そのまま" },
  { id: "9:16", label: "ストーリー", use: "9:16" },
  { id: "4:5", label: "投稿", use: "4:5" },
  { id: "1:1", label: "正方形", use: "1:1" },
  { id: "16:9", label: "横長", use: "16:9" },
]);
export const RATIO_IDS = RATIOS.map((ratio) => ratio.id);
export const TEXT_POSITIONS = Object.freeze([
  { id: "bottom", label: "下" },
  { id: "top", label: "上" },
  { id: "over", label: "写真の上" },
]);

// フチの太さ（u）と余白の倍率（0〜4 の5段階）
export const BORDER_STEPS = [0, 0.6, 1.2, 2, 3];
export const SPACE_STEPS = [0, 0.6, 1, 1.45, 2];

const COLOR_PATTERN = /^#[0-9a-f]{6}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function frameById(frameId) {
  return FRAMES.find((frame) => frame.id === frameId) ?? FRAMES.find((frame) => frame.id === "simple");
}

function cleanText(value, max) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";
}

function cleanColor(value, fallback) {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  return COLOR_PATTERN.test(text) ? text : fallback;
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function clampStep(value, fallback) {
  return Math.round(clampNumber(value, 0, 4, fallback));
}

// 新しい設定（フレームの既定の値）。date は「YYYY-MM-DD」（空でもよい）
export function defaultFrameSettings(frameId = "simple", { date = "" } = {}) {
  const frame = frameById(frameId);
  return {
    v: FRAME_SETTINGS_VERSION,
    frameId: frame.id,
    ratio: "original",
    landscape: false,
    color: frame.color,
    bg: frame.bg,
    border: frame.border,
    space: frame.space,
    memberId: "",
    // 【v437】複数のメンバー（推しメンカード・箱推し）。1人のときは memberId と同じ
    memberIds: [],
    palette: [],
    ref: { liveId: "", spotId: "" },
    // 【v437】place：会場・場所／member：メンバーの名前（表示する文字）／note：感想・メモ（どれも空なら出さない）
    text: { show: frame.text, title: "", sub: "", date: DATE_PATTERN.test(date) ? date : "", pos: frame.textPos ?? "bottom", place: "", member: "", note: "" },
    crop: { zoom: 1, cx: 0.5, cy: 0.5 },
  };
}

// 推しの色を引き継ぐデザイン（推しの色を選んだあと、デザインを変えても推しの色のまま）
const OSHI_COLOR_FRAMES = ["oshi", "oshicard", "live"];

// フレームを変える：色・背景・フチ・余白はそのフレームの既定へ。文字・比率・写真の位置・推しの選択は引き継ぐ
export function switchFrame(settings, frameId) {
  const base = sanitizeFrameSettings(settings);
  const next = defaultFrameSettings(frameId);
  const frame = frameById(frameId);
  const keepOshiColor = OSHI_COLOR_FRAMES.includes(frame.id) && base.memberId;
  const hasText = base.text.title || base.text.sub || base.text.place || base.text.member || base.text.note;
  return {
    ...next,
    ratio: base.ratio,
    landscape: base.landscape,
    memberId: base.memberId,
    memberIds: [...base.memberIds],
    palette: OSHI_COLOR_FRAMES.includes(frame.id) ? [...base.palette] : [],
    ref: { ...base.ref },
    color: keepOshiColor ? base.color : next.color,
    text: {
      ...base.text,
      show: frame.purpose ? true : hasText ? base.text.show : frame.text || base.text.show,
      // 用途のデザインは文字の位置が決まっている。ふつうのフレームへ戻すときは「下」
      pos: frame.textPos ?? (isPurposeFrame(base.frameId) ? "bottom" : base.text.pos),
    },
    crop: { ...base.crop },
    collage: base.collage,
  };
}

// 保存してあった設定・ファイルから読んだ設定を、正しい形にする（足りない所は既定の値）
export function sanitizeFrameSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const frameId = FRAME_IDS.includes(source.frameId) ? source.frameId : "simple";
  const base = defaultFrameSettings(frameId);
  const text = source.text && typeof source.text === "object" ? source.text : {};
  const crop = source.crop && typeof source.crop === "object" ? source.crop : {};
  return {
    v: FRAME_SETTINGS_VERSION,
    frameId,
    ratio: RATIO_IDS.includes(source.ratio) ? source.ratio : "original",
    landscape: source.landscape === true,
    color: cleanColor(source.color, base.color),
    bg: source.bg === "" ? "" : cleanColor(source.bg, base.bg),
    border: clampStep(source.border, base.border),
    space: clampStep(source.space, base.space),
    memberId: typeof source.memberId === "string" && /^[a-z0-9-]{1,40}$/.test(source.memberId) ? source.memberId : "",
    // 【v437】選んだ公演・聖地の id（保存するとき作品の情報にも写す。絵には出ない）
    ref: {
      liveId: typeof source.ref?.liveId === "string" && /^[a-z0-9-]{1,80}$/.test(source.ref.liveId) ? source.ref.liveId : "",
      spotId: typeof source.ref?.spotId === "string" && /^[a-z0-9-]{1,80}$/.test(source.ref.spotId) ? source.ref.spotId : "",
    },
    // 【v437】推しメンカードの色の並び（複数のメンバー・箱推し）。1つ以下なら color だけを使う
    palette: Array.isArray(source.palette) ? source.palette.map((color) => cleanColor(color, "")).filter(Boolean).slice(0, 16) : [],
    memberIds: Array.isArray(source.memberIds) ? [...new Set(source.memberIds.filter((id) => typeof id === "string" && /^[a-z0-9-]{1,40}$/.test(id)))].slice(0, 16) : [],
    text: {
      show: typeof text.show === "boolean" ? text.show : base.text.show,
      title: cleanText(text.title, TITLE_MAX_LENGTH),
      sub: cleanText(text.sub, SUB_MAX_LENGTH),
      date: typeof text.date === "string" && DATE_PATTERN.test(text.date) ? text.date : "",
      pos: frameById(frameId).textPos ?? (TEXT_POSITIONS.some((item) => item.id === text.pos) ? text.pos : "bottom"),
      place: cleanText(text.place, PLACE_MAX_LENGTH),
      member: cleanText(text.member, MEMBER_TEXT_MAX_LENGTH),
      note: cleanText(text.note, NOTE_MAX_LENGTH),
    },
    crop: {
      zoom: clampNumber(crop.zoom, 1, ZOOM_MAX, 1),
      cx: clampNumber(crop.cx, 0, 1, 0.5),
      cy: clampNumber(crop.cy, 0, 1, 0.5),
    },
    // コラージュのときだけ（1枚の写真のときは null）
    collage: source.collage ? sanitizeCollage(source.collage, source.collage.count ?? source.collage.order?.length ?? 2) : null,
  };
}

export function sameSettings(a, b) {
  return JSON.stringify(sanitizeFrameSettings(a)) === JSON.stringify(sanitizeFrameSettings(b));
}

// ---- 色 ----

export function hexToRgb(hex) {
  const value = cleanColor(hex, "#000000");
  return { r: parseInt(value.slice(1, 3), 16), g: parseInt(value.slice(3, 5), 16), b: parseInt(value.slice(5, 7), 16) };
}

export function rgbToHex({ r, g, b }) {
  const part = (value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

// a と b を混ぜる（amount：b の割合 0〜1）
export function mixColor(a, b, amount) {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex({ r: x.r + (y.r - x.r) * amount, g: x.g + (y.g - x.g) * amount, b: x.b + (y.b - x.b) * amount });
}

// 明るさ（0〜1）。文字の色（白か濃い色か）を決めるのに使う
export function luminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const channel = (value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function readableTextColor(backgroundHex) {
  return luminance(backgroundHex) > 0.45 ? "#3a2533" : "#ffffff";
}

// 背景の色（"" は「自動」：推しカラーは選んだ色を淡くした色）
export function resolvedBackground(settings) {
  const s = settings;
  if (s.bg) return s.bg;
  if (s.frameId === "oshi") return mixColor(s.color, "#ffffff", 0.8);
  return frameById(s.frameId).bg || "#ffffff";
}

// ---- 大きさの計算 ----

// フレームの余白（u。left・top・right・bottom）と、文字の欄。
// 文字を「下」「上」に置くときは、その側の余白を広げて、文字が写真に重ならないようにする
export function frameMargins(settings) {
  const s = sanitizeFrameSettings(settings);
  const decorated = s.frameId !== "simple";
  const spaceIndex = decorated ? Math.max(1, s.space) : s.space;
  const k = SPACE_STEPS[spaceIndex];
  let m;
  switch (s.frameId) {
    case "pink":
      m = { l: 8, t: 10, r: 8, b: 8 };
      break;
    case "stage":
      m = { l: 7, t: 9, r: 7, b: 7 };
      break;
    case "oshi":
      m = { l: 7, t: 7, r: 7, b: 7 };
      break;
    case "film":
      m = { l: 4, t: 9, r: 4, b: 9 };
      break;
    case "card":
      m = { l: 5.5, t: 5.5, r: 5.5, b: 6 };
      break;
    // 【v437】用途のデザイン（文字の欄は下の cardLines で決める）
    case "live":
      m = { l: 5, t: 5, r: 5, b: 3 };
      break;
    case "oshicard":
      m = { l: 7, t: 10, r: 7, b: 4 };
      break;
    case "seichi":
      m = { l: 6, t: 6, r: 6, b: 3 };
      break;
    case "goods":
      m = { l: 7, t: 9, r: 7, b: 3 };
      break;
    case "matome":
      m = { l: 6, t: 3, r: 6, b: 6 };
      break;
    default:
      m = { l: 4, t: 4, r: 4, b: 4 };
  }
  const margins = { l: m.l * k, t: m.t * k, r: m.r * k, b: m.b * k };
  // フレームの線（フチ）がある時は、少なくともその太さの余白を残す
  const line = BORDER_STEPS[s.border];
  if (s.frameId === "simple" && line > 0) ["l", "t", "r", "b"].forEach((side) => (margins[side] = Math.max(margins[side], line * 1.6)));
  let textBand = 0;
  const hasText = s.text.show && (s.text.title || s.text.sub || s.text.date);
  if (isPurposeFrame(s.frameId)) textBand = cardBandHeight(cardLines(s));
  else if (s.frameId === "card") textBand = hasText ? 17 : 6;
  else if (hasText && s.text.pos !== "over") textBand = s.text.title && (s.text.sub || s.text.date) ? 13 : 9;
  const top = s.text.pos === "top" && s.frameId !== "card";
  if (textBand > 0) {
    if (top) margins.t += textBand;
    else margins.b += textBand;
  }
  return { margins, textBand, textSide: textBand > 0 ? (top ? "top" : "bottom") : null };
}

// 【v437】用途のデザインの文字の行。空の欄は出さない（行を作らない）。label は飾りの見出し（利用者の文字ではない）
// role：label（小さな見出し）・title（大きな文字）・meta（会場・日付など）・member（推しメンの札）・name（推しメンカードの大きな名前の札）・note（感想・メモ）
export function cardLines(settings) {
  const s = settings;
  const t = s.text;
  const date = t.date ? formatFrameDate(t.date, "dot") : "";
  const joined = (...parts) => parts.filter(Boolean).join("　");
  const lines = [];
  const push = (role, text) => {
    if (text) lines.push({ role, text });
  };
  switch (s.frameId) {
    case "live":
      push("label", "LIVE MEMORIES");
      push("title", t.title);
      push("meta", joined(t.place, date));
      push("member", t.member ? `推し ${t.member}` : "");
      push("note", t.note);
      break;
    case "oshicard":
      // 推しメンカードは名前が主役（大きな札）
      push("name", t.member || t.title);
      push("meta", joined(t.member ? t.title : "", date, t.sub));
      push("note", t.note);
      break;
    case "seichi":
      push("label", "聖地巡礼");
      push("title", t.title || t.place);
      push("meta", joined(t.sub, date));
      push("note", t.note);
      break;
    case "goods":
      push("label", "MY COLLECTION");
      push("title", t.title);
      push("meta", joined(t.sub, date));
      push("note", t.note);
      break;
    case "matome":
      push("label", "OSHI-KATSU DIARY");
      push("title", t.title);
      push("meta", joined(date, t.sub));
      push("note", t.note);
      break;
    default:
      break;
  }
  return lines;
}

// 行の高さ（u）。文字の欄の高さ＝上下の余白＋行の高さ＋行の間
export const CARD_LINE_HEIGHTS = Object.freeze({ label: 3.4, title: 6.4, meta: 3.9, member: 5.2, name: 7.4, note: 3.7 });
export function cardBandHeight(lines) {
  if (lines.length === 0) return 4;
  const body = lines.reduce((sum, line) => sum + CARD_LINE_HEIGHTS[line.role], 0) + (lines.length - 1) * 1.3;
  return Math.round((body + 6.4) * 10) / 10;
}

export function ratioValue(settings) {
  const s = settings;
  if (s.ratio === "original") return null;
  const [w, h] = s.ratio.split(":").map(Number);
  return s.landscape ? h / w : w / h;
}

// できあがりの大きさ（長い辺 1000 の単位）と、写真の窓（slot）・文字の欄の位置。
// photo：{ width, height }（元の写真の縦横。比率が「元の写真」のときに使う）
export function computeFrameLayout(settings, photo) {
  const s = sanitizeFrameSettings(settings);
  const { margins, textBand, textSide } = frameMargins(s);
  const pw = Math.max(1, Number(photo?.width) || 3);
  const ph = Math.max(1, Number(photo?.height) || 4);
  const ratio = ratioValue(s);
  let width;
  let height;
  if (ratio === null) {
    // 写真の窓を写真と同じ比率にして、外側に余白を足す。u は「できあがりの短い辺 / 100」なので、縦長・横長で解き方を分ける
    const slotAspect = pw / ph;
    const sideX = (margins.l + margins.r) / 100;
    const sideY = (margins.t + margins.b) / 100;
    // 縦長として解く（短い辺＝横）：W = sw + sideX·W、H = sh + sideY·W
    let sw = 1;
    let sh = 1 / slotAspect;
    width = sw / Math.max(0.05, 1 - sideX);
    height = sh + sideY * width;
    if (height < width) {
      // 横長だった（短い辺＝縦）：H = sh + sideY·H、W = sw + sideX·H
      height = sh / Math.max(0.05, 1 - sideY);
      width = sw + sideX * height;
    }
  } else {
    width = ratio >= 1 ? 1 : ratio;
    height = ratio >= 1 ? 1 / ratio : 1;
  }
  const scale = 1000 / Math.max(width, height);
  width *= scale;
  height *= scale;
  const u = Math.min(width, height) / 100;
  const slot = {
    x: margins.l * u,
    y: margins.t * u,
    w: Math.max(u * 5, width - (margins.l + margins.r) * u),
    h: Math.max(u * 5, height - (margins.t + margins.b) * u),
  };
  let textBox = null;
  if (textBand > 0) {
    const pad = s.frameId === "card" ? 2 * u : 1.2 * u;
    // フィルムは、フィルムの穴の列より外側（いちばん上・いちばん下）に文字を置く
    const outer = s.frameId === "film";
    if (textSide === "top") textBox = { x: slot.x, y: outer ? pad * 0.4 : Math.max(0, slot.y - textBand * u) + pad * 0.2, w: slot.w, h: textBand * u - pad };
    else textBox = { x: slot.x, y: outer ? height - textBand * u + pad * 0.2 : slot.y + slot.h + pad, w: slot.w, h: textBand * u - pad };
  } else if (s.text.show && s.text.pos === "over") {
    textBox = { x: slot.x + 3 * u, y: slot.y + slot.h - 14 * u, w: slot.w - 6 * u, h: 12 * u, over: true };
  }
  const baseMargins = { ...margins };
  if (textSide === "top") baseMargins.t -= textBand;
  if (textSide === "bottom") baseMargins.b -= textBand;
  return { width, height, aspect: width / height, u, slot, margins, baseMargins, textBox, settings: s };
}

// 写真を窓のどこに描くか（窓の中の座標）。zoom 1 ＝写真の全体が窓に入る（切らない）。
// cx・cy ＝窓の中心に来る写真の点（0〜1）。拡大して窓より大きいときだけ動かせる（窓の外へははみ出させない）
export function placePhoto(slot, photo, crop) {
  const pw = Math.max(1, Number(photo?.width) || 1);
  const ph = Math.max(1, Number(photo?.height) || 1);
  const zoom = clampNumber(crop?.zoom, 1, ZOOM_MAX, 1);
  const contain = Math.min(slot.w / pw, slot.h / ph);
  const drawW = pw * contain * zoom;
  const drawH = ph * contain * zoom;
  const clampCenter = (value, drawSize, slotSize) => {
    if (drawSize <= slotSize + 0.001) return 0.5;
    const half = slotSize / 2 / drawSize;
    return clampNumber(value, half, 1 - half, 0.5);
  };
  const cx = clampCenter(crop?.cx ?? 0.5, drawW, slot.w);
  const cy = clampCenter(crop?.cy ?? 0.5, drawH, slot.h);
  return {
    x: slot.x + slot.w / 2 - cx * drawW,
    y: slot.y + slot.h / 2 - cy * drawH,
    w: drawW,
    h: drawH,
    cx,
    cy,
    zoom,
  };
}

// 窓をすき間なく埋める拡大率（「ぴったり埋める」のボタン）
export function coverZoom(slot, photo) {
  const pw = Math.max(1, Number(photo?.width) || 1);
  const ph = Math.max(1, Number(photo?.height) || 1);
  const contain = Math.min(slot.w / pw, slot.h / ph);
  const cover = Math.max(slot.w / pw, slot.h / ph);
  return Math.min(ZOOM_MAX, cover / contain);
}

// 書き出す画像の大きさ（px）。元の写真の細かさに合わせる（大きくしすぎない）が、短すぎると文字がぼやけるので 1080 以上。
// 長い辺 maxEdge・合計 maxPixels を超えない
export function exportSize(layout, photo, { maxEdge = EXPORT_MAX_EDGE, maxPixels = EXPORT_MAX_PIXELS, minEdge = EXPORT_MIN_EDGE } = {}) {
  const pw = Math.max(1, Number(photo?.width) || 1);
  const ph = Math.max(1, Number(photo?.height) || 1);
  const contain = Math.min(layout.slot.w / pw, layout.slot.h / ph);
  const zoom = layout.settings?.crop?.zoom ?? 1;
  // 写真の1画素が書き出しで1画素になる大きさ
  const natural = Math.max(layout.width, layout.height) / (contain * zoom);
  let longEdge = Math.min(maxEdge, Math.max(Math.min(minEdge, maxEdge), natural));
  const longIsWidth = layout.width >= layout.height;
  const shortRatio = Math.min(layout.width, layout.height) / Math.max(layout.width, layout.height);
  let pixels = longEdge * longEdge * shortRatio;
  if (pixels > maxPixels) longEdge = Math.sqrt(maxPixels / shortRatio);
  longEdge = Math.floor(longEdge);
  const shortEdge = Math.max(1, Math.round(longEdge * shortRatio));
  pixels = longEdge * shortEdge;
  return longIsWidth ? { width: longEdge, height: shortEdge, pixels } : { width: shortEdge, height: longEdge, pixels };
}

// 文字の欄に出す行（タイトル・日付と場所）
export function textLines(settings) {
  const s = sanitizeFrameSettings(settings);
  if (!s.text.show) return [];
  const lines = [];
  if (s.text.title) lines.push({ role: "title", text: s.text.title });
  const date = s.text.date ? formatFrameDate(s.text.date, s.frameId === "film" ? "dot" : "jp") : "";
  const sub = [date, s.text.sub].filter(Boolean).join("　");
  if (sub) lines.push({ role: "sub", text: sub });
  return lines;
}

export function formatFrameDate(date, style = "jp") {
  if (!DATE_PATTERN.test(date)) return "";
  const [y, m, d] = date.split("-").map(Number);
  if (style === "dot") return `${y}.${String(m).padStart(2, "0")}.${String(d).padStart(2, "0")}`;
  if (style === "stamp") return `'${String(y).slice(2)} ${String(m).padStart(2, " ")} ${String(d).padStart(2, " ")}`;
  return `${y}年${m}月${d}日`;
}

// ---- 取り消し・やり直し（設定の写しを積む。写真そのものは積まない） ----
export function createEditHistory(initial, { limit = 60 } = {}) {
  let past = [];
  let future = [];
  let current = sanitizeFrameSettings(initial);
  return {
    get current() {
      return current;
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    // 変わったときだけ積む。merge：直前と同じ種類の連続の変更（文字の入力・スライダー）を1つにまとめる
    push(next, { merge = "" } = {}) {
      const clean = sanitizeFrameSettings(next);
      if (sameSettings(clean, current)) return false;
      if (!(merge && this.lastMerge === merge && past.length > 0)) {
        past.push(current);
        if (past.length > limit) past = past.slice(past.length - limit);
      }
      this.lastMerge = merge;
      current = clean;
      future = [];
      return true;
    },
    undo() {
      if (past.length === 0) return false;
      future.push(current);
      current = past.pop();
      this.lastMerge = "";
      return true;
    },
    redo() {
      if (future.length === 0) return false;
      past.push(current);
      current = future.pop();
      this.lastMerge = "";
      return true;
    },
    lastMerge: "",
  };
}

// 飾りの位置を毎回同じにする乱数（同じフレームなら、描き直しても・書き出しても同じ位置）
export function seededRandom(seed) {
  let state = 0;
  for (const char of String(seed)) state = (state * 31 + char.charCodeAt(0)) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- コラージュ（2〜4枚）。2026-12-03 第2段階 ----
// 並べ方（テンプレート）。cells：写真の窓の中の位置（0〜1 の割合：[x, y, 幅, 高さ]）。ratio：比率が「元の写真」のときに使う比率
// コラージュのマスは、すき間が出ないよう最初は「マスいっぱい」（はみ出た所は切れて見える）。写真ごとに位置・大きさを直せる。元の写真は変えない
const CHEKI_CELLS = {
  2: [[0.03, 0.1, 0.45, 0.8], [0.52, 0.1, 0.45, 0.8]],
  3: [[0.02, 0.03, 0.46, 0.46], [0.52, 0.03, 0.46, 0.46], [0.27, 0.51, 0.46, 0.46]],
  4: [[0.03, 0.03, 0.45, 0.45], [0.52, 0.03, 0.45, 0.45], [0.03, 0.52, 0.45, 0.45], [0.52, 0.52, 0.45, 0.45]],
};
export const COLLAGE_TEMPLATES = Object.freeze([
  { id: "side2", label: "左右に2枚", count: 2, ratio: "1:1", cells: [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]] },
  { id: "stack2", label: "上下に2枚", count: 2, ratio: "4:5", cells: [[0, 0, 1, 0.5], [0, 0.5, 1, 0.5]] },
  { id: "big1small2", label: "大1＋小2", count: 3, ratio: "4:5", cells: [[0, 0, 1, 0.6], [0, 0.6, 0.5, 0.4], [0.5, 0.6, 0.5, 0.4]] },
  { id: "grid4", label: "2×2", count: 4, ratio: "1:1", cells: [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]] },
  { id: "cheki", label: "チェキ風", count: 0, ratio: "1:1", tilt: true },
]);
export const COLLAGE_ZOOM_MIN = 0.35;

export function collageTemplate(id) {
  return COLLAGE_TEMPLATES.find((template) => template.id === id) ?? COLLAGE_TEMPLATES[0];
}

// 写真の枚数（2〜4）で使える並べ方
export function templatesFor(photoCount) {
  return COLLAGE_TEMPLATES.filter((template) => template.count === 0 || template.count <= photoCount);
}

export function cellCount(template, photoCount) {
  return template.count === 0 ? Math.min(4, Math.max(2, photoCount)) : template.count;
}

export function bestTemplate(photoCount) {
  return photoCount >= 4 ? "grid4" : photoCount === 3 ? "big1small2" : "side2";
}

function cleanCrop(raw) {
  const crop = raw && typeof raw === "object" ? raw : {};
  const number = (value, min, max, fallback) => (Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Number(value))) : fallback);
  return { zoom: number(crop.zoom, COLLAGE_ZOOM_MIN, ZOOM_MAX, 1), cx: number(crop.cx, 0, 1, 0.5), cy: number(crop.cy, 0, 1, 0.5) };
}

// コラージュの設定（並べ方・どのマスにどの写真か・マスごとの位置）。photoCount：作品の写真の数
export function sanitizeCollage(raw, photoCount) {
  if (!raw || typeof raw !== "object") return null;
  const count = Math.min(4, Math.max(2, Math.round(Number(photoCount) || 2)));
  const template = templatesFor(count).find((item) => item.id === raw.template) ? raw.template : bestTemplate(count);
  const order = Array.isArray(raw.order) ? raw.order.map(Number).filter((index) => Number.isInteger(index) && index >= 0 && index < count) : [];
  const unique = [...new Set(order)];
  for (let index = 0; index < count; index += 1) if (!unique.includes(index)) unique.push(index);
  const crops = Array.from({ length: count }, (_, index) => cleanCrop(Array.isArray(raw.crops) ? raw.crops[index] : null));
  return { template, order: unique, crops, count };
}

export function defaultCollageSettings(photoCount, frameId = "simple", options = {}) {
  const base = defaultFrameSettings(frameId, options);
  const count = Math.min(4, Math.max(2, photoCount));
  return { ...base, collage: sanitizeCollage({ template: bestTemplate(count) }, count) };
}

// コラージュの大きさとマスの位置。戻り値：computeFrameLayout の結果＋ cells：[{ x, y, w, h, tilt, photoIndex, cellIndex, inner（チェキの写真の所） }]
export function computeCollageLayout(settings) {
  const collage = sanitizeCollage(settings?.collage, settings?.collage?.count ?? settings?.collage?.order?.length ?? 2);
  const template = collageTemplate(collage.template);
  const ratio = settings?.ratio && settings.ratio !== "original" ? settings.ratio : template.ratio;
  const layout = computeFrameLayout({ ...settings, ratio }, { width: 1, height: 1 });
  const { slot, u } = layout;
  const count = cellCount(template, collage.count);
  const cells = (template.count === 0 ? CHEKI_CELLS[count] : template.cells).map(([fx, fy, fw, fh], cellIndex) => {
    const gap = template.tilt ? 0 : Math.max(0.8, 1.4 * SPACE_STEPS[Math.max(1, layout.settings.space)]) * u;
    let x0 = slot.x + fx * slot.w;
    let x1 = slot.x + (fx + fw) * slot.w;
    let y0 = slot.y + fy * slot.h;
    let y1 = slot.y + (fy + fh) * slot.h;
    if (fx > 0.001) x0 += gap / 2;
    if (fx + fw < 0.999) x1 -= gap / 2;
    if (fy > 0.001) y0 += gap / 2;
    if (fy + fh < 0.999) y1 -= gap / 2;
    const cell = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, cellIndex, photoIndex: collage.order[cellIndex], tilt: 0 };
    if (template.tilt) {
      // チェキ：白い台紙の中に写真（下を広く）。少しだけ傾ける（左右交互）
      const pad = cell.w * 0.05;
      cell.inner = { x: cell.x + pad, y: cell.y + pad, w: cell.w - pad * 2, h: cell.h - pad - cell.w * 0.18 };
      cell.tilt = (cellIndex % 2 === 0 ? -1 : 1) * (2 + (cellIndex % 3)) * (Math.PI / 180);
    }
    return cell;
  });
  return { ...layout, settings: { ...layout.settings, collage }, collage, cells, template };
}

// コラージュのマスの中の写真の位置：zoom 1 ＝マスいっぱい（はみ出た所は切れる）。1 より小さくすると全体が入る
export function placeInCell(rect, photo, crop) {
  const pw = Math.max(1, Number(photo?.width) || 1);
  const ph = Math.max(1, Number(photo?.height) || 1);
  const c = cleanCrop(crop);
  const scale = Math.max(rect.w / pw, rect.h / ph) * c.zoom;
  const drawW = pw * scale;
  const drawH = ph * scale;
  const clampCenter = (value, drawSize, slotSize) => {
    if (drawSize <= slotSize + 0.001) return 0.5;
    const half = slotSize / 2 / drawSize;
    return Math.min(1 - half, Math.max(half, value));
  };
  const cx = clampCenter(c.cx, drawW, rect.w);
  const cy = clampCenter(c.cy, drawH, rect.h);
  return { x: rect.x + rect.w / 2 - cx * drawW, y: rect.y + rect.h / 2 - cy * drawH, w: drawW, h: drawH, cx, cy, zoom: c.zoom };
}

// 全体が入る拡大率（マスいっぱい＝1 に対して）
export function containZoomInCell(rect, photo) {
  const pw = Math.max(1, Number(photo?.width) || 1);
  const ph = Math.max(1, Number(photo?.height) || 1);
  return Math.max(COLLAGE_ZOOM_MIN, Math.min(rect.w / pw, rect.h / ph) / Math.max(rect.w / pw, rect.h / ph));
}

// 押した所のマス（layout の単位の座標）。無ければ -1
export function cellAt(layout, x, y) {
  return layout.cells.findIndex((cell) => x >= cell.x && x <= cell.x + cell.w && y >= cell.y && y <= cell.y + cell.h);
}
