// 聖地巡礼モードの写真の「画像の処理」を担当するファイル（2026-12-03新設・第2段階）。
// 写真再現・巡礼アルバム・写真の共有・バックアップの復元から使う。使うときだけ読み込む（js/seichiPhotoEntry.js の import()）。
//
// 担当すること：
// ・端末から選んだ写真（JPEG・PNG・HEIC など）を読み込み、canvas で描き直して JPEG にする
//   → 描き直すと、元のファイルに付いている撮影データ（EXIF：位置情報〈GPS〉・撮影日時・機種など）は全部なくなる
//   → 念のため、できた JPEG の中に撮影データの区切り（APP1 など）が残っていないかを確かめ、残っていれば取り除く
// ・保存用は長い辺 2048px まで、一覧（サムネイル）用は長い辺 320px まで小さくする（iPhone でアルバムを軽くするため）
// ・縦横の向き：ブラウザが EXIF の向きを読んで正しく描く（createImageBitmap の imageOrientation: "from-image"、<img> の既定）
// ・メモリー：大きな画像を読んだあと、ImageBitmap を close し、canvas の大きさを 0 にして早めに手放す
//
// 公式の写真・MV の画像は扱わない（アプリは持っていない・ダウンロードしない）。ここで扱うのは、本人が端末から選んだ写真だけ。

export const STORE_MAX_EDGE = 2048; // アルバムに保存する写真の長い辺
export const THUMB_MAX_EDGE = 320; // 一覧（サムネイル）の長い辺
export const COMPARE_MAX_EDGE = 2048; // 写真再現で比べるとき（保存しない参考の写真も）の長い辺
export const MAX_INPUT_BYTES = 60 * 1024 * 1024; // これより大きいファイルは読まない（アプリが落ちないように）
export const JPEG_QUALITY = 0.88; // 画質を極端に悪くしない
export const THUMB_QUALITY = 0.8;

// 写真の処理で起きた問題（code で画面の案内を変える）
export class SeichiPhotoError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "SeichiPhotoError";
    this.code = code; // not-image ／ too-large ／ decode ／ heic ／ encode
  }
}

// 画面に出す案内（code → 文）
export function photoErrorText(error) {
  const code = error?.code;
  if (code === "not-image") return "画像のファイルではないため、読み込めませんでした。写真（JPEG・PNG など）を選んでください。";
  if (code === "too-large") return "ファイルが大きすぎるため、読み込みませんでした（60MB まで）。写真アプリで小さくしてから選んでください。";
  if (code === "heic") return "この端末のブラウザでは HEIC（iPhone の写真の形式）を読み込めませんでした。iPhone の Safari では、写真を選ぶときに自動で JPEG になります。PC では JPEG・PNG で書き出してから選んでください。";
  if (code === "decode") return "この画像は読み込めませんでした（形式が対応していないか、ファイルが壊れています）。JPEG・PNG の写真を選んでください。";
  if (code === "encode") return "画像を作り直せませんでした（メモリーが足りない可能性があります）。ほかのアプリを閉じてから、もう一度お試しください。";
  return "画像を読み込めませんでした。もう一度お試しください。";
}

const HEIC_PATTERN = /\.(heic|heif)$/i;

// 選んだファイルを確かめる（形式・大きさ）。読み込む前に分かることだけ
export function checkImageFile(file) {
  if (!file || typeof file.size !== "number") return { ok: false, code: "not-image" };
  if (file.size === 0) return { ok: false, code: "decode" };
  if (file.size > MAX_INPUT_BYTES) return { ok: false, code: "too-large" };
  const type = String(file.type || "").toLowerCase();
  const name = String(file.name || "");
  // iPhone の HEIC は type が空のことがあるので、名前でも見る
  if (type && !type.startsWith("image/")) return { ok: false, code: "not-image" };
  if (!type && name && !/\.(jpe?g|png|gif|webp|heic|heif|avif|bmp)$/i.test(name)) return { ok: false, code: "not-image" };
  return { ok: true, heic: type === "image/heic" || type === "image/heif" || HEIC_PATTERN.test(name) };
}

