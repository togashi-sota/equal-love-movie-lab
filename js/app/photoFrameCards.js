// 用途のデザイン（ライブ参戦記念・推しメンカード・聖地巡礼の記念・グッズの記録・推し活まとめ）を canvas に描くファイル（2026-12-04 v437 新設）。
// 大きさ・文字の行は js/photoFrameModel.js（frameMargins・cardLines）。ここは「背景」と「前景（飾り・文字）」を描くだけ。
// 決まり：
// ・どれもアプリのオリジナルの図形と文字だけ（公式のロゴ・グッズの意匠・メンバーの画像・チケットの本物の柄は描かない）
// ・飾りは写真の真ん中にかけない（余白・写真の角・文字の欄の中だけ）。空の欄は出さない（cardLines が行を作らない）
// ・同じ設定なら毎回同じ位置に描く（seededRandom）。プレビューと書き出しで見た目が同じ（大きさの単位 u）
import { cardLines, CARD_LINE_HEIGHTS, isPurposeFrame, mixColor, readableTextColor, resolvedBackground, seededRandom } from "./photoFrameModel.js";
import { FRAME_FONT, roundRectPath, heartPath, sparklePath, rgba, marginPoints, fitFont } from "./photoFrameShapes.js";

export const isCardFrame = isPurposeFrame;

