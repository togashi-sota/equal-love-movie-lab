// 推しフォトスタジオ「動画を作る」（2026-12-06 v439 新設・試験中。js/photoStudioLab.js で出したときだけ、押したときに読み込む）。
//
// 作れるもの（どれも MP4〈H.264・音は AAC〉。端末の中だけで作る。写真・動画を外へ送らない）：
//   ・フレーム付きの動画（動画の作品1つ）
//   ・推し活ストーリーの動画（写真の作品は決めた秒数・動画の作品は動画の長さ。写真と動画を混ぜられる）
// 決まり：
//   ・WebCodecs（VideoEncoder）で1コマずつ符号化し、MP4 の入れ物は mp4-muxer 5.2.2（MIT・vendor/mp4-muxer-5.2.2/）で作る。
//     MediaRecorder（画面を録る方式）は長さがずれたので使わない（v438 の試作で 3秒→5.22秒）。
//   ・時刻は「動画の中の時刻」で付ける（処理が遅い端末でも長さは変わらない。遅いとコマがまばらになるだけ）。
//   ・元の写真・動画・作品は変えない。作った動画は自動ではアルバムに入れない（［保存する］で端末へ渡すだけ）。
//   ・使えない端末（WebCodecs・H.264 の符号化が無い）では「この端末では使えません」と出し、ほかは何も変えない。
//   ・長さは最大 MOVIE_MAX_SECONDS 秒（それより長い分は入れない・そう知らせる）。
import { h, lineIcon, ICONS } from "./photoDom.js";
import { renderFramePreview, renderCollagePreview, renderFrameLayer, loadFrameFonts, slotRadius, createFrameCanvas, releaseFrameCanvas } from "./photoFrameRender.js";
import { computeFrameLayout, placePhoto } from "./photoFrameModel.js";
import { decodeImage } from "./seichiPhotoImage.js";
import { deliverImage, isAppleTouchDevice } from "./photoExport.js";

export const MOVIE_FPS = 30;
export const MOVIE_MAX_SECONDS = 120;
export const MOVIE_LONG_EDGE = 1280;
export const STORY_MOVIE_SIZE = Object.freeze({ width: 720, height: 1280 });
export const MOVIE_AUDIO_RATE = 48000;
// これより大きい動画は、音を取り出さない（音を取り出すには動画を丸ごと読むため。iPhone のメモリーを守る）
export const MOVIE_AUDIO_DECODE_MAX_BYTES = 150 * 1024 * 1024;
export const MOVIE_STALL_MS = 12000; // 動画のコマがこの間まったく進まなければ止める（アプリから離れた・読めない動画）
export const MOVIE_BACKGROUND = "#1a0b24";
const H264_CODECS = ["avc1.640028", "avc1.4D0028", "avc1.42E028", "avc1.42E01F"];
const AAC_CODEC = "mp4a.40.2";
export const MUXER_URL = "../vendor/mp4-muxer-5.2.2/mp4-muxer.mjs";

export class MovieExportError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "MovieExportError";
    this.code = code;
  }
}

export function movieErrorText(error) {
  const code = error?.code ?? "";
  if (code === "no-webcodecs" || code === "no-h264")
    return "この端末（ブラウザ）では、動画を作る機能が使えません（動画を作る仕組み〈WebCodecs〉に対応していません。古い iPhone の Safari など）。ほかの機能はそのまま使えます。";
  if (code === "aborted") return "動画を作るのをやめました（元の写真・動画はそのままです）。";
  if (code === "stalled") return "途中で止まりました（作っている間にアプリから離れた・動画を読めなかった可能性があります）。この画面を開いたまま、もう一度作ってください。";
  if (code === "empty") return "動画にできる作品がありませんでした。";
  if (code === "video-read") return "動画を読み込めませんでした（この端末では再生できない形式の可能性があります）。";
  return "動画を作れませんでした（端末のメモリーが足りない可能性があります）。短くして、もう一度試してください。元の写真・動画はそのままです。";
}

