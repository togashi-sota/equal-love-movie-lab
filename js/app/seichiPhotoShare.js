// 聖地巡礼モードの「自分の写真の共有」を担当するファイル（2026-12-03新設・第2段階）。使うときだけ読み込む。
//
// 決まり（本人の依頼 19-C・26）：
// ・本人がボタンを押したときだけ。先に「共有する内容」（画像・文・入るもの・入らないもの）を見せる
// ・共有するのは自分の写真だけ（写真再現で比べた参考の写真〈元写真〉・比べた画像は共有しない）
// ・画像は canvas で描き直した JPEG（撮影データ〈EXIF：位置情報・撮影日時・機種〉なし）。ファイル名に日付・場所を入れない
// ・文は初めは空。スポットの名前（と、そのスポットの共有リンク）・メモは、本人が選んだときだけ入れる。現在地は入れない
// ・Web Share API（ファイルつき）が使えればそれで（iPhone の共有シート → LINE・X・メッセージ・写真に保存 など）。
//   使えなければ、画像を保存（ダウンロード）する。それも無理なら、画像を出して「長押しで保存」と案内する
import { reencodeForShare, isCleanJpeg } from "./seichiPhotoImage.js";

export const SHARE_PHOTO_FILE_NAME = "equal-love-seichi-photo.jpg";

// 共有の文。spotName・url・memo は、include… が true のときだけ入れる
export function buildPhotoShareText({ spotName = "", url = "", memo = "", includeSpot = false, includeMemo = false } = {}) {
  const lines = [];
  if (includeSpot && spotName) lines.push(`＝LOVE の聖地「${spotName}」で撮った写真`);
  if (includeMemo && memo.trim()) lines.push(memo.trim());
  if (includeSpot && url) lines.push(url);
  return lines.join("\n");
}

// 共有の準備：画像を描き直し、撮影データが無いことを確かめた File を作る。
// 戻り値：{ file, blob, width, height, clean（撮影データが無いことを確かめた） }
export async function preparePhotoShareFile(photoBlob) {
  const result = await reencodeForShare(photoBlob);
  const clean = await isCleanJpeg(result.blob);
  const file = typeof File === "function" ? new File([result.blob], SHARE_PHOTO_FILE_NAME, { type: "image/jpeg", lastModified: 0 }) : result.blob;
  return { file, blob: result.blob, width: result.width, height: result.height, clean };
}

function safeCanShare(nav, data) {
  try {
    return typeof nav?.canShare === "function" && nav.canShare(data);
  } catch {
    return false;
  }
}

// ファイルつきの共有が使えるか
export function canShareFile(file, nav = globalThis.navigator) {
  return typeof nav?.share === "function" && safeCanShare(nav, { files: [file] });
}

// 共有する（押したボタンの中から呼ぶ。iPhone は「押してすぐ」でないと共有の画面が出ないため、画像の準備は先に済ませておく）。
// 戻り値：{ method: "shared" ／ "cancelled" ／ "unsupported" ／ "failed" }
export async function sharePhotoFile({ file, text = "" }, nav = globalThis.navigator) {
  if (!canShareFile(file, nav)) return { method: "unsupported" };
  const data = { files: [file] };
  if (text) data.text = text;
  try {
    await nav.share(data);
    return { method: "shared" };
  } catch (error) {
    if (error?.name === "AbortError") return { method: "cancelled" };
    return { method: "failed", error };
  }
}

// 画像を保存する（ダウンロード）。共有の画面が使えない端末のため。戻り値：true（保存の操作をした）
export function downloadBlob(blob, fileName, doc = globalThis.document) {
  if (!doc || typeof URL?.createObjectURL !== "function") return false;
  const url = URL.createObjectURL(blob);
  const link = doc.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  link.style.display = "none";
  doc.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}
