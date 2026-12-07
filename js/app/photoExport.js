// フレーム付きの写真を「端末へ書き出す・共有する」欄（2026-12-03新設・推しフォトスタジオ／聖地巡礼の共通部品）。
//
// ・［アルバムに保存］（アプリの中）とは別。ここは端末の写真・ファイルへ出す所
// ・iPhone・iPad：共有シート（「画像を保存」で写真アプリへ）。それ以外：ダウンロード
// ・共有（navigator.share の files）は、使える端末でだけボタンを出す。押したときだけ。自動では送らない
// ・iPhone の共有シートは「押してすぐ」でないと開かないので、画像は欄を開いたときに先に作っておく
// ・書き出す画像は canvas で描き直したもの（撮影データなし）。ファイル名に日付・場所を入れない
import { canShareFile, sharePhotoFile, downloadBlob } from "./seichiPhotoShare.js";
import { frameErrorText } from "./photoFrameRender.js";
import { h, lineIcon, ICONS } from "./photoDom.js";
import { formatBytes } from "./seichiPhotoImage.js";

export const SNS_RULE_NOTE = "SNS に載せるときは、公演・会場の撮影と公開のルールを確かめてください（ほかの人が写っていないかも）。";

export function isAppleTouchDevice(nav = globalThis.navigator) {
  const ua = String(nav?.userAgent ?? "");
  return /iP(hone|od|ad)/.test(ua) || (nav?.platform === "MacIntel" && Number(nav?.maxTouchPoints) > 1);
}

// ファイルつきの共有ができる端末か（空の小さなファイルで確かめる）
export function canShareImages(nav = globalThis.navigator) {
  if (typeof File !== "function") return false;
  try {
    return canShareFile(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "check.jpg", { type: "image/jpeg" }), nav);
  } catch {
    return false;
  }
}

export function exportFileName(type, now = Date.now()) {
  return `equal-love-photo-${now.toString(36)}.${type === "image/png" ? "png" : "jpg"}`;
}

// 端末へ渡す。戻り値：{ method: "shared" ／ "cancelled" ／ "downloaded" ／ "failed" }
export async function deliverImage(blob, { preferShare = isAppleTouchDevice(), nav = globalThis.navigator, doc = globalThis.document, fileName } = {}) {
  const name = fileName ?? exportFileName(blob.type);
  const file = typeof File === "function" ? new File([blob], name, { type: blob.type, lastModified: 0 }) : blob;
  if (preferShare && canShareFile(file, nav)) {
    const result = await sharePhotoFile({ file }, nav);
    if (result.method === "shared" || result.method === "cancelled") return result;
  }
  return downloadBlob(blob, name, doc) ? { method: "downloaded", fileName: name } : { method: "failed" };
}

// 端末へ渡した結果の文（成功と断定しない：共有シートで「画像を保存」を選んだかは Web から分からない）
export function phoneResultText(result) {
  if (result.method === "shared") return "共有シートでの操作が終わりました。「画像を保存」を選んだときは、写真アプリに入っています（写真アプリで確かめてください）。";
  if (result.method === "cancelled") return "共有シートを閉じました（スマホには保存していません）。";
  if (result.method === "downloaded") return `ダウンロードを始めました（${result.fileName}）。ファイル・ダウンロードの中を確かめてください。`;
  return "スマホに保存できませんでした。もう一度試してください。";
}

// 【v438 I-22】アプリの中に保存できない画面（プライベートブラウズなど）で、写真をスマホへ渡すボタン（共通の部品）。
// anchor の直後に1つだけ置く（もう一度呼んでも増やさない）。blob は撮影データを消した画像（そのまま渡す）。
// 聖地巡礼の写真の画面などから「1行で」呼べるように、ボタンと結果の文をまとめて作る
export function attachPhoneSaveFallback(anchor, blob, id = "phone-save-fallback") {
  if (!anchor?.after || !blob) return null;
  anchor.ownerDocument?.getElementById?.(id)?.remove();
  const status = h("p", { class: "px-status", id: `${id}-status`, role: "status", "aria-live": "polite" });
  const button = h("button", { type: "button", class: "ps-button ps-button--small", id: `${id}-button` }, lineIcon(ICONS.download), "スマホに保存する（写真・ファイルへ）");
  button.addEventListener("click", async () => {
    button.disabled = true;
    const result = await deliverImage(blob);
    button.disabled = false;
    status.className = `px-status${result.method === "failed" ? " is-error" : ""}`;
    status.textContent = phoneResultText(result);
  });
  const box = h("div", { class: "px-phone-fallback", id }, button, status);
  anchor.after(box);
  return box;
}

