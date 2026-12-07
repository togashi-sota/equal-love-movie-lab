// 写真フレームを canvas に描く・画像に書き出すファイル（2026-12-03新設・推しフォトスタジオ／聖地巡礼の共通部品）。
// 大きさの計算は js/photoFrameModel.js。ここは「描く」だけ。
//
// 決まり：
// ・描くのは「利用者が端末から選んだ写真」と「アプリのオリジナルの飾り（図形・文字）」だけ。外部の画像は canvas に入れない
//   （CORS の回避・無断取得をしない。公式のロゴ・衣装・ジャケットの絵は描かない）
// ・書き出しは canvas から作り直すので、元の写真の撮影データ（位置情報・撮影日時・機種）は入らない。
//   JPEG は念のため、撮影データの区切りが残っていないかを確かめて取り除く（js/seichiPhotoImage.js と同じ処理）
// ・描く順：背景（写真の下）→ 写真 → 前景（フチ・飾り・文字）。動画を飾る（第2段階）ときは、背景と前景だけを別々に描ける
import {
  computeFrameLayout,
  placePhoto,
  exportSize,
  resolvedBackground,
  mixColor,
  hexToRgb,
  readableTextColor,
  textLines,
  formatFrameDate,
  seededRandom,
  BORDER_STEPS,
  EXPORT_MAX_EDGE,
  EXPORT_MAX_PIXELS,
  computeCollageLayout,
  placeInCell,
} from "./photoFrameModel.js";
import { removeJpegMetadataFromBlob } from "./seichiPhotoImage.js";

import { FRAME_FONT, STAMP_FONT, roundRectPath, heartPath, sparklePath, rgba, marginPoints, fitFont } from "./photoFrameShapes.js";
import { isCardFrame, drawCardBackground, drawCardForeground } from "./photoFrameCards.js";

export { FRAME_FONT };

export class PhotoFrameError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "PhotoFrameError";
    this.code = code;
  }
}

export function frameErrorText(error) {
  const code = error?.code ?? "";
  if (code === "too-large") return "画像が大きすぎて作れませんでした。比率を変えるか、別の写真で試してください。";
  if (code === "encode") return "画像を作れませんでした（端末のメモリーが足りない可能性があります）。アプリを開き直して、もう一度試してください。";
  return "画像を作れませんでした。もう一度試してください。";
}

export function slotRadius(frameId, u) {
  return { simple: 0, pink: 3 * u, stage: 1 * u, oshi: 2.5 * u, film: 0.5 * u, card: 2 * u, live: 2.2 * u, oshicard: 3.4 * u, seichi: 0, goods: 0, matome: 2.4 * u }[frameId] ?? 0;
}

function matColor(settings) {
  const bg = resolvedBackground(settings);
  return { simple: bg, pink: "#ffffff", stage: "#0d0618", oshi: "#ffffff", film: "#0e0d10", card: mixColor(bg, "#000000", 0.04), live: "#14081c", oshicard: "#ffffff", seichi: "#ffffff", goods: "#ffffff", matome: "#ffffff" }[settings.frameId] ?? bg;
}

// ---- 背景（写真の下） ----

