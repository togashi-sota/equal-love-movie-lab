// できた動画を「読み直して」自動で確かめる（端末の中だけ。どこへも送らない）。
//   ・映像：Mediabunny の読み取り（VideoDecoder）で全部のコマを順に読み、合成の動画のコード（何本目・何コマ目）・赤青の帯（向き）・
//     コマの時刻の間隔・前のコマとの差（止まって見えるか）を調べる。※ 読み取りは「書き出し」とは別の部品なので、どちらの方式の動画も同じ物差しで測る
//   ・音：OfflineAudioContext.decodeAudioData で読み、「ピッ」の始まりの時刻と大きさを測る
//   ・再生：<video> で読み直して、長さ・大きさ・最後への移動・再生が進むかを見る
import { CODE_CELLS, FPS, BEEP_AMPLITUDE, layoutFor, decodeCode } from "./labMaterial.js";

const ANALYZE_W = 360; // 読み取りの大きさ（書き出しの 720×1280 の半分。メモリーを抑える）
const ANALYZE_H = 640;
const BG = [26, 11, 36]; // 書き出しの背景（#1a0b24）

export function containRect(sourceWidth, sourceHeight, width, height) {
  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  const w = Math.round(sourceWidth * scale);
  const h = Math.round(sourceHeight * scale);
  return { x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), w, h };
}

const luma = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

// 区切り（segments）ごとに、書き出しの中の「動画の場所」と帯の位置を計算しておく
function prepareSegments(segments, outW, outH) {
  const sx = ANALYZE_W / outW;
  const sy = ANALYZE_H / outH;
  return segments.map((seg) => {
    if (seg.kind !== "video" || !seg.display || seg.clip === undefined) return { ...seg };
    const rect = containRect(seg.display.width, seg.display.height, outW, outH);
    const layout = layoutFor(seg.display.width, seg.display.height);
    const k = rect.w / seg.display.width;
    const map = (x, y) => [Math.round((rect.x + x * k) * sx), Math.round((rect.y + y * k) * sy)];
    const cellY = layout.band / 2;
    const cells = Array.from({ length: CODE_CELLS }, (_, i) => map((i + 0.5) * layout.cellWidth, cellY));
    const red = map(layout.width / 2, (layout.redTop + layout.redBottom) / 2);
    const blue = map(layout.width / 2, (layout.blueTop + layout.height) / 2);
    return { ...seg, cells, red, blue };
  });
}

function readCode(data, width, cells) {
  const at = ([x, y]) => luma(data, (y * width + x) * 4);
  const first = at(cells[0]);
  const last = at(cells[CODE_CELLS - 1]);
  if (first < 170 || last > 85) return null; // 目印が無い＝コードの無い場面（写真など）か、向きが違う
  let code = 0;
  for (let i = 1; i < CODE_CELLS - 1; i += 1) code = (code << 1) | (at(cells[i]) > 128 ? 1 : 0);
  return decodeCode(code);
}

function colorAt(data, width, [x, y]) {
  // 3×3 の平均
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let dy = -1; dy <= 1; dy += 1)
    for (let dx = -1; dx <= 1; dx += 1) {
      const i = ((y + dy) * width + (x + dx)) * 4;
      if (i < 0 || i >= data.length) continue;
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      n += 1;
    }
  return [r / n, g / n, b / n];
}

// 書き出しの中で背景でない所の枠（動画・写真が描かれた範囲）。向きの確かめ（自分の動画）に使う
function contentBox(data, width, height) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 2)
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4;
      if (Math.abs(data[i] - BG[0]) + Math.abs(data[i + 1] - BG[1]) + Math.abs(data[i + 2] - BG[2]) > 40) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 2, h: maxY - minY + 2 };
}