// 欄を作る。getImage(format) → Promise<{ blob, width, height, type }>。intent："export"（書き出す）／ "share"（共有する）
export function createExportPanel({ getImage, intent = "export", idPrefix = "px", nav = globalThis.navigator, onClose = null }) {
  const state = { format: "jpeg", image: null, token: 0, busy: false };
  const shareSupported = canShareImages(nav);
  const status = h("p", { class: "px-status", id: `${idPrefix}-status`, role: "status", "aria-live": "polite" });
  const formatGroup = h("div", { class: "pfe-seg px-format", role: "radiogroup", "aria-label": "画像の形式" });
  [
    { id: "jpeg", label: "JPEG（ふつう）" },
    { id: "png", label: "PNG（きれい・大きい）" },
  ].forEach((option) => {
    formatGroup.append(
      h("button", {
        type: "button",
        class: "pfe-seg-button",
        role: "radio",
        dataset: { value: option.id },
        "aria-checked": option.id === state.format ? "true" : "false",
        text: option.label,
        onclick: () => {
          if (state.format === option.id) return;
          state.format = option.id;
          formatGroup.querySelectorAll("[role=radio]").forEach((button) => button.setAttribute("aria-checked", button.dataset.value === option.id ? "true" : "false"));
          prepare();
        },
      }),
    );
  });
  const saveLabel = isAppleTouchDevice(nav) && shareSupported ? "写真に保存（共有シート）" : "端末に保存（ダウンロード）";
  const saveButton = h("button", { type: "button", class: `ps-button${intent === "export" ? "" : " ps-button--ghost"}`, id: `${idPrefix}-save`, disabled: true }, lineIcon(ICONS.download), saveLabel);
  const shareButton = shareSupported ? h("button", { type: "button", class: `ps-button${intent === "share" ? "" : " ps-button--ghost"}`, id: `${idPrefix}-share`, disabled: true }, lineIcon(ICONS.share), "共有する") : null;
  const panel = h(
    "div",
    { class: "px-panel", id: `${idPrefix}-panel`, role: "group", "aria-label": intent === "share" ? "共有する" : "画像を書き出す" },
    h("p", { class: "px-title", text: intent === "share" ? "共有する画像" : "スマホに保存する画像（写真アプリ・ファイルへ）" }),
    formatGroup,
    status,
    h("div", { class: "px-buttons" }, intent === "share" && shareButton ? [shareButton, saveButton] : [saveButton, shareButton]),
    h("p", { class: "px-note", text: "書き出す画像には、位置情報などの撮影データは入りません。元の写真はそのまま残ります。" }),
    shareSupported ? h("p", { class: "px-note px-note--rule", id: `${idPrefix}-sns-note`, text: SNS_RULE_NOTE }) : null,
    onClose ? h("button", { type: "button", class: "ps-text-button", text: "閉じる", onclick: () => onClose() }) : null,
  );

  async function prepare() {
    state.token += 1;
    const token = state.token;
    state.image = null;
    saveButton.disabled = true;
    if (shareButton) shareButton.disabled = true;
    status.className = "px-status";
    status.textContent = "画像を作っています…";
    try {
      const image = await getImage(state.format);
      if (token !== state.token) return;
      state.image = image;
      saveButton.disabled = false;
      if (shareButton) shareButton.disabled = false;
      status.textContent = `できました：${image.width}×${image.height}・${formatBytes(image.blob.size)}`;
      panel.dataset.ready = "1";
    } catch (error) {
      if (token !== state.token) return;
      status.className = "px-status is-error";
      status.textContent = frameErrorText(error);
    }
  }

  saveButton.addEventListener("click", async () => {
    if (!state.image || state.busy) return;
    state.busy = true;
    const result = await deliverImage(state.image.blob, { nav });
    state.busy = false;
    status.className = `px-status${result.method === "failed" ? " is-error" : " is-ok"}`;
    status.textContent =
      result.method === "shared"
        ? "共有シートでの操作が終わりました。「画像を保存」を選んだときは写真アプリに入っています（アプリからは確かめられないので、写真アプリで確かめてください）。"
        : result.method === "cancelled"
          ? "共有シートを閉じました（保存していません）。"
          : result.method === "downloaded"
            ? `ダウンロードを始めました（${result.fileName}）。端末の「ダウンロード」・ファイルの中を確かめてください。`
            : "書き出せませんでした。もう一度試してください。";
  });
  shareButton?.addEventListener("click", async () => {
    if (!state.image || state.busy) return;
    state.busy = true;
    const file = new File([state.image.blob], exportFileName(state.image.type), { type: state.image.type, lastModified: 0 });
    const result = await sharePhotoFile({ file }, nav);
    state.busy = false;
    status.className = `px-status${result.method === "failed" || result.method === "unsupported" ? " is-error" : " is-ok"}`;
    status.textContent =
      result.method === "shared" ? "共有シートでの操作が終わりました。" : result.method === "cancelled" ? "共有をやめました。" : "この端末では共有できませんでした。［端末に保存］を使ってください。";
  });

  prepare();
  return { element: panel, prepare, getState: () => ({ ...state }) };
}
