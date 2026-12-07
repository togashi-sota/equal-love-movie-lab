// 試験ページの画面。保存するのは movieLabMb.* の2つだけ（アプリの保存データは読まない・書かない・一覧も取らない）。
import { checkMovieSupport } from "./app/photoStudioMovieExport.js";
import { removeWorkFile, MEDIABUNNY_VERSION } from "./app/photoStudioMovieExportMb.js";
import { TESTS, ENGINES, engineLabel, prepareMaterial, materialFromFiles, runOne, VERDICT, worst } from "./labTests.js";

const KEY_RUNNING = "movieLabMb.running.v1"; // 「今どの試験か」（途中でページが閉じたら、次に開いたときに知らせる）
const KEY_REPORT = "movieLabMb.lastReport.v1"; // 最後の結果の文字（ページが閉じても、コピーできるように）
export const OWN_KEYS = Object.freeze([KEY_RUNNING, KEY_REPORT]);
const PAGE_VERSION = "2026-12-08 v444";

// ---- 保存（自分の名前だけ。決まった名前で読む・書く・消す） ----
const store = {
  get(key) {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      globalThis.localStorage?.setItem(key, value);
      return true;
    } catch {
      return false; // いっぱい・使えない：試験は続ける
    }
  },
  remove(key) {
    try {
      globalThis.localStorage?.removeItem(key);
    } catch {
      // そのまま
    }
  },
};

// ---- 小さな道具 ----
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== "list") node[k] = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child instanceof Node ? child : String(child));
  return node;
}
const badge = (verdict) => el("span", { class: `badge ${verdict === VERDICT.OK ? "ok" : verdict === VERDICT.NG ? "ng" : verdict === VERDICT.CHECK ? "check" : "wait"}`, text: verdict ?? "未" });
const vClass = (v) => (v === VERDICT.OK ? "v-ok" : v === VERDICT.NG ? "v-ng" : "v-check");
const sec = (msValue) => (Number.isFinite(msValue) ? `${Math.round(msValue / 100) / 10}秒` : "?");
const mb = (bytes) => (Number.isFinite(bytes) ? `${Math.round((bytes / 1048576) * 10) / 10}MB` : "?");
const now = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

// ---- 端末でできること ----
async function capabilities() {
  const has = (name) => typeof globalThis[name] === "function";
  const support = await checkMovieSupport({});
  const opfs = typeof globalThis.FileSystemFileHandle !== "undefined" && "createWritable" in globalThis.FileSystemFileHandle.prototype && typeof navigator.storage?.getDirectory === "function";
  const standalone = globalThis.matchMedia?.("(display-mode: standalone)")?.matches || navigator.standalone === true;
  return [
    ["動画を作る仕組み（VideoEncoder）", has("VideoEncoder")],
    ["動画を読む仕組み（VideoDecoder）", has("VideoDecoder")],
    ["音を作る仕組み（AudioEncoder）", has("AudioEncoder")],
    ["音を読む仕組み（AudioDecoder）", has("AudioDecoder")],
    ["H.264 の動画を作れる", support.ok ? `○（${support.codec}）` : `×（${support.reason}）`],
    ["音（AAC）を作れる", support.audioCodec ? "○" : "×"],
    ["作業用ファイル（OPFS の書き込み）", opfs],
    ["ホーム画面から開いた", standalone],
    ["画面の大きさ", `${globalThis.innerWidth}×${globalThis.innerHeight}（×${globalThis.devicePixelRatio}）`],
    ["端末のメモリー（目安・分かる端末だけ）", navigator.deviceMemory ? `${navigator.deviceMemory}GB` : "分からない"],
    ["ブラウザ", navigator.userAgent],
  ];
}
const capText = (v) => (v === true ? "○" : v === false ? "×" : String(v));

// ---- 状態 ----
const state = {
  results: new Map(), // `${test}|${engine}` → row
  order: [], // 試した順（`${test}|${engine}`）
  running: false,
  controller: null,
  previewUrl: null,
  caps: [],
  crash: null,
  userLabel: null,
};

