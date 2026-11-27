import {
  sides, metrics, checks, results, now, createMatch, checkpoint,
  undo, advance, snapshot, game, latest, wins, validBackup, csv,
  flowChecks, confirmTurn, setMetric, mulliganCounts, openingHand,
  openingPending, confirmOpening, runeLimit, metricMaximum,
  battlefieldNames, battlefieldControls, battlefieldPoints, battlefieldScore,
  changeBattlefield, victoryLeader, victoryScore, canSkipTurn, skipTurn
} from "./model.mjs";

const $ = selector => document.querySelector(selector);
const key = "riftbound-judge-toolkit.v1";
const empty = () => ({ version: 1, theme: "dark", selected: null, matches: [] });
let state = empty();
let recovery = false;
let stored = null;
try {
  const raw = stored = localStorage.getItem(key);
  if (raw !== null) {
    const parsed = JSON.parse(raw);
    if (!validBackup(parsed)) throw new Error("invalid backup");
    state = parsed;
  }
} catch {
  recovery = true;
  storageWarning("無法讀取既有資料。已暫停覆寫，請從 JSON 備份恢復或先匯出目前工作。");
}
let historyOpen = false;
let filter = "all";
let lastTransition = -Infinity;
let battlefieldDraftTurn;
const battlefieldDrafts = new Map();
const workspace = $("#workspace");
const dialog = $("#dialog");
const match = () => state.matches.find(item => item.id === state.selected);
const activeGame = () => match().games.at(-1);
const esc = value => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const stamp = value => new Date(value).toLocaleString("zh-TW", { hour12: false });
const names = (record, side) => record.fields[side.toLowerCase()];
const options = (pairs, value) => pairs.map(([id, label]) =>
  `<option value="${esc(id)}" ${String(id) === String(value) ? "selected" : ""}>${esc(label)}</option>`).join("");
const playerOptions = record => sides.map(side => [side, `Player ${side} · ${names(record, side)}`]);
const checkOptions = checks.map((label, index) => [index, label]);
const liveMetricLabels = { ...metrics, hand: "手牌總數", rune: "場上符文總數" };
const controlOptions = Object.entries(battlefieldControls);
const pointOptions = [["", "未得分"], ...Object.entries(battlefieldPoints)];
const judgePlayers = [["A", "Player A"], ["B", "Player B"], ["both", "雙方"], ["other", "其他"]];
const appeals = [["no", "否"], ["yes", "是"], ["pending", "待確認"]];

function storageWarning(message) {
  $("#storage").hidden = !message;
  $("#storage").textContent = message;
}

function save(data = state, replace = false) {
  if (recovery && !replace) return false;
  try {
    if (!replace && localStorage.getItem(key) !== stored) {
      warnOtherTab();
      return false;
    }
    const serialized = JSON.stringify(data);
    localStorage.setItem(key, serialized);
    stored = serialized;
    storageWarning("");
    return true;
  } catch {
    storageWarning("自動儲存失敗。資料仍在目前頁面，請立即匯出 JSON 備份，避免關閉或重新整理。");
    return false;
  }
}

function warnOtherTab() {
  recovery = true;
  storageWarning("另一個分頁已更新資料。此分頁已暫停自動儲存，請先匯出 JSON，再重新整理。");
}

window.addEventListener("storage", event => {
  if (event.storageArea === localStorage && (event.key === key || event.key === null) &&
    localStorage.getItem(key) !== stored) warnOtherTab();
});

function announce(message) {
  $("#notice").textContent = message;
}

function update(message) {
  save();
  render();
  if (message) announce(message);
}

function download(name, contents, type) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function modal(title, body, submit, submitLabel = "儲存", required = false) {
  dialog.toggleAttribute("data-required", required);
  dialog.innerHTML = `<form autocomplete="off"><h2 id="dialog-title"${required ? ' tabindex="-1" autofocus' : ""}>${title}</h2><div class="form-body">${body}</div>
    <div class="dialog-actions">${required ? "" : '<button type="button" data-cancel>取消</button>'}
    <button type="submit" class="primary">${submitLabel}</button></div></form>`;
  const cancel = dialog.querySelector("[data-cancel]");
  if (cancel) cancel.onclick = () => dialog.close();
  dialog.querySelector("form").onsubmit = event => {
    event.preventDefault();
    if (submit(Object.fromEntries(new FormData(event.currentTarget))) !== false) dialog.close();
  };
  const wasOpen = dialog.open;
  if (!wasOpen) dialog.showModal();
  if (required) dialog.querySelector("#dialog-title").focus({ preventScroll: true });
  else if (wasOpen) dialog.querySelector("input, select, textarea, button")?.focus();
}

dialog.addEventListener("cancel", event => {
  if (dialog.hasAttribute("data-required")) event.preventDefault();
});
dialog.addEventListener("close", showFlowGate);