// ---- 対応の確かめ ----
// 戻り値：{ ok, reason?, codec, audioCodec（null なら音は入れられない） }
export async function checkMovieSupport({ width = STORY_MOVIE_SIZE.width, height = STORY_MOVIE_SIZE.height } = {}, env = globalThis) {
  if (typeof env.VideoEncoder !== "function" || typeof env.VideoFrame !== "function") return { ok: false, reason: "no-webcodecs", codec: null, audioCodec: null };
  let codec = null;
  for (const candidate of H264_CODECS) {
    try {
      const result = await env.VideoEncoder.isConfigSupported({ codec: candidate, width, height, bitrate: movieBitrate(width, height), framerate: MOVIE_FPS, avc: { format: "avc" } });
      if (result?.supported) {
        codec = candidate;
        break;
      }
    } catch {
      // 次の候補
    }
  }
  if (!codec) return { ok: false, reason: "no-h264", codec: null, audioCodec: null };
  let audioCodec = null;
  if (typeof env.AudioEncoder === "function" && typeof env.AudioData === "function" && typeof env.OfflineAudioContext === "function") {
    try {
      const result = await env.AudioEncoder.isConfigSupported({ codec: AAC_CODEC, sampleRate: MOVIE_AUDIO_RATE, numberOfChannels: 2, bitrate: 128000 });
      if (result?.supported) audioCodec = AAC_CODEC;
    } catch {
      audioCodec = null;
    }
  }
  return { ok: true, codec, audioCodec };
}

export function movieBitrate(width, height) {
  return Math.min(6_000_000, Math.max(1_500_000, Math.round(width * height * MOVIE_FPS * 0.12)));
}

