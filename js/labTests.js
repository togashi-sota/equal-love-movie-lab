// 試験の中身：同じ素材を「今の方式（mp4-muxer）」と「Mediabunny」の両方で書き出し、読み直して自動で判定する。
// 書き出しの部品（js/app/）は、＝LOVEイントロクイズ v442（公開中）と research/v443-mediabunny から改変せずに写したもの。
import { buildMovie, checkMovieSupport, movieErrorText, planMovie, STORY_MOVIE_SIZE } from "./app/photoStudioMovieExport.js";
import { buildMovieMb, removeWorkFile, MEDIABUNNY_VERSION } from "./app/photoStudioMovieExportMb.js";
import { loadVideoBlob } from "./app/photoStudioVideo.js";
import { makeClip, makePicture, makeBrokenVideo, FPS } from "./labMaterial.js";
import { analyzeVideo, summarizeVideo, analyzeAudio, summarizeSync, checkPlayback } from "./labAnalyze.js";

export const MUXER_MODULE_URL = new URL("../vendor/mp4-muxer-5.2.2/mp4-muxer.mjs", import.meta.url).href;
export const MEDIABUNNY_MODULE_URL = new URL("../vendor/mediabunny-1.66.5/mediabunny-lab.min.mjs", import.meta.url).href;
export const loadMuxer = () => import(MUXER_MODULE_URL);
export const loadMediabunny = () => import(MEDIABUNNY_MODULE_URL);

export const ENGINES = Object.freeze([
  { id: "current", label: "今の方式", detail: "mp4-muxer 5.2.2（アプリ v442 と同じ作り方。動画は再生しながら写す）" },
  { id: "mediabunny", label: "Mediabunny", detail: `Mediabunny ${MEDIABUNNY_VERSION}（研究中。動画は再生せずに読む）` },
]);
export const engineLabel = (id) => ENGINES.find((e) => e.id === id)?.label ?? id;

// auto：［全部を自動で試す］に入れる。heavy：重いので1つずつだけ
export const TESTS = Object.freeze([
  { id: "photos", label: "写真だけ（10秒）", note: "合成の写真5枚×2秒。いちばん基本", auto: true },
  { id: "concat", label: "動画3本をつなぐ", note: "合成の動画（コード・時計・ピッ音つき）3秒×3本", auto: true },
  { id: "mixed", label: "写真と動画を混ぜる", note: "写真2秒→動画3秒→写真2秒→動画3秒", auto: true },
  { id: "rotate", label: "縦向きの動画（回転の情報つき）", note: "iPhone の縦動画と同じ「横で記録・回して見せる」形の合成の動画 3秒", auto: true },
  { id: "long", label: "長い動画（1分の動画1本）", note: "合成の動画 60秒。最後まで音と映像がずれないか", auto: true },
  { id: "cancel", label: "途中でやめる", note: "1分の書き出しを始め、1.5秒後にやめる", auto: true },
  { id: "broken", label: "読めない動画が混ざる", note: "写真＋でたらめなデータ（動画の名前だけ）＋写真。落ちずに案内が出るか", auto: true },
  { id: "memfail", label: "途中の失敗（メモリー不足のまね）", note: "書き出しの途中で「メモリー不足」の失敗をわざと起こす。落ちずに案内が出て、次がまた作れるか", auto: true },
  { id: "long120", label: "2分（写真60枚）", note: "いちばん長い長さ。重いので［全部］には入れていません", heavy: true },
  { id: "long120video", label: "2分の動画1本", note: "合成の動画 120秒。重い", heavy: true },
  { id: "opfs", label: "2分を作業用ファイルへ（Mediabunny だけ）", note: "端末の作業用ファイルに少しずつ書く（メモリーを抑える）。終わったら消す", heavy: true, engines: ["mediabunny"] },
]);

// ---- 判定の言葉 ----
export const VERDICT = { OK: "OK", CHECK: "要確認", NG: "NG" };
const rank = (v) => (v === VERDICT.NG ? 2 : v === VERDICT.CHECK ? 1 : 0);
export const worst = (list) => list.reduce((w, v) => (rank(v) > rank(w) ? v : w), VERDICT.OK);
const r2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : "?");
const ms = (sec) => (Number.isFinite(sec) ? `${Math.round(sec * 1000)}ms` : "?");

