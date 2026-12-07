// 推しフォトスタジオの「動画」（2026-12-03新設・第2段階）。開いたときだけ読み込む。入口ごと隠すときは js/photoStudioFeatures.js。
//
// 決まり：
// ・動画は端末の中だけ。Firebase・外部へ送らない。動画そのものは加工・変換・圧縮しない（フレームは再生画面のまわりに重ねるだけ）
// ・A「選んで再生・飾る」は一時的（object URL。アプリを閉じると消える）。B「アルバムに保存」は利用者が押したときだけ。
//   保存の前に navigator.storage.estimate() で空きを見積もり、足りなそう・大きすぎるときは「保存しない」を選べるようにする。
//   見積もりは保証ではないので、実際の保存の失敗も正しく出す（成功しなかったものを「保存しました」と出さない）
// ・再生できない形式（例：Android の Chrome・PC で iPhone の HEVC の動画）は、理由を分かりやすく出す
// ・音の出る動画を再生したら、連続再生などのほかの音を止める（js/playbackCoordinator.js）。動画を閉じても、音楽を勝手に再開しない
// ・動画から1コマ：自分で取り込んだ端末の中の動画だけ。一時停止した場面を canvas に描いて写真にする（撮影データなし）
// ・フレーム付きの動画の書き出しは未対応（理由は VIDEO_EXPORT_NOTE と PHOTO_LOG.md）
import { registerPlaybackStopper, notifyPlaybackStarting } from "./playbackCoordinator.js";
import { fitWithin, removeJpegMetadataFromBlob } from "./seichiPhotoImage.js";
import { createFrameCanvas, releaseFrameCanvas } from "./photoFrameRender.js";

export const VIDEO_MAX_INPUT_BYTES = 2 * 1024 * 1024 * 1024; // これより大きいファイルは開かない（2GB）
export const VIDEO_SAVE_WARN_BYTES = 200 * 1024 * 1024; // これより大きい動画は「大きい」と知らせてから保存
export const VIDEO_SAVE_MAX_BYTES = 500 * 1024 * 1024; // これより大きい動画はアルバムに保存しない（端末の容量・iPhone のメモリーのため）
export const VIDEO_SAVE_MARGIN_BYTES = 100 * 1024 * 1024; // 保存したあとも残しておきたい空き
export const VIDEO_PLAYBACK_KEY = "photoStudioVideo";
export const VIDEO_EXPORT_NOTE =
  "フレーム付きの動画の書き出しは、まだできません（端末によって作れる動画の形式・処理の重さが大きく違い、安定して作れないため）。飾った動画はアプリの中で再生して楽しめます。残したいときは、画面の録画・スクリーンショットや［この場面を写真にする］を使ってください。";
export const VIDEO_SHARE_NOTE = "共有するときは、公演・会場の撮影と公開のルールと、ほかの人が写っていないかを確かめてください。";

const VIDEO_NAME_PATTERN = /\.(mp4|m4v|mov|webm|3gp|3g2|mkv|avi|qt)$/i;

export class StudioVideoError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "StudioVideoError";
    this.code = code;
  }
}

export function videoErrorText(error) {
  const code = error?.code ?? "";
  if (code === "not-video") return "動画のファイルではないようです。端末の写真・ファイルから動画を選んでください。";
  if (code === "too-large") return "動画が大きすぎるため開けませんでした（2GB まで）。";
  if (code === "unsupported")
    return "この端末のブラウザでは再生できない形式の動画です（例：iPhone で撮った HEVC〈高効率〉の動画を、Android・パソコンで開いたとき）。撮った端末で開くか、端末の写真アプリで「互換性優先」の形式にしたものを選んでください。元の動画はそのままです。";
  if (code === "timeout") return "動画を読み込めませんでした（時間がかかりすぎました）。短い動画で試すか、アプリを開き直してください。";
  if (code === "grab") return "この動画からは場面を写真にできませんでした（端末の動画の形式によっては描けません）。端末のスクリーンショットを使ってください。";
  return "動画を開けませんでした。別の動画で試してください。";
}