// ---- 結果の文字（コピー用） ----
function reportText() {
  const lines = [];
  lines.push(`【動画書き出しの試験 結果】${now()}（ページ ${PAGE_VERSION}・Mediabunny ${MEDIABUNNY_VERSION}）`);
  for (const [name, v] of state.caps) lines.push(`・${name}：${capText(v)}`);
  if (state.crash) lines.push(`！前回の試験は途中でページが閉じました：${state.crash}`);
  const tests = [...TESTS, { id: "files", label: "自分の写真・動画" }];
  for (const test of tests) {
    const rows = ENGINES.map((e) => state.results.get(`${test.id}|${e.id}`)).filter(Boolean);
    if (!rows.length) continue;
    lines.push("");
    lines.push(`■ ${test.label}${test.id === "files" && state.userLabel ? `（${state.userLabel}）` : ""}`);
    for (const row of rows) {
      const nums = [`全体 ${sec(row.totalMs)}`];
      if (Number.isFinite(row.buildMs)) nums.push(`書き出し ${sec(row.buildMs)}`);
      if (Number.isFinite(row.size)) nums.push(mb(row.size));
      if (Number.isFinite(row.heapMB)) nums.push(`JSメモリー最大 ${row.heapMB}MB`);
      lines.push(`  ${engineLabel(row.engine)}：${row.verdict}（${nums.join("・")}）`);
      for (const c of row.checks) lines.push(`    - ${c.name}：${c.verdict}　${c.detail}`);
    }
  }
  const all = [...state.results.values()];
  if (all.length) {
    lines.push("");
    for (const e of ENGINES) {
      const rows = all.filter((r) => r.engine === e.id);
      if (!rows.length) continue;
      const count = (v) => rows.filter((r) => r.verdict === v).length;
      lines.push(`合計 ${e.label}：OK ${count(VERDICT.OK)}・要確認 ${count(VERDICT.CHECK)}・NG ${count(VERDICT.NG)}（${rows.length}件）`);
    }
  }
  lines.push("（目と耳で確かめること：映像がカクカク・止まらないか、ピッの音と画面の時計が合っているか、縦の動画が縦のままか、写真アプリに保存できるか）");
  return lines.join("\n");
}

function saveReport() {
  store.set(KEY_REPORT, reportText());
}

// ---- 画面 ----
const root = document.getElementById("app");
const ui = {};

function setStatus(text, running = false) {
  ui.status.textContent = text;
  ui.status.className = `status${running ? " running" : ""}`;
}

function showPreview(row, title) {
  if (!row?.blob) return;
  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.previewUrl = URL.createObjectURL(row.blob);
  ui.previewLabel.textContent = `${title}／${engineLabel(row.engine)}（${mb(row.blob.size)}）`;
  ui.preview.src = state.previewUrl;
  ui.preview.hidden = false;
  ui.previewBox.hidden = false;
  ui.previewBox.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function saveMovie(row, title) {
  if (!row?.blob) return;
  const name = `movie-lab-${row.test}-${row.engine}.mp4`;
  const file = new File([row.blob], name, { type: "video/mp4" });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title });
      return;
    }
  } catch (error) {
    if (error?.name === "AbortError") return;
  }
  const url = URL.createObjectURL(file);
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function renderResults() {
  const tbody = ui.resultBody;
  tbody.replaceChildren();
  const tests = [...TESTS.filter((t) => t.auto || ENGINES.some((e) => state.results.has(`${t.id}|${e.id}`))), ...(ENGINES.some((e) => state.results.has(`files|${e.id}`)) ? [{ id: "files", label: "自分の写真・動画", note: state.userLabel ?? "" }] : [])];
  for (const test of tests) {
    const cells = ENGINES.map((engine) => {
      const row = state.results.get(`${test.id}|${engine.id}`);
      if (!row) return el("td", {}, badge(null));
      const nums = [];
      if (Number.isFinite(row.buildMs)) nums.push(`書き出し ${sec(row.buildMs)}`);
      if (row.video) nums.push(`${row.video.frames}/${row.video.expectedFrames}コマ`);
      if (row.sync?.found) nums.push(`音ずれ ${Math.round(row.sync.worst * 1000)}ms`);
      if (Number.isFinite(row.stopMs)) nums.push(`止まるまで ${row.stopMs}ms`);
      const bad = row.checks.filter((c) => c.verdict !== VERDICT.OK);
      return el(
        "td",
        {},
        badge(row.verdict),
        el("div", { class: "cell-nums", text: nums.join("・") }),
        bad.length ? el("div", { class: "result-note", text: bad.map((c) => c.name).join("・") }) : null,
        el("details", {}, el("summary", { text: "くわしく" }), el("ul", { class: "checks" }, row.checks.map((c) => el("li", {}, el("span", { class: vClass(c.verdict), text: c.verdict }), ` ${c.name}：${c.detail}`)))),
        row.blob
          ? el(
              "div",
              { class: "row" },
              el("button", { class: "small sub", text: "見る", onclick: () => showPreview(row, test.label) }),
              el("button", { class: "small sub", text: "保存", onclick: () => saveMovie(row, test.label) }),
            )
          : null,
      );
    });
    tbody.append(el("tr", {}, el("td", {}, el("div", { class: "result-test", text: test.label }), el("div", { class: "result-note", text: test.note ?? "" })), cells));
  }
  const all = [...state.results.values()];
  ui.summary.textContent = all.length
    ? ENGINES.map((e) => {
        const rows = all.filter((r) => r.engine === e.id);
        const count = (v) => rows.filter((r) => r.verdict === v).length;
        return rows.length ? `${e.label}：OK ${count(VERDICT.OK)}・要確認 ${count(VERDICT.CHECK)}・NG ${count(VERDICT.NG)}` : "";
      })
        .filter(Boolean)
        .join("　／　")
    : "まだ試していません";
}