// 動画の描き方：そのまま描く（フレーム・文字なし。書き出しの部品が受け取る形）
const plainPainter = (width, height) => ({ width, height, draw: (ctx, source, x, y, w, h) => ctx.drawImage(source, x, y, w, h), release: () => {} });

function photoSource(i, seconds, label = "試験の写真") {
  return { kind: "photo", label: `写真${i + 1}`, seconds, render: async () => makePicture(i, { label }) };
}
function clipSource(made, label) {
  return { kind: "video", label, blob: made.blob, createPainter: plainPainter, clip: made.clip, display: made.display, rotation: made.rotation, hasAudio: made.audio };
}

// 動画の長さを <video> で知る（並べ方の予定を、今の方式と同じ考えで作るため）
async function probeVideo(blob) {
  try {
    const loaded = await loadVideoBlob(blob);
    const info = { duration: loaded.duration, size: { width: loaded.width, height: loaded.height } };
    loaded.release();
    return info;
  } catch {
    return { duration: 0, size: null };
  }
}

// 素材を作る（両方の方式で同じものを使う）。戻り値：{ sources, segments（予定）, expectAudio, note }
export async function prepareMaterial(testId, { env = globalThis, signal = null, onProgress = () => {} } = {}) {
  const clip = (opts) => makeClip({ loadMuxer, env, signal, onProgress, ...opts });
  let sources;
  if (testId === "photos") sources = Array.from({ length: 5 }, (_, i) => photoSource(i, 2));
  else if (testId === "concat") {
    sources = [];
    for (let c = 0; c < 3; c += 1) sources.push(clipSource(await clip({ clip: c, seconds: 3 }), `動画${c + 1}`));
  } else if (testId === "mixed") {
    const a = await clip({ clip: 0, seconds: 3 });
    const b = await clip({ clip: 1, seconds: 3 });
    sources = [photoSource(0, 2), clipSource(a, "動画1"), photoSource(1, 2), clipSource(b, "動画2")];
  } else if (testId === "rotate") sources = [clipSource(await clip({ clip: 2, seconds: 3, rotation: 90 }), "縦向きの動画")];
  else if (testId === "long") sources = [clipSource(await clip({ clip: 1, seconds: 60 }), "1分の動画")];
  else if (testId === "long120video") sources = [clipSource(await clip({ clip: 3, seconds: 120 }), "2分の動画")];
  else if (testId === "cancel") sources = Array.from({ length: 30 }, (_, i) => photoSource(i, 2, "やめる試験"));
  else if (testId === "broken") sources = [photoSource(0, 2), { kind: "video", label: "読めない動画（試験）", blob: makeBrokenVideo(), createPainter: plainPainter }, photoSource(1, 2)];
  else if (testId === "memfail") sources = Array.from({ length: 5 }, (_, i) => photoSource(i, 2, "失敗の試験"));
  else if (testId === "long120" || testId === "opfs") sources = Array.from({ length: 60 }, (_, i) => photoSource(i, 2, "2分の試験"));
  else throw new Error(`unknown test ${testId}`);
  return materialFromSources(sources);
}

// 自分の写真・動画（このページの中だけ。保存しない）を素材にする
export async function materialFromFiles(files, { limit = 30 } = {}) {
  const sources = [];
  let skippedFiles = 0;
  for (const file of Array.from(files ?? []).slice(0, limit)) {
    const type = String(file.type || "");
    if (type.startsWith("video/") || /\.(mov|mp4|m4v)$/i.test(file.name || "")) {
      sources.push({ kind: "video", label: `動画 ${sources.length + 1}`, blob: file, createPainter: plainPainter, user: true });
    } else if (type.startsWith("image/") || /\.(jpe?g|png|heic|heif|webp)$/i.test(file.name || "")) {
      sources.push({
        kind: "photo",
        label: `写真 ${sources.length + 1}`,
        seconds: 2,
        user: true,
        render: async () => {
          const bitmap = await createImageBitmap(file);
          const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(2, Math.round(bitmap.width * scale));
          canvas.height = Math.max(2, Math.round(bitmap.height * scale));
          canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          bitmap.close?.();
          return canvas;
        },
      });
    } else skippedFiles += 1;
  }
  const material = await materialFromSources(sources);
  material.skippedFiles = skippedFiles + Math.max(0, Array.from(files ?? []).length - limit);
  material.user = true;
  return material;
}

