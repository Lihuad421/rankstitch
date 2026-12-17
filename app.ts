import {
  analyze,
  decide,
  edit,
  move,
  readSession,
  receipt,
  sides,
  type Block,
  type Edge,
  type Session,
  type Side,
  type Source,
} from "./merge.js";

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const names: Record<Source, string> = { base: "基准", left: "方案 A", right: "方案 B", both: "双方" };
const marks = { base: "0", left: "A", right: "B" };
const pad = (n: number) => String(n).padStart(2, "0");

function element<T extends keyof HTMLElementTagNameMap>(tag: T, cls = "", text?: string) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function button(text: string, fn: () => void, label = text, cls = "") {
  const el = element("button", cls, text);
  el.type = "button";
  el.setAttribute("aria-label", label);
  el.addEventListener("click", fn);
  return el;
}

const examples: Record<string, Session> = {};
function example(id: string, items: string, left: number[], right: number[]) {
  const base = items.split(" ");
  examples[id] = readSession({
    base,
    left: left.map((i) => base[i]),
    right: right.map((i) => base[i]),
  });
}
example(
  "cycle",
  "账号登录 离线草稿 快捷搜索 批量导出 权限面板 变更记录",
  [0, 2, 1, 3, 4, 5],
  [0, 1, 3, 2, 5, 4],
);
example(
  "clean",
  "火车站 书店 咖啡馆 花园 美术馆 河岸 夜市",
  [0, 2, 1, 3, 4, 5, 6],
  [0, 1, 2, 3, 5, 4, 6],
);
example(
  "multi",
  "序厅 手稿馆 版画厅 光影厅 中庭 瓷器馆 雕塑厅 文创店",
  [0, 2, 1, 3, 4, 6, 5, 7],
  [0, 1, 3, 2, 4, 5, 7, 6],
);

let state = examples.cycle;
let report = analyze(state.lists);
let page = 0;
let custom: string[] | null = null;
let drag: { side: Side; index: number } | null = null;
const past: Session[] = [],
  future: Session[] = [];
let timer = 0;

function notify(message: string) {
  get("notice").textContent = message;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    get("notice").textContent = "";
  }, 3400);
}

function show(next: Session, select = 0) {
  state = next;
  report = analyze(next.lists, next.decisions);
  page = select;
  custom = null;
  render();
}

function record(next: Session, select = 0) {
  past.push(state);
  if (past.length > 60) past.shift();
  future.length = 0;
  show(next, select);
}

function historyStep(src: Session[], dst: Session[]) {
  const next = src.pop();
  if (!next) return;
  dst.push(state);
  show(next);
}

get("undo").onclick = () => historyStep(past, future);
get("redo").onclick = () => historyStep(future, past);
document.addEventListener("keydown", (event) => {
  if (document.querySelector("dialog[open]")) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (event.shiftKey) historyStep(future, past);
    else historyStep(past, future);
  }
});

get<HTMLSelectElement>("examples").onchange = (event) => {
  const box = event.target as HTMLSelectElement;
  const next = examples[box.value];
  if (next) record(next);
  box.value = "";
};

function groups() {
  return report.blocks.filter((b) => b.cycle.length > 0);
}

function moveRow(side: Side, from: number, to: number) {
  if (from === to) return;
  const item = state.lists[side][from];
  const next = edit(state, side, from, to);
  const dropped = state.decisions.length - next.decisions.length;
  record(next);
  get("row-" + side + "-" + to).focus({ preventScroll: true });
  notify(
    names[side] +
      " · " +
      item +
      " 移至第 " +
      (to + 1) +
      " 位" +
      (dropped ? "，已清除 " + dropped + " 个过期决议。" : ""),
  );
}

function arrows(label: string, index: number, size: number, change: (position: number) => void) {
  const wrap = element("div", "arrows");
  const up = button("↑", () => change(index - 1), "上移 " + label);
  const down = button("↓", () => change(index + 1), "下移 " + label);
  up.disabled = index === 0;
  down.disabled = index === size - 1;
  wrap.append(up, down);
  return wrap;
}