// 偶数の大きさ（H.264 は縦横が偶数でないと作れない端末がある）
export function evenSize(width, height, longEdge = MOVIE_LONG_EDGE) {
  const scale = longEdge / Math.max(width, height);
  const even = (value) => Math.max(2, Math.round((value * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

// ---- 並べ方を決める（画面に触れない。テストで確かめる） ----
// items：[{ kind: "photo", seconds } ／ { kind: "video", duration, limit? }]
// 戻り値：{ segments: [{ index, kind, start, duration, clipped }], total, cut（入らなかった数） }
export function planMovie(items, { maxSeconds = MOVIE_MAX_SECONDS } = {}) {
  const segments = [];
  let start = 0;
  let cut = 0;
  items.forEach((item, index) => {
    // 【v440】動画は limit（秒）があれば、その長さまで（思い出動画の「おすすめの構成」で長い動画を短く使う）
    const limit = Number(item.limit) > 0 ? Number(item.limit) : Infinity;
    const want = item.kind === "video" ? Math.min(limit, Math.max(0, Number(item.duration) || 0)) : Math.min(10, Math.max(1, Number(item.seconds) || 4));
    if (want <= 0) {
      cut += 1;
      return;
    }
    const room = Math.round((maxSeconds - start) * 1000) / 1000;
    if (room < 0.5) {
      cut += 1;
      return;
    }
    const duration = Math.min(want, room);
    segments.push({ index, kind: item.kind, start, duration, clipped: duration < want });
    start = Math.round((start + duration) * 1e6) / 1e6;
  });
  return { segments, total: start, cut };
}

// 大きさ（W×H）の中に、縦横の比を変えずに真ん中へ描く
export function containRect(sourceWidth, sourceHeight, width, height) {
  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  const w = Math.round(sourceWidth * scale);
  const hgt = Math.round(sourceHeight * scale);
  return { x: Math.round((width - w) / 2), y: Math.round((height - hgt) / 2), w, h: hgt };
}

export function movieFileName(kind, now = Date.now()) {
  return `equal-love-${kind === "story" ? "story" : "video"}-${now.toString(36)}.mp4`;
}

// ---- 動画の作品1つ：背景・動画・前景を重ねる道具 ----
// 戻り値：{ width, height, draw(ctx, video, x, y, w, h), release() }（背景と前景は1回だけ描いておく）
export function createFramedVideoPainter({ settings, videoWidth, videoHeight, longEdge = MOVIE_LONG_EDGE }) {
  const media = { width: videoWidth, height: videoHeight, poster: null };
  const back = createFrameCanvas(1, 1);
  const front = createFrameCanvas(1, 1);
  const layout = renderFrameLayer(back, settings, media, "back", { maxLong: longEdge });
  renderFrameLayer(front, settings, media, "front", { maxLong: longEdge });
  const k = back.width / layout.width;
  const slot = layout.slot;
  const place = placePhoto(slot, media, settings.crop);
  const radius = slotRadius(settings.frameId, layout.u);
  return {
    width: back.width,
    height: back.height,
    draw(ctx, video, x = 0, y = 0, w = back.width, hgt = back.height) {
      const s = w / back.width;
      ctx.drawImage(back, x, y, w, hgt);
      ctx.save();
      ctx.beginPath();
      const rx = x + slot.x * k * s;
      const ry = y + slot.y * k * s;
      const rw = slot.w * k * s;
      const rh = slot.h * k * s;
      const r = Math.min(radius * k * s, rw / 2, rh / 2);
      if (r > 0 && typeof ctx.roundRect === "function") ctx.roundRect(rx, ry, rw, rh, r);
      else ctx.rect(rx, ry, rw, rh);
      ctx.clip();
      ctx.drawImage(video, x + place.x * k * s, y + place.y * k * s, place.w * k * s, place.h * k * s);
      ctx.restore();
      ctx.drawImage(front, x, y, w, hgt);
    },
    release() {
      releaseFrameCanvas(back);
      releaseFrameCanvas(front);
    },
  };
}

// 動画の作品の出来上がりの大きさ（フレームを含めた縦横の比のまま、長い辺 1280）
export function framedVideoSize(settings, videoWidth, videoHeight) {
  const layout = computeFrameLayout(settings, { width: videoWidth, height: videoHeight });
  return evenSize(layout.width, layout.height);
}

// ---- 作る ----
// sources：[{ kind: "photo", seconds, render(canvas) → 描いた canvas（作品の絵）, fadeIn? } ／ { kind: "video", blob, settings, label, limit?, createPainter?(videoWidth, videoHeight) }]
// 戻り値：{ blob, duration, width, height, audio（音が入ったか）, frames, skipped: [label], clipped（短くしたか）, ms }
export async function buildMovie(sources, { width, height, withAudio = true, signal = null, onProgress = () => {}, loadMuxer = () => import(MUXER_URL), loadVideo, env = globalThis, doc = globalThis.document } = {}) {
  const started = performance.now();
  const support = await checkMovieSupport({ width, height }, env);
  if (!support.ok) throw new MovieExportError(support.reason);
  const throwIfAborted = () => {
    if (signal?.aborted) throw new MovieExportError("aborted");
  };
  // 1. 動画を開いて長さを知る（開けない動画は飛ばして、名前を知らせる）
  const skipped = [];
  const prepared = [];
  for (const source of sources) {
    throwIfAborted();
    if (source.kind === "video") {
      try {
        const loaded = await loadVideo(source.blob);
        prepared.push({ ...source, loaded, duration: loaded.duration });
      } catch {
        skipped.push(source.label || "動画");
      }
    } else prepared.push(source);
  }
  const plan = planMovie(prepared);
  if (plan.segments.length === 0) {
    prepared.forEach((item) => item.loaded?.release());
    throw new MovieExportError(skipped.length ? "video-read" : "empty");
  }
  const releaseAll = () => prepared.forEach((item) => item.loaded?.release());
  // 2. 音（動画の音だけ。写真の間は無音）。取り出せない動画は無音にする
  const audioBuffers = new Map();
  if (withAudio && support.audioCodec) {
    for (const segment of plan.segments) {
      const item = prepared[segment.index];
      if (item.kind !== "video" || item.blob.size > MOVIE_AUDIO_DECODE_MAX_BYTES) continue;
      throwIfAborted();
      try {
        const context = new env.OfflineAudioContext(2, MOVIE_AUDIO_RATE, MOVIE_AUDIO_RATE);
        const buffer = await context.decodeAudioData(await item.blob.arrayBuffer());
        if (buffer?.length) audioBuffers.set(segment.index, buffer);
      } catch {
        // 音の無い動画・読めない音：無音
      }
    }
  }
  const hasAudio = audioBuffers.size > 0;
  let muxerModule;
  try {
    muxerModule = await loadMuxer();
  } catch {
    releaseAll();
    throw new MovieExportError("muxer");
  }
  const { Muxer, ArrayBufferTarget } = muxerModule;
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: "avc", width, height, frameRate: MOVIE_FPS },
    ...(hasAudio ? { audio: { codec: "aac", sampleRate: MOVIE_AUDIO_RATE, numberOfChannels: 2 } } : {}),
    fastStart: "in-memory",
  });
  let failure = null;
  const encoder = new env.VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (error) => (failure = error) });
  encoder.configure({ codec: support.codec, width, height, bitrate: movieBitrate(width, height), framerate: MOVIE_FPS, avc: { format: "avc" } });
  const canvas = doc.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  let frames = 0;
  let lastKey = -Infinity;
  let lastTimestamp = -1;
  const emit = (seconds) => {
    const timestamp = Math.round(seconds * 1e6);
    if (timestamp <= lastTimestamp) return false;
    const frame = new env.VideoFrame(canvas, { timestamp, duration: Math.round(1e6 / MOVIE_FPS) });
    const keyFrame = seconds - lastKey >= 2;
    if (keyFrame) lastKey = seconds;
    encoder.encode(frame, { keyFrame });
    frame.close();
    lastTimestamp = timestamp;
    frames += 1;
    return true;
  };
  const drain = async () => {
    while (encoder.encodeQueueSize > 6 && !failure) await new Promise((resolve) => setTimeout(resolve, 4));
    if (failure) throw failure;
  };
  const clear = () => {
    ctx.fillStyle = MOVIE_BACKGROUND;
    ctx.fillRect(0, 0, width, height);
  };
  try {
    for (const segment of plan.segments) {
      throwIfAborted();
      const item = prepared[segment.index];
      onProgress({ done: segment.start, total: plan.total });
      if (item.kind === "photo") {
        const picture = await item.render();
        try {
          const rect = containRect(picture.width, picture.height, width, height);
          // 【v440】fadeIn（秒）：前の場面の背景から、少しずつ浮かび上がらせる（思い出動画の「簡単な切り替え」）
          const fadeFrames = Math.max(0, Math.round((Number(item.fadeIn) || 0) * MOVIE_FPS));
          const drawPicture = (alpha) => {
            clear();
            ctx.globalAlpha = alpha;
            ctx.drawImage(picture, rect.x, rect.y, rect.w, rect.h);
            ctx.globalAlpha = 1;
          };
          drawPicture(fadeFrames > 0 ? 1 / (fadeFrames + 1) : 1);
          const count = Math.max(1, Math.round(segment.duration * MOVIE_FPS));
          for (let i = 0; i < count; i += 1) {
            if (i > 0 && i <= fadeFrames) drawPicture(Math.min(1, (i + 1) / (fadeFrames + 1)));
            emit(segment.start + i / MOVIE_FPS);
            if (i % 15 === 14) {
              await drain();
              throwIfAborted();
            }
          }
        } finally {
          releaseFrameCanvas(picture);
        }
      } else {
        await paintVideoSegment(item, segment, { ctx, width, height, emit, drain, clear, throwIfAborted, onProgress: (t) => onProgress({ done: segment.start + t, total: plan.total }) });
      }
      await drain();
    }
    // 最後のコマ：全体の長さちょうどで終わるように
    emit(Math.max(0, plan.total - 1 / MOVIE_FPS));
    await encoder.flush();
    if (failure) throw failure;
    if (hasAudio) await encodeAudio(muxer, plan, audioBuffers, env, throwIfAborted);
    muxer.finalize();
  } catch (error) {
    try {
      if (encoder.state !== "closed") encoder.close();
    } catch {
      // そのまま
    }
    throw error instanceof MovieExportError ? error : new MovieExportError("encode", String(error?.message ?? error));
  } finally {
    releaseAll();
  }
  if (encoder.state !== "closed") encoder.close();
  const blob = new Blob([muxer.target.buffer], { type: "video/mp4" });
  onProgress({ done: plan.total, total: plan.total });
  return { blob, duration: plan.total, width, height, audio: hasAudio, frames, skipped, clipped: plan.cut > 0 || plan.segments.some((segment) => segment.clipped), ms: Math.round(performance.now() - started) };
}

