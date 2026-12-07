// 試験の素材を、このページの中で作る（合成の絵・合成の動画・合成の「ピッ」という音だけ。アプリの音源・歌詞・写真は使わない）。
//
// 合成の動画の決まり（読み直して自動で確かめるための印）：
//   ・上の帯に「コード」（16マス。左端は白・右端は黒の目印、間の14マスが 何本目の動画〈2bit〉＋何コマ目〈12bit〉）
//   ・帯のすぐ下に赤い帯、いちばん下に青い帯（向きの確かめ用。上が赤・下が青なら正しい向き）
//   ・まん中に大きな時計（人の目で見る用）と、左右に動く白い四角（止まったら分かる）
//   ・音は 1秒ごとに 0.12秒の「ピッ」（振れ幅 0.5）。動画ごとに音の高さが違う。ピッの始まり＝そのコマ（1秒ちょうど）
//   ・rotation（90 など）を付けると、中身は縦向きに描き、ファイルには横向きで入れて「回して見せる」情報を付ける（iPhone の縦動画と同じ形）

export const FPS = 30;
export const CODE_CELLS = 16;
export const BEEP_AMPLITUDE = 0.5;
export const BEEP_SECONDS = 0.12;
export const CLIP_TONES = [440, 660, 880, 550];
export const AUDIO_RATE = 48000;
const H264_CANDIDATES = ["avc1.42001f", "avc1.4d401f", "avc1.640028", "avc1.42E01F"];

// 見せるときの形（縦横）での、帯の位置（向き・コードの読み取りでも同じ計算を使う）
export function layoutFor(displayWidth, displayHeight) {
  const band = Math.max(24, Math.round(Math.min(displayWidth, displayHeight) * 0.13));
  return {
    width: displayWidth,
    height: displayHeight,
    band, // コードの帯の高さ（上から 0〜band）
    redTop: band, // 赤い帯（band〜band*1.6）
    redBottom: Math.round(band * 1.6),
    blueTop: displayHeight - Math.round(band * 0.6), // 青い帯（いちばん下）
    cellWidth: displayWidth / CODE_CELLS,
  };
}

export const encodeCode = (clip, frame) => ((clip & 3) << 12) | (frame & 4095);
export const decodeCode = (code) => ({ clip: (code >> 12) & 3, frame: code & 4095 });