function confirmClearRecords() {
  if (!state.matches.length) return;
  modal("清除所有紀錄？", `
    <p>將清除目前瀏覽器中的 ${state.matches.length} 場對局，包含草稿、分數、歷史和 Judge Call。</p>
    <p class="muted">如需保留紀錄，請先取消並下載 JSON 備份。</p>`, () => {
    modal("最後確認清除", `
      <p>這會永久清除目前瀏覽器的所有對局紀錄。</p>
      <label class="checkbox clear-acknowledgement">
        <input type="checkbox" name="acknowledged" value="yes" required>
        我確認要清除所有紀錄
      </label>
      <p class="form-error" role="alert"></p>`, fields => {
      if (fields.acknowledged !== "yes") return false;
      const cleared = { ...empty(), theme: state.theme };
      if (!save(cleared)) {
        dialog.querySelector(".form-error").textContent = recovery
          ? "請先重新整理，查看目前的對局紀錄後再清除。"
          : "清除失敗，現有紀錄已保留。";
        return false;
      }
      state = cleared;
      historyOpen = false;
      filter = "all";
      render();
      announce("已清除所有紀錄");
    }, "確認清除");
    const checkbox = dialog.querySelector('[name="acknowledged"]');
    const submit = dialog.querySelector('[type="submit"]');
    submit.classList.add("danger-action");
    submit.disabled = true;
    checkbox.onchange = () => { submit.disabled = !checkbox.checked; };
    dialog.querySelector("[data-cancel]").focus();
    return false;
  }, "繼續確認");
}

const input = (label, name, attrs = "") => `<label>${label}<input name="${name}" ${attrs}></label>`;
const select = (label, name, pairs, value) =>
  `<label>${label}<select name="${name}">${options(pairs, value)}</select></label>`;
const area = (label, name, value = "", attrs = "") =>
  `<label>${label}<textarea name="${name}" rows="2" ${attrs}>${esc(value)}</textarea></label>`;

function countField(label, name, min, max, value) {
  return `<div class="count-field" role="group" aria-labelledby="${name}-label">
    <span id="${name}-label">${label}</span>
    <div class="stepper">
      <button type="button" data-count-step="-1" aria-label="${label} 減一" ${value === null || value <= min ? "disabled" : ""}>−</button>
      <input name="${name}" value="${value ?? ""}" data-min="${min}" data-max="${max}"
        aria-labelledby="${name}-label" placeholder="未選" readonly tabindex="-1">
      <button type="button" data-count-step="1" aria-label="${label} 加一" ${value >= max ? "disabled" : ""}>＋</button>
    </div>
  </div>`;
}

function stepCount(event) {
  const button = event.target.closest("[data-count-step]");
  if (!button || button.disabled) return;
  const row = button.parentElement;
  const count = row.querySelector("input");
  const min = Number(count.dataset.min);
  const max = Number(count.dataset.max);
  const next = count.value === "" ? min : Number(count.value) + Number(button.dataset.countStep);
  count.value = String(next);
  const [minus, plus] = row.querySelectorAll("button");
  minus.disabled = next === min;
  plus.disabled = next === max;
  count.dispatchEvent(new Event("change", { bubbles: true }));
}

dialog.addEventListener("click", stepCount);
workspace.addEventListener("click", stepCount);

const openingReady = g => sides.every(side => mulliganCounts.includes(g.opening.mulligans[side]));
const digitsOnly = 'required inputmode="numeric" pattern="[0-9]+" maxlength="40" autocomplete="off" title="請輸入 0 到 9 的數字"';

$("#new").onclick = () => modal("建立 Match", `
  <div class="form-grid">
    <div class="wide">${input("賽事名稱", "event", 'required maxlength="160" value="符文戰場鑄魂淬鍊Regional Qualifier"')}</div>
    ${input("賽事輪次 Round", "match-round", digitsOnly)}
    ${input("桌號 Table Number", "match-table", digitsOnly)}
    ${input("裁判名稱（選填）", "judge", 'maxlength="100"')}
    ${countField("目前盤次 Game", "game", 1, 3, 1)}
    ${input("Player A", "a", 'required maxlength="100"')}
    ${input("Player B", "b", 'required maxlength="100"')}
    ${countField("Player A 盤數勝場", "winsA", 0, 2, 0)}
    ${countField("Player B 盤數勝場", "winsB", 0, 2, 0)}
    ${select("起始玩家", "starter", judgePlayers.slice(0, 2), "A")}
  </div><p class="form-error" role="alert"></p>`, ({ "match-round": round, "match-table": table, ...values }) => {
  const fields = { ...values, round, table };
  Object.keys(fields).forEach(key => { fields[key] = fields[key].trim(); });
  const error = dialog.querySelector(".form-error");
  if (["event", "round", "table", "a", "b"].some(key => !fields[key])) {
    error.textContent = "請填寫賽事、Round、桌號和雙方玩家。";
    return false;
  }
  if (Number(fields.winsA) + Number(fields.winsB) >= Number(fields.game)) {
    error.textContent = "雙方勝場總和必須小於目前盤次。";
    return false;
  }
  const record = createMatch(fields);
  state.matches.push(record);
  choose(record.id, "已建立對局");
}, "建立 Match");

function choose(id, message) {
  state.selected = id;
  historyOpen = false;
  filter = "all";
  update(message);
}