// ファイルを確かめる（開く前に分かることだけ）
export function checkVideoFile(file, probe = typeof document !== "undefined" ? document.createElement("video") : null) {
  if (!file || typeof file.size !== "number" || file.size === 0) return { ok: false, code: "not-video" };
  const type = String(file.type || "").toLowerCase();
  const name = String(file.name || "");
  if (type && !type.startsWith("video/")) return { ok: false, code: "not-video" };
  if (!type && name && !VIDEO_NAME_PATTERN.test(name)) return { ok: false, code: "not-video" };
  if (file.size > VIDEO_MAX_INPUT_BYTES) return { ok: false, code: "too-large" };
  // canPlayType："probably" ／ "maybe" ／ ""（"" でも、形式の名前が分からないだけのことがあるので、実際に読んで確かめる）
  const canPlay = type && probe?.canPlayType ? probe.canPlayType(type) : "";
  return { ok: true, canPlay };
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function formatMegabytes(bytes) {
  const mb = (Number(bytes) || 0) / (1024 * 1024);
  return mb >= 100 ? `${Math.round(mb)}MB` : `${Math.round(mb * 10) / 10}MB`;
}

// <video> を作る（自動再生しない・画面の中で再生・はじめは情報だけ読む）
export function createVideoElement(url, { controls = true } = {}) {
  const video = document.createElement("video");
  video.className = "ps-video";
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.setAttribute("webkit-playsinline", "");
  video.preload = "metadata";
  video.controls = controls;
  video.src = url;
  bindPlaybackCoordinator(video);
  return video;
}

// 動画を読み込む（一時的。object URL）。戻り値：{ url, video, width, height, duration, release() }
export async function loadVideoBlob(blob, { timeout = 15000 } = {}) {
  const check = checkVideoFile(blob);
  if (!check.ok) throw new StudioVideoError(check.code);
  const url = URL.createObjectURL(blob);
  const video = createVideoElement(url);
  const release = () => {
    try {
      video.pause();
      video.removeAttribute("src");
      video.load();
    } catch {
      // そのまま
    }
    activeVideos.delete(video);
    URL.revokeObjectURL(url);
  };
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new StudioVideoError("timeout")), timeout);
      video.addEventListener("loadedmetadata", () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      video.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new StudioVideoError("unsupported"));
      }, { once: true });
      video.load();
    });
    // 音だけ読めて映像が読めない形式（HEVC を読めない端末など）も「再生できない」とする
    if (!video.videoWidth || !video.videoHeight) throw new StudioVideoError("unsupported");
    return { url, video, width: video.videoWidth, height: video.videoHeight, duration: Number.isFinite(video.duration) ? video.duration : 0, release, canPlay: check.canPlay };
  } catch (error) {
    release();
    throw error instanceof StudioVideoError ? error : new StudioVideoError("unsupported");
  }
}

function waitEvent(target, name, timeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new StudioVideoError("timeout")), timeout);
    target.addEventListener(name, () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

// 今の場面を canvas に描く（長い辺 maxEdge まで）。描けない形式は StudioVideoError("grab")
export function drawVideoFrame(video, maxEdge = 2048) {
  const size = fitWithin(video.videoWidth, video.videoHeight, maxEdge);
  const canvas = createFrameCanvas(size.width, size.height);
  try {
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, size.width, size.height);
    // 外の動画（ほかのサイト）なら、ここで読めずに例外になる（このアプリは端末の動画しか使わない）
    ctx.getImageData(0, 0, 1, 1);
    return { source: canvas, width: size.width, height: size.height, release: () => releaseFrameCanvas(canvas) };
  } catch {
    releaseFrameCanvas(canvas);
    throw new StudioVideoError("grab");
  }
}

async function canvasJpeg(canvas, quality = 0.9) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob) throw new StudioVideoError("grab");
  return removeJpegMetadataFromBlob(blob);
}

// 見本の1コマ（ポスター）：少し進めた所を描く。描けなければ null（オリジナルの再生の絵を使う）
export async function capturePoster(video, { maxEdge = 1280 } = {}) {
  try {
    const target = Math.min(0.5, (video.duration || 1) / 3);
    if (Math.abs(video.currentTime - target) > 0.05) {
      if (video.readyState < 1) await waitEvent(video, "loadedmetadata", 8000);
      video.currentTime = target;
      await waitEvent(video, "seeked", 8000);
    }
    if (video.readyState < 2) await waitEvent(video, "loadeddata", 8000);
    const frame = drawVideoFrame(video, maxEdge);
    const blob = await canvasJpeg(frame.source, 0.85);
    return { ...frame, blob };
  } catch {
    return null;
  }
}

// 動画から好きな1コマ：一時停止した場面を写真（JPEG・撮影データなし）にする。戻り値：File
export async function grabFrameAsFile(video) {
  video.pause();
  const frame = drawVideoFrame(video, 2048);
  try {
    const blob = await canvasJpeg(frame.source, 0.92);
    return new File([blob], "video-frame.jpg", { type: "image/jpeg", lastModified: 0 });
  } finally {
    frame.release();
  }
}

// 再生の絵（ポスターが作れないとき）：オリジナルの再生マークの絵
export function placeholderPoster(width = 1280, height = 720) {
  const canvas = createFrameCanvas(width, height);
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, "#3b1460");
  gradient.addColorStop(1, "#ff6fa3");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  const r = Math.min(width, height) * 0.16;
  ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
  ctx.beginPath();
  ctx.arc(width / 2, height / 2, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#c2255c";
  ctx.beginPath();
  ctx.moveTo(width / 2 - r * 0.3, height / 2 - r * 0.45);
  ctx.lineTo(width / 2 + r * 0.5, height / 2);
  ctx.lineTo(width / 2 - r * 0.3, height / 2 + r * 0.45);
  ctx.closePath();
  ctx.fill();
  return { source: canvas, width, height, release: () => releaseFrameCanvas(canvas) };
}