// 映像を全部読む。segments：[{ kind, start, duration, clip?, display? }]（書き出しの予定の並び）
export async function analyzeVideo(blob, { MB, segments = [], outW = 720, outH = 1280, signal = null, onProgress = () => {} }) {
  if (typeof globalThis.VideoDecoder !== "function") return { ok: false, reason: "この端末には動画を読み直す仕組み（VideoDecoder）が無い" };
  const input = new MB.Input({ source: new MB.BlobSource(blob), formats: [MB.MP4, MB.QTFF] });
  const scratch = document.createElement("canvas");
  scratch.width = ANALYZE_W;
  scratch.height = ANALYZE_H;
  const sctx = scratch.getContext("2d", { willReadFrequently: true });
  const tiny = document.createElement("canvas");
  tiny.width = 36;
  tiny.height = 64;
  const tctx = tiny.getContext("2d", { willReadFrequently: true });
  const prepared = prepareSegments(segments, outW, outH);
  const segmentAt = (t) => prepared.find((s) => t >= s.start - 0.001 && t < s.start + s.duration - 0.001) ?? null;
  const times = [];
  const codes = []; // { t, clip, frame, seg }
  const diffs = []; // { t, diff }（前のコマとの差、0〜255）
  const orientation = new Map(); // seg の番号 → { red, blue, box }
  let previous = null;
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return { ok: false, reason: "映像が入っていない" };
    if (!(await track.canDecode())) return { ok: false, reason: "この端末ではこの映像を読み直せない" };
    const meta = { width: track.displayWidth, height: track.displayHeight, rotation: track.rotation ?? 0, codec: await track.getCodecParameterString?.() };
    const sink = new MB.CanvasSink(track, { width: ANALYZE_W, height: ANALYZE_H, fit: "fill", poolSize: 1 });
    let count = 0;
    for await (const wrapped of sink.canvases()) {
      if (signal?.aborted) throw Object.assign(new Error("aborted"), { code: "aborted" });
      const t = wrapped.timestamp;
      times.push(t);
      sctx.drawImage(wrapped.canvas, 0, 0, ANALYZE_W, ANALYZE_H);
      const seg = segmentAt(t);
      const segIndex = seg ? prepared.indexOf(seg) : -1;
      // コードを読む：その時刻の区切りと、前後の区切りの置き方で試す（区切りの境目は、方式によって 1コマほどずれる）
      for (const near of [seg, prepared[segIndex - 1], prepared[segIndex + 1]]) {
        if (!near?.cells) continue;
        const ys = near.cells[0][1];
        const row = sctx.getImageData(0, Math.max(0, ys - 1), ANALYZE_W, 3).data;
        const decoded = readCode(row, ANALYZE_W, near.cells.map(([x]) => [x, 1]));
        if (decoded) {
          // どの区切りのコマか：合成の動画は「何本目」で決める（時刻で決めると境目のコマを取り違える）
          const byClip = prepared.findIndex((s) => s.kind === "video" && s.clip === decoded.clip);
          codes.push({ t, ...decoded, seg: byClip >= 0 ? byClip : prepared.indexOf(near) });
          break;
        }
      }
      if (seg?.cells) {
        // 向き：区切りのまん中あたりで1回
        if (!orientation.has(segIndex) && t >= seg.start + seg.duration / 2) {
          const all = sctx.getImageData(0, 0, ANALYZE_W, ANALYZE_H).data;
          orientation.set(segIndex, { red: colorAt(all, ANALYZE_W, seg.red), blue: colorAt(all, ANALYZE_W, seg.blue), box: contentBox(all, ANALYZE_W, ANALYZE_H) });
        }
      } else if (seg && seg.kind === "video" && !orientation.has(segIndex) && t >= seg.start + seg.duration / 2) {
        const all = sctx.getImageData(0, 0, ANALYZE_W, ANALYZE_H).data;
        orientation.set(segIndex, { box: contentBox(all, ANALYZE_W, ANALYZE_H) });
      }
      // 前のコマとの差（小さく縮めて）
      tctx.drawImage(scratch, 0, 0, 36, 64);
      const small = tctx.getImageData(0, 0, 36, 64).data;
      if (previous) {
        let sum = 0;
        for (let i = 0; i < small.length; i += 4) sum += Math.abs(small[i] - previous[i]) + Math.abs(small[i + 1] - previous[i + 1]) + Math.abs(small[i + 2] - previous[i + 2]);
        diffs.push({ t, diff: sum / ((small.length / 4) * 3) });
      }
      previous = small;
      count += 1;
      if (count % 30 === 0) onProgress(t);
    }
    return { ok: true, meta, times, codes, diffs, orientation, prepared };
  } catch (error) {
    if (error?.code === "aborted") throw error;
    return { ok: false, reason: `映像を読み直せなかった（${error?.message ?? error}）` };
  } finally {
    input.dispose?.();
    scratch.width = scratch.height = 0;
    tiny.width = tiny.height = 0;
  }
}