export function drawFrameBackground(ctx, layout) {
  const s = layout.settings;
  // 【v437】用途のデザインは js/photoFrameCards.js
  if (isCardFrame(s.frameId)) {
    drawCardBackground(ctx, layout);
    return;
  }
  const { width: W, height: H, u, slot } = layout;
  const bg = resolvedBackground(s);
  ctx.save();
  if (s.frameId === "pink") {
    const gradient = ctx.createLinearGradient(0, 0, W, H);
    gradient.addColorStop(0, bg);
    gradient.addColorStop(0.5, mixColor(bg, "#ffffff", 0.55));
    gradient.addColorStop(1, bg);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
    marginPoints(layout, 60, "pink-dots").forEach((p) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, (0.3 + p.r * 0.45) * u, 0, Math.PI * 2);
      ctx.fill();
    });
  } else if (s.frameId === "stage") {
    const gradient = ctx.createLinearGradient(0, 0, 0, H);
    gradient.addColorStop(0, mixColor(bg, "#000000", 0.35));
    gradient.addColorStop(1, mixColor(bg, s.color, 0.28));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, W, H);
    // スポットライトの光（上から下へ広がる円すい）。色は選んだ色とピンクを交互に
    ctx.globalCompositeOperation = "lighter";
    const beams = [0.1, 0.36, 0.64, 0.9];
    beams.forEach((fx, index) => {
      const color = index % 2 === 0 ? s.color : "#ff5fa2";
      const topX = fx * W;
      const spread = 22 * u;
      const lean = (fx - 0.5) * 30 * u;
      const beam = ctx.createLinearGradient(topX, 0, topX, H);
      beam.addColorStop(0, rgba(color, 0.55));
      beam.addColorStop(0.7, rgba(color, 0.08));
      beam.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(topX - 1.2 * u, -u);
      ctx.lineTo(topX + 1.2 * u, -u);
      ctx.lineTo(topX + lean + spread, H);
      ctx.lineTo(topX + lean - spread, H);
      ctx.closePath();
      ctx.fill();
    });
    // 床の光
    const floor = ctx.createRadialGradient(W / 2, H, 0, W / 2, H, W * 0.6);
    floor.addColorStop(0, rgba("#ff5fa2", 0.35));
    floor.addColorStop(1, rgba("#ff5fa2", 0));
    ctx.fillStyle = floor;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = "source-over";
    marginPoints(layout, 34, "stage-sparkles", 1).forEach((p, index) => {
      ctx.fillStyle = index % 3 === 0 ? rgba("#ffd1f0", 0.9) : "rgba(255, 255, 255, 0.85)";
      sparklePath(ctx, p.x, p.y, (0.6 + p.r * 1.4) * u);
      ctx.fill();
    });
  } else if (s.frameId === "oshi") {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = rgba(s.color, 0.32);
    marginPoints(layout, 26, "oshi-hearts", 2.5).forEach((p) => {
      heartPath(ctx, p.x, p.y, (1.6 + p.r * 1.6) * u);
      ctx.fill();
    });
  } else if (s.frameId === "film") {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    // フィルムの穴（上下の余白の中）
    const holeW = 3.2 * u;
    const holeH = 2.2 * u;
    const gap = 3 * u;
    ctx.fillStyle = "rgba(243, 239, 230, 0.88)";
    // 穴の列は、文字の欄を除いた余白（baseMargins）の真ん中
    const rows = [];
    const topBand = layout.baseMargins.t * u;
    const bottomBand = layout.baseMargins.b * u;
    if (topBand >= holeH * 2) rows.push(slot.y - topBand / 2 - holeH / 2);
    if (bottomBand >= holeH * 2) rows.push(slot.y + slot.h + bottomBand / 2 - holeH / 2);
    rows.forEach((y) => {
      for (let x = gap / 2; x + holeW <= W; x += holeW + gap) {
        roundRectPath(ctx, x, y, holeW, holeH, 0.5 * u);
        ctx.fill();
      }
    });
  } else if (s.frameId === "card") {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    // 光が当たったような、うすい虹色の帯（トレカの箔の雰囲気）
    const foil = ctx.createLinearGradient(0, 0, W, H);
    foil.addColorStop(0, "rgba(255, 192, 220, 0.22)");
    foil.addColorStop(0.35, "rgba(255, 255, 255, 0)");
    foil.addColorStop(0.6, "rgba(196, 180, 255, 0.18)");
    foil.addColorStop(1, "rgba(255, 226, 170, 0.24)");
    ctx.fillStyle = foil;
    ctx.fillRect(0, 0, W, H);
  } else {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

// ---- 写真 ----

// entries：[{ source, width, height, rect（無ければ写真の窓）, crop }]
export function drawFramePhotos(ctx, layout, entries) {
  const s = layout.settings;
  const radius = slotRadius(s.frameId, layout.u);
  entries.forEach((entry) => {
    const rect = entry.rect ?? layout.slot;
    ctx.save();
    roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, radius);
    ctx.clip();
    ctx.fillStyle = matColor(s);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    if (entry.source) {
      const place = placePhoto(rect, entry, entry.crop ?? s.crop);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(entry.source, place.x, place.y, place.w, place.h);
    }
    ctx.restore();
  });
}

// ---- 前景（フチ・飾り・文字） ----

function strokeAroundSlot(ctx, rect, radius, offset, lineWidth, style) {
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = style;
  roundRectPath(ctx, rect.x - offset, rect.y - offset, rect.w + offset * 2, rect.h + offset * 2, radius + offset);
  ctx.stroke();
}

