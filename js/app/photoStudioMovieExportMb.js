// 【研究・2026-12-07 v443 movie】思い出ムービーを Mediabunny で作る試作（research/v443-mediabunny ブランチだけ。公開しない）。
//
// 今の作り方（js/photoStudioMovieExport.js の buildMovie：WebCodecs ＋ mp4-muxer 5.2.2）と同じ入力・同じ戻り値にして、
// 試験画面（js/movieLab.js）で「?engine=mediabunny」のときだけ差し替えて比べる。今の作り方は消さない・変えない。
//
// 今の作り方との違い：
//   ・MP4 の入れ物：mp4-muxer（開発終了・npm で deprecated）→ Mediabunny 1.66.5（MPL-2.0・vendor/mediabunny-1.66.5/、
//     使う所だけにした 383KB〈gzip 約100KB〉。押したときだけ読み込む）
//   ・動画を読む：<video> で「再生しながら」写す（実時間かかる・アプリから離れると止まる）→ VideoDecoder で「再生せずに」読む（CanvasSink）
//   ・動画の音：OfflineAudioContext で動画を丸ごと読む（150MB を超える動画は音なし）→ AudioBufferSink で少しずつ読む（大きさの上限なし）
//   ・書き出し先：全部メモリー（BufferTarget）。target: "opfs" のときは、端末の中の作業用ファイル（OPFS）へ少しずつ書く（メモリーを抑える）
// 変えないこと：大きさ・コマの数（30fps）・画質（ビットレート）・キーフレームの間隔（2秒）・音（AAC 48kHz ステレオ 128kbps）・
//   並べ方（planMovie）・描き方（createPainter／フレームの作品）・使えない端末の扱い（checkMovieSupport）・失敗の言葉（MovieExportError）
import {
  checkMovieSupport,
  planMovie,
  containRect,
  movieBitrate,
  createFramedVideoPainter,
  MovieExportError,
  MOVIE_FPS,
  MOVIE_AUDIO_RATE,
  MOVIE_BACKGROUND,
} from "./photoStudioMovieExport.js";
import { releaseFrameCanvas } from "./photoFrameRender.js";

export const MEDIABUNNY_VERSION = "1.66.5";
export const MEDIABUNNY_URL = "../vendor/mediabunny-1.66.5/mediabunny-lab.min.mjs";
const KEY_FRAME_SECONDS = 2;
const AUDIO_CHANNELS = 2;
const OPFS_FILE = "movie-lab-mediabunny.mp4"; // 作業用ファイル（試験のときだけ。終わったら消す）

// 音の塊を 48kHz・ステレオにそろえる（Mediabunny の音の入口は、同じ形の塊を続けて受け取る）
export async function normalizeAudioBuffer(buffer, env = globalThis) {
  if (buffer.sampleRate === MOVIE_AUDIO_RATE && buffer.numberOfChannels === AUDIO_CHANNELS) return buffer;
  const length = Math.max(1, Math.round((buffer.length * MOVIE_AUDIO_RATE) / buffer.sampleRate));
  if (buffer.sampleRate === MOVIE_AUDIO_RATE) {
    const out = new env.AudioBuffer({ length, numberOfChannels: AUDIO_CHANNELS, sampleRate: MOVIE_AUDIO_RATE });
    for (let c = 0; c < AUDIO_CHANNELS; c += 1) out.copyToChannel(buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)), c);
    return out;
  }
  const context = new env.OfflineAudioContext(AUDIO_CHANNELS, length, MOVIE_AUDIO_RATE);
  const node = context.createBufferSource();
  node.buffer = buffer;
  node.connect(context.destination);
  node.start();
  return context.startRendering();
}

// 塊の前 frames サンプルだけ（区切りの終わりで切る）
function sliceAudioBuffer(buffer, frames, env) {
  if (frames >= buffer.length) return buffer;
  const out = new env.AudioBuffer({ length: Math.max(1, frames), numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
  for (let c = 0; c < buffer.numberOfChannels; c += 1) out.copyToChannel(buffer.getChannelData(c).subarray(0, frames), c);
  return out;
}

const silence = (frames, env) => new env.AudioBuffer({ length: Math.max(1, frames), numberOfChannels: AUDIO_CHANNELS, sampleRate: MOVIE_AUDIO_RATE });

// 動画を開く（再生しない）。戻り値：{ input, video, audio, duration, width, height, start, release }
async function openVideo(MB, blob) {
  const input = new MB.Input({ source: new MB.BlobSource(blob), formats: [MB.MP4, MB.QTFF] });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video || !(await video.canDecode())) throw new Error("video-read");
    let audio = await input.getPrimaryAudioTrack();
    if (audio && !(await audio.canDecode())) audio = null;
    const start = await video.getFirstTimestamp();
    const end = await video.computeDuration();
    return { input, video, audio, start, duration: Math.max(0, end - start), width: video.displayWidth, height: video.displayHeight, release: () => input.dispose?.() };
  } catch (error) {
    input.dispose?.();
    throw error;
  }
}