// 映像の数字にまとめる
export function summarizeVideo(result, { duration, segments }) {
  const out = { frames: result.times.length, expectedFrames: Math.round(duration * FPS) };
  const times = [...result.times].sort((a, b) => a - b);
  let maxGap = times.length ? times[0] : duration;
  let gapAt = 0;
  for (let i = 1; i < times.length; i += 1) {
    const gap = times[i] - times[i - 1];
    if (gap > maxGap) {
      maxGap = gap;
      gapAt = times[i - 1];
    }
  }
  if (times.length) {
    const tail = duration - times[times.length - 1];
    if (tail > maxGap) {
      maxGap = tail;
      gapAt = times[times.length - 1];
    }
  }
  out.maxGap = maxGap;
  out.gapAt = gapAt;
  // 合成の動画の区切りごと：読めたコマ・抜けたコマ・止まった長さ・順番
  const clips = [];
  segments.forEach((seg, index) => {
    if (seg.kind !== "video" || seg.clip === undefined) return;
    const list = result.codes.filter((c) => c.seg === index).sort((a, b) => a.t - b.t);
    const expected = Math.round(seg.duration * FPS);
    const distinct = new Set(list.map((c) => c.frame));
    let freeze = 0;
    let freezeAt = seg.start;
    let backward = 0;
    let maxJump = 0;
    let wrongClip = 0;
    let firstOfRun = list[0];
    for (let i = 1; i < list.length; i += 1) {
      if (list[i].clip !== seg.clip) wrongClip += 1;
      if (list[i].frame !== list[i - 1].frame) {
        const span = list[i].t - firstOfRun.t;
        if (span > freeze) {
          freeze = span;
          freezeAt = firstOfRun.t;
        }
        if (list[i].frame < list[i - 1].frame) backward += 1;
        maxJump = Math.max(maxJump, list[i].frame - list[i - 1].frame - 1);
        firstOfRun = list[i];
      }
    }
    if (list.length) {
      // 区切りの最後まで同じコマ／区切りの始まりからコードが出るまで
      const endSpan = seg.start + seg.duration - firstOfRun.t;
      if (endSpan > freeze) {
        freeze = endSpan;
        freezeAt = firstOfRun.t;
      }
      const startSpan = list[0].t - seg.start + 1 / FPS;
      if (startSpan > freeze) {
        freeze = startSpan;
        freezeAt = seg.start;
      }
    }
    // 映像の時刻のずれ：書き出しの時刻 − （区切りの始まり＋元のコマの時刻）
    let timing = 0;
    for (const c of list) timing = Math.max(timing, Math.abs(c.t - (seg.start + c.frame / FPS)));
    clips.push({ index, clip: seg.clip, expected, read: list.length, distinct: distinct.size, missing: Math.max(0, expected - distinct.size), freeze: Math.max(0, freeze - 1 / FPS), freezeAt, backward, maxJump, wrongClip, timing, list });
  });
  out.clips = clips;
  // 向き（赤が上・青が下）
  out.orientation = [];
  segments.forEach((seg, index) => {
    const o = result.orientation.get(index);
    if (!o || seg.kind !== "video") return;
    const isRed = o.red ? o.red[0] > o.red[1] + 50 && o.red[0] > o.red[2] + 50 : null;
    const isBlue = o.blue ? o.blue[2] > o.blue[0] + 50 && o.blue[2] > o.blue[1] + 30 : null;
    const box = o.box;
    const shown = box ? box.w / box.h : null;
    const shape = seg.display ?? seg.size;
    const want = shape ? shape.width / shape.height : null;
    out.orientation.push({ index, rotation: seg.rotation ?? 0, isRed, isBlue, shownAspect: shown, wantAspect: want });
  });
  // 止まって見える区間（コードの無い自分の動画用の目安）：動画の区切りの中で、前のコマとの差がほぼ 0 の続く長さ
  let still = 0;
  let stillAt = 0;
  segments.forEach((seg) => {
    if (seg.kind !== "video") return;
    let runStart = null;
    for (const d of result.diffs) {
      if (d.t < seg.start || d.t >= seg.start + seg.duration) continue;
      if (d.diff < 0.4) {
        if (runStart === null) runStart = d.t;
        if (d.t - runStart > still) {
          still = d.t - runStart;
          stillAt = runStart;
        }
      } else runStart = null;
    }
  });
  out.still = still;
  out.stillAt = stillAt;
  return out;
}