async function materialFromSources(sources) {
  const probed = [];
  for (const s of sources) {
    if (s.kind === "video") probed.push({ ...s, ...(await probeVideo(s.blob)) });
    else probed.push(s);
  }
  const plan = planMovie(probed);
  const segments = plan.segments.map((seg) => {
    const s = probed[seg.index];
    return { kind: seg.kind, start: seg.start, duration: seg.duration, clip: s.clip, display: s.display, rotation: s.rotation, size: s.size, audio: Boolean(s.hasAudio), user: Boolean(s.user), label: s.label, sourceDuration: s.duration };
  });
  return { sources, segments, total: plan.total, expectAudio: sources.some((s) => s.hasAudio) };
}

// ---- 失敗のまね：VideoEncoder を一時的に差し替える（試験が終わったら必ず戻す） ----
function installFailingEncoder(afterFrames = 45) {
  const Original = globalThis.VideoEncoder;
  class FailingVideoEncoder extends Original {
    constructor(init) {
      super(init);
      this.labCount = 0;
      this.labError = init.error;
      this.labFailed = false;
    }
    encode(frame, options) {
      if (this.labFailed) throw new DOMException("試験：止まった符号化（メモリー不足のまね）", "InvalidStateError");
      this.labCount += 1;
      if (this.labCount === afterFrames) {
        this.labFailed = true;
        const error = new DOMException("試験：メモリー不足のまね", "QuotaExceededError");
        setTimeout(() => this.labError?.(error), 0);
        return;
      }
      super.encode(frame, options);
    }
  }
  globalThis.VideoEncoder = FailingVideoEncoder;
  return () => {
    globalThis.VideoEncoder = Original;
  };
}

const heapMB = () => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null);

// 1つの方式で書き出す
async function build(engine, sources, { signal, onProgress, target = "memory", env = globalThis }) {
  const options = { ...STORY_MOVIE_SIZE, withAudio: true, signal, onProgress, env };
  if (engine === "mediabunny") return buildMovieMb(sources, { ...options, loadMediabunny, target });
  return buildMovie(sources, { ...options, loadMuxer, loadVideo: (blob) => loadVideoBlob(blob) });
}

