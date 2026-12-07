// 推しフォトスタジオ・写真フレームの画面で使う、小さな DOM の道具（2026-12-03新設）。
// 聖地巡礼の写真の画面（js/seichiPhotoScreen.js）の h()・put() と同じ書き方。

// 要素を作る。props：class・text・dataset・on〇〇（押したとき など）・そのほかの属性。false／null の属性は付けない
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  Object.entries(props ?? {}).forEach(([key, value]) => {
    if (value === null || value === undefined || value === false) return;
    if (key === "class") element.className = value;
    else if (key === "text") element.textContent = value;
    else if (key === "dataset") Object.assign(element.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") element.addEventListener(key.slice(2), value);
    else if (key === "hidden") element.hidden = true;
    else if (key === "value") element.value = value;
    else if (key === "checked") element.checked = true;
    else if (value === true) element.setAttribute(key, "");
    else element.setAttribute(key, String(value));
  });
  children.flat(Infinity).forEach((child) => {
    if (child === null || child === undefined || child === false) return;
    element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  });
  return element;
}

export function put(parent, ...children) {
  children.flat(Infinity).forEach((child) => {
    if (child === null || child === undefined || child === false) return;
    parent.append(child);
  });
  return parent;
}

// 【v440 uxfix R-01】DOM の replaceChildren・after・before に null を直に渡すと、画面に「null」という文字が出る
// （h() の子と違い、取り除かれない）。「条件 ? 部品 : null」をそのまま渡せるように、空の値を除いてから渡す
export function presentChildren(children) {
  return children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false && child !== "");
}

// 中身を入れ替える（null・undefined・false は入れない）
export function setChildren(parent, ...children) {
  parent.replaceChildren(...presentChildren(children));
  return parent;
}

// 要素のすぐ後ろに足す（null・undefined・false は足さない）
export function putAfter(node, ...children) {
  node.after(...presentChildren(children));
  return node;
}

// 写真を選ぶボタン（<label> の中に見えない <input type="file">）。同じ写真をもう一度選んでも動くよう、選んだらすぐ空にする
export function photoPickButton(text, { className = "ps-button", id = null, onFile, accept = "image/*", icon = null, sub = "" }) {
  const input = h("input", { type: "file", accept, class: "ps-file-input", id, "aria-label": text });
  input.addEventListener("change", () => {
    const file = input.files?.[0] ?? null;
    input.value = "";
    if (file) onFile(file);
  });
  return h("label", { class: `${className} ps-file-button` }, icon, sub ? h("span", { class: "ps-button-texts" }, h("b", { text }), h("small", { text: sub })) : text, input);
}

// 小さな線の絵（アイコン）。d：SVG の path
export function lineIcon(d, className = "ps-icon") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", d);
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.9");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

export const ICONS = {
  undo: "M9 7 4 12l5 5M4 12h10a6 6 0 0 1 0 12",
  undoShort: "M9 6 4 11l5 5M4 11h10.5a5 5 0 0 1 0 10H12",
  redo: "M15 6l5 5-5 5M20 11H9.5a5 5 0 0 0 0 10H12",
  photo: "M4 7h3l1.6-2h6.8L17 7h3v12H4ZM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
  sliders: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
  heart: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  share: "M12 15V4M8 8l4-4 4 4M6 12v8h12v-8",
  album: "M4 5h16v14H4ZM4 15l4.5-4.5 4 4 2.5-2.5L20 17",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM20 20l-4.7-4.7",
  trash: "M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13",
  edit: "M4 20h4L19 9l-4-4L4 16ZM13.5 6.5l4 4",
  star: "M12 4l2.4 5 5.4.6-4 3.7 1.1 5.3L12 16l-4.9 2.6 1.1-5.3-4-3.7 5.4-.6Z",
  video: "M4 6h11v12H4ZM15 10l5-3v10l-5-3",
  collage: "M4 4h7v9H4ZM13 4h7v5h-7ZM13 11h7v9h-7ZM4 15h7v5H4Z",
  // 【v437】写真を選ぶ（重なった写真）・アルバム（本）
  images: "M8 8h12v11H8ZM5 5h12v3M5 5v11h3M8 16l3.5-3.5 3 3 2-2L20 17",
  book: "M5 5a2 2 0 0 1 2-2h12v15H7a2 2 0 0 0-2 2ZM5 20a2 2 0 0 0 2 1h12v-3M9 7h6",
};