function setRunning(on) {
  state.running = on;
  for (const b of root.querySelectorAll("button[data-run]")) b.disabled = on;
  ui.stop.disabled = !on;
}

// 1つの試験を、指定の方式で（engines の順に）。素材は1回だけ作って両方で使う
async function runTest(testId, engineIds, { material = null, title = null } = {}) {
  const signal = state.controller.signal;
  const test = TESTS.find((t) => t.id === testId) ?? { id: testId, label: title ?? testId };
  setStatus(`${test.label}：素材を作っています`, true);
  let mat = material;
  if (!mat) {
    try {
      mat = await prepareMaterial(testId, { signal, onProgress: (p) => setStatus(`${test.label}：素材を作っています ${Math.round(p * 100)}%`, true) });
    } catch (error) {
      for (const engine of engineIds) {
        const row = { test: testId, engine, checks: [{ name: "素材", verdict: error?.code === "aborted" ? VERDICT.CHECK : VERDICT.NG, detail: error?.code === "no-webcodecs" || error?.code === "no-h264" ? "この端末では試験の動画を作れない（動画を作る仕組みが無い）" : `素材を作れない（${error?.message ?? error}）` }], verdict: VERDICT.NG, totalMs: 0 };
        if (error?.code === "aborted") row.verdict = VERDICT.CHECK;
        state.results.set(`${testId}|${engine}`, row);
      }
      renderResults();
      saveReport();
      return;
    }
  }
  for (const engine of engineIds) {
    if (signal.aborted) break;
    store.set(KEY_RUNNING, JSON.stringify({ test: test.label, engine: engineLabel(engine), at: now() }));
    const row = await runOne(testId, engine, mat, { signal, onStage: (text) => setStatus(`${test.label}／${engineLabel(engine)}：${text}`, true) });
    store.remove(KEY_RUNNING);
    const key = `${testId}|${engine}`;
    const old = state.results.get(key);
    if (old?.blob && old !== row) old.blob = null;
    state.results.set(key, row);
    renderResults();
    saveReport();
  }
}

async function runMany(list) {
  if (state.running) return;
  state.controller = new AbortController();
  setRunning(true);
  const started = performance.now();
  try {
    for (const [i, item] of list.entries()) {
      if (state.controller.signal.aborted) break;
      await runTest(item.test, item.engines, item);
      if (list.length > 1) setStatus(`${i + 1}/${list.length} 終わり`, true);
    }
    const aborted = state.controller.signal.aborted;
    setStatus(aborted ? "やめました（そこまでの結果は下に残っています）" : `終わりました（${Math.round((performance.now() - started) / 1000)}秒）。下の［結果をコピー］で文字にできます`);
  } catch (error) {
    setStatus(`思わぬ失敗で止まりました：${error?.message ?? error}`);
  } finally {
    store.remove(KEY_RUNNING);
    setRunning(false);
    renderResults();
    saveReport();
  }
}