$("#matches").onchange = event => choose(event.target.value || null);
$("#theme").onclick = () => {
  state.theme = state.theme === "dark" ? "light" : "dark";
  save();
  theme();
};
$("#backup").onclick = () => download("riftbound-backup.json", JSON.stringify(state, null, 2), "application/json");
$("#restore").onclick = () => $("#file").click();
$("#clear-records").onclick = confirmClearRecords;
$("#file").onchange = async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  let incoming;
  try {
    incoming = JSON.parse(await file.text());
    if (!validBackup(incoming)) throw new Error("invalid");
  } catch {
    announce("匯入失敗。請選擇有效的 V0.1 JSON 備份。");
    return;
  }
  modal("還原 JSON 備份", `<p>備份包含 ${incoming.matches.length} 場對局。還原將取代目前瀏覽器中的所有對局與主題設定。</p>`, () => {
    state = incoming;
    recovery = false;
    historyOpen = false;
    filter = "all";
    save(state, true);
    render();
    announce("已讀取備份");
  }, "確認取代");
};

function theme() {
  document.documentElement.dataset.theme = state.theme;
  $("#theme").textContent = state.theme === "dark" ? "淺色模式" : "深色模式";
}

function playerCard(record, value, side) {
  const active = value.active === side;
  const disabled = value.flowConfirmed ? "" : "disabled";
  return `<section class="player player-${side} ${active ? "active" : ""}">
    <header class="player-head"><div><div class="player-id">PLAYER ${side}</div>
    <h2>${esc(names(record, side))}</h2></div>
    ${active ? '<span class="active-tag">● Active Player</span>' : ""}</header>
    <div class="metrics">${Object.entries(metrics).map(([key, label]) => {
      const metric = value.players[side][key];
      return `<div class="metric">
        <label for="${side}-${key}">${liveMetricLabels[key]}</label>
        <div class="stepper">
          <button type="button" data-step="-1" data-side="${side}" data-key="${key}" aria-label="Player ${side} ${label} 減一" ${disabled}>−</button>
          <input id="${side}-${key}" data-metric data-side="${side}" data-key="${key}" inputmode="numeric"
            aria-label="Player ${side} ${label}" aria-describedby="${side}-${key}-status" value="${esc(metric.value)}" placeholder="—" ${disabled}>
          <button type="button" data-step="1" data-side="${side}" data-key="${key}" aria-label="Player ${side} ${label} 加一" ${disabled}>＋</button>
        </div>
        <small id="${side}-${key}-status">${metricStatus(metric)}</small>
      </div>`;
    }).join("")}</div>
  </section>`;
}

function metricStatus(metric) {
  if (metric.value === null) return "未知";
  return metric.confirmed ? "已確認" : "尚未重新確認";
}

function openingPanel(record, g) {
  const order = [g.starter, ...sides.filter(player => player !== g.starter)];
  return `<section class="opening-panel panel" aria-labelledby="opening-title">
    <h2 id="opening-title">開局・起手與調度</h2>
    <p class="muted">雙方起手各 ${openingHand} 張。調度第一次點「＋」選 0 張，再點增加 1 張。</p>
    <div class="form-grid">${order.map(player => `<fieldset class="opening-player">
      <legend>Player ${player} · ${player === g.starter ? "先手" : "後手"}</legend>
      <strong>${esc(names(record, player))}</strong>
      ${countField("調度張數", "mulligan-" + player, mulliganCounts[0], mulliganCounts.at(-1), g.opening.mulligans[player] ?? null)}
    </fieldset>`).join("")}</div>
    <button type="button" class="primary" data-action="start-turn" ${openingReady(g) ? "" : "disabled"}>確認調度並開始 Turn 1</button>
  </section>`;
}

function awaitingFlow(record, g) {
  return !record.closed && !g.result && !openingPending(g) && !g.current.flowConfirmed;
}

function showFlowGate() {
  const record = match();
  if (!record || dialog.open) return;
  const g = record.games.at(-1);
  if (!awaitingFlow(record, g)) return;
  const { current } = g;
  const completed = { draw: "已抽牌（手牌 +1）", rune: "已導引符文（自動計入）" };
  modal(`Turn ${current.number} · 流程確認`, `
    ${select("目前回合玩家", "active", playerOptions(record), current.active)}
    ${current.scheduledPlayer ? `<p class="muted">額外回合 · 原預定的 Player ${current.scheduledPlayer} 回合延後。</p>` : ""}
    <p class="muted">請確認抽牌和符文。確認時會先計入據守得分。</p>
    <div class="form-grid flow-options">${Object.entries(flowChecks).map(([name, definition]) => `<fieldset>
      <legend>${definition.label}</legend>
      ${[[1, completed[name]], [3, "本次不適用"]].map(([status, label]) => `<label class="flow-check${status === 3 ? " flow-check-optional" : ""}">
        <input type="radio" name="${name}" value="${status}" required ${current[name] === status ? "checked" : ""}>
        <span>${label}</span></label>`).join("")}</fieldset>`).join("")}</div>
    <div class="actions">${canSkipTurn(g) ? '<button type="button" data-gate-skip>跳過回合（插入額外回合）</button>' : ""}
      <button type="button" data-gate-call>＋ Judge Call</button>
      ${record.undo ? '<button type="button" data-gate-undo>復原上一項操作</button>' : ""}</div>`, fields => {
    if (!confirmTurn(record, fields.active, { draw: Number(fields.draw), rune: Number(fields.rune) })) return false;
    update("已確認本回合流程");
  }, "確認並進入回合", true);
  const form = dialog.querySelector("form");
  const submit = form.querySelector('[type="submit"]');
  const syncSubmit = () => { submit.disabled = !form.elements.draw.value || !form.elements.rune.value; };
  form.onchange = event => {
    if (event.target.name === "active") {
      for (const choice of form.querySelectorAll('input[type="radio"]')) choice.checked = false;
    }
    syncSubmit();
  };
  syncSubmit();
  form.querySelector("[data-gate-call]").onclick = () => logCall(record, g);
  const undoButton = form.querySelector("[data-gate-undo]");
  if (undoButton) undoButton.onclick = () => confirmUndo(record);
  const skipButton = form.querySelector("[data-gate-skip]");
  if (skipButton) skipButton.onclick = () => {
    if (!skipTurn(record)) return;
    dialog.close();
    update(`已插入 Player ${current.active} 的額外回合`);
  };
}