function dragEvents(li: HTMLLIElement, side: Side, index: number) {
  li.draggable = true;
  li.tabIndex = 0;
  li.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
  li.onkeydown = (e) => {
    if (!e.altKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const to = index + (e.key === "ArrowUp" ? -1 : 1);
    if (to >= 0 && to < state.lists[side].length) moveRow(side, index, to);
  };
  li.ondragstart = (e) => {
    if (!e.dataTransfer) return;
    drag = { side, index };
    e.dataTransfer.setData("text/plain", state.lists[side][index]);
    e.dataTransfer.effectAllowed = "move";
    li.classList.add("dragging");
  };
  li.ondragover = (e) => {
    if (drag?.side !== side || drag.index === index) return;
    e.preventDefault();
    li.classList.add("target");
  };
  li.ondragleave = () => li.classList.remove("target");
  li.ondragend = () => {
    drag = null;
    document.querySelectorAll(".entry").forEach((row) => row.classList.remove("target", "dragging"));
  };
  li.ondrop = (e) => {
    e.preventDefault();
    if (drag?.side === side) moveRow(side, drag.index, index);
    drag = null;
  };
}

function renderLanes(active?: Block) {
  const highlight = new Set(active?.members.base);
  const linked = new Map<string, HTMLElement[]>();
  const lanes = sides.map((side) => {
    const items = state.lists[side];
    const lane = element("div", "lane " + side);
    const title = element("div", "lane-title");
    const titleText = element("div", "group");
    titleText.append(element("span", "mark", marks[side]), element("h2", "", names[side]));
    const count = items.filter((name, i) => name !== state.lists.base[i]).length;
    title.append(
      titleText,
      element("small", "", side === "base" ? items.length + " 项" : count + " 位变动"),
    );
    const ol = element("ol");
    ol.setAttribute("aria-label", names[side]);
    items.forEach((name, index) => {
      const li = element("li", "entry" + (highlight.has(name) ? " lit" : ""));
      li.id = "row-" + side + "-" + index;
      if (!linked.has(name)) linked.set(name, []);
      linked.get(name)!.push(li);
      const sync = (show: boolean) =>
        linked.get(name)!.forEach((row) => row.classList.toggle("linked", show));
      li.onmouseenter = () => sync(true);
      li.onmouseleave = () => sync(false);
      li.addEventListener("focusin", () => sync(true));
      li.addEventListener("focusout", () => sync(false));
      if (side !== "base") li.append(element("span", "handle", "⠿"));
      li.append(element("span", "pos", pad(index + 1)), element("span", "name", name));
      if (side !== "base") {
        dragEvents(li, side, index);
        li.append(
          arrows(names[side] + " " + name, index, items.length, (to) => moveRow(side, index, to)),
        );
      }
      ol.append(li);
    });
    const footer = element(
      "div",
      "lane-footer",
      side === "base" ? "原始顺序 · 只读" : "拖动或按 Alt + ↑ / ↓",
    );
    lane.append(title, ol, footer);
    return lane;
  });
  get("lanes").replaceChildren(...lanes);
}

function sourceTag(edge: Edge) {
  return element("span", "source " + edge.source, names[edge.source]);
}

function choose(block: Block, order: string[] | null) {
  const next = decide(state, block.key, order);
  const previousPage = page;
  record(next, previousPage);
  if (order) notify("已确定组内顺序，可在明细中查看未采纳的关系。");
  else notify("已撤回本组决议。");
}

function navigate(delta: number) {
  page += delta;
  custom = null;
  render();
}

function renderReview(block: Block | undefined, count: number) {
  const area = get("review");
  area.replaceChildren();
  const top = element("div", "bar");
  const label = element("div", "group");
  label.append(
    element("i", "orb" + (!block || block.resolved ? " ok" : "")),
    element("h2", "", !block ? "自动合并成功" : block.resolved ? "已裁决" : "发现顺序冲突"),
  );
  top.append(label);
  if (!block) {
    top.append(element("span", "mono", "MERGED"));
    const graphic = element("div", "success");
    // Constant artwork. User-provided labels are always written with textContent.
    graphic.innerHTML =
      '<svg viewBox="0 0 300 132" width="100%" height="100%" fill="none" aria-hidden="true"><path d="M18 29h54c49 0 45 73 98 73h111" stroke="#ffbfa9" stroke-width="6"/><path d="M18 102h58c45 0 50-73 96-73h109" stroke="#96e6d1" stroke-width="6"/><path d="M18 66h263" stroke="#d5d3ff" stroke-width="6"/><circle cx="148" cy="66" r="27" fill="#292850" stroke="#fff" stroke-width="2.5"/><path d="m135 66 9 9 17-20" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const changes = report.edges.filter((edge) => edge.source !== "base").length;
    area.append(
      top,
      graphic,
      element("p", "", "两份方案没有形成循环，所有先后要求可以同时满足。"),
      element("div", "metric", changes + " / " + report.edges.length),
      element("p", "", "有变化的条目对 / 全部条目对"),
      element("p", "summary", "可以直接复制合并顺序，或导出一份含原始输入和结果的 JSON。"),
    );
    return;
  }
  const controls = element("div", "group pager");
  if (count > 1) {
    const prev = button("‹", () => navigate(-1), "上一组冲突");
    const next = button("›", () => navigate(1), "下一组冲突");
    prev.disabled = page === 0;
    next.disabled = page === count - 1;
    controls.append(prev, element("span", "mono", page + 1 + "/" + count), next);
  } else {
    controls.append(element("span", "mono", block.order.length + " 项"));
  }
  top.append(controls);
  area.append(top, element("p", "", "每条箭头表示左侧必须在右侧之前。沿着下面三条要求走，会回到起点。"));
  const proof = element("div", "proof-list");
  for (const e of block.cycle) {
    const line = element("div", "proof");
    line.append(
      element("span", "term", e.first),
      element("span", "to", "→"),
      element("span", "term", e.then),
      sourceTag(e),
    );
    proof.append(line);
  }
  area.append(
    proof,
    element("p", "", "决定高亮的 " + block.order.length + " 项如何排序，其他条目保持自动合并。"),
  );
  const chooser = element("div", "chooser");
  for (const side of ["left", "right", "base"] as const) {
    const order = block.members[side];
    const b = button("采用" + names[side], () => choose(block, order));
    if (block.resolved && order.every((v, i) => block.order[i] === v)) {
      b.classList.add("selected");
      b.setAttribute("aria-pressed", "true");
    }
    chooser.append(b);
  }
  chooser.append(
    button(custom ? "收起调整" : "手动调整", () => {
      custom = custom ? null : block.order.slice();
      renderReview(block, count);
    }),
  );
  area.append(chooser);
  if (custom) {
    const list = element("ol", "manual");
    custom.forEach((name, index) => {
      const li = element("li", "entry");
      li.append(
        element("span", "pos", pad(index + 1)),
        element("span", "name", name),
        arrows("手动 " + name, index, custom!.length, (to) => {
          custom = move(custom!, index, to);
          renderReview(block, count);
        }),
      );
      list.append(li);
    });
    area.append(
      list,
      button("确认组内顺序", () => choose(block, custom), "确认组内顺序", "confirm"),
    );
  }
  if (block.resolved) {
    const summary = element("div", "bar summary");
    summary.append(
      element("span", "", block.overridden.length + " 条关系未采纳"),
      button("撤回决议", () => choose(block, null)),
    );
    area.append(summary);
  } else {
    area.append(element("p", "summary", "浅紫色标出当前冲突组。虚线条目暂按基准顺序显示。"));
  }
}

function renderOutput() {
  const ready = report.result !== null;
  const losses = report.blocks.reduce((sum, b) => sum + b.overridden.length, 0);
  get("result-title").textContent = ready ? "合并结果" : "合并预览";
  get("result-status").textContent = ready ? "可以导出" : report.pending + " 组待裁决";
  get("result-status").classList.toggle("good", ready);
  get<HTMLButtonElement>("copy").disabled = !ready;
  get<HTMLButtonElement>("export").disabled = !ready;
  const result = get("result");
  result.replaceChildren();
  let i = 0;
  for (const b of report.blocks) {
    for (const name of b.order) {
      const chip = element("li", !b.cycle.length ? "" : b.resolved ? "reviewed" : "unresolved");
      chip.append(element("span", "pos", pad(++i)), element("span", "", name));
      result.append(chip);
    }
  }
  get("result-note").textContent = ready
    ? "共 " +
      i +
      " 项 · " +
      (report.edges.length - losses) +
      " / " +
      report.edges.length +
      " 条关系已满足 · " +
      losses +
      " 条未采纳"
    : "全部冲突裁决后即可导出。虚线框内的顺序尚未确定。";
}

function render() {
  const conflicts = groups();
  const active = conflicts[page];
  renderLanes(active);
  renderReview(active, conflicts.length);
  renderOutput();
  get<HTMLButtonElement>("undo").disabled = past.length === 0;
  get<HTMLButtonElement>("redo").disabled = future.length === 0;
}

function audit() {
  const focus = get<HTMLSelectElement>("focus-item").value;
  const lostOnly = get<HTMLInputElement>("lost-only").checked;
  const rank = new Map(report.preview.map((v, i) => [v, i]));
  const unresolved = new Map<string, Block>();
  for (const b of report.blocks) if (!b.resolved) for (const name of b.order) unresolved.set(name, b);
  const body = get("rows");
  const fragment = document.createDocumentFragment();
  let count = 0;
  for (const edge of report.edges) {
    if (focus && edge.first !== focus && edge.then !== focus) continue;
    const pending =
      unresolved.has(edge.first) && unresolved.get(edge.first) === unresolved.get(edge.then);
    const lost = !pending && rank.get(edge.first)! > rank.get(edge.then)!;
    if (lostOnly && !lost) continue;
    const row = element("tr");
    const badge = element("td");
    badge.append(sourceTag(edge));
    row.append(
      element("td", "", edge.first),
      element("td", "", edge.then),
      badge,
      element("td", lost ? "lost" : "", pending ? "待裁决" : lost ? "未采纳" : "已满足"),
    );
    fragment.append(row);
    count++;
  }
  body.replaceChildren(fragment);
  get("audit-count").textContent = "显示 " + count + " / " + report.edges.length + " 条关系";
}

get("audit").onclick = () => {
  const filter = get<HTMLSelectElement>("focus-item");
  filter.replaceChildren(
    new Option("全部", ""),
    ...state.lists.base.map((item) => new Option(item, item)),
  );
  get<HTMLInputElement>("lost-only").checked = false;
  audit();
  get<HTMLDialogElement>("evidence").showModal();
};
get("focus-item").onchange = audit;
get("lost-only").onchange = audit;

const importer = get<HTMLDialogElement>("importer");
let draft: Session | null = null;
function loadDraft(input: Session) {
  draft = input;
  for (const side of sides)
    get<HTMLTextAreaElement>("input-" + side).value = input.lists[side].join("\n");
  get("form-error").textContent = "";
}
get("open-import").onclick = () => {
  loadDraft(state);
  importer.showModal();
};
get("help").onclick = () => get<HTMLDialogElement>("guide").showModal();
document.querySelectorAll<HTMLButtonElement>("dialog .close").forEach((b) => {
  b.onclick = () => b.closest("dialog")!.close();
});

get<HTMLInputElement>("json-input").onchange = async (event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    if (file.size > 1_000_000) throw new Error("文件超过 1 MB。");
    loadDraft(readSession(JSON.parse(await file.text())));
  } catch (error) {
    get("form-error").textContent =
      error instanceof SyntaxError ? "JSON 无法解析，请检查文件内容。" : (error as Error).message;
  }
};