function autoList() {
  // 方式の順は試験ごとに入れ替える（端末が温まって遅くなる影響を片方に寄せない）
  return TESTS.filter((t) => t.auto).map((t, i) => ({ test: t.id, engines: i % 2 === 0 ? ["current", "mediabunny"] : ["mediabunny", "current"] }));
}

async function copyReport() {
  const text = reportText();
  ui.copyArea.value = text;
  ui.copyArea.hidden = false;
  try {
    await navigator.clipboard.writeText(text);
    ui.copyNote.textContent = "コピーしました。チャットに貼り付けてください（下の枠にも同じ文字があります）。";
  } catch {
    ui.copyArea.focus();
    ui.copyArea.select();
    ui.copyNote.textContent = "自動でコピーできませんでした。下の枠の文字を長押し →［すべてを選択］→［コピー］してください。";
  }
}

async function cleanup() {
  if (state.running) return;
  await removeWorkFile();
  for (const key of OWN_KEYS) store.remove(key);
  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.previewUrl = null;
  ui.preview.removeAttribute("src");
  ui.preview.load();
  ui.previewBox.hidden = true;
  for (const row of state.results.values()) row.blob = null;
  renderResults();
  ui.cleanNote.textContent = `消しました（${now()}）：作業用ファイル・このページの結果の控え。画面の結果の表は、ページを閉じると消えます。`;
}