function pendingScoreText(value) {
  return value.pendingScore ? `Player ${value.active} 本回合 +${value.pendingScore} 分。原分數未知，請填寫含本回合得分的總分。` : "";
}

function battlefieldResults(value, key) {
  return sides.flatMap(player => {
    const scored = battlefieldScore(value, key, player);
    if (!scored) return [];
    return [player + " " + (scored === "conquer-draw" ? "征服改抽 1 張" : battlefieldPoints[scored] + " +1 分")];
  }).join(" · ");
}

function battlefieldStatus(control, choice) {
  const current = "目前：" + battlefieldControls[control];
  return choice === control ? current : current + " · 待確認：" + battlefieldControls[choice];
}

function battlefieldPanel(value) {
  return `<section class="battlefields panel" aria-labelledby="battlefields-title">
    <h3 id="battlefields-title">戰場控制權</h3>
    ${Object.entries(battlefieldNames).map(([key, label]) => {
      const field = value.battlefields?.[key];
      const control = field?.control ?? "open";
      const choice = battlefieldDrafts.get(key) ?? control;
      return `<fieldset class="battlefield" data-battlefield="${key}" data-control="${control}" ${value.flowConfirmed ? "" : "disabled"}>
        <legend>${label}</legend>
        <div class="battlefield-states">${controlOptions.map(([id, name]) => `<label class="battlefield-choice">
          <input type="radio" name="battlefield-${key}" value="${id}" data-battlefield-choice="${key}" ${id === choice ? "checked" : ""}>
          <span>${name}</span></label>`).join("")}</div>
        <small data-battlefield-status role="status">${battlefieldStatus(control, choice)}</small>
        <button type="button" data-action="confirm-battlefield" data-key="${key}" aria-label="確認${label}變更"
          ${choice === control ? "disabled" : ""}>確認變更</button>
        <small>${battlefieldResults(value, key) || "本回合未計分"}</small>
      </fieldset>`;
    }).join("")}
    <p id="pending-score" class="pending-score" role="status" ${value.pendingScore ? "" : "hidden"}>${pendingScoreText(value)}</p>
  </section>`;
}

function refreshVictory(record, value) {
  const leader = value.flowConfirmed ? victoryLeader(value) : null;
  $("#victory-notice").hidden = !leader;
  $("#victory-caption").textContent = leader
    ? `${names(record, leader)}（${leader}）已達 ${victoryScore} 分門檻。請在結算完成後確認勝方。` : "";
}