// 音を読む。戻り値：{ ok, channels, duration, onsets:[秒], levels:[dB]（ピッごと）, peak, silentChannels }
export async function analyzeAudio(blob, { expectBeeps = true } = {}) {
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (typeof Offline !== "function") return { ok: false, reason: "この端末には音を読む仕組みが無い" };
  let buffer;
  try {
    const context = new Offline(2, 48000, 48000);
    const bytes = await blob.arrayBuffer();
    buffer = await new Promise((resolve, reject) => {
      const p = context.decodeAudioData(bytes, resolve, reject);
      if (p?.then) p.then(resolve, reject);
    });
  } catch (error) {
    return { ok: false, reason: `音を読めなかった（${error?.message ?? error ?? "?"}）` };
  }
  const rate = buffer.sampleRate;
  const channels = [];
  for (let c = 0; c < buffer.numberOfChannels; c += 1) channels.push(buffer.getChannelData(c));
  const main = channels[0];
  let peak = 0;
  for (const ch of channels) for (let i = 0; i < ch.length; i += 7) peak = Math.max(peak, Math.abs(ch[i]));
  const silentChannels = channels.map((ch) => {
    let m = 0;
    for (let i = 0; i < ch.length; i += 5) m = Math.max(m, Math.abs(ch[i]));
    return m < 0.01;
  });
  // ピッの始まり：1ms ごとの最大値が 0.1 を超えた所（その前 60ms は 0.1 を超えていない）
  const hop = Math.max(1, Math.round(rate / 1000));
  const env = new Float32Array(Math.ceil(main.length / hop));
  for (let j = 0; j < env.length; j += 1) {
    let m = 0;
    const end = Math.min(main.length, (j + 1) * hop);
    for (let i = j * hop; i < end; i += 1) m = Math.max(m, Math.abs(main[i]));
    env[j] = m;
  }
  const onsets = [];
  const levels = [];
  let lastLoud = -1000; // 最後に 0.1 を超えた所（1ms 単位）。その後 60ms 以上静かなら、次に超えた所を「始まり」とする
  for (let j = 0; j < env.length; j += 1) {
    if (env[j] > 0.1 && j - lastLoud > 60) {
      // もっと細かく：その 1ms の中で最初に 0.1 を超えたサンプル
      let i = j * hop;
      const end = Math.min(main.length, (j + 1) * hop);
      while (i < end && Math.abs(main[i]) <= 0.1) i += 1;
      // 0.1 を超えるのは、立ち上がり（4ms かけて大きくなる）の始まりから 0.8ms ほど後なので、そのぶん戻す
      const onset = i / rate - 0.0008;
      onsets.push(onset);
      // 大きさ：始まりから 20〜100ms の RMS（両方のチャンネルの平均）
      const from = Math.round((onset + 0.02) * rate);
      const to = Math.min(main.length, Math.round((onset + 0.1) * rate));
      let sum = 0;
      let n = 0;
      for (const ch of channels)
        for (let k = from; k < to; k += 1) {
          sum += ch[k] * ch[k];
          n += 1;
        }
      levels.push(n ? 10 * Math.log10(sum / n + 1e-12) : -120);
    }
    if (env[j] > 0.1) lastLoud = j;
  }
  const expectedLevel = 20 * Math.log10(BEEP_AMPLITUDE / Math.SQRT2);
  return { ok: true, channels: channels.length, duration: buffer.duration, onsets, levels, peak, silentChannels, expectedLevel, expectBeeps };
}