get("import-form").onsubmit = (e) => {
  e.preventDefault();
  try {
    const edited = Object.fromEntries(
      sides.map((side) => [
        side,
        get<HTMLTextAreaElement>("input-" + side)
          .value.replace(/\n+$/, "")
          .split("\n"),
      ]),
    );
    const next = readSession(edited);
    const keep =
      draft && sides.every((side) => draft!.lists[side].join("\n") === next.lists[side].join("\n"));
    record(keep ? draft! : next);
    importer.close();
    notify("已导入 " + next.lists.base.length + " 个条目。");
  } catch (error) {
    get("form-error").textContent = (error as Error).message;
  }
};

function download(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" });
  const href = URL.createObjectURL(blob);
  const a = element("a");
  a.href = href;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 2000);
}

get("save").onclick = () => download("rankstitch-session.json", state);
get("export").onclick = () => {
  if (report.result) download("rankstitch-result.json", receipt(state));
};
get("copy").onclick = async () => {
  if (!report.result) return;
  const text = report.result.join("\n");
  try {
    await navigator.clipboard.writeText(text);
    notify("已复制合并顺序。");
  } catch {
    const field = get<HTMLTextAreaElement>("copy-area");
    field.value = text;
    get<HTMLDialogElement>("copy-dialog").showModal();
    field.select();
  }
};
render();