// 推しメンカードの色（複数のメンバー・箱推しのときは palette の色を並べる）
function cardPalette(settings) {
  const palette = Array.isArray(settings.palette) ? settings.palette.filter((color) => /^#[0-9a-f]{6}$/i.test(color)) : [];
  return palette.length >= 2 ? palette : [settings.color];
}

function fillPaletteGradient(ctx, x, y, w, h, palette, fallback) {
  if (palette.length < 2) {
    ctx.fillStyle = fallback;
    return;
  }
  const gradient = ctx.createLinearGradient(x, y, x + w, y + h);
  palette.forEach((color, index) => gradient.addColorStop(index / (palette.length - 1), color));
  ctx.fillStyle = gradient;
}

// ---- 背景（写真の下） ----
export function drawCardBackground(ctx, layout) {
  const s = layout.settings;
  const { width: W, height: H, u, slot } = layout;
  const bg = resolvedBackground(s);
  ctx.save();
  if (s.frameId === "live") {
    // まわり：淡いピンク。チケットの台紙：濃い紫（推しの色を少し混ぜる）
    const outer = ctx.createLinearGradient(0, 0, W, H);
    outer.addColorStop(0, mixColor(s.color, "#ffffff", 0.78));
    outer.addColorStop(1, mixColor("#c9a8e8", "#ffffff", 0.55));
    ctx.fillStyle = outer;
    ctx.fillRect(0, 0, W, H);
    const panel = ctx.createLinearGradient(0, 0, W * 0.4, H);
    panel.addColorStop(0, mixColor(bg, s.color, 0.28));
    panel.addColorStop(1, bg);
    ctx.fillStyle = panel;
    roundRectPath(ctx, 2.2 * u, 2.2 * u, W - 4.4 * u, H - 4.4 * u, 3 * u);
    ctx.fill();
    // 台紙の上のステージの光（写真の窓の外だけ。写真はこのあとで上に描く）
    ctx.globalCompositeOperation = "lighter";
    [0.18, 0.82].forEach((fx, index) => {
      const beam = ctx.createRadialGradient(fx * W, 2.2 * u, 0, fx * W, 2.2 * u, W * 0.55);
      beam.addColorStop(0, rgba(index === 0 ? s.color : "#b26bff", 0.32));
      beam.addColorStop(1, rgba(index === 0 ? s.color : "#b26bff", 0));
      ctx.fillStyle = beam;
      ctx.fillRect(2.2 * u, 2.2 * u, W - 4.4 * u, H - 4.4 * u);
    });
    ctx.globalCompositeOperation = "source-over";
  } else if (s.frameId === "oshicard") {
    const palette = cardPalette(s);
    fillPaletteGradient(ctx, 0, 0, W, H, palette, s.color);
    ctx.fillRect(0, 0, W, H);
    // 内側の台紙（推しの色を淡くした色）
    ctx.fillStyle = "#ffffff";
    roundRectPath(ctx, 1.8 * u, 1.8 * u, W - 3.6 * u, H - 3.6 * u, 4 * u);
    ctx.fill();
    ctx.fillStyle = s.bg || mixColor(palette[0], "#ffffff", 0.86);
    roundRectPath(ctx, 2.6 * u, 2.6 * u, W - 5.2 * u, H - 5.2 * u, 3.4 * u);
    ctx.fill();
    // 余白のハートと星（写真・文字の欄の上には置かない）
    marginPoints(layout, 22, "oshicard-hearts", 2.2).forEach((p, index) => {
      ctx.fillStyle = rgba(palette[index % palette.length], 0.38);
      if (index % 3 === 0) sparklePath(ctx, p.x, p.y, (0.9 + p.r) * u);
      else heartPath(ctx, p.x, p.y, (1.4 + p.r * 1.4) * u);
      ctx.fill();
    });
  } else if (s.frameId === "seichi") {
    // はがき：生成りの紙と、まわりの斜めの帯（エアメールふう。色はピンクと選んだ色）
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    const stripe = 1.5 * u;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.rect(stripe, stripe, W - stripe * 2, H - stripe * 2);
    ctx.clip("evenodd");
    const step = 4.2 * u;
    for (let i = -Math.ceil(H / step); i < Math.ceil((W + H) / step); i += 1) {
      ctx.fillStyle = i % 2 === 0 ? rgba(s.color, 0.75) : rgba("#ff8fb8", 0.75);
      ctx.beginPath();
      ctx.moveTo(i * step, 0);
      ctx.lineTo(i * step + step * 0.5, 0);
      ctx.lineTo(i * step + step * 0.5 - H, H);
      ctx.lineTo(i * step - H, H);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    // 写真の白い台紙と影
    ctx.save();
    ctx.shadowColor = "rgba(60, 40, 20, 0.22)";
    ctx.shadowBlur = 1.6 * u;
    ctx.shadowOffsetY = 0.4 * u;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(slot.x - 1.2 * u, slot.y - 1.2 * u, slot.w + 2.4 * u, slot.h + 2.4 * u);
    ctx.restore();
  } else if (s.frameId === "goods") {
    // 方眼のノート
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = rgba(s.color, 0.16);
    ctx.lineWidth = 0.18 * u;
    for (let x = 0; x <= W; x += 4 * u) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y <= H; y += 4 * u) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.save();
    ctx.shadowColor = "rgba(80, 30, 60, 0.22)";
    ctx.shadowBlur = 1.8 * u;
    ctx.shadowOffsetY = 0.5 * u;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(slot.x - 1.6 * u, slot.y - 1.6 * u, slot.w + 3.2 * u, slot.h + 3.2 * u);
    ctx.restore();
  } else {
    // matome：淡いピンクに水玉
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = rgba(s.color, 0.12);
    const gap = 5 * u;
    for (let y = gap / 2, row = 0; y < H; y += gap, row += 1) {
      for (let x = row % 2 === 0 ? gap / 2 : gap; x < W; x += gap) {
        ctx.beginPath();
        ctx.arc(x, y, 0.55 * u, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

// ---- 文字 ----
// box の中に行を縦に並べる。theme：{ align, colors: { label, title, meta, member, note }, pill（推しメンの札の色）, labelPill（見出しを札にする色） }
function drawCardText(ctx, layout, box, lines, theme) {
  if (!box || lines.length === 0) return;
  const u = layout.u;
  const heights = lines.map((line) => CARD_LINE_HEIGHTS[line.role] * u);
  const gap = 1.3 * u;
  const total = heights.reduce((sum, value) => sum + value, 0) + gap * (lines.length - 1);
  let y = box.y + Math.max(0, (box.h - total) / 2);
  const align = theme.align ?? "left";
  const x = align === "left" ? box.x : box.x + box.w / 2;
  ctx.save();
  ctx.textBaseline = "middle";
  lines.forEach((line, index) => {
    const height = heights[index];
    const size = { label: 2.5, title: 5.2, meta: 3.1, member: 3.4, name: 4.6, note: 3 }[line.role] * u;
    const weight = { label: 800, title: 800, meta: 700, member: 800, name: 900, note: 600 }[line.role];
    const center = y + height / 2;
    if (((line.role === "member" || line.role === "name") && theme.pill) || (line.role === "label" && theme.labelPill)) {
      // 札：文字の幅に合わせた丸い帯（推しの色）。文字は読みやすい色
      const fill = line.role === "label" ? theme.labelPill : theme.pill;
      const fitted = fitFont(ctx, line.text, weight, size, FRAME_FONT, box.w - 4 * u);
      const textWidth = ctx.measureText(fitted.text).width;
      const pillW = Math.min(box.w, textWidth + (line.role === "name" ? 7 : 4.4) * u);
      const pillH = Math.min(height, fitted.size * 1.75);
      const left = align === "left" ? box.x : x - pillW / 2;
      if (Array.isArray(fill)) {
        fillPaletteGradient(ctx, left, center, pillW, 0, fill, fill[0]);
      } else ctx.fillStyle = fill;
      roundRectPath(ctx, left, center - pillH / 2, pillW, pillH, pillH / 2);
      ctx.fill();
      ctx.fillStyle = readableTextColor(Array.isArray(fill) ? fill[0] : fill);
      ctx.textAlign = "center";
      ctx.fillText(fitted.text, left + pillW / 2, center);
    } else {
      const fitted = fitFont(ctx, line.text, weight, size, FRAME_FONT, box.w);
      ctx.fillStyle = theme.colors[line.role];
      ctx.textAlign = align;
      ctx.fillText(fitted.text, x, center);
    }
    y += height + gap;
  });
  ctx.restore();
}

function drawBow(ctx, x, y, w, color) {
  const dark = mixColor(color, "#000000", 0.2);
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = dark;
  ctx.lineWidth = w * 0.03;
  [-1, 1].forEach((side) => {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + side * w * 0.55, y - w * 0.32, x + side * w * 0.55, y + w * 0.28, x, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + side * w * 0.04, y + w * 0.02);
    ctx.lineTo(x + side * w * 0.18, y + w * 0.34);
    ctx.lineTo(x + side * w * 0.08, y + w * 0.3);
    ctx.closePath();
    ctx.fill();
  });
  ctx.fillStyle = mixColor(color, "#ffffff", 0.35);
  ctx.beginPath();
  ctx.ellipse(x, y, w * 0.09, w * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ---- 前景（フチ・飾り・文字） ----
export function drawCardForeground(ctx, layout) {
  const s = layout.settings;
  const { width: W, height: H, u, slot } = layout;
  const lines = cardLines(s);
  const box = layout.textBox && !layout.textBox.over ? layout.textBox : null;
  ctx.save();
  ctx.lineJoin = "round";
  if (s.frameId === "live") {
    // 写真のまわり：ネオンの線
    ctx.save();
    ctx.shadowColor = s.color;
    ctx.shadowBlur = 2.2 * u;
    ctx.strokeStyle = mixColor(s.color, "#ffffff", 0.35);
    ctx.lineWidth = (0.4 + s.border * 0.2) * u;
    roundRectPath(ctx, slot.x - 0.5 * u, slot.y - 0.5 * u, slot.w + u, slot.h + u, 2.6 * u);
    ctx.stroke();
    ctx.restore();
    // 切り取り線と、左右の半円の切れ込み（チケットらしさ）
    const cutY = slot.y + slot.h + 1.6 * u;
    if (box) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
      ctx.lineWidth = 0.3 * u;
      ctx.setLineDash([1 * u, 0.9 * u]);
      ctx.beginPath();
      ctx.moveTo(5 * u, cutY);
      ctx.lineTo(W - 5 * u, cutY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = mixColor(s.color, "#ffffff", 0.78);
      [2.2 * u, W - 2.2 * u].forEach((cx) => {
        ctx.beginPath();
        ctx.arc(cx, cutY, 1.6 * u, 0, Math.PI * 2);
        ctx.fill();
      });
      // 右はしの、バーコードふうの線（飾り。読み取れる記号ではない）
      const random = seededRandom("live-bars");
      const barsW = Math.min(11 * u, box.w * 0.22);
      const barsH = Math.min(box.h * 0.62, 9 * u);
      const barsTop = cutY + (H - 2.2 * u - cutY - barsH) / 2;
      let bx = box.x + box.w - barsW;
      ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
      while (bx < box.x + box.w) {
        const bw = (0.25 + random() * 0.55) * u;
        ctx.fillRect(bx, barsTop, bw, barsH);
        bx += bw + (0.3 + random() * 0.5) * u;
      }
      drawCardText(ctx, layout, { ...box, y: cutY + 0.6 * u, h: H - 2.6 * u - cutY - 0.6 * u, w: box.w - barsW - 2.4 * u }, lines, {
        align: "left",
        colors: { label: mixColor(s.color, "#ffffff", 0.35), title: "#ffffff", meta: "rgba(255, 255, 255, 0.8)", note: "rgba(255, 255, 255, 0.88)" },
        pill: s.color,
      });
    }
    // 台紙の角のきらめき（台紙の外の余白）
    ctx.fillStyle = "#ffffff";
    [[W - 2.2 * u, 2.2 * u, 2.4], [2.2 * u, H * 0.42, 1.5]].forEach(([x, y, r]) => {
      sparklePath(ctx, x, y, r * u);
      ctx.fill();
    });
  } else if (s.frameId === "oshicard") {
    const palette = cardPalette(s);
    const radius = 3.4 * u;
    roundRectPath(ctx, slot.x - 0.45 * u, slot.y - 0.45 * u, slot.w + 0.9 * u, slot.h + 0.9 * u, radius + 0.45 * u);
    ctx.lineWidth = 0.9 * u;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    roundRectPath(ctx, slot.x - 1.2 * u, slot.y - 1.2 * u, slot.w + 2.4 * u, slot.h + 2.4 * u, radius + 1.2 * u);
    ctx.lineWidth = (0.35 + s.border * 0.18) * u;
    fillPaletteGradient(ctx, slot.x, slot.y, slot.w, slot.h, palette, s.color);
    ctx.strokeStyle = ctx.fillStyle;
    ctx.stroke();
    // 写真の角のハート（左上・右下）と、上の余白のリボン
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 0.5 * u;
    [[slot.x + 0.4 * u, slot.y + 0.4 * u, 6.4 * u, palette[0]], [slot.x + slot.w - 0.4 * u, slot.y + slot.h - 0.4 * u, 5 * u, palette[palette.length - 1]]].forEach(([x, y, size, color]) => {
      ctx.fillStyle = color;
      heartPath(ctx, x, y, size);
      ctx.fill();
      ctx.stroke();
    });
    const topSpace = slot.y - 2.6 * u;
    if (topSpace > 3 * u) drawBow(ctx, W / 2, 2.6 * u + topSpace * 0.5, Math.min(16 * u, topSpace * 2.2), palette[0]);
    if (box) {
      const dark = mixColor(palette[0], "#3a1028", 0.6);
      drawCardText(ctx, layout, box, lines, { align: "center", colors: { meta: dark, note: dark, title: dark }, pill: palette.length >= 2 ? palette : palette[0] });
    }
  } else if (s.frameId === "seichi") {
    // 消印ふうのスタンプ（文字の欄の右。オリジナルの図形と文字）
    const stampR = box ? Math.min(7 * u, box.h * 0.46) : 0;
    let textW = box ? box.w : 0;
    if (box && stampR > 3.2 * u) {
      const cx = box.x + box.w - stampR - 0.4 * u;
      const cy = box.y + box.h / 2;
      textW = box.w - stampR * 2 - 2.4 * u;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.16);
      ctx.strokeStyle = rgba(s.color, 0.85);
      ctx.lineWidth = 0.35 * u;
      ctx.setLineDash([0.9 * u, 0.5 * u]);
      ctx.beginPath();
      ctx.arc(0, 0, stampR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(0, 0, stampR * 0.78, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = rgba(s.color, 0.9);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `800 ${stampR * 0.3}px ${FRAME_FONT}`;
      ctx.fillText("聖地巡礼", 0, s.text.date ? -stampR * 0.18 : 0);
      if (s.text.date) {
        ctx.font = `700 ${stampR * 0.22}px ${FRAME_FONT}`;
        ctx.fillText(s.text.date.replaceAll("-", "."), 0, stampR * 0.24);
      }
      ctx.restore();
    }
    if (box) {
      // 見出しはスタンプと同じ言葉なので、スタンプがあるときは出さない
      const shown = stampR > 3.2 * u ? lines.filter((line) => line.role !== "label") : lines;
      drawCardText(ctx, layout, { ...box, w: textW }, shown, {
        align: "left",
        colors: { label: s.color, title: "#3a2a22", meta: mixColor(s.color, "#3a2a22", 0.45), note: "#5a4a40" },
      });
    }
  } else if (s.frameId === "goods") {
    // マスキングテープ（写真の上の角に少しかかる）
    const tapeW = Math.min(16 * u, slot.w * 0.32);
    const tapeH = 3.6 * u;
    [[slot.x + tapeW * 0.15, slot.y - 0.4 * u, -0.5], [slot.x + slot.w - tapeW * 0.15, slot.y - 0.4 * u, 0.5]].forEach(([cx, cy, angle]) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.fillStyle = rgba(mixColor(s.color, "#ffffff", 0.35), 0.78);
      ctx.fillRect(-tapeW / 2, -tapeH / 2, tapeW, tapeH);
      ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
      for (let x = -tapeW / 2 + u; x < tapeW / 2; x += 2.4 * u) ctx.fillRect(x, -tapeH / 2, 0.9 * u, tapeH);
      ctx.restore();
    });
    if (box) {
      drawCardText(ctx, layout, box, lines, {
        align: "left",
        colors: { title: "#3a2533", meta: mixColor(s.color, "#3a2533", 0.5), note: "#5a4050" },
        labelPill: s.color,
      });
    }
  } else {
    // matome：写真の白いふち・角のハート・見出し
    if (!layout.cells) {
      roundRectPath(ctx, slot.x - 0.6 * u, slot.y - 0.6 * u, slot.w + 1.2 * u, slot.h + 1.2 * u, 3 * u);
      ctx.lineWidth = 1.2 * u;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
    }
    ctx.fillStyle = s.color;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 0.45 * u;
    [[W - 3.4 * u, H - 3.4 * u, 4.2 * u], [3.2 * u, H - 3.2 * u, 3 * u]].forEach(([x, y, size]) => {
      heartPath(ctx, x, y, size);
      ctx.fill();
      ctx.stroke();
    });
    if (box) {
      drawCardText(ctx, layout, box, lines, {
        align: "center",
        colors: { label: s.color, title: "#3a2533", meta: mixColor(s.color, "#3a2533", 0.5), note: "#5a4050" },
      });
    }
  }
  ctx.restore();
}
