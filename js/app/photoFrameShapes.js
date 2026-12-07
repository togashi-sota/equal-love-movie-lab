// 写真フレームの「図形・文字」の小さな道具（2026-12-04 v437 で js/photoFrameRender.js から分けた）。
// 描く所（js/photoFrameRender.js・用途のデザインの js/photoFrameCards.js）の両方で使う。DOM は使わない（canvas の 2D だけ）。
import { hexToRgb, seededRandom } from "./photoFrameModel.js";

export const FRAME_FONT = '"M PLUS Rounded 1c", "Hiragino Maru Gothic ProN", "Hiragino Sans", "Yu Gothic", "Meiryo", "Noto Sans JP", sans-serif';
export const STAMP_FONT = '"Courier New", "Menlo", "Consolas", monospace';

// ---- 図形 ----

export function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

export function heartPath(ctx, x, y, size) {
  const t = size / 2;
  ctx.beginPath();
  ctx.moveTo(x, y + t * 0.85);
  ctx.bezierCurveTo(x - t * 1.25, y + t * 0.05, x - t * 0.85, y - t * 1.05, x, y - t * 0.38);
  ctx.bezierCurveTo(x + t * 0.85, y - t * 1.05, x + t * 1.25, y + t * 0.05, x, y + t * 0.85);
  ctx.closePath();
}

export function sparklePath(ctx, x, y, r) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + r * 0.12, y - r * 0.12, x + r, y);
  ctx.quadraticCurveTo(x + r * 0.12, y + r * 0.12, x, y + r);
  ctx.quadraticCurveTo(x - r * 0.12, y + r * 0.12, x - r, y);
  ctx.quadraticCurveTo(x - r * 0.12, y - r * 0.12, x, y - r);
  ctx.closePath();
}

export function rgba(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// 写真の窓の外（余白）に、乱数で飾りの点を置く。窓の近く・文字の欄の上には置かない（文字が読めなくならないように）
export function marginPoints(layout, count, seed, keepOut = 1.5) {
  const random = seededRandom(seed);
  const { width, height, slot, u } = layout;
  const text = layout.textBox && !layout.textBox.over ? layout.textBox : null;
  const points = [];
  for (let i = 0; i < count * 6 && points.length < count; i += 1) {
    const x = random() * width;
    const y = random() * height;
    const r = random();
    const inside = x > slot.x - keepOut * u && x < slot.x + slot.w + keepOut * u && y > slot.y - keepOut * u && y < slot.y + slot.h + keepOut * u;
    const onText = text && x > text.x - 2 * u && x < text.x + text.w + 2 * u && y > text.y - 2 * u && y < text.y + text.h + 2 * u;
    if (!inside && !onText) points.push({ x, y, r });
  }
  return points;
}

export function fitFont(ctx, text, weight, size, family, maxWidth, minScale = 0.62) {
  let current = size;
  ctx.font = `${weight} ${current}px ${family}`;
  while (ctx.measureText(text).width > maxWidth && current > size * minScale) {
    current *= 0.92;
    ctx.font = `${weight} ${current}px ${family}`;
  }
  if (ctx.measureText(text).width <= maxWidth) return { text, size: current };
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return { text: `${cut}…`, size: current };
}