// 動画の作品を描く：音を消して再生し、出たコマごとに「動画の中の時刻」で符号化する
async function paintVideoSegment(item, segment, { ctx, width, height, emit, drain, clear, throwIfAborted, onProgress }) {
  const video = item.loaded.video;
  video.muted = true;
  video.controls = false;
  // 【v440】createPainter があればそれで描く（思い出動画：フレームの作品ではない、アルバムの動画そのもの）
  const painter =
    typeof item.createPainter === "function"
      ? item.createPainter(item.loaded.width, item.loaded.height)
      : createFramedVideoPainter({ settings: item.settings, videoWidth: item.loaded.width, videoHeight: item.loaded.height });
  const rect = containRect(painter.width, painter.height, width, height);
  const drawAt = (mediaTime) => {
    clear();
    painter.draw(ctx, video, rect.x, rect.y, rect.w, rect.h);
    return emit(segment.start + mediaTime);
  };
  try {
    // はじめのコマ（0秒）
    if (video.readyState < 2) {
      video.currentTime = 0;
      await new Promise((resolve) => {
        video.addEventListener("loadeddata", resolve, { once: true });
        video.addEventListener("seeked", resolve, { once: true });
        setTimeout(resolve, 3000);
      });
    }
    drawAt(0);
    let lastMedia = 0;
    let lastProgressAt = performance.now();
    let done = false;
    const minGap = 0.9 / MOVIE_FPS;
    const onFrame = (mediaTime) => {
      if (done) return;
      if (mediaTime >= segment.duration) {
        done = true;
        return;
      }
      if (mediaTime - lastMedia >= minGap) {
        if (drawAt(mediaTime)) lastMedia = mediaTime;
        lastProgressAt = performance.now();
      }
    };
    const useCallback = typeof video.requestVideoFrameCallback === "function";
    const loop = (now, metadata) => {
      if (done) return;
      onFrame(useCallback ? metadata.mediaTime : video.currentTime);
      if (!done) schedule();
    };
    const schedule = () => (useCallback ? video.requestVideoFrameCallback(loop) : requestAnimationFrame(() => loop(0, null)));
    video.addEventListener("ended", () => (done = true), { once: true });
    schedule();
    try {
      await video.play();
    } catch {
      throw new MovieExportError("stalled");
    }
    while (!done) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      throwIfAborted();
      await drain();
      onProgress(lastMedia);
      if (video.paused && !video.ended && !done) {
        try {
          await video.play();
        } catch {
          // 次の確かめで止める
        }
      }
      if (performance.now() - lastProgressAt > MOVIE_STALL_MS) throw new MovieExportError("stalled");
    }
    video.pause();
    // 最後のコマを、この区切りの終わりの少し前にもう一度置く（コマがまばらでも長さが合うように）
    const tail = segment.duration - 1 / MOVIE_FPS;
    if (tail - lastMedia >= minGap) {
      clear();
      painter.draw(ctx, video, rect.x, rect.y, rect.w, rect.h);
      emit(segment.start + tail);
    }
  } finally {
    video.pause();
    painter.release();
  }
}