// 作る。sources・options・戻り値は buildMovie と同じ（loadVideo は使わない）。追加：target "memory"（既定）／"opfs"
export async function buildMovieMb(sources, { width, height, withAudio = true, signal = null, onProgress = () => {}, loadMediabunny = () => import(MEDIABUNNY_URL), target = "memory", env = globalThis, doc = globalThis.document } = {}) {
  const started = performance.now();
  const support = await checkMovieSupport({ width, height }, env);
  if (!support.ok) throw new MovieExportError(support.reason);
  const throwIfAborted = () => {
    if (signal?.aborted) throw new MovieExportError("aborted");
  };
  let MB;
  try {
    MB = await loadMediabunny();
  } catch {
    throw new MovieExportError("muxer");
  }
  // 1. 動画を開いて長さを知る（開けない動画は飛ばして、名前を知らせる）
  const skipped = [];
  const prepared = [];
  for (const source of sources) {
    throwIfAborted();
    if (source.kind === "video") {
      try {
        const opened = await openVideo(MB, source.blob);
        prepared.push({ ...source, opened, duration: opened.duration });
      } catch {
        skipped.push(source.label || "動画");
      }
    } else prepared.push(source);
  }
  const releaseAll = () => prepared.forEach((item) => item.opened?.release());
  const plan = planMovie(prepared);
  if (plan.segments.length === 0) {
    releaseAll();
    throw new MovieExportError(skipped.length ? "video-read" : "empty");
  }
  const hasAudio = Boolean(withAudio && support.audioCodec && plan.segments.some((s) => prepared[s.index].opened?.audio));
  // 2. 書き出し先
  let writable = null;
  let fileHandle = null;
  let outTarget;
  if (target === "opfs") {
    const root = await env.navigator.storage.getDirectory();
    fileHandle = await root.getFileHandle(OPFS_FILE, { create: true });
    writable = await fileHandle.createWritable();
    outTarget = new MB.StreamTarget(writable, { chunked: true, chunkSize: 2 ** 21 }); // 2MiB ずつ書く（既定の 16MiB だとメモリーにため込む）
  } else outTarget = new MB.BufferTarget();
  const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: target === "opfs" ? false : "in-memory" }), target: outTarget });
  const canvas = doc.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const videoSource = new MB.CanvasSource(canvas, { codec: "avc", bitrate: movieBitrate(width, height), keyFrameInterval: KEY_FRAME_SECONDS, fullCodecString: support.codec });
  output.addVideoTrack(videoSource, { frameRate: MOVIE_FPS });
  const audioSource = hasAudio ? new MB.AudioBufferSource({ codec: "aac", bitrate: 128000 }) : null;
  if (audioSource) output.addAudioTrack(audioSource);
  let frames = 0;
  let lastTimestamp = -1;
  const frameDuration = 1 / MOVIE_FPS;
  const emit = async (seconds) => {
    const t = Math.round(seconds * 1e6) / 1e6;
    if (t <= lastTimestamp) return false;
    await videoSource.add(t, frameDuration); // 符号化が追いつくまで待つ（メモリーにため込まない）
    lastTimestamp = t;
    frames += 1;
    return true;
  };
  const clear = () => {
    ctx.fillStyle = MOVIE_BACKGROUND;
    ctx.fillRect(0, 0, width, height);
  };
  // 音：区切りごとに、ちょうどその長さぶん（写真の間・音の無い動画は無音）
  const addAudioFor = async (item, segment) => {
    if (!audioSource) return;
    const want = Math.round(segment.duration * MOVIE_AUDIO_RATE);
    let written = 0;
    const track = item.opened?.audio;
    if (track) {
      const sink = new MB.AudioBufferSink(track);
      const from = item.opened.start;
      for await (const { buffer } of sink.buffers(from, from + segment.duration)) {
        throwIfAborted();
        if (written >= want) break;
        const normal = await normalizeAudioBuffer(buffer, env);
        const piece = sliceAudioBuffer(normal, want - written, env);
        await audioSource.add(piece);
        written += piece.length;
      }
    }
    for (let rest = want - written; rest > 0; rest -= MOVIE_AUDIO_RATE) await audioSource.add(silence(Math.min(rest, MOVIE_AUDIO_RATE), env));
  };
  let cancelled = false;
  try {
    await output.start();
    for (const segment of plan.segments) {
      throwIfAborted();
      const item = prepared[segment.index];
      onProgress({ done: segment.start, total: plan.total });
      if (item.kind === "photo") {
        const picture = await item.render();
        try {
          const rect = containRect(picture.width, picture.height, width, height);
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
            throwIfAborted(); // 1コマごとに確かめる（signal を見るだけなので軽い。やめてからすぐ止まる）
            await emit(segment.start + i / MOVIE_FPS);
          }
        } finally {
          releaseFrameCanvas(picture);
        }
      } else {
        await paintVideoSegmentMb(MB, item, segment, { ctx, width, height, emit, clear, throwIfAborted, onProgress: (t) => onProgress({ done: segment.start + t, total: plan.total }) });
      }
      await addAudioFor(item, segment);
    }
    // 最後のコマ：全体の長さちょうどで終わるように
    await emit(Math.max(0, plan.total - frameDuration));
    throwIfAborted();
    await output.finalize();
  } catch (error) {
    cancelled = true;
    try {
      await output.cancel();
    } catch {
      // そのまま
    }
    throw error instanceof MovieExportError ? error : new MovieExportError("encode", String(error?.message ?? error));
  } finally {
    releaseAll();
    if (cancelled && fileHandle) await removeWorkFile(env);
  }
  let blob;
  if (target === "opfs") {
    // 作業用ファイルから読む（File は端末のファイルを指すだけ。全部をメモリーに読まない）
    const file = await fileHandle.getFile();
    blob = file;
  } else blob = new Blob([outTarget.buffer], { type: "video/mp4" });
  onProgress({ done: plan.total, total: plan.total });
  return { blob, duration: plan.total, width, height, audio: hasAudio, frames, skipped, clipped: plan.cut > 0 || plan.segments.some((s) => s.clipped), ms: Math.round(performance.now() - started), engine: "mediabunny", target };
}