// 1つの試験を1つの方式で。戻り値：row（判定と数字）
export async function runOne(testId, engine, material, { signal = null, onStage = () => {}, env = globalThis } = {}) {
  const row = { test: testId, engine, checks: [], startedAt: Date.now() };
  let heapMax = heapMB();
  let hidden = false;
  const onVisibility = () => {
    if (document.visibilityState === "hidden") hidden = true;
  };
  document.addEventListener("visibilitychange", onVisibility);
  const progress = ({ done, total }) => {
    const h = heapMB();
    if (h !== null && (heapMax === null || h > heapMax)) heapMax = h;
    onStage(`書き出し中 ${total ? Math.round((done / total) * 100) : 0}%`);
  };
  const add = (name, verdict, detail) => row.checks.push({ name, verdict, detail });
  const started = performance.now();
  try {
    // 動画を作る仕組みが無い端末：どの試験もできないので、1行で知らせて終わる（失敗のまね・やめるの試験も同じ）
    const support = await checkMovieSupport({}, env);
    if (!support.ok) {
      add("この端末", VERDICT.NG, movieErrorText({ code: support.reason }));
      return finish();
    }
    if (testId === "cancel") {
      const inner = new AbortController();
      const forward = () => inner.abort();
      signal?.addEventListener?.("abort", forward, { once: true });
      let abortedAt = null;
      const timer = setTimeout(() => {
        abortedAt = performance.now();
        inner.abort();
      }, 1500);
      try {
        await build(engine, material.sources, { signal: inner.signal, onProgress: progress, env });
        add("やめる", VERDICT.CHECK, "止める前に作り終わった（とても速い端末）");
      } catch (error) {
        if (signal?.aborted) throw error;
        if (error?.code !== "aborted") add("やめる", VERDICT.NG, `止めたら別の失敗になった：${error?.code ?? error}`);
        else {
          const stop = abortedAt === null ? null : performance.now() - abortedAt;
          row.stopMs = stop === null ? null : Math.round(stop);
          add("やめる", stop !== null && stop <= 2000 ? VERDICT.OK : stop !== null && stop <= 5000 ? VERDICT.CHECK : VERDICT.NG, `押してから ${row.stopMs ?? "?"}ms で止まった（目安 2秒以内）`);
          add("やめた後の案内", VERDICT.OK, movieErrorText(error));
        }
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener?.("abort", forward);
      }
      return finish();
    }
    if (testId === "memfail") {
      const restore = installFailingEncoder(45);
      let failed = null;
      try {
        await build(engine, material.sources, { signal, onProgress: progress, env });
      } catch (error) {
        failed = error;
      } finally {
        restore();
      }
      if (signal?.aborted) throw failed ?? new Error("aborted");
      if (!failed) add("失敗したときの案内", VERDICT.NG, "失敗をまねたのに「できた」になった（失敗を見逃している）");
      else add("失敗したときの案内", failed.code === "encode" ? VERDICT.OK : VERDICT.CHECK, `ページは落ちずに止まり、案内：「${movieErrorText(failed)}」（記号 ${failed.code ?? failed.name}）`);
      // 続けてもう一度作れるか（失敗の後片づけができているか）
      onStage("失敗の後、もう一度作れるか");
      const again = await build(engine, [photoSource(0, 2, "もう一度")], { signal, onProgress: progress, env });
      const play = await checkPlayback(again.blob, again.duration);
      add("失敗の後にもう一度作る", play.loaded && Math.abs((play.duration ?? 0) - again.duration) <= 0.25 ? VERDICT.OK : VERDICT.NG, play.loaded ? `作れた（${r2(play.duration)}秒）` : `作れなかった・再生できない（${play.error ?? "?"}）`);
      return finish();
    }
    // ふつうの書き出し
    const target = testId === "opfs" ? "opfs" : "memory";
    if (target === "opfs" && (typeof globalThis.FileSystemFileHandle === "undefined" || !("createWritable" in globalThis.FileSystemFileHandle.prototype))) {
      add("作業用ファイル", VERDICT.CHECK, "この端末では作業用ファイル（OPFS の createWritable）が使えない（iOS 26 より前の予想どおりの結果）");
      return finish();
    }
    let made;
    try {
      made = await build(engine, material.sources, { signal, onProgress: progress, target, env });
    } catch (error) {
      if (signal?.aborted) throw error;
      row.error = error?.code ?? String(error);
      add("書き出し", VERDICT.NG, `作れなかった：${movieErrorText(error)}（記号 ${error?.code ?? error?.name ?? "?"}）`);
      return finish();
    }
    row.buildMs = Math.round(performance.now() - started);
    row.size = made.blob.size;
    row.duration = made.duration;
    row.framesWritten = made.frames;
    row.audio = made.audio;
    row.skipped = made.skipped;
    if (target === "opfs") {
      // 作業用ファイルから写しを取ってから、作業用ファイルを消す
      row.blob = new Blob([await made.blob.arrayBuffer()], { type: "video/mp4" });
      await removeWorkFile(env);
      row.opfsRemoved = true;
    } else row.blob = made.blob;
    const plannedTotal = material.total;
    // 長さ（書き出しの部品の予定どおりか）
    if (testId === "broken") {
      add("読めない動画の案内", made.skipped?.length === 1 ? VERDICT.OK : VERDICT.NG, made.skipped?.length ? `入らなかった動画 ${made.skipped.length}本（${made.skipped.join("・")}）。ほかは作れた` : "読めない動画を見逃した");
    } else if (Math.abs(made.duration - plannedTotal) > 0.25 && !material.user) {
      add("予定の長さ", VERDICT.CHECK, `書き出しの部品の予定 ${r2(made.duration)}秒・このページの予定 ${r2(plannedTotal)}秒`);
    }
    if (made.skipped?.length && testId !== "broken") add("入らなかった動画", VERDICT.CHECK, `${made.skipped.length}本（${made.skipped.join("・")}）：この端末で読めない形式の可能性`);
    // 再生（<video> で読み直す）
    onStage("書き出した動画を再生して確かめる");
    const play = await checkPlayback(row.blob, made.duration);
    row.play = play;
    if (!play.loaded) add("書き出し後の再生", VERDICT.NG, `読み込めない（${play.error ?? "?"}）`);
    else {
      const drift = play.duration === null ? null : Math.abs(play.duration - made.duration);
      const v = !play.sizeOk || !play.seekEnd ? VERDICT.NG : drift === null || drift > 0.25 ? VERDICT.NG : drift > 0.1 || play.advanced !== true ? VERDICT.CHECK : VERDICT.OK;
      add(
        "書き出し後の再生",
        v,
        `長さ ${r2(play.duration)}秒（予定 ${r2(made.duration)}）・${play.width}×${play.height}・最後へ移動 ${play.seekEnd ? "○" : "×"}・再生が進む ${play.advanced === true ? "○" : play.advanced === false ? "×" : `?（${play.playError ?? "自動再生できない"}）`}`,
      );
    }
    // 映像を読み直す
    onStage("映像を1コマずつ読み直す");
    const MB = await loadMediabunny();
    const segments = material.segments.map((s) => ({ ...s }));
    // 書き出しの部品が決めた長さに合わせて、区切りの始まりをそろえる（自分の素材のとき）
    const analyzed = await analyzeVideo(row.blob, { MB, segments, signal, onProgress: (t) => onStage(`映像を読み直す ${Math.round((t / made.duration) * 100)}%`) });
    if (!analyzed.ok) add("映像の読み直し", VERDICT.CHECK, `${analyzed.reason}。コマ落ち・停止・向きは目で確かめてください`);
    else {
      const v = summarizeVideo(analyzed, { duration: made.duration, segments });
      row.video = { frames: v.frames, expectedFrames: v.expectedFrames, maxGap: v.maxGap, gapAt: v.gapAt, still: v.still };
      const ratio = v.expectedFrames ? v.frames / v.expectedFrames : 0;
      add("コマの数", ratio >= 0.99 ? VERDICT.OK : ratio >= 0.9 ? VERDICT.CHECK : VERDICT.NG, `${v.frames}コマ（予定 ${v.expectedFrames}コマ・30コマ/秒）`);
      add("コマの間隔（映像の停止）", v.maxGap <= 0.1 ? VERDICT.OK : v.maxGap <= 0.5 ? VERDICT.CHECK : VERDICT.NG, `いちばん長い間 ${ms(v.maxGap)}（${r2(v.gapAt)}秒あたり）`);
      for (const c of v.clips) {
        const seg = segments[c.index];
        const missRate = c.expected ? c.missing / c.expected : 1;
        add(
          `コマ落ち（${seg.label}）`,
          c.read === 0 ? VERDICT.NG : missRate <= 0.01 && c.backward === 0 && c.wrongClip === 0 ? VERDICT.OK : missRate <= 0.05 && c.backward === 0 ? VERDICT.CHECK : VERDICT.NG,
          c.read === 0
            ? "動画の印（コード）が1つも読めない（向きが違う・映像が入っていない）"
            : `元の ${c.expected}コマ中 ${c.distinct}コマが入った（抜け ${c.missing}・一度に抜けた最大 ${c.maxJump}コマ・順番の逆戻り ${c.backward}）`,
        );
        add(`映像の止まり（${seg.label}）`, c.read && c.freeze <= 0.1 ? VERDICT.OK : c.read && c.freeze <= 0.5 ? VERDICT.CHECK : VERDICT.NG, c.read ? `同じ場面が続いた最長 ${ms(c.freeze)}（${r2(c.freezeAt)}秒から）` : "読めない");
      }
      for (const o of v.orientation) {
        const seg = segments[o.index];
        if (seg.user) {
          if (o.shownAspect && o.wantAspect) {
            const off = Math.abs(o.shownAspect / o.wantAspect - 1);
            add(`向き（${seg.label}）`, off <= 0.12 ? VERDICT.OK : VERDICT.CHECK, `描かれた形の縦横比 ${r2(o.shownAspect)}・元の動画 ${r2(o.wantAspect)}（${o.wantAspect < 1 ? "縦長" : "横長"}）`);
          }
          continue;
        }
        if (!o.rotation) continue;
        add(`向き（${seg.label}）`, o.isRed && o.isBlue ? VERDICT.OK : VERDICT.NG, o.isRed && o.isBlue ? `回転の情報（${o.rotation}度）どおり縦向き（上が赤・下が青）` : `向きが違う（上が赤 ${o.isRed ? "○" : "×"}・下が青 ${o.isBlue ? "○" : "×"}。横向きのまま・逆さの可能性）`);
      }
      if (material.user && segments.some((s) => s.kind === "video"))
        add("動きが止まって見える区間（目安）", v.still <= 1 ? VERDICT.OK : VERDICT.CHECK, `動画の部分で、前のコマとほぼ同じ絵が続いた最長 ${r2(v.still)}秒（元の動画が止まっている場面でも長くなります）`);
      row.videoSummary = v;
      // 音
      if (material.expectAudio || material.user) {
        onStage("音を読み直す");
        if (!made.audio) {
          const support = await checkMovieSupport({}, env);
          add("音", VERDICT.CHECK, support.audioCodec ? "音が入っていない（元の動画の音を取り出せなかった）" : "音が入っていない（この端末は音〈AAC〉を作れない。iOS 26 より前の予想どおりの結果）");
        } else {
          const audio = await analyzeAudio(row.blob);
          if (!audio.ok) add("音", VERDICT.CHECK, audio.reason);
          else if (material.expectAudio) {
            const sync = summarizeSync(audio, v, segments);
            row.sync = sync;
            row.onsets = audio.onsets.map((t) => Math.round(t * 1000) / 1000);
            const off = Math.abs(sync.worst);
            add(
              "音ずれ（映像に対して）",
              sync.found === 0 ? VERDICT.NG : sync.missing > 0 ? VERDICT.CHECK : off <= 0.06 ? VERDICT.OK : off <= 0.12 ? VERDICT.CHECK : VERDICT.NG,
              sync.found ? `ピッ ${sync.found}/${sync.beeps}回。いちばん大きいずれ ${sync.worst >= 0 ? "+" : ""}${ms(sync.worst)}・平均 ${sync.mean >= 0 ? "+" : ""}${ms(sync.mean)}（＋は音が遅い。目安 ±60ms 以内）${sync.missing ? `・聞こえないピッ ${sync.missing}回` : ""}` : "ピッが1つも見つからない",
            );
            const levels = audio.levels.slice(0, 200);
            const avg = levels.length ? levels.reduce((s, x) => s + x, 0) / levels.length : -120;
            const diff = avg - audio.expectedLevel;
            const silent = audio.silentChannels.filter(Boolean).length;
            row.volume = { avg, expected: audio.expectedLevel, peak: audio.peak, channels: audio.channels, silent };
            add(
              "音量",
              !levels.length ? VERDICT.NG : Math.abs(diff) <= 2 && silent === 0 && audio.peak < 0.99 ? VERDICT.OK : Math.abs(diff) <= 6 ? VERDICT.CHECK : VERDICT.NG,
              levels.length ? `ピッの大きさ 平均 ${r2(avg)}dB（元 ${r2(audio.expectedLevel)}dB・差 ${diff >= 0 ? "+" : ""}${r2(diff)}dB）・${audio.channels}チャンネル${silent ? `（無音のチャンネル ${silent}）` : ""}・最大 ${r2(audio.peak)}${audio.peak >= 0.99 ? "（音割れの可能性）" : ""}` : "音が聞こえない",
            );
            add("音と映像の長さ", Math.abs(audio.duration - made.duration) <= 0.1 ? VERDICT.OK : VERDICT.CHECK, `音 ${r2(audio.duration)}秒・映像 ${r2(made.duration)}秒`);
          } else {
            add("音", audio.peak > 0.01 ? VERDICT.OK : VERDICT.CHECK, `入っている（${audio.channels}チャンネル・最大 ${r2(audio.peak)}）。聞いて確かめてください`);
          }
        }
      }
    }
    if (testId === "opfs") add("作業用ファイルの片づけ", VERDICT.OK, "書き出しの後に消した（ページ下の［作業用ファイルを消す］でも消せます）");
    return finish();
  } catch (error) {
    if (signal?.aborted || error?.code === "aborted") {
      row.aborted = true;
      add("中止", VERDICT.CHECK, "途中でやめた");
      return finish();
    }
    row.error = String(error?.code ?? error?.message ?? error);
    add("試験の途中", VERDICT.NG, `思わぬ失敗：${error?.message ?? error}`);
    return finish();
  } finally {
    document.removeEventListener("visibilitychange", onVisibility);
  }

  function finish() {
    row.totalMs = Math.round(performance.now() - started);
    row.heapMB = heapMax;
    row.hidden = hidden;
    if (hidden) add("画面から離れた", VERDICT.CHECK, "試験の途中で画面から離れた（ホームに戻った・画面が消えた）。結果に影響している可能性");
    row.verdict = worst(row.checks.map((c) => c.verdict));
    return row;
  }
}

export { FPS };