// 見せる形のキャンバスに1コマ描く
function drawUpright(ctx, layout, clip, frame) {
  const { width, height, band, cellWidth } = layout;
  ctx.fillStyle = `hsl(${(clip * 120 + frame * 3) % 360}, 55%, 42%)`;
  ctx.fillRect(0, 0, width, height);
  // コード
  const code = encodeCode(clip, frame);
  for (let i = 0; i < CODE_CELLS; i += 1) {
    let white;
    if (i === 0) white = true;
    else if (i === CODE_CELLS - 1) white = false;
    else white = Boolean((code >> (14 - i)) & 1); // i=1 が いちばん上の桁（bit13）
    ctx.fillStyle = white ? "#ffffff" : "#000000";
    ctx.fillRect(Math.floor(i * cellWidth), 0, Math.ceil(cellWidth), band);
  }
  ctx.fillStyle = "#ff1a1a";
  ctx.fillRect(0, layout.redTop, width, layout.redBottom - layout.redTop);
  ctx.fillStyle = "#1a3cff";
  ctx.fillRect(0, layout.blueTop, width, height - layout.blueTop);
  // 動く四角（1秒で左から右へ）
  const box = Math.round(Math.min(width, height) * 0.12);
  const x = Math.round(((frame % FPS) / FPS) * (width - box));
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.fillRect(x, Math.round(height * 0.62), box, box);
  // 時計（人の目で見る用）
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 ${Math.round(Math.min(width, height) * 0.2)}px sans-serif`;
  ctx.fillText(`${(frame / FPS).toFixed(2)}s`, width / 2, height * 0.42);
  ctx.font = `700 ${Math.round(Math.min(width, height) * 0.075)}px sans-serif`;
  ctx.fillText(`動画${clip + 1}・${frame}コマ目`, width / 2, height * 0.53);
}

async function pickH264(env, width, height) {
  for (const codec of H264_CANDIDATES) {
    try {
      const result = await env.VideoEncoder.isConfigSupported({ codec, width, height, bitrate: 1_200_000, framerate: FPS, avc: { format: "avc" } });
      if (result?.supported) return codec;
    } catch {
      // 次の候補
    }
  }
  return null;
}

async function canEncodeAac(env) {
  if (typeof env.AudioEncoder !== "function" || typeof env.AudioData !== "function") return false;
  try {
    const result = await env.AudioEncoder.isConfigSupported({ codec: "mp4a.40.2", sampleRate: AUDIO_RATE, numberOfChannels: 1, bitrate: 96000 });
    return Boolean(result?.supported);
  } catch {
    return false;
  }
}

// 合成の動画を作る。戻り値：{ blob, seconds, audio, display:{width,height}, rotation, clip }
// loadMuxer：mp4-muxer を読む関数（試験の対象とは別に、素材を作るためだけに使う）
export async function makeClip({ clip = 0, seconds = 3, width = 640, height = 360, rotation = 0, withAudio = true, loadMuxer, env = globalThis, signal = null, onProgress = () => {} }) {
  if (typeof env.VideoEncoder !== "function" || typeof env.VideoFrame !== "function") throw Object.assign(new Error("no-webcodecs"), { code: "no-webcodecs" });
  // ファイルに入れる形（encoded）と、見せる形（display）。90・270 のときは縦横が入れ替わる
  const turned = rotation === 90 || rotation === 270;
  const display = turned ? { width: height, height: width } : { width, height };
  const codec = await pickH264(env, width, height);
  if (!codec) throw Object.assign(new Error("no-h264"), { code: "no-h264" });
  const audio = withAudio && (await canEncodeAac(env));
  const { Muxer, ArrayBufferTarget } = await loadMuxer();
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: "avc", width, height, frameRate: FPS, rotation },
    ...(audio ? { audio: { codec: "aac", sampleRate: AUDIO_RATE, numberOfChannels: 1 } } : {}),
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
  });
  let failure = null;
  const encoder = new env.VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (error) => (failure = error) });
  encoder.configure({ codec, width, height, bitrate: 1_200_000, framerate: FPS, avc: { format: "avc" } });
  const layout = layoutFor(display.width, display.height);
  const upright = document.createElement("canvas");
  upright.width = display.width;
  upright.height = display.height;
  const uprightCtx = upright.getContext("2d");
  let stored = upright;
  let storedCtx = uprightCtx;
  if (rotation) {
    stored = document.createElement("canvas");
    stored.width = width;
    stored.height = height;
    storedCtx = stored.getContext("2d");
  }
  const total = Math.round(seconds * FPS);
  try {
    for (let i = 0; i < total; i += 1) {
      if (signal?.aborted) throw Object.assign(new Error("aborted"), { code: "aborted" });
      drawUpright(uprightCtx, layout, clip, i);
      if (rotation) {
        // 見せるときに「時計回りに rotation 度」回すので、ファイルには逆に回して入れる
        storedCtx.save();
        storedCtx.clearRect(0, 0, width, height);
        if (rotation === 90) {
          storedCtx.translate(0, height);
          storedCtx.rotate(-Math.PI / 2);
        } else if (rotation === 270) {
          storedCtx.translate(width, 0);
          storedCtx.rotate(Math.PI / 2);
        } else if (rotation === 180) {
          storedCtx.translate(width, height);
          storedCtx.rotate(Math.PI);
        }
        storedCtx.drawImage(upright, 0, 0);
        storedCtx.restore();
      }
      const frame = new env.VideoFrame(stored, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      encoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 6 && !failure) await new Promise((resolve) => setTimeout(resolve, 2));
      if (failure) throw failure;
      if (i % 60 === 0) onProgress(i / total);
    }
    await encoder.flush();
  } finally {
    if (encoder.state !== "closed") encoder.close();
    upright.width = upright.height = 0;
    if (stored !== upright) stored.width = stored.height = 0;
  }
  if (audio) {
    const audioEncoder = new env.AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: (error) => (failure = error) });
    audioEncoder.configure({ codec: "mp4a.40.2", sampleRate: AUDIO_RATE, numberOfChannels: 1, bitrate: 96000 });
    const block = 1024;
    const totalSamples = Math.round(seconds * AUDIO_RATE);
    const frequency = CLIP_TONES[clip % CLIP_TONES.length];
    const beepSamples = Math.round(BEEP_SECONDS * AUDIO_RATE);
    const ramp = Math.round(0.004 * AUDIO_RATE);
    for (let start = 0; start < totalSamples; start += block) {
      const length = Math.min(block, totalSamples - start);
      const data = new Float32Array(length);
      for (let i = 0; i < length; i += 1) {
        const n = start + i;
        const inSecond = n % AUDIO_RATE;
        if (inSecond < beepSamples) {
          const edge = Math.min(1, inSecond / ramp, (beepSamples - inSecond) / ramp);
          data[i] = BEEP_AMPLITUDE * edge * Math.sin((2 * Math.PI * frequency * inSecond) / AUDIO_RATE);
        }
      }
      const chunk = new env.AudioData({ format: "f32-planar", sampleRate: AUDIO_RATE, numberOfFrames: length, numberOfChannels: 1, timestamp: Math.round((start * 1e6) / AUDIO_RATE), data });
      audioEncoder.encode(chunk);
      chunk.close();
    }
    await audioEncoder.flush();
    audioEncoder.close();
    if (failure) throw failure;
  }
  muxer.finalize();
  onProgress(1);
  return { blob: new Blob([muxer.target.buffer], { type: "video/mp4" }), seconds: total / FPS, audio, display, rotation, clip, codec };
}

// 合成の写真（大きな番号。写真の部分はコードを描かない＝読み直しで「写真の場面」と分かる）
const PHOTO_COLORS = ["#ff4f96", "#7a5cff", "#21b6a8", "#ffb020", "#3d8bfd", "#e8590c"];
export function makePicture(index, { width = 1080, height = 1440, label = "試験の写真" } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, PHOTO_COLORS[index % PHOTO_COLORS.length]);
  gradient.addColorStop(1, "#2a1238");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 ${Math.round(width * 0.32)}px sans-serif`;
  ctx.fillText(String(index + 1), width / 2, height / 2);
  ctx.font = `700 ${Math.round(width * 0.05)}px sans-serif`;
  ctx.fillText(label, width / 2, height / 2 + width * 0.25);
  return canvas;
}

// 読めない動画（試験用のでたらめなデータ。MP4 の名前だけ付ける）
export function makeBrokenVideo(bytes = 200 * 1024) {
  const data = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i += 1) data[i] = (i * 2654435761) >>> 24;
  return new Blob([data], { type: "video/mp4" });
}