function render() {
  theme();
  $("#clear-records").disabled = !state.matches.length;
  const record = match();
  const g = record?.games.at(-1);
  const value = g?.current;
  if (value !== battlefieldDraftTurn) {
    battlefieldDraftTurn = value;
    battlefieldDrafts.clear();
  }
  $("#matches").innerHTML = options([["", "選擇對局"], ...state.matches.slice().reverse().map(item =>
    [item.id, `R${item.fields.round}${item.fields.table ? " · 桌 " + item.fields.table : ""} · ${item.fields.a} vs ${item.fields.b}${item.closed ? "（已結束）" : ""}`]
  )], state.selected ?? "");
  if (!record) {
    workspace.innerHTML = `<section class="empty"><span class="empty-icon" aria-hidden="true">◇</span>
      <h1>對局紀錄</h1><p>建立 Match 開始記錄，或從上方開啟先前對局。</p>
      <button class="primary" type="button" data-action="create">建立第一場 Match</button></section>`;
    return;
  }
  const openGame = !record.closed && !g.result;
  const preparing = openGame && openingPending(g);
  const running = openGame && !preparing;
  const locked = running && !value.flowConfirmed;
  workspace.innerHTML = `
    <section class="match-heading">
      <div><p class="context">ROUND ${esc(record.fields.round)}${record.fields.table ? ` <span>／</span> TABLE ${esc(record.fields.table)}` : ""}</p>
      <h1>${esc(record.fields.event)}</h1>${record.fields.judge ? `<p class="muted">裁判 ${esc(record.fields.judge)}</p>` : ""}</div>
      <div class="match-score"><small>BO3 · 盤數勝場</small><strong><span>A</span> ${wins(record, "A")} <span>–</span> ${wins(record, "B")} <span>B</span></strong></div>
    </section>
    <section class="turnbar">
      <div class="turn-title"><span>Game ${g.number}</span><h2>${openingPending(g) ? "開局" : "Turn " + value.number}</h2></div>
      ${running ? `<p><strong>${esc(names(record, value.active))}（${value.active}）</strong><br>
        <small>${locked ? "等待流程確認" : "流程已確認"}${value.scheduledPlayer ? " · 額外回合" : ""}</small></p>` :
        `<p>${preparing ? "等待確認調度" : record.closed ? "Match 已結束" : "Game 已結束"}${g.result ? " · " + results[g.result.outcome] : ""}</p>`}
      <button type="button" data-action="call" ${record.closed ? "disabled" : ""}>＋ Judge Call</button>
    </section>
    ${preparing ? openingPanel(record, g) : ""}
    ${running ? `
      <section id="victory-notice" class="victory-notice panel" hidden>
        <p id="victory-caption" role="status"></p>
        <button type="button" class="primary" data-action="verify-win">確認勝方</button>
      </section>
      <section aria-labelledby="totals-title">
        <h3 id="totals-title" class="totals-heading">即時總數</h3>
        <div class="player-grid">${playerCard(record, value, "A")}${battlefieldPanel(value)}${playerCard(record, value, "B")}</div>
      </section>
      <section class="turn-editor">
        ${area("回合備註", "notes", value.notes, 'placeholder="記錄本回合觀察…" ' + (locked ? "disabled" : ""))}
      </section>
      <div class="actions turn-actions">
        <button type="button" class="primary" data-action="advance" ${locked ? "disabled" : ""}>儲存並進入下一回合 <span aria-hidden="true">→</span></button>
        <button type="button" data-action="previous" ${g.history.length ? "" : "disabled"}>← 上一回合</button>
        <button type="button" data-action="undo" ${record.undo ? "" : "disabled"}>復原 Undo</button>
      </div>` : ""}
    <section class="management"><h3>Game / Match 管理</h3>
      <div class="actions">
        ${openGame ? '<button data-action="end-game">結束 Game</button>' : ""}
        ${!record.closed && g.result && sides.every(side => wins(record, side) < 2) ?
          '<button class="primary" data-action="next-game">建立下一盤</button>' : ""}
        ${!record.closed ? '<button data-action="end-match">結束 Match</button>' :
          '<button data-action="reopen">重新開啟 Match</button>'}
        ${!running ? `<button data-action="undo" ${record.undo ? "" : "disabled"}>復原 Undo</button>` : ""}
        <button data-action="csv">匯出 CSV</button>
      </div>
      ${record.games.map(item => `
        ${item.opening?.confirmedAt ? `<p class="muted">Game ${item.number} 調度 · A ${item.opening.mulligans.A} 張 · B ${item.opening.mulligans.B} 張</p>` : ""}
        ${item.result ? `<p class="muted">Game ${item.number} · ${results[item.result.outcome]} ${esc(item.result.notes)}</p>` : ""}`).join("")}
    </section>
    <details id="history" class="panel" ${historyOpen ? "open" : ""}>
      <summary>History 回合紀錄 <span>${record.games.reduce((sum, item) => sum + item.history.length, 0)} 筆</span></summary>
      <div class="history-content">${select("篩選 Game", "filter",
        [["all", "全部"], ...record.games.map(item => [item.number, "Game " + item.number])], filter)}
        ${historyRows(record)}</div>
    </details>
    <details class="panel calls"><summary>Judge Call 紀錄 <span>${record.calls.length} 筆</span></summary>
      <div class="history-content">${callRows(record)}</div>
    </details>`;
  $("#history").ontoggle = event => {
    if (event.currentTarget.isConnected) historyOpen = event.currentTarget.open;
  };
  if (running) refreshVictory(record, value);
  queueMicrotask(showFlowGate);
}
const optionsLabel = (pairs, key) => pairs.find(([id]) => id === key)?.[1];

function callRows(record) {
  return `${record.calls.length ? record.calls.slice().reverse().map(call =>
        `<article><strong>Game ${call.game} · Turn ${call.turn} · ${esc(optionsLabel(judgePlayers, call.players))}</strong>
        <small>${esc(stamp(call.time))}</small><p>${esc(call.incident)}</p>
        <p>處理方式　${esc(call.ruling || "—")}</p><p>Time Extension　${call.extension ?? "—"} 分鐘 · Appeal　${optionsLabel(appeals, call.appeal)}</p>
        ${call.notes ? `<p>${esc(call.notes)}</p>` : ""}</article>`).join("") : "<p>尚無紀錄。</p>"}`;
}