// 音：全体の長さぶん、1024 サンプルずつ（写真の間は無音）。全体を1つの配列にはしない（メモリーを守る）
async function encodeAudio(muxer, plan, buffers, env, throwIfAborted) {
  let failure = null;
  const encoder = new env.AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: (error) => (failure = error) });
  encoder.configure({ codec: AAC_CODEC, sampleRate: MOVIE_AUDIO_RATE, numberOfChannels: 2, bitrate: 128000 });
  const totalFrames = Math.round(plan.total * MOVIE_AUDIO_RATE);
  const block = 1024 * 8;
  const ranges = plan.segments
    .filter((segment) => buffers.has(segment.index))
    .map((segment) => ({ from: Math.round(segment.start * MOVIE_AUDIO_RATE), to: Math.round((segment.start + segment.duration) * MOVIE_AUDIO_RATE), buffer: buffers.get(segment.index) }));
  for (let offset = 0; offset < totalFrames; offset += block) {
    const count = Math.min(block, totalFrames - offset);
    const data = new Float32Array(count * 2);
    ranges.forEach(({ from, to, buffer }) => {
      const start = Math.max(offset, from);
      const end = Math.min(offset + count, to);
      for (let channel = 0; channel < 2; channel += 1) {
        const source = buffer.getChannelData(Math.min(channel, buffer.numberOfChannels - 1));
        for (let i = start; i < end; i += 1) {
          const at = i - from;
          if (at < source.length) data[channel * count + (i - offset)] = source[at];
        }
      }
    });
    const audio = new env.AudioData({ format: "f32-planar", sampleRate: MOVIE_AUDIO_RATE, numberOfFrames: count, numberOfChannels: 2, timestamp: Math.round((offset / MOVIE_AUDIO_RATE) * 1e6), data });
    encoder.encode(audio);
    audio.close();
    if (encoder.encodeQueueSize > 8) await new Promise((resolve) => setTimeout(resolve, 0));
    if (failure) throw failure;
    throwIfAborted();
  }
  await encoder.flush();
  encoder.close();
  if (failure) throw failure;
}