// 作業用ファイル（OPFS）を消す（試験の後・やめたとき）
export async function removeWorkFile(env = globalThis) {
  try {
    const root = await env.navigator.storage.getDirectory();
    await root.removeEntry(OPFS_FILE);
  } catch {
    // 無ければそのまま
  }
}

// 動画の区切りを描く：再生せずに VideoDecoder で順に読み、「動画の中の時刻」で符号化する
async function paintVideoSegmentMb(MB, item, segment, { ctx, width, height, emit, clear, throwIfAborted, onProgress }) {
  const { video, start, width: videoWidth, height: videoHeight } = item.opened;
  const painter =
    typeof item.createPainter === "function" ? item.createPainter(videoWidth, videoHeight) : createFramedVideoPainter({ settings: item.settings, videoWidth, videoHeight });
  const rect = containRect(painter.width, painter.height, width, height);
  // 読む大きさ：描く枠より大きくしない（メモリーと時間を抑える。縦横の比は変えない）
  const scale = Math.min(1, Math.max(rect.w / videoWidth, rect.h / videoHeight) * 1.05);
  const sinkWidth = Math.max(2, Math.round(videoWidth * scale));
  const sinkHeight = Math.max(2, Math.round(videoHeight * scale));
  const sink = new MB.CanvasSink(video, { width: sinkWidth, height: sinkHeight, fit: "fill", poolSize: 2 });
  const minGap = 0.9 / MOVIE_FPS;
  let lastMedia = -Infinity;
  let lastCanvas = null;
  let lastIndex = 0;
  try {
    for await (const wrapped of sink.canvases(start, start + segment.duration)) {
      const mediaTime = wrapped.timestamp - start;
      if (mediaTime >= segment.duration) break;
      lastCanvas = wrapped.canvas;
      if (mediaTime - lastMedia < minGap && lastMedia >= 0) continue; // 60fps の動画などは 30fps に間引く
      clear();
      // 思い出動画の描き方（memoryMovie.js）は video.currentTime でふわっと出す。読んだコマ（canvas）にも同じ名前で時刻を付ける
      wrapped.canvas.currentTime = Math.max(0, mediaTime);
      painter.draw(ctx, wrapped.canvas, rect.x, rect.y, rect.w, rect.h);
      if (await emit(segment.start + Math.max(0, mediaTime))) lastMedia = Math.max(0, mediaTime);
      lastIndex += 1;
      throwIfAborted();
      if (lastIndex % 15 === 0) onProgress(lastMedia);
    }
    // 最後のコマを、この区切りの終わりの少し前にもう一度置く（コマがまばらでも長さが合うように）
    const tail = segment.duration - 1 / MOVIE_FPS;
    if (lastCanvas && tail - lastMedia >= minGap) {
      clear();
      lastCanvas.currentTime = tail;
      painter.draw(ctx, lastCanvas, rect.x, rect.y, rect.w, rect.h);
      await emit(segment.start + tail);
    }
  } finally {
    painter.release();
  }
}