function historyRows(record) {
  const rows = record.games.filter(item => filter === "all" || String(item.number) === filter)
    .flatMap(item => item.history.map((row, index) => ({ item, row, index }))).reverse();
  return rows.length ? rows.map(({ item, row, index }) => `
    <article class="history-row">
      <div class="history-heading"><strong>Round ${esc(record.fields.round)} · Game ${item.number} · Turn ${row.original.number}</strong>
      <button data-action="edit" data-game="${item.number}" data-index="${index}">修正</button></div>
      <small>儲存於 ${esc(stamp(row.time))}</small>
      ${turnSummary(record, latest(row))}
      ${row.revisions.length ? `<details><summary>${row.revisions.length} 次修正 · 最近 ${esc(stamp(row.revisions.at(-1).time))}</summary>
        <small>原始紀錄 · ${esc(stamp(row.time))}</small>${turnSummary(record, row.original)}
        ${row.revisions.map(revision => `<small>修正 · ${esc(stamp(revision.time))}</small>${turnSummary(record, revision.turn)}`).join("")}
      </details>` : ""}
    </article>`).join("") : "<p>尚無已儲存的回合。</p>";
}

function turnSummary(record, value) {
  return `<p>Active Player · ${esc(names(record, value.active))} (${value.active}) · 抽牌 ${checks[value.draw]} · 符文 ${checks[value.rune]}</p>
    ${value.scheduledPlayer ? `<p>額外回合 · 原預定 Player ${value.scheduledPlayer} 延後</p>` : ""}
    ${value.battlefields ? `<p>${Object.entries(battlefieldNames).map(([key, label]) => {
      const field = value.battlefields[key];
      const scoring = battlefieldResults(value, key);
      return `${label} ${battlefieldControls[field.control]}${scoring ? "（" + scoring + "）" : ""}`;
    }).join(" · ")}</p>` : ""}
    ${value.pendingScore ? `<p>${pendingScoreText(value)}</p>` : ""}
    <div class="summary-grid">${sides.map(side => `<div><strong>Player ${side}</strong>
      ${Object.entries(metrics).map(([key, label]) => {
        const metric = value.players[side][key];
        const text = metric.value === null ? "未知" : metric.value + (metric.confirmed ? "" : "（未重新確認）");
        return `<div>${label}　${text}</div>`;
      }).join("")}</div>`).join("")}</div>
    <p class="notes">備註　${esc(value.notes || "—")}</p>`;
}

function editTurn(record, g, index, previous = false) {
  const row = g.history[index];
  const value = latest(row);
  modal(`${previous ? "上一回合" : "修正紀錄"} · Game ${g.number} · Turn ${value.number}`, `
    <p class="muted">原始紀錄與修正時間會保留。目前回合的草稿會保留。</p>
    <div class="form-grid">${select("Active Player", "active", playerOptions(record), value.active)}
    ${select("抽牌 Draw Check", "draw", checkOptions, value.draw)}
    ${select("符文 Rune Check", "rune", checkOptions, value.rune)}</div>
    ${value.battlefields ? `<div class="form-grid">${Object.entries(battlefieldNames).map(([key, label]) => {
      const field = value.battlefields[key];
      return `<fieldset><legend>${label}</legend>
        ${select("控制權", key + "-control", controlOptions, field.control)}
        ${sides.map(player => select(player + " 本回合計分", key + "-scored-" + player, pointOptions,
          battlefieldScore(value, key, player) ?? "")).join("")}</fieldset>`;
    }).join("")}</div>` : ""}
    <div class="form-grid">${sides.map(side => `<fieldset><legend>Player ${side}</legend>
      ${Object.entries(metrics).map(([key, label]) => {
        const metric = value.players[side][key];
        const name = side + "-" + key;
        return input(label, name, `type="text" inputmode="numeric" pattern="[0-9]*" placeholder="未知" value="${esc(metric.value)}"`) +
          `<label class="checkbox"><input type="checkbox" name="${name}-confirmed" ${metric.confirmed ? "checked" : ""}>已確認</label>`;
      }).join("")}</fieldset>`).join("")}</div>
    ${area("回合備註", "notes", value.notes)}<p class="form-error" role="alert"></p>`, fields => {
    const corrected = structuredClone(value);
    Object.assign(corrected, { active: fields.active, draw: +fields.draw, rune: +fields.rune, notes: fields.notes });
    if (corrected.draw !== 1 || corrected.active !== value.active) delete corrected.drawEvent;
    if (corrected.battlefields) {
      for (const key of Object.keys(battlefieldNames)) {
        corrected.battlefields[key] = {
          control: fields[key + "-control"],
          scored: Object.fromEntries(sides.map(player => [player, fields[key + "-scored-" + player] || null]))
        };
      }
    }
    for (const side of sides) {
      for (const key of Object.keys(metrics)) {
        const name = side + "-" + key;
        const raw = fields[name];
        const total = raw ? Number(raw) : null;
        if (raw && (!Number.isSafeInteger(total) || total < 0 ||
          (total > metricMaximum(key) && total !== value.players[side][key].value))) {
          dialog.querySelector(".form-error").textContent = key === "rune"
            ? `符文數須為 0 到 ${runeLimit} 的整數。` : "數值須為有效的非負整數。";
          return false;
        }
        corrected.players[side][key] = { value: total, confirmed: !!raw && !!fields[name + "-confirmed"] };
      }
    }
    if (corrected.active !== value.active || corrected.players[corrected.active].score.value !== null) delete corrected.pendingScore;
    checkpoint(record, "歷史修正");
    row.revisions.push({ turn: corrected, time: now() });
    historyOpen = true;
    filter = String(g.number);
    update("已修正回合，並保留原始紀錄");
  }, "儲存修正");
}