// 音ずれ：ピッ（k 秒）が、映像の同じコマ（k 秒のコマ）とどれだけずれたか
export function summarizeSync(audio, videoSummary, segments) {
  const offsets = [];
  segments.forEach((seg, index) => {
    if (seg.kind !== "video" || seg.clip === undefined || !seg.audio) return;
    const clipInfo = videoSummary?.clips?.find((c) => c.index === index);
    for (let k = 0; k < Math.floor(seg.duration - 0.15) + 1; k += 1) {
      const planned = seg.start + k;
      if (planned >= seg.start + seg.duration - 0.13) continue;
      const frame = clipInfo?.list.find((c) => c.frame === k * FPS);
      const videoTime = frame ? frame.t : planned;
      const nearest = audio.onsets.reduce((best, t) => (Math.abs(t - planned) < Math.abs(best - planned) ? t : best), Infinity);
      if (!Number.isFinite(nearest) || Math.abs(nearest - planned) > 0.5) {
        offsets.push({ at: planned, missing: true });
        continue;
      }
      offsets.push({ at: planned, offset: nearest - videoTime, fromPlan: nearest - planned, videoFound: Boolean(frame) });
    }
  });
  const found = offsets.filter((o) => !o.missing);
  const worst = found.reduce((m, o) => (Math.abs(o.offset) > Math.abs(m) ? o.offset : m), 0);
  const mean = found.length ? found.reduce((s, o) => s + o.offset, 0) / found.length : null;
  return { beeps: offsets.length, found: found.length, missing: offsets.length - found.length, worst, mean };
}

// <video> で読み直して再生できるか
export async function checkPlayback(blob, expectedDuration, { width = 720, height = 1280 } = {}) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.preload = "auto";
  const url = URL.createObjectURL(blob);
  const wait = (name, ms) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${name} が来ない（${ms / 1000}秒）`)), ms);
      video.addEventListener(name, () => (clearTimeout(timer), resolve()), { once: true });
      video.addEventListener("error", () => (clearTimeout(timer), reject(new Error("読み込めない"))), { once: true });
    });
  const result = { loaded: false, duration: null, width: 0, height: 0, seekEnd: false, advanced: null };
  try {
    video.src = url;
    await wait("loadeddata", 15000);
    result.loaded = true;
    result.duration = Number.isFinite(video.duration) ? video.duration : null;
    result.width = video.videoWidth;
    result.height = video.videoHeight;
    // 最後の近くへ動かす
    video.currentTime = Math.max(0, (result.duration ?? expectedDuration) - 0.2);
    await wait("seeked", 10000);
    result.seekEnd = true;
    // はじめに戻して 0.6秒再生し、進むか
    video.currentTime = 0;
    await wait("seeked", 10000);
    try {
      await video.play();
      const from = video.currentTime;
      await new Promise((resolve) => setTimeout(resolve, 700));
      result.advanced = video.currentTime > from + 0.1;
      video.pause();
    } catch (error) {
      result.advanced = null;
      result.playError = String(error?.name ?? error);
    }
  } catch (error) {
    result.error = String(error?.message ?? error);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
  result.sizeOk = result.width === width && result.height === height;
  return result;
}