// ---- 保存の前の見積もり ----
// 戻り値：{ verdict: "ok" ／ "large"（大きいが空きはありそう）／ "tight"（空きが足りなそう）／ "too-large"（上限より大きい）／ "unknown"（見積もれない）, free, size }
export async function estimateVideoSave(size, nav = globalThis.navigator) {
  if (size > VIDEO_SAVE_MAX_BYTES) return { verdict: "too-large", size, free: null };
  let free = null;
  try {
    const estimate = await nav?.storage?.estimate?.();
    if (estimate && Number.isFinite(estimate.quota) && Number.isFinite(estimate.usage)) free = Math.max(0, estimate.quota - estimate.usage);
  } catch {
    free = null;
  }
  if (free === null) return { verdict: size > VIDEO_SAVE_WARN_BYTES ? "large" : "unknown", size, free };
  if (size + VIDEO_SAVE_MARGIN_BYTES > free) return { verdict: "tight", size, free };
  return { verdict: size > VIDEO_SAVE_WARN_BYTES ? "large" : "ok", size, free };
}

export function estimateText(result) {
  const size = formatMegabytes(result.size);
  if (result.verdict === "too-large") return `この動画は ${size} あり、アルバムに保存できる大きさ（${formatMegabytes(VIDEO_SAVE_MAX_BYTES)}）を超えています。保存はやめて、元の動画は端末の写真アプリに残してください（飾って見ることはできます）。`;
  if (result.verdict === "tight") return `この動画は ${size} ですが、この端末の空きが足りなそうです（見積もりの空き：約${formatMegabytes(result.free)}）。保存すると、ほかのデータが入らなくなるおそれがあります。保存しないことをおすすめします。`;
  if (result.verdict === "large") return `この動画は ${size} と大きめです。保存すると端末の容量を使います（見積もりは目安です）。`;
  if (result.verdict === "unknown") return `この動画は ${size} です。端末の空きを見積もれませんでした（保存に失敗したときは、そう知らせます）。`;
  return `この動画は ${size} です。アルバムに保存すると、アプリの中に動画のコピーができます（元の動画はそのまま）。`;
}

// ---- 音楽との競合：音の出る動画を再生したら、ほかの音を止める（音を消した動画では止めない。閉じても音楽を再開しない） ----
const activeVideos = new Set();
let stopperRegistered = false;

export function isAudible(video) {
  return !video.muted && video.volume > 0;
}

export function bindPlaybackCoordinator(video) {
  if (!stopperRegistered) {
    registerPlaybackStopper(VIDEO_PLAYBACK_KEY, () => activeVideos.forEach((item) => item.pause?.()));
    stopperRegistered = true;
  }
  activeVideos.add(video);
  const announce = () => {
    if (!video.paused && isAudible(video)) notifyPlaybackStarting(VIDEO_PLAYBACK_KEY);
  };
  video.addEventListener("play", announce);
  video.addEventListener("volumechange", announce);
  return () => activeVideos.delete(video);
}

export function pauseAllStudioVideos() {
  activeVideos.forEach((video) => video.pause?.());
}

// ---- 動くフォトカード（ストーリーの再生などで使う）：背景の canvas・動画・前景の canvas を重ねる ----
// renderFrameLayer（js/photoFrameRender.js）・placePhoto（js/photoFrameModel.js）を受け取って使う（読み込みを増やさないため）
export function mountMovingCard(container, { settings, poster, video, renderFrameLayer, placePhoto, slotRadius }) {
  const back = document.createElement("canvas");
  const front = document.createElement("canvas");
  back.className = "pfe-canvas";
  front.className = "pfe-canvas-front";
  const box = document.createElement("div");
  box.className = "pfe-video-box";
  box.append(video);
  const wrap = document.createElement("div");
  wrap.className = "pfe-canvas-wrap";
  wrap.append(back, box, front);
  container.replaceChildren(wrap);
  const media = { source: poster.source, width: poster.width, height: poster.height, poster: poster.source };
  const layout = renderFrameLayer(back, settings, media, "back", { maxLong: 1200 });
  renderFrameLayer(front, settings, media, "front", { maxLong: 1200 });
  const slot = layout.slot;
  const place = placePhoto(slot, media, settings.crop);
  const pct = (value, total) => `${(value / total) * 100}%`;
  Object.assign(box.style, { left: pct(slot.x, layout.width), top: pct(slot.y, layout.height), width: pct(slot.w, layout.width), height: pct(slot.h, layout.height) });
  box.style.borderRadius = `${(slotRadius(settings.frameId, layout.u) / slot.w) * 100}% / ${(slotRadius(settings.frameId, layout.u) / slot.h) * 100}%`;
  Object.assign(video.style, { left: pct(place.x - slot.x, slot.w), top: pct(place.y - slot.y, slot.h), width: pct(place.w, slot.w), height: pct(place.h, slot.h) });
  return wrap;
}