async function init() {
  // 前回、途中でページが閉じたか
  const running = store.get(KEY_RUNNING);
  if (running) {
    try {
      const info = JSON.parse(running);
      state.crash = `${info.test}（${info.engine}・${info.at}）の途中`;
    } catch {
      state.crash = "試験の途中";
    }
    store.remove(KEY_RUNNING);
    const note = document.getElementById("crash-note");
    note.hidden = false;
    note.textContent = `前回、${state.crash}でページが閉じました（メモリー不足で落ちた可能性があります）。この文は［結果をコピー］にも入ります。`;
    const last = store.get(KEY_REPORT);
    if (last) note.append(el("br"), el("button", { class: "small sub", text: "前回の結果の控えをコピー", onclick: () => navigator.clipboard?.writeText(last).catch(() => {}) }));
  }
  state.caps = await capabilities();

  // 1. できること
  root.append(el("h2", { text: "1. この端末でできること" }), el("div", { class: "card" }, el("table", { class: "cap" }, el("tbody", {}, state.caps.map(([n, v]) => el("tr", {}, el("th", { text: n }), el("td", { text: capText(v) })))))));

  // 2. 全部
  ui.status = el("div", { class: "status", role: "status", "aria-live": "polite", text: "まだ試していません" });
  ui.stop = el("button", { class: "sub", text: "やめる", disabled: true, onclick: () => state.controller?.abort() });
  root.append(
    el("h2", { text: "2. 全部を自動で試す" }),
    el(
      "div",
      { class: "card" },
      el("p", { class: "hint", text: "8つの試験を、2つの方式で順に行います（5〜15分ほど）。終わるまでこの画面を開いたままにしてください。途中で画面を消したりホームに戻ったりすると、結果に「要確認」が付きます。" }),
      el("button", { class: "big", "data-run": "all", text: "全部を自動で試す", onclick: () => runMany(autoList()) }),
      el("div", { class: "row" }, ui.stop),
      ui.status,
    ),
  );

  // 3. 結果
  ui.resultBody = el("tbody");
  ui.summary = el("p", { class: "hint" });
  ui.copyArea = el("textarea", { class: "copy", readOnly: true, hidden: true, "aria-label": "結果の文字" });
  ui.copyNote = el("p", { class: "hint" });
  ui.preview = el("video", { class: "preview", controls: true, playsInline: true, hidden: true });
  ui.preview.setAttribute("playsinline", "");
  ui.previewLabel = el("div", { class: "preview-label" });
  ui.previewBox = el("div", { class: "card", hidden: true }, ui.previewLabel, ui.preview, el("p", { class: "hint", text: "見るところ：映像がカクカク・止まらないか／ピッの音と画面の時計（〇〇.00s のとき）が合っているか／縦の動画が縦のままか。" }));
  root.append(
    el("h2", { text: "3. 結果" }),
    ui.summary,
    el("div", { class: "card" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { text: "試験" }), ENGINES.map((e) => el("th", { text: e.label })))), ui.resultBody)),
    el("p", { class: "hint", text: "OK＝自動の確かめで問題なし／要確認＝動いたが数字か目・耳で確かめてほしい／NG＝できなかった・はっきりした問題。［くわしく］で理由が見られます。" }),
    ui.previewBox,
    el("button", { class: "big", text: "結果をコピー", onclick: copyReport }),
    ui.copyNote,
    ui.copyArea,
  );

  // 4. 自分の写真・動画
  const fileInput = el("input", { type: "file", accept: "image/*,video/*", multiple: true, "aria-label": "写真・動画を選ぶ" });
  const fileNote = el("p", { class: "hint", text: "まだ選んでいません" });
  const runFiles = el("button", {
    "data-run": "files",
    text: "選んだもので両方の方式で作る",
    onclick: async () => {
      if (!fileInput.files?.length) {
        fileNote.textContent = "先に写真・動画を選んでください。";
        return;
      }
      setStatus("選んだ写真・動画を読んでいます", true);
      const material = await materialFromFiles(fileInput.files);
      const photos = material.sources.filter((s) => s.kind === "photo").length;
      const videos = material.sources.filter((s) => s.kind === "video").length;
      state.userLabel = `写真${photos}枚・動画${videos}本・予定 ${Math.round(material.total * 10) / 10}秒${material.skippedFiles ? `・使わなかったファイル ${material.skippedFiles}` : ""}`;
      runMany([{ test: "files", engines: ["current", "mediabunny"], material, title: "自分の写真・動画" }]);
    },
  });
  fileInput.addEventListener("change", () => {
    const n = fileInput.files?.length ?? 0;
    fileNote.textContent = n ? `${n}個 選びました（30個まで使います）` : "まだ選んでいません";
  });
  root.append(
    el("h2", { text: "4. 自分の写真・動画で試す（任意）" }),
    el(
      "div",
      { class: "card" },
      el("p", { class: "hint", text: "選んだ写真・動画は、このページの中で動画を作るのに使うだけです。アプリにもこのページにも保存しません。写真は1枚2秒、動画はそのままの長さ（全部で2分まで）。" }),
      fileInput,
      fileNote,
      runFiles,
    ),
  );

  // 5. 1つずつ
  root.append(
    el("h2", { text: "5. 1つずつ試す" }),
    el(
      "div",
      { class: "card single" },
      TESTS.map((t) => {
        const engines = t.engines ?? ENGINES.map((e) => e.id);
        return el(
          "div",
          { class: "item" },
          el("span", {}, el("strong", { text: t.label }), el("br"), el("small", { class: "result-note", text: t.note })),
          el(
            "div",
            { class: "row" },
            engines.map((id) => el("button", { class: "small", "data-run": `${t.id}-${id}`, text: engineLabel(id), onclick: () => runMany([{ test: t.id, engines: [id] }]) })),
            engines.length > 1 ? el("button", { class: "small sub", "data-run": `${t.id}-both`, text: "両方", onclick: () => runMany([{ test: t.id, engines: ["current", "mediabunny"] }]) }) : null,
          ),
        );
      }),
    ),
  );

  // 6. 片づけ
  ui.cleanNote = el("p", { class: "hint" });
  root.append(
    el("h2", { text: "6. 終わったら" }),
    el(
      "div",
      { class: "card" },
      el("p", { class: "hint", text: "この端末に残った作業用ファイルと、このページの結果の控えを消します（アプリのデータには触りません）。" }),
      el("button", { class: "sub", "data-run": "clean", text: "作業用ファイルを消す", onclick: cleanup }),
      ui.cleanNote,
    ),
  );
  renderResults();
  setRunning(false);
  document.documentElement.dataset.labReady = "1";
}

init().catch((error) => {
  root.append(el("p", { class: "crash", text: `ページを準備できませんでした：${error?.message ?? error}` }));
});

// 試験の道具（自動の確かめ用。画面の操作と同じ関数）
globalThis.__movieLabMb = { runMany, autoList, reportText, cleanup, state, OWN_KEYS };