// ---- 作品から材料を作る（ストーリー・動画の作品） ----
// store：photoStudioStore。works：作品の並び（[{ work, seconds }]）
export function sourcesFromWorks(entries, store) {
  return entries.map(({ work, seconds }) => {
    const label = work.title || work.eventName || (work.kind === "video" ? "動画" : "写真");
    if (work.kind === "video") return { kind: "video", label, settings: work.settings, videoId: work.videoId, blob: null };
    return {
      kind: "photo",
      label,
      seconds,
      render: async () => {
        const photos = await Promise.all(work.photoIds.map((id) => store.getPhoto(id)));
        const decoded = await Promise.all(photos.map((photo) => decodeImage(new File([photo.blob], "photo.jpg", { type: photo.blob.type || "image/jpeg" }))));
        try {
          await loadFrameFonts();
          const canvas = createFrameCanvas(1, 1);
          if (work.kind === "collage") renderCollagePreview(canvas, work.settings, decoded, { maxLong: MOVIE_LONG_EDGE });
          else renderFramePreview(canvas, work.settings, decoded[0], { maxLong: MOVIE_LONG_EDGE });
          return canvas;
        } finally {
          decoded.forEach((item) => item.release?.());
        }
      },
    };
  });
}

function formatSeconds(seconds) {
  const total = Math.round(seconds * 10) / 10;
  return total >= 60 ? `${Math.floor(total / 60)}分${Math.round(total % 60)}秒` : `${total}秒`;
}