function showMetric(input, metric) {
  document.getElementById(input.id + "-status").textContent = metricStatus(metric);
}

function changeMetric(input, total) {
  const g = activeGame();
  const value = g.current;
  const { side, key } = input.dataset;
  setMetric(value, side, key, total);
  showMetric(input, value.players[side][key]);
  if (key === "score") {
    const note = $("#pending-score");
    note.textContent = pendingScoreText(value);
    note.hidden = !value.pendingScore;
    refreshVictory(match(), value);
  }
  save();
}

const metricInputError = key => key === "rune"
  ? `請輸入 0 到 ${runeLimit} 的整數，留空表示未知。` : "請輸入非負整數，留空表示未知。";

workspace.addEventListener("input", event => {
  const input = event.target;
  if (input.matches('[data-metric], [name="notes"]') && !activeGame().current.flowConfirmed) return;
  if (input.name === "notes") {
    activeGame().current.notes = input.value;
    save();
  }
  if (!input.matches("[data-metric]")) return;
  const raw = input.value;
  const value = raw === "" ? null : Number(raw);
  const valid = raw === "" || (/^\d+$/.test(raw) && Number.isSafeInteger(value) &&
    value <= metricMaximum(input.dataset.key));
  input.setCustomValidity(valid ? "" : metricInputError(input.dataset.key));
  if (valid) changeMetric(input, value);
  else input.reportValidity();
});

workspace.addEventListener("focusout", event => {
  const input = event.target;
  if (!input.matches("[data-metric]") || input.validity.valid) return;
  input.value = activeGame().current.players[input.dataset.side][input.dataset.key].value ?? "";
  input.setCustomValidity("");
  announce(metricInputError(input.dataset.key) + "已保留上次有效值。");
});

workspace.addEventListener("change", event => {
  const control = event.target;
  if (control.name === "filter") {
    filter = control.value;
    $("#history .history-content").querySelectorAll("article, :scope > p").forEach(node => node.remove());
    control.parentElement.insertAdjacentHTML("afterend", historyRows(match()));
    return;
  }
  if (control.name.startsWith("mulligan-")) {
    const g = activeGame();
    const side = control.name.slice("mulligan-".length);
    g.opening.mulligans[side] = Number(control.value);
    workspace.querySelector('[data-action="start-turn"]').disabled = !openingReady(g);
    save();
  }
  if (control.matches("[data-battlefield-choice]") && control.checked) {
    const { current } = activeGame();
    if (!current.flowConfirmed) return;
    const key = control.dataset.battlefieldChoice;
    const confirmed = current.battlefields[key].control;
    const choice = control.value;
    if (choice === confirmed) battlefieldDrafts.delete(key);
    else battlefieldDrafts.set(key, choice);
    const battlefield = control.closest("[data-battlefield]");
    battlefield.querySelector("[data-battlefield-status]").textContent = battlefieldStatus(confirmed, choice);
    battlefield.querySelector('[data-action="confirm-battlefield"]').disabled = choice === confirmed;
  }
});

function confirmBattlefield(record, current, key) {
  const recipient = battlefieldDrafts.get(key);
  if (!recipient) return;
  const result = changeBattlefield(record, key, recipient);
  if (!result) return;
  if (result === "score-required") {
    announce(`請先填寫 Player ${recipient} 的分數，再記錄征服。`);
    return;
  }
  battlefieldDrafts.delete(key);
  let message = `${battlefieldNames[key]}已更新為${battlefieldControls[recipient]}`;
  if (result === "conquer") message = `${battlefieldNames[key]}征服 · Player ${recipient} +1 分`;
  if (result === "conquer-draw") {
    const handUnknown = current.players[recipient].hand.value === null;
    message = `Player ${recipient} 征服${battlefieldNames[key]}改抽 1 張，分數維持原值。${handUnknown ? "原手牌未知，請確認實際張數。" : ""}`;
  }
  update(message);
  workspace.querySelector(`[data-battlefield-choice="${key}"]:checked`).focus({ preventScroll: true });
}

function finishGame(g, fields) {
  if (!openingPending(g)) snapshot(g);
  g.result = { outcome: fields.outcome, notes: fields.resultNotes, time: now() };
}

function resultFields(outcome) {
  return select("Game 結果", "outcome", Object.entries(results), outcome ?? "other") +
    area("結果備註", "resultNotes");
}