// 長い辺を maxEdge までにした大きさ（大きくはしない。縦横比はそのまま）
export function fitWithin(width, height, maxEdge) {
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

// 画像を読み込む。戻り値：{ source（drawImage に渡せるもの）, width, height, release() }
export async function decodeImage(blob) {
  const check = checkImageFile(blob);
  if (!check.ok) throw new SeichiPhotoError(check.code, "画像ではない・大きすぎる");
  const failCode = check.heic ? "heic" : "decode";
  // 1. createImageBitmap（向きは EXIF を読んで正しくする）
  if (typeof globalThis.createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close?.() };
    } catch {
      // 古い Safari は options を受け付けないことがある → <img> で読む
    }
  }
  // 2. <img>（向きは CSS の image-orientation: from-image が既定）
  if (typeof Image !== "function" || typeof URL?.createObjectURL !== "function") throw new SeichiPhotoError(failCode, "画像を読み込めない環境");
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    if (typeof image.decode === "function") await image.decode();
    else await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
    });
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("大きさが 0");
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => {
        image.src = "";
        URL.revokeObjectURL(url);
      },
    };
  } catch {
    URL.revokeObjectURL(url);
    throw new SeichiPhotoError(failCode, "画像を読み込めなかった");
  }
}

function createCanvas(width, height) {
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(width, height);
  throw new SeichiPhotoError("encode", "canvas が使えない");
}

// canvas の大きさを 0 にして、メモリーを早めに手放す（iPhone の Safari は canvas のメモリーの上限が小さいため）
function releaseCanvas(canvas) {
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // 手放せなくても困らない
  }
}

async function canvasToJpegBlob(canvas, quality) {
  if (typeof canvas.convertToBlob === "function") return canvas.convertToBlob({ type: "image/jpeg", quality });
  const blob = await new Promise((resolve) => {
    if (typeof canvas.toBlob === "function") canvas.toBlob(resolve, "image/jpeg", quality);
    else resolve(null);
  });
  if (blob) return blob;
  // toBlob が無い古いブラウザ：dataURL から作る
  const dataUrl = canvas.toDataURL?.("image/jpeg", quality);
  if (!dataUrl) throw new SeichiPhotoError("encode", "JPEG を作れない");
  return dataUrlToBlob(dataUrl);
}

export function dataUrlToBlob(dataUrl) {
  const [head, data] = String(dataUrl).split(",");
  const type = /data:([^;]+)/.exec(head)?.[1] ?? "application/octet-stream";
  return base64ToBlob(data ?? "", type);
}

export function base64ToBlob(base64, type = "image/jpeg") {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

// 読み込んだ画像を、長い辺 maxEdge までの JPEG にする（撮影データは付かない）。透明の部分は白にする
async function renderJpeg(decoded, maxEdge, quality) {
  const size = fitWithin(decoded.width, decoded.height, maxEdge);
  const canvas = createCanvas(size.width, size.height);
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new SeichiPhotoError("encode", "2D の描画が使えない");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size.width, size.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(decoded.source, 0, 0, size.width, size.height);
    let blob = await canvasToJpegBlob(canvas, quality);
    if (!blob || blob.size === 0) throw new SeichiPhotoError("encode", "JPEG が空");
    blob = await removeJpegMetadataFromBlob(blob);
    return { blob, width: size.width, height: size.height };
  } catch (error) {
    if (error instanceof SeichiPhotoError) throw error;
    throw new SeichiPhotoError("encode", String(error?.message ?? error));
  } finally {
    releaseCanvas(canvas);
  }
}

// 端末から選んだ写真を、保存用（2048px まで）と一覧用（320px まで）の JPEG にする。
// 戻り値：{ blob, width, height, thumb, thumbWidth, thumbHeight }（どちらも撮影データなし）
// 【v440】quality（JPEG の品質）を変えられる（フォトスタジオの「画質優先・容量節約」）。originalWidth・originalHeight：元の写真の大きさ（縮めたかを知らせる）
export async function processPhotoFile(file, { maxEdge = STORE_MAX_EDGE, thumbEdge = THUMB_MAX_EDGE, quality = JPEG_QUALITY } = {}) {
  const decoded = await decodeImage(file);
  try {
    const main = await renderJpeg(decoded, maxEdge, quality);
    const thumb = await renderJpeg(decoded, thumbEdge, THUMB_QUALITY);
    return { blob: main.blob, width: main.width, height: main.height, thumb: thumb.blob, thumbWidth: thumb.width, thumbHeight: thumb.height, originalWidth: decoded.width, originalHeight: decoded.height };
  } finally {
    decoded.release();
  }
}

// 共有する前に、もう一度描き直す（保存した写真も、撮影データの無い JPEG であることを確かめてから渡す）
export async function reencodeForShare(blob, maxEdge = STORE_MAX_EDGE) {
  const decoded = await decodeImage(blob);
  try {
    const result = await renderJpeg(decoded, maxEdge, JPEG_QUALITY);
    return result;
  } finally {
    decoded.release();
  }
}