function formatSize(bytes) {
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${Math.round(mb * 10) / 10}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

// ---- 画面（試験中）：作る → できた動画を見る →［保存する］。slot に入れる。slot が画面から外れたら途中でやめる ----
// options：{ kind: "story" ／ "video", title, size: { width, height }, hasVideo, getSources: async () => sources, loadVideo, idPrefix }
export async function openMovieExportPanel(slot, options) {
  const env = options.env ?? globalThis;
  const prefix = options.idPrefix ?? "ps-movie";
  const status = h("p", { class: "ps-status", id: `${prefix}-status`, role: "status", "aria-live": "polite" });
  const panel = h("div", { class: "ps-save-panel ps-movie-panel", id: `${prefix}-panel` }, h("p", { class: "px-title", text: `${options.title}（試験中）` }), status);
  slot.replaceChildren(panel);
  status.textContent = "この端末で作れるか確かめています…";
  const support = await checkMovieSupport(options.size, env);
  if (!panel.isConnected) return null;
  if (!support.ok) {
    status.className = "ps-status is-error";
    status.id = `${prefix}-unsupported`;
    status.textContent = movieErrorText({ code: support.reason });
    panel.append(h("button", { type: "button", class: "ps-text-button", text: "閉じる", onclick: () => panel.remove() }));
    return { supported: false };
  }
  status.textContent = `MP4（${options.size.width}×${options.size.height}）を、この端末の中で作ります（最大${MOVIE_MAX_SECONDS / 60}分）。元の写真・動画は変わりません。`;
  const audioBox = options.hasVideo ? h("input", { type: "checkbox", id: `${prefix}-audio`, checked: Boolean(support.audioCodec), disabled: !support.audioCodec }) : null;
  const audioField = audioBox ? h("label", { class: "ps-check" }, audioBox, h("span", { text: support.audioCodec ? "動画の音を入れる" : "この端末では音を入れられません（映像だけ）" })) : null;
  const make = h("button", { type: "button", class: "ps-button", id: `${prefix}-make` }, lineIcon(ICONS.star), "動画を作る");
  const cancel = h("button", { type: "button", class: "ps-button ps-button--ghost ps-button--small", id: `${prefix}-cancel`, text: "やめる", hidden: true });
  const result = h("div", { class: "ps-movie-result", id: `${prefix}-result` });
  panel.append(audioField, h("div", { class: "px-buttons" }, make, cancel), result);
  let controller = null;
  let made = null;
  const releaseMade = () => {
    if (made?.url) URL.revokeObjectURL(made.url);
    made = null;
  };
  make.addEventListener("click", async () => {
    if (controller) return; // 作っている途中は二重に作らない
    releaseMade();
    result.replaceChildren();
    controller = new AbortController();
    const watch = setInterval(() => {
      if (!panel.isConnected) controller?.abort();
    }, 300);
    make.disabled = true;
    make.lastChild.textContent = "作っています…";
    cancel.hidden = false;
    status.className = "ps-status";
    status.textContent = "作っています…（この画面を開いたままにしてください）";
    try {
      const sources = await options.getSources();
      const movie = await buildMovie(sources, {
        width: options.size.width,
        height: options.size.height,
        withAudio: audioBox ? audioBox.checked : false,
        signal: controller.signal,
        loadVideo: options.loadVideo,
        env,
        onProgress: ({ done, total }) => {
          if (total > 0) status.textContent = `作っています… ${Math.min(99, Math.floor((done / total) * 100))}%（この画面を開いたままにしてください）`;
        },
      });
      if (!panel.isConnected) return;
      const url = URL.createObjectURL(movie.blob);
      made = { ...movie, url };
      status.className = "ps-status is-ok";
      status.id = `${prefix}-done`;
      status.textContent = `できました（${formatSeconds(movie.duration)}・${formatSize(movie.blob.size)}${movie.audio ? "・音あり" : ""}）。`;
      const preview = h("video", { class: "ps-movie-preview", id: `${prefix}-preview`, src: url, controls: true, playsinline: "", muted: true, preload: "metadata" });
      preview.muted = true;
      preview.playsInline = true;
      const saveStatus = h("p", { class: "px-status", id: `${prefix}-save-status`, role: "status", "aria-live": "polite" });
      const save = h("button", { type: "button", class: "ps-button", id: `${prefix}-save` }, lineIcon(ICONS.download), isAppleTouchDevice() ? "保存する（写真・ファイルへ）" : "保存する（ダウンロード）");
      save.addEventListener("click", async () => {
        save.disabled = true;
        const delivered = await deliverImage(movie.blob, { fileName: movieFileName(options.kind) });
        save.disabled = false;
        saveStatus.className = `px-status${delivered.method === "failed" ? " is-error" : ""}`;
        saveStatus.textContent =
          delivered.method === "shared"
            ? "共有シートでの操作が終わりました。「ビデオを保存」を選んだときは、写真アプリに入っています（写真アプリで確かめてください）。"
            : delivered.method === "cancelled"
              ? "共有シートを閉じました（保存していません）。もう一度［保存する］を押せます。"
              : delivered.method === "downloaded"
                ? `ダウンロードを始めました（${delivered.fileName}）。`
                : "保存できませんでした。もう一度［保存する］を押してください。";
      });
      const notes = [];
      if (movie.skipped.length) notes.push(`読み込めなかった動画は入れていません：${movie.skipped.join("・")}`);
      if (movie.clipped) notes.push(`長い分（${MOVIE_MAX_SECONDS / 60}分より後）は入れていません。`);
      if (audioBox?.checked && !movie.audio) notes.push("動画の音を取り出せなかったため、音は入っていません。");
      result.replaceChildren(preview, save, saveStatus, ...notes.map((text) => h("p", { class: "ps-note", text })), h("p", { class: "ps-note", text: "共有するときは、公演・会場の撮影と公開のルールと、ほかの人が写っていないかを確かめてください。" }));
      make.lastChild.textContent = "作り直す";
    } catch (error) {
      if (!panel.isConnected) return;
      status.className = "ps-status is-error";
      status.id = `${prefix}-error`;
      status.textContent = movieErrorText(error);
      make.lastChild.textContent = "もう一度作る";
    } finally {
      clearInterval(watch);
      controller = null;
      make.disabled = false;
      cancel.hidden = true;
    }
  });
  cancel.addEventListener("click", () => controller?.abort());
  return { supported: true, panel, getResult: () => made };
}