function logCall(record, g) {
  const time = new Date();
  const local = new Date(time.getTime() - time.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
  modal(`Judge Call · Game ${g.number} · Turn ${g.current.number}`, `
    <div class="form-grid">
      ${input("發生時間", "time", `required type="datetime-local" step="1" value="${local}"`)}
      ${select("涉及玩家", "players", judgePlayers, "both")}
      ${input("Time Extension（分鐘）", "extension", 'type="text" inputmode="numeric" pattern="[0-9]*" placeholder="未填"')}
      ${select("Appeal", "appeal", appeals, "no")}
    </div>${area("事件簡述", "incident", "", "required")}
    ${area("判決或處理方式", "ruling")}${area("備註", "notes")}<p class="form-error" role="alert"></p>`, fields => {
    const date = new Date(fields.time);
    const extension = fields.extension === "" ? null : Number(fields.extension);
    if (!fields.incident.trim() || !Number.isFinite(date.getTime()) ||
      (extension !== null && !Number.isSafeInteger(extension))) {
      dialog.querySelector(".form-error").textContent = "請輸入有效時間、事件簡述及非負整數分鐘。";
      return false;
    }
    record.calls.push({ ...fields, time: date.toISOString(), extension, game: g.number, turn: g.current.number });
    save();
    announce("已儲存 Judge Call");
    const log = workspace.querySelector(".calls");
    log.querySelector("summary span").textContent = record.calls.length + " 筆";
    log.querySelector(".history-content").innerHTML = callRows(record);
  });
}

function confirmUndo(record) {
  modal("復原上一項操作",
    `<p>復原「${esc(record.undo.label)}」會恢復該操作前的 Game 與回合資料，其後對回合草稿的變更也會被取代。Judge Call 會保留。</p>`,
    () => { undo(record); filter = "all"; update("已復原"); }, "確認復原");
}

workspace.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  const { action, step, side, key } = button.dataset;
  if (action === "create") return $("#new").click();
  const record = match();
  if (!record) return;
  const g = activeGame();
  if (awaitingFlow(record, g)) return;
  if (action === "confirm-battlefield") confirmBattlefield(record, g.current, key);
  if (action === "start-turn" && openingPending(g) && openingReady(g)) {
    checkpoint(record, "確認調度");
    confirmOpening(g);
    update("已確認調度");
  }
  if (step) {
    const input = document.getElementById(side + "-" + key);
    const old = g.current.players[side][key].value;
    if (old === null && Number(step) < 0) return;
    const value = Math.min(metricMaximum(key), Math.max(0, (old ?? 0) + Number(step)));
    if (value === old) return;
    input.value = value;
    input.setCustomValidity("");
    changeMetric(input, value);
  }
  if (action === "advance") {
    if (performance.now() - lastTransition < 500 || event.detail > 1) return;
    lastTransition = performance.now();
    if (!advance(record)) return;
    update("已儲存回合");
  }
  if (action === "previous") editTurn(record, g, g.history.length - 1, true);
  if (action === "edit") editTurn(record, record.games.find(item => item.number === Number(button.dataset.game)), Number(button.dataset.index));
  if (action === "undo") confirmUndo(record);
  if (action === "end-game" || action === "verify-win") modal(`結束 Game ${g.number}`, `${openingPending(g) ? "" : "<p>目前回合將一併儲存。</p>"}${resultFields(victoryLeader(g.current))}`, fields => {
    checkpoint(record, "結束 Game");
    finishGame(g, fields);
    update("已儲存 Game 結果");
  }, "確認結束 Game");
  if (action === "next-game") {
    const defaultStarter = { A: "B", B: "A", draw: g.starter }[g.result.outcome] ?? "A";
    modal(`建立 Game ${g.number + 1}`, select("起始玩家", "starter", playerOptions(record), defaultStarter), fields => {
      checkpoint(record, "建立下一盤");
      record.games.push(game(g.number + 1, fields.starter));
      update("已建立下一盤，請確認調度");
    }, "前往開局");
  }
  if (action === "end-match") modal("結束 Match", `<p>結束後仍可從對局選單開啟歷史資料。${g.result ? "" : openingPending(g) ? "目前 Game 結果將一併儲存。" : "目前 Game 與回合將一併儲存。"}</p>
    ${g.result ? "" : resultFields(victoryLeader(g.current))}`, fields => {
    checkpoint(record, "結束 Match");
    if (!g.result) finishGame(g, fields);
    record.closed = now();
    update("Match 已結束");
  }, "確認結束 Match");
  if (action === "reopen") {
    checkpoint(record, "重新開啟 Match");
    record.closed = null;
    update("Match 已重新開啟");
  }
  if (action === "csv") download("riftbound-" + record.id + ".csv", csv(record), "text/csv;charset=utf-8");
  if (action === "call") logCall(record, g);
});

render();

if (window.isSecureContext && location.protocol !== "file:" &&
  "serviceWorker" in navigator && $('link[rel="manifest"]')) {
  const updateButton = $("#app-update");
  updateButton.onclick = () => location.assign("./update.html");
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then(registration => {
    function showWaitingUpdate() {
      updateButton.hidden = !navigator.serviceWorker.controller || !registration.waiting;
    }
    showWaitingUpdate();
    registration.addEventListener("updatefound", () => {
      registration.installing?.addEventListener("statechange", showWaitingUpdate);
    });
  }).catch(error => console.warn("離線快取啟動失敗", error));
}