// ---- JPEG の中の「撮影データ」の区切りを読む・取り除く ----
// JPEG は FF D8 で始まり、FF xx（区切りの種類）＋長さ＋中身 が続く。FF DA（画像のデータの始まり）から後は画像そのもの。
// 撮影データ：APP1（FF E1。Exif〈GPS・撮影日時・機種〉・XMP）、APP3〜APP15、COM（FF FE。文のコメント）。
// 残してよいもの：APP0（FF E0。JFIF の基本の情報）・APP2（FF E2。色の情報 ICC）。

// 区切りの一覧（画像のデータの前まで）。戻り値：[{ marker, offset, length, label }]
export function listJpegSegments(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const segments = [];
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null; // JPEG ではない
  let offset = 2;
  while (offset + 4 <= data.length) {
    if (data[offset] !== 0xff) return segments; // 形が崩れている（ここまで）
    let marker = data[offset + 1];
    while (marker === 0xff && offset + 2 < data.length) {
      offset += 1; // 詰め物の FF
      marker = data[offset + 1];
    }
    if (marker === 0xd9 || marker === 0xda) {
      segments.push({ marker, offset, length: 0, label: marker === 0xda ? "SOS" : "EOI" });
      return segments;
    }
    if (marker >= 0xd0 && marker <= 0xd7) {
      offset += 2;
      continue;
    }
    const length = (data[offset + 2] << 8) | data[offset + 3];
    if (length < 2 || offset + 2 + length > data.length) return segments;
    let label = "";
    if (marker === 0xe1) {
      const head = String.fromCharCode(...data.subarray(offset + 4, Math.min(offset + 4 + 29, data.length)));
      label = head.startsWith("Exif") ? "Exif" : head.startsWith("http://ns.adobe.com/xap") ? "XMP" : "APP1";
    } else if (marker >= 0xe0 && marker <= 0xef) label = `APP${marker - 0xe0}`;
    else if (marker === 0xfe) label = "COM";
    segments.push({ marker, offset, length: length + 2, label });
    offset += 2 + length;
  }
  return segments;
}

const isMetadataMarker = (marker) => marker === 0xe1 || (marker >= 0xe3 && marker <= 0xef) || marker === 0xfe;

// 撮影データ（APP1・APP3〜15・COM）が入っているか
export function hasJpegMetadata(bytes) {
  const segments = listJpegSegments(bytes);
  return Boolean(segments?.some((segment) => isMetadataMarker(segment.marker)));
}

// 撮影データの区切りを取り除いた JPEG（JPEG でなければ、そのまま返す）
export function stripJpegMetadata(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const segments = listJpegSegments(data);
  if (!segments) return data;
  const removed = segments.filter((segment) => isMetadataMarker(segment.marker));
  if (removed.length === 0) return data;
  const parts = [];
  let cursor = 0;
  removed.forEach((segment) => {
    parts.push(data.subarray(cursor, segment.offset));
    cursor = segment.offset + segment.length;
  });
  parts.push(data.subarray(cursor));
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let position = 0;
  parts.forEach((part) => {
    out.set(part, position);
    position += part.length;
  });
  return out;
}

async function blobBytes(blob) {
  if (typeof blob.arrayBuffer === "function") return new Uint8Array(await blob.arrayBuffer());
  return new Uint8Array(await new Response(blob).arrayBuffer());
}

// canvas が作った JPEG に、撮影データの区切りが付いていたら取り除く（Safari などで付くことがあるため。念のため）
export async function removeJpegMetadataFromBlob(blob) {
  const bytes = await blobBytes(blob);
  if (!hasJpegMetadata(bytes)) return blob;
  return new Blob([stripJpegMetadata(bytes)], { type: "image/jpeg" });
}

// Blob が「撮影データの無い JPEG」か（共有の確認に出す）
export async function isCleanJpeg(blob) {
  const bytes = await blobBytes(blob);
  const segments = listJpegSegments(bytes);
  return Boolean(segments) && !segments.some((segment) => isMetadataMarker(segment.marker));
}

// 大きさの表示（1234567 → "約1.2MB"）
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024 * 1024) return `約${Math.max(1, Math.round(bytes / 1024))}KB`;
  if (bytes < 1024 * 1024 * 1024) return `約${(bytes / 1024 / 1024).toFixed(1)}MB`;
  return `約${(bytes / 1024 / 1024 / 1024).toFixed(1)}GB`;
}