function drawRibbon(ctx, x, y, w, color) {
  const dark = mixColor(color, "#000000", 0.22);
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = dark;
  ctx.lineWidth = w * 0.03;
  // しっぽ
  [-1, 1].forEach((side) => {
    ctx.beginPath();
    ctx.moveTo(x + side * w * 0.04, y + w * 0.02);
    ctx.lineTo(x + side * w * 0.2, y + w * 0.36);
    ctx.lineTo(x + side * w * 0.12, y + w * 0.31);
    ctx.lineTo(x + side * w * 0.08, y + w * 0.38);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  });
  // わっか
  [-1, 1].forEach((side) => {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + side * w * 0.55, y - w * 0.32, x + side * w * 0.55, y + w * 0.28, x, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  });
  ctx.fillStyle = mixColor(color, "#ffffff", 0.35);
  ctx.beginPath();
  ctx.ellipse(x, y, w * 0.09, w * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawPearls(ctx, rect, radius, offset, pearl, spacing) {
  const x0 = rect.x - offset;
  const y0 = rect.y - offset;
  const w = rect.w + offset * 2;
  const h = rect.h + offset * 2;
  const r = radius + offset;
  const straight = 2 * (w - 2 * r) + 2 * (h - 2 * r);
  const perimeter = straight + 2 * Math.PI * r;
  const count = Math.max(8, Math.round(perimeter / spacing));
  // 周の長さに沿って等しい間隔で置く（角は円弧）
  const pointAt = (distance) => {
    let d = distance;
    const segments = [
      { len: w - 2 * r, at: (t) => [x0 + r + t, y0] },
      { len: (Math.PI / 2) * r, at: (t) => { const a = -Math.PI / 2 + t / r; return [x0 + w - r + Math.cos(a) * r, y0 + r + Math.sin(a) * r]; } },
      { len: h - 2 * r, at: (t) => [x0 + w, y0 + r + t] },
      { len: (Math.PI / 2) * r, at: (t) => { const a = t / r; return [x0 + w - r + Math.cos(a) * r, y0 + h - r + Math.sin(a) * r]; } },
      { len: w - 2 * r, at: (t) => [x0 + w - r - t, y0 + h] },
      { len: (Math.PI / 2) * r, at: (t) => { const a = Math.PI / 2 + t / r; return [x0 + r + Math.cos(a) * r, y0 + h - r + Math.sin(a) * r]; } },
      { len: h - 2 * r, at: (t) => [x0, y0 + h - r - t] },
      { len: (Math.PI / 2) * r, at: (t) => { const a = Math.PI + t / r; return [x0 + r + Math.cos(a) * r, y0 + r + Math.sin(a) * r]; } },
    ];
    for (const segment of segments) {
      if (d <= segment.len || segment === segments.at(-1)) return segment.at(Math.min(d, segment.len));
      d -= segment.len;
    }
    return [x0, y0];
  };
  for (let i = 0; i < count; i += 1) {
    const [px, py] = pointAt((i / count) * perimeter);
    const gradient = ctx.createRadialGradient(px - pearl * 0.35, py - pearl * 0.35, pearl * 0.1, px, py, pearl);
    gradient.addColorStop(0, "#ffffff");
    gradient.addColorStop(0.7, "#fbeff4");
    gradient.addColorStop(1, "#e9cfdc");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(px, py, pearl, 0, Math.PI * 2);
    ctx.fill();
  }
}

// 文字の欄に、タイトル（大）と日付・場所（小）を描く
function drawTextLines(ctx, layout, lines, { color, subColor, align = "center", glow = "" }) {
  const box = layout.textBox;
  if (!box || lines.length === 0) return;
  const u = layout.u;
  const two = lines.length > 1;
  const titleSize = Math.min(box.h * (two ? 0.46 : 0.6), (layout.settings.frameId === "card" ? 6.4 : 5.6) * u);
  const subSize = Math.min(box.h * (two ? 0.3 : 0.42), 3.6 * u);
  const sizes = lines.map((line) => (line.role === "title" ? titleSize : subSize));
  const gap = two ? box.h * 0.08 : 0;
  const total = sizes.reduce((sum, size) => sum + size, 0) + gap * (lines.length - 1);
  let y = box.y + (box.h - total) / 2;
  const x = align === "left" ? box.x : box.x + box.w / 2;
  ctx.save();
  ctx.textAlign = align;
  ctx.textBaseline = "top";
  if (glow) {
    ctx.shadowColor = glow;
    ctx.shadowBlur = 1.6 * u;
  }
  lines.forEach((line, index) => {
    const weight = line.role === "title" ? 800 : 700;
    const fitted = fitFont(ctx, line.text, weight, sizes[index], FRAME_FONT, box.w);
    ctx.fillStyle = line.role === "title" ? color : subColor;
    ctx.fillText(fitted.text, x, y + (sizes[index] - fitted.size) / 2);
    y += sizes[index] + gap;
  });
  ctx.restore();
}

export function drawFrameForeground(ctx, layout) {
  const s = layout.settings;
  if (isCardFrame(s.frameId)) {
    drawCardForeground(ctx, layout);
    return;
  }
  const { width: W, height: H, u, slot } = layout;
  const radius = slotRadius(s.frameId, u);
  const bg = resolvedBackground(s);
  const line = BORDER_STEPS[s.border] * u;
  let lines = textLines(s);
  ctx.save();
  ctx.lineJoin = "round";
  if (s.frameId === "simple") {
    if (line > 0) strokeAroundSlot(ctx, slot, radius, line / 2, line, s.color);
  } else if (s.frameId === "pink") {
    const white = (0.8 + s.border * 0.45) * u;
    strokeAroundSlot(ctx, slot, radius, white / 2, white, "#ffffff");
    const minMargin = Math.min(layout.margins.l, layout.margins.r, layout.margins.b) * u;
    const pearl = Math.min(0.95 * u, minMargin * 0.16);
    const pearlOffset = Math.min(white + pearl + 1.2 * u, minMargin - pearl - 0.4 * u);
    if (pearl > 0.25 * u && pearlOffset > white) drawPearls(ctx, slot, radius, pearlOffset, pearl, pearl * 2.7);
    // ハート（左上・右下の角）とリボン（上の余白の真ん中。写真の顔の所にかからないよう、余白の中だけ）
    const heart = Math.min(8 * u, minMargin * 1.35);
    ctx.fillStyle = s.color;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 0.5 * u;
    [[slot.x + 0.6 * u, slot.y + 0.6 * u, heart], [slot.x + slot.w - 0.6 * u, slot.y + slot.h - 0.6 * u, heart * 0.8]].forEach(([x, y, size]) => {
      heartPath(ctx, x, y, size);
      ctx.fill();
      ctx.stroke();
    });
    const topSpace = slot.y - (layout.textBox && layout.textBox.y < slot.y ? layout.textBox.h : 0);
    const ribbonW = Math.min(20 * u, topSpace * 1.9);
    if (ribbonW > 4 * u) drawRibbon(ctx, W / 2, Math.max(topSpace * 0.42, ribbonW * 0.3), ribbonW, s.color);
    drawTextLines(ctx, layout, lines, { color: mixColor(s.color, "#3a1028", 0.45), subColor: mixColor(s.color, "#3a1028", 0.3) });
  } else if (s.frameId === "stage") {
    ctx.shadowColor = s.color;
    ctx.shadowBlur = 3.5 * u;
    const glowLine = (0.35 + s.border * 0.4) * u;
    strokeAroundSlot(ctx, slot, radius, glowLine / 2, glowLine, mixColor(s.color, "#ffffff", 0.6));
    strokeAroundSlot(ctx, slot, radius, glowLine / 2, glowLine * 0.6, "#ffffff");
    ctx.shadowBlur = 0;
    // 角のきらめき（写真の角に少しだけかかる）
    ctx.shadowColor = "#ffffff";
    ctx.shadowBlur = 1.5 * u;
    ctx.fillStyle = "#ffffff";
    // 文字の欄が写真のすぐ下・上にあるときは、その近くの角のきらめきを置かない（文字に重ねない）
    const textBelow = layout.textBox && !layout.textBox.over && layout.textBox.y > slot.y;
    const textAbove = layout.textBox && !layout.textBox.over && layout.textBox.y < slot.y;
    const corners = [textAbove ? null : [slot.x + slot.w, slot.y, 3.4], textBelow ? null : [slot.x, slot.y + slot.h, 2.6], textBelow ? null : [slot.x + slot.w - 3 * u, slot.y + slot.h + 0.2 * u, 1.6]].filter(Boolean);
    corners.forEach(([x, y, r]) => {
      sparklePath(ctx, x, y, r * u);
      ctx.fill();
    });
    ctx.shadowBlur = 0;
    drawTextLines(ctx, layout, lines, { color: "#ffffff", subColor: mixColor(s.color, "#ffffff", 0.7), glow: s.color });
  } else if (s.frameId === "oshi") {
    const band = (1 + s.border * 0.7) * u;
    ctx.lineWidth = band;
    ctx.strokeStyle = s.color;
    roundRectPath(ctx, 1.6 * u + band / 2, 1.6 * u + band / 2, W - 3.2 * u - band, H - 3.2 * u - band, 3 * u);
    ctx.stroke();
    strokeAroundSlot(ctx, slot, radius, 0.45 * u, 0.9 * u, "#ffffff");
    strokeAroundSlot(ctx, slot, radius, 1.15 * u, 0.5 * u, s.color);
    // 四すみのハート
    ctx.fillStyle = s.color;
    const corner = Math.min(4.6 * u, Math.min(layout.margins.l, layout.margins.t) * u * 0.62);
    const inset = 1.6 * u + band + corner * 0.7;
    [[inset, inset], [W - inset, inset], [inset, H - inset], [W - inset, H - inset]].forEach(([x, y]) => {
      heartPath(ctx, x, y, corner);
      ctx.fill();
    });
    if (lines.length > 0 && layout.textBox && !layout.textBox.over) {
      // 推しの色の札（文字が読みやすい色を選ぶ）
      const box = layout.textBox;
      const textColor = readableTextColor(s.color);
      ctx.save();
      ctx.font = `800 ${Math.min(box.h * 0.46, 5 * u)}px ${FRAME_FONT}`;
      const widest = Math.max(...lines.map((item) => ctx.measureText(item.text).width));
      const pillW = Math.min(box.w, widest + 8 * u);
      const pillH = box.h * 0.92;
      ctx.fillStyle = s.color;
      roundRectPath(ctx, W / 2 - pillW / 2, box.y + (box.h - pillH) / 2, pillW, pillH, pillH / 2);
      ctx.fill();
      ctx.restore();
      drawTextLines(ctx, { ...layout, textBox: { ...box, x: W / 2 - pillW / 2 + 3 * u, w: pillW - 6 * u } }, lines, { color: textColor, subColor: textColor });
      lines = [];
    } else {
      drawTextLines(ctx, layout, lines, { color: readableTextColor(bg), subColor: readableTextColor(bg) });
    }
  } else if (s.frameId === "film") {
    if (s.border > 0) strokeAroundSlot(ctx, slot, radius, 0.2 * u, (0.15 + s.border * 0.15) * u, "rgba(243, 239, 230, 0.7)");
    // 写真のまわりを少し暗く（フィルムの雰囲気。真ん中の人物は暗くしない）
    ctx.save();
    roundRectPath(ctx, slot.x, slot.y, slot.w, slot.h, radius);
    ctx.clip();
    const vignette = ctx.createRadialGradient(slot.x + slot.w / 2, slot.y + slot.h / 2, Math.min(slot.w, slot.h) * 0.45, slot.x + slot.w / 2, slot.y + slot.h / 2, Math.hypot(slot.w, slot.h) * 0.58);
    vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
    vignette.addColorStop(1, "rgba(20, 8, 0, 0.22)");
    ctx.fillStyle = vignette;
    ctx.fillRect(slot.x, slot.y, slot.w, slot.h);
    // 日付の焼き込み（写真の右下。オレンジの数字）
    if (s.text.show && s.text.date) {
      const stamp = formatFrameDate(s.text.date, "stamp");
      const size = Math.max(2.6 * u, Math.min(slot.w, slot.h) * 0.045);
      ctx.font = `700 ${size}px ${STAMP_FONT}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      const stampX = slot.x + slot.w - size * 0.8;
      const stampY = slot.y + slot.h - size * 0.6;
      ctx.fillStyle = mixColor(s.color, "#fff2c0", 0.25);
      // 薄い影（明るい写真の上でも読めるように）→ 光（フィルムの焼き込みらしさ）の順に重ねる
      ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
      ctx.shadowBlur = size * 0.35;
      ctx.shadowOffsetY = size * 0.05;
      ctx.fillText(stamp, stampX, stampY);
      ctx.shadowOffsetY = 0;
      ctx.shadowColor = rgba(s.color, 0.9);
      ctx.shadowBlur = size * 0.5;
      ctx.fillText(stamp, stampX, stampY);
    }
    ctx.restore();
    // 余白の文字は、日付を焼き込みに出したので、タイトルとメモだけ
    lines = s.text.show ? [s.text.title ? { role: "title", text: s.text.title } : null, s.text.sub ? { role: "sub", text: s.text.sub } : null].filter(Boolean) : [];
    if (layout.textBox && !layout.textBox.over) {
      drawTextLines(ctx, layout, lines, { color: "#f3efe6", subColor: "rgba(243, 239, 230, 0.75)" });
      lines = [];
    }
  } else if (s.frameId === "card") {
    const gold = s.color;
    ctx.strokeStyle = gold;
    ctx.lineWidth = (0.25 + s.border * 0.22) * u;
    roundRectPath(ctx, 2.2 * u, 2.2 * u, W - 4.4 * u, H - 4.4 * u, 2.6 * u);
    ctx.stroke();
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 0.2 * u;
    roundRectPath(ctx, 3.1 * u, 3.1 * u, W - 6.2 * u, H - 6.2 * u, 2 * u);
    ctx.stroke();
    ctx.globalAlpha = 1;
    // 四すみのひし形
    ctx.fillStyle = gold;
    [[2.2 * u, 2.2 * u], [W - 2.2 * u, 2.2 * u], [2.2 * u, H - 2.2 * u], [W - 2.2 * u, H - 2.2 * u]].forEach(([x, y]) => {
      ctx.beginPath();
      ctx.moveTo(x, y - 1.3 * u);
      ctx.lineTo(x + 1.3 * u, y);
      ctx.lineTo(x, y + 1.3 * u);
      ctx.lineTo(x - 1.3 * u, y);
      ctx.closePath();
      ctx.fill();
    });
    strokeAroundSlot(ctx, slot, radius, 0.25 * u, 0.5 * u, "#ffffff");
    strokeAroundSlot(ctx, slot, radius, 0.75 * u, 0.4 * u, gold);
    const box = layout.textBox;
    if (box && !box.over) {
      // 文字の欄の上に、小さな飾りの線ときらめき
      const lineY = box.y + 0.4 * u;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 0.22 * u;
      ctx.beginPath();
      ctx.moveTo(W / 2 - 12 * u, lineY);
      ctx.lineTo(W / 2 - 2.4 * u, lineY);
      ctx.moveTo(W / 2 + 2.4 * u, lineY);
      ctx.lineTo(W / 2 + 12 * u, lineY);
      ctx.stroke();
      ctx.globalAlpha = 1;
      sparklePath(ctx, W / 2, lineY, 1.3 * u);
      ctx.fill();
      drawTextLines(ctx, { ...layout, textBox: { ...box, y: box.y + 1.2 * u, h: box.h - 1.2 * u } }, lines, { color: "#3a2533", subColor: mixColor(gold, "#3a2533", 0.35) });
      lines = [];
    }
  }
  // 写真の上の文字（どのフレームでも：下を少し暗くして白い文字）
  if (lines.length > 0 && layout.textBox?.over) {
    const box = layout.textBox;
    ctx.save();
    roundRectPath(ctx, slot.x, slot.y, slot.w, slot.h, radius);
    ctx.clip();
    const scrim = ctx.createLinearGradient(0, box.y - 4 * u, 0, slot.y + slot.h);
    scrim.addColorStop(0, "rgba(0, 0, 0, 0)");
    scrim.addColorStop(1, "rgba(0, 0, 0, 0.5)");
    ctx.fillStyle = scrim;
    ctx.fillRect(slot.x, box.y - 4 * u, slot.w, slot.y + slot.h - box.y + 4 * u);
    ctx.restore();
    drawTextLines(ctx, layout, lines, { color: "#ffffff", subColor: "rgba(255, 255, 255, 0.88)", align: "left", glow: "rgba(0, 0, 0, 0.5)" });
  } else if (lines.length > 0 && s.frameId === "simple") {
    drawTextLines(ctx, layout, lines, { color: readableTextColor(bg), subColor: mixColor(readableTextColor(bg), bg, 0.3) });
  }
  ctx.restore();
}

// ---- まとめて描く ----

// canvas の 2D に、写真とフレームを描く。layout は computeFrameLayout の結果（長い辺 1000 の単位）。
// pixelWidth：canvas の横の画素数（layout の単位から画素へ拡大する）
export function drawFramedPhoto(ctx, layout, entries, pixelWidth) {
  const k = pixelWidth / layout.width;
  ctx.save();
  ctx.setTransform(k, 0, 0, k, 0, 0);
  drawFrameBackground(ctx, layout);
  drawFramePhotos(ctx, layout, entries);
  drawFrameForeground(ctx, layout);
  ctx.restore();
}

// 「参考の場面と自分の写真を左右に並べた」プレビューの並べ方（画面で見るだけ。書き出しには使わない）。
// 2枚の高さをそろえ、間を少し空ける
export function pairLayout(settings, left, right) {
  const lw = (Math.max(1, left.width) / Math.max(1, left.height)) * 1000;
  const rw = (Math.max(1, right.width) / Math.max(1, right.height)) * 1000;
  const gap = 28;
  const layout = computeFrameLayout({ ...settings, crop: { zoom: 1, cx: 0.5, cy: 0.5 } }, { width: lw + gap + rw, height: 1000 });
  const slot = layout.slot;
  const scale = slot.w / (lw + gap + rw);
  const h = Math.min(slot.h, 1000 * scale);
  const y = slot.y + (slot.h - h) / 2;
  return {
    layout,
    rects: [
      { x: slot.x, y, w: lw * scale, h },
      { x: slot.x + (lw + gap) * scale, y, w: rw * scale, h },
    ],
  };
}

// ---- canvas を作る・画像にする ----

export function createFrameCanvas(width, height) {
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(width, height);
  throw new PhotoFrameError("encode", "canvas が使えない");
}

export function releaseFrameCanvas(canvas) {
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // 手放せなくても困らない
  }
}

async function canvasToBlob(canvas, type, quality) {
  if (typeof canvas.convertToBlob === "function") return canvas.convertToBlob({ type, quality });
  const blob = await new Promise((resolve) => {
    if (typeof canvas.toBlob === "function") canvas.toBlob(resolve, type, quality);
    else resolve(null);
  });
  if (blob) return blob;
  const dataUrl = canvas.toDataURL?.(type, quality);
  if (!dataUrl) throw new PhotoFrameError("encode", "画像を作れない");
  const [, data] = dataUrl.split(",");
  const binary = atob(data ?? "");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

// 日本語の文字を描く前に、アプリの字体（読み込めていれば）を待つ。読み込めなくても端末の字体で描く
export async function loadFrameFonts(doc = globalThis.document) {
  try {
    if (!doc?.fonts?.load) return;
    await Promise.race([
      Promise.all([doc.fonts.load(`800 40px "M PLUS Rounded 1c"`, "あ思い出"), doc.fonts.load(`700 40px "M PLUS Rounded 1c"`, "あ")]),
      new Promise((resolve) => setTimeout(resolve, 1200)),
    ]);
  } catch {
    // 字体が無くても描ける
  }
}

// 画面に見せるプレビューを描く（canvas の大きさは、見せる大きさ×画素の細かさ。重くならないよう長い辺 maxLong まで）
export function renderFramePreview(canvas, settings, image, { maxLong = 1100, companion = null } = {}) {
  let layout;
  let entries;
  if (companion) {
    const pair = pairLayout(settings, companion, image);
    layout = pair.layout;
    entries = [
      { ...companion, rect: pair.rects[0], crop: { zoom: 1, cx: 0.5, cy: 0.5 } },
      { ...image, rect: pair.rects[1], crop: { zoom: 1, cx: 0.5, cy: 0.5 } },
    ];
  } else {
    layout = computeFrameLayout(settings, image);
    entries = [image];
  }
  const scale = maxLong / Math.max(layout.width, layout.height);
  const width = Math.max(1, Math.round(layout.width * scale));
  const height = Math.max(1, Math.round(layout.height * scale));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, width, height);
  drawFramedPhoto(ctx, layout, entries, width);
  return layout;
}

// フレーム付きの画像を書き出す（自分の写真1枚だけ）。image：{ source, width, height }（端末から選んだ写真を読み込んだもの）。
// 戻り値：{ blob, width, height, type }。撮影データは入らない
export async function exportFramedImage(image, settings, { format = "jpeg", quality = 0.92, maxEdge = EXPORT_MAX_EDGE, maxPixels = EXPORT_MAX_PIXELS } = {}) {
  if (!image?.source) throw new PhotoFrameError("no-photo", "写真が無い");
  const layout = computeFrameLayout(settings, image);
  const size = exportSize(layout, image, { maxEdge, maxPixels });
  if (size.width > maxEdge || size.height > maxEdge || size.pixels > maxPixels) throw new PhotoFrameError("too-large", "大きすぎる");
  const type = format === "png" ? "image/png" : "image/jpeg";
  await loadFrameFonts();
  const canvas = createFrameCanvas(size.width, size.height);
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new PhotoFrameError("encode", "2D の描画が使えない");
    if (type === "image/jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, size.width, size.height);
    }
    drawFramedPhoto(ctx, layout, [image], size.width);
    let blob = await canvasToBlob(canvas, type, type === "image/jpeg" ? quality : undefined);
    if (!blob || blob.size === 0) throw new PhotoFrameError("encode", "画像が空");
    if (type === "image/jpeg") blob = await removeJpegMetadataFromBlob(blob);
    return { blob, width: size.width, height: size.height, type };
  } catch (error) {
    if (error instanceof PhotoFrameError) throw error;
    throw new PhotoFrameError("encode", String(error?.message ?? error));
  } finally {
    releaseFrameCanvas(canvas);
  }
}

// 小さな JPEG（アルバムの一覧の縮小画像）を作る
export async function renderFrameThumb(image, settings, { maxLong = 480, quality = 0.82 } = {}) {
  const layout = computeFrameLayout(settings, image);
  const scale = maxLong / Math.max(layout.width, layout.height);
  const width = Math.max(1, Math.round(layout.width * scale));
  const height = Math.max(1, Math.round(layout.height * scale));
  const canvas = createFrameCanvas(width, height);
  try {
    const ctx = canvas.getContext("2d");
    drawFramedPhoto(ctx, layout, [image], width);
    let blob = await canvasToBlob(canvas, "image/jpeg", quality);
    blob = await removeJpegMetadataFromBlob(blob);
    // thumb・thumbWidth・thumbHeight は、作品を保存する所（js/photoStudioStore.js の addWork・updateWork）にそのまま渡せる名前
    return { blob, width, height, thumb: blob, thumbWidth: width, thumbHeight: height };
  } finally {
    releaseFrameCanvas(canvas);
  }
}

// 写真を小さくした canvas（プレビュー・フレームの見本を速く描くため）
export function scaledImage(image, maxLong) {
  const scale = Math.min(1, maxLong / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = createFrameCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image.source, 0, 0, width, height);
  return { source: canvas, width, height, release: () => releaseFrameCanvas(canvas) };
}

// PNG の中に、撮影データ・文の区切り（eXIf・tEXt・iTXt・zTXt）が無いか（テスト・確かめ用）
export async function pngHasMetadata(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = (bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    if (["eXIf", "tEXt", "iTXt", "zTXt"].includes(type)) return true;
    if (type === "IEND") return false;
    offset += 12 + (length >>> 0);
  }
  return false;
}

// ---- コラージュ（2〜4枚）。2026-12-03 第2段階 ----

// マスに写真を描く。images：写真の配列（作品の写真の順）。selected：選んでいるマス（画面のプレビューだけ枠を出す）
export function drawCollageCells(ctx, layout, images, { selected = -1 } = {}) {
  const s = layout.settings;
  const radius = slotRadius(s.frameId, layout.u) * 0.6;
  layout.cells.forEach((cell) => {
    const image = images[cell.photoIndex];
    const crop = layout.collage.crops[cell.photoIndex];
    ctx.save();
    if (cell.tilt) {
      // チェキ：白い台紙（影つき）を少し傾けて置き、その中に写真
      ctx.translate(cell.x + cell.w / 2, cell.y + cell.h / 2);
      ctx.rotate(cell.tilt);
      ctx.translate(-(cell.x + cell.w / 2), -(cell.y + cell.h / 2));
      ctx.shadowColor = "rgba(40, 10, 30, 0.28)";
      ctx.shadowBlur = layout.u * 1.6;
      ctx.shadowOffsetY = layout.u * 0.4;
      ctx.fillStyle = "#ffffff";
      roundRectPath(ctx, cell.x, cell.y, cell.w, cell.h, layout.u * 0.6);
      ctx.fill();
      ctx.shadowColor = "transparent";
    }
    const rect = cell.inner ?? cell;
    roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, cell.inner ? layout.u * 0.3 : radius);
    ctx.clip();
    ctx.fillStyle = matColor(s);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    if (image?.source) {
      const place = placeInCell(rect, image, crop);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image.source, place.x, place.y, place.w, place.h);
    }
    ctx.restore();
    if (selected === cell.cellIndex) {
      ctx.save();
      if (cell.tilt) {
        ctx.translate(cell.x + cell.w / 2, cell.y + cell.h / 2);
        ctx.rotate(cell.tilt);
        ctx.translate(-(cell.x + cell.w / 2), -(cell.y + cell.h / 2));
      }
      ctx.strokeStyle = "#ff4f96";
      ctx.lineWidth = layout.u * 0.8;
      ctx.setLineDash([layout.u * 2, layout.u * 1.2]);
      ctx.strokeRect(rect.x + layout.u * 0.4, rect.y + layout.u * 0.4, rect.w - layout.u * 0.8, rect.h - layout.u * 0.8);
      ctx.restore();
    }
  });
}

export function drawCollage(ctx, layout, images, pixelWidth, options = {}) {
  const k = pixelWidth / layout.width;
  ctx.save();
  ctx.setTransform(k, 0, 0, k, 0, 0);
  drawFrameBackground(ctx, layout);
  drawCollageCells(ctx, layout, images, options);
  drawFrameForeground(ctx, layout);
  ctx.restore();
}

export function renderCollagePreview(canvas, settings, images, { maxLong = 1100, selected = -1 } = {}) {
  const layout = computeCollageLayout(settings);
  const scale = maxLong / Math.max(layout.width, layout.height);
  const width = Math.max(1, Math.round(layout.width * scale));
  const height = Math.max(1, Math.round(layout.height * scale));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, width, height);
  drawCollage(ctx, layout, images, width, { selected });
  return layout;
}

// コラージュを書き出す（長い辺 2048px・420万画素まで。撮影データなし）
export async function exportCollageImage(images, settings, { format = "jpeg", quality = 0.92, maxEdge = EXPORT_MAX_EDGE, maxPixels = EXPORT_MAX_PIXELS } = {}) {
  if (!images?.length || images.some((image) => !image?.source)) throw new PhotoFrameError("no-photo", "写真が無い");
  const layout = computeCollageLayout(settings);
  const shortRatio = Math.min(layout.width, layout.height) / Math.max(layout.width, layout.height);
  let longEdge = Math.min(maxEdge, Math.floor(Math.sqrt(maxPixels / shortRatio)));
  const shortEdge = Math.max(1, Math.round(longEdge * shortRatio));
  const width = layout.width >= layout.height ? longEdge : shortEdge;
  const height = layout.width >= layout.height ? shortEdge : longEdge;
  const type = format === "png" ? "image/png" : "image/jpeg";
  await loadFrameFonts();
  const canvas = createFrameCanvas(width, height);
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new PhotoFrameError("encode", "2D の描画が使えない");
    drawCollage(ctx, layout, images, width);
    let blob = await canvasToBlob(canvas, type, type === "image/jpeg" ? quality : undefined);
    if (!blob || blob.size === 0) throw new PhotoFrameError("encode", "画像が空");
    if (type === "image/jpeg") blob = await removeJpegMetadataFromBlob(blob);
    return { blob, width, height, type };
  } catch (error) {
    if (error instanceof PhotoFrameError) throw error;
    throw new PhotoFrameError("encode", String(error?.message ?? error));
  } finally {
    releaseFrameCanvas(canvas);
  }
}

export async function renderCollageThumb(images, settings, { maxLong = 480, quality = 0.82 } = {}) {
  const canvas = createFrameCanvas(1, 1);
  try {
    renderCollagePreview(canvas, settings, images, { maxLong });
    let blob = await canvasToBlob(canvas, "image/jpeg", quality);
    blob = await removeJpegMetadataFromBlob(blob);
    return { blob, width: canvas.width, height: canvas.height, thumb: blob, thumbWidth: canvas.width, thumbHeight: canvas.height };
  } finally {
    releaseFrameCanvas(canvas);
  }
}

// 動いている動画のまわりに飾るとき：背景（写真の下）か前景（写真の上）だけを描く。layers："back" ／ "front"
export function renderFrameLayer(canvas, settings, media, layer, { maxLong = 1100 } = {}) {
  const layout = computeFrameLayout(settings, media);
  const scale = maxLong / Math.max(layout.width, layout.height);
  const width = Math.max(1, Math.round(layout.width * scale));
  const height = Math.max(1, Math.round(layout.height * scale));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.setTransform(width / layout.width, 0, 0, width / layout.width, 0, 0);
  if (layer === "back") {
    drawFrameBackground(ctx, layout);
    drawFramePhotos(ctx, layout, [{ ...media, source: media.poster ?? null }]);
  } else drawFrameForeground(ctx, layout);
  ctx.restore();
  return layout;
}
