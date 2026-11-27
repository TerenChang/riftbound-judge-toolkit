export const sides = ["A", "B"];
export const metrics = { hand: "手牌 Hand Count", rune: "符文 Rune Count", score: "分數 Score" };
const legacyPileMetrics = ["deck", "discard"];
export const checks = ["未確認", "已確認", "需複查", "不適用"];
export const flowChecks = {
  rune: { label: "符文 Rune Check", metric: "rune", amount: 2 },
  draw: { label: "抽牌 Draw Check", metric: "hand", amount: 1 }
};
export const battlefieldNames = { upper: "上戰場", lower: "下戰場" };
export const battlefieldControls = { A: "A 玩家", open: "開放", B: "B 玩家" };
export const battlefieldPoints = { hold: "據守", conquer: "征服", "conquer-draw": "征服改抽牌" };
export const victoryScore = 8;
export const mulliganCounts = [0, 1, 2];
export const openingHand = 4;
export const openingRunes = 0;
export const runeLimit = 12;
export const metricMaximum = key => key === "rune" ? runeLimit : Number.MAX_SAFE_INTEGER;
export const results = { A: "Player A 勝", B: "Player B 勝", draw: "平手", other: "其他結果" };
export const now = () => new Date().toISOString();
const copy = structuredClone;
const entries = (keys, fn) => Object.fromEntries(keys.map(key => [key, fn(key)]));

function battlefieldsForTurn(previous) {
  return entries(Object.keys(battlefieldNames), key => ({
    control: previous?.battlefields?.[key].control ?? "open",
    scored: { A: null, B: null }
  }));
}

export function turn(active, number = 1, previous) {
  return {
    number, active, draw: 0, rune: 0, notes: "", flowConfirmed: false,
    battlefields: battlefieldsForTurn(previous),
    players: entries(sides, side => entries(Object.keys(metrics), key => ({
      value: previous?.players[side][key]?.value ?? null,
      confirmed: false
    })))
  };
}

export function game(number, starter) {
  const current = turn(starter);
  resetOpeningMetrics(current);
  return {
    number, starter, current, history: [], result: null,
    opening: { mulligans: { A: null, B: null }, confirmedAt: null }
  };
}

function resetOpeningMetrics(current) {
  for (const player of sides) {
    setMetric(current, player, "hand", openingHand);
    setMetric(current, player, "rune", openingRunes);
    setMetric(current, player, "score", 0);
  }
}

export const openingPending = record => record.opening?.confirmedAt === null;

export function confirmOpening(record) {
  resetOpeningMetrics(record.current);
  record.opening.initialRunes = openingRunes;
  record.opening.initialScore = 0;
  record.opening.confirmedAt = now();
}

function recordedOpeningRunes(record, player) {
  if (openingPending(record)) return openingRunes;
  // The previous version recorded two or three runes before Turn 1.
  return record.opening.initialRunes ?? (record.starter === player ? 2 : 3);
}

export function setMetric(value, player, key, total) {
  value.players[player][key] = { value: total === null ? null : Math.min(total, metricMaximum(key)), confirmed: total !== null };
  if (player === value.active && key === "score" && total !== null) delete value.pendingScore;
  if (player === value.active && value.checkEffects) {
    for (const [check, definition] of Object.entries(flowChecks)) {
      if (definition.metric === key) delete value.checkEffects[check];
    }
  }
}

function checkPriorMetric(value, check) {
  const effect = value.checkEffects?.[check];
  if (!effect || Object.hasOwn(effect, "value")) return effect;
  // Older draw records also stored the scoring and pile changes. Keep those recorded totals.
  return effect[value.active]?.[flowChecks[check].metric];
}

function flowGain(record, check) {
  const { current, starter, history } = record;
  const { metric, amount } = flowChecks[check];
  const total = current.players[current.active][metric].value ?? 0;
  const firstChannelGoingSecond = check === "rune" && current.active !== starter &&
    !history.some(row => {
      const previous = latest(row);
      return previous.active === current.active && previous.rune !== 3;
    });
  return Math.max(0, Math.min(firstChannelGoingSecond ? 3 : amount, metricMaximum(metric) - total));
}

function setFlowCheck(record, check, checked) {
  const value = record.current;
  const status = Number(checked);
  if (value[check] === status) return;
  const player = value.active;
  const { metric: key } = flowChecks[check];
  value[check] = status;
  if (checked) {
    const prior = value.players[player][key];
    setMetric(value, player, key, (prior.value ?? 0) + flowGain(record, check));
    value.checkEffects ??= {};
    value.checkEffects[check] = prior;
  } else {
    const prior = checkPriorMetric(value, check);
    if (prior) {
      setMetric(value, player, key, prior.value);
      value.players[player][key].confirmed = prior.confirmed;
    }
    if (value.checkEffects) delete value.checkEffects[check];
    if (check === "draw") delete value.drawEvent;
  }
}

export function battlefieldScore(value, key, player) {
  const scored = value.battlefields?.[key]?.scored;
  if (scored && typeof scored === "object") return scored[player];
  return player === value.active ? scored ?? null : null;
}

function recordBattlefieldScore(value, key, player, reason) {
  const scored = entries(sides, side => battlefieldScore(value, key, side));
  scored[player] = reason;
  value.battlefields[key].scored = scored;
}

function awardBattlefield(value, key, player, reason) {
  recordBattlefieldScore(value, key, player, reason);
  const score = value.players[player].score.value;
  if (score === null) value.pendingScore = (value.pendingScore ?? 0) + 1;
  else setMetric(value, player, "score", score + 1);
}

function setPendingPlayer(record, active) {
  for (const key of Object.keys(flowChecks)) setFlowCheck(record, key, false);
  record.current.active = active;
}

export function canSkipTurn(record) {
  return !record.result && !openingPending(record) && !record.current.flowConfirmed &&
    record.history.length > 0 && !record.current.scheduledPlayer;
}

export function skipTurn(match) {
  const record = match.games.at(-1);
  if (match.closed || !canSkipTurn(record)) return false;
  const scheduled = record.current.active;
  const extraPlayer = latest(record.history.at(-1)).active;
  checkpoint(match, "插入額外回合");
  if (extraPlayer !== scheduled) setPendingPlayer(record, extraPlayer);
  record.current.scheduledPlayer = scheduled;
  return true;
}

export function confirmTurn(match, active, decisions) {
  const record = match.games.at(-1);
  const value = record.current;
  if (match.closed || record.result || openingPending(record) || value.flowConfirmed ||
    !sides.includes(active) || !Object.keys(flowChecks).every(key => [1, 3].includes(decisions[key]))) return false;
  checkpoint(match, "確認本回合流程");
  if (active !== value.active) setPendingPlayer(record, active);
  value.battlefields ??= battlefieldsForTurn();
  for (const key of Object.keys(battlefieldNames)) {
    if (value.battlefields[key].control === active && !battlefieldScore(value, key, active)) {
      awardBattlefield(value, key, active, "hold");
    }
  }
  for (const key of Object.keys(flowChecks)) {
    setFlowCheck(record, key, decisions[key] === 1);
    value[key] = decisions[key];
  }
  value.flowConfirmed = true;
  return true;
}

export function changeBattlefield(match, key, control) {
  const record = match.games.at(-1);
  const value = record.current;
  if (match.closed || record.result || !value.flowConfirmed ||
    !Object.hasOwn(battlefieldNames, key) || !Object.hasOwn(battlefieldControls, control)) return null;
  const field = value.battlefields[key];
  if (field.control === control) return null;
  const player = sides.includes(control) ? value.players[control] : null;
  const conquered = player && !battlefieldScore(value, key, control);
  if (conquered && player.score.value === null) return "score-required";

  checkpoint(match, "變更" + battlefieldNames[key] + "控制權");
  field.control = control;
  if (!conquered) return "control";
  const scoredEveryBattlefield = Object.keys(battlefieldNames).every(other =>
    other === key || battlefieldScore(value, other, control));
  if (player.score.value + 1 >= victoryScore && !scoredEveryBattlefield) {
    recordBattlefieldScore(value, key, control, "conquer-draw");
    if (player.hand.value !== null) setMetric(value, control, "hand", player.hand.value + 1);
    return "conquer-draw";
  }
  awardBattlefield(value, key, control, "conquer");
  return "conquer";
}

export function victoryLeader(value) {
  const a = value.players.A.score.value;
  const b = value.players.B.score.value;
  if (a === null || b === null || a === b || Math.max(a, b) < victoryScore) return null;
  return a > b ? "A" : "B";
}

function matchId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function createMatch(fields) {
  return {
    id: matchId(), created: now(), fields, closed: null, undo: null,
    calls: [], games: [game(Number(fields.game), fields.starter)]
  };
}

export function checkpoint(match, label) {
  match.undo = { label, games: copy(match.games), closed: match.closed };
}

export function undo(match) {
  const { games, closed } = match.undo;
  Object.assign(match, { games, closed, undo: null });
}

export function snapshot(gameRecord) {
  const original = copy(gameRecord.current);
  delete original.checkEffects;
  gameRecord.history.push({ original, time: now(), revisions: [] });
}

export function advance(match) {
  const record = match.games.at(-1);
  if (match.closed || record.result || !record.current.flowConfirmed) return false;
  checkpoint(match, "回合切換");
  snapshot(record);
  const current = record.current;
  const next = current.scheduledPlayer ?? (current.active === "A" ? "B" : "A");
  record.current = turn(next, current.number + 1, current);
  return true;
}

export const latest = record => record.revisions.at(-1)?.turn ?? record.original;

export function wins(match, side) {
  return Number(match.fields["wins" + side]) +
    match.games.filter(record => record.result?.outcome === side).length;
}

const string = value => typeof value === "string";
const date = value => string(value) && Number.isFinite(Date.parse(value));
const int = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const side = value => sides.includes(value);
const optional = (value, validator) => value === null || validator(value);
const list = (value, validator) => Array.isArray(value) && value.every(validator);
const validBattlefieldPoint = value => value === null || (string(value) && Object.hasOwn(battlefieldPoints, value));

function validMetric(metric) {
  return metric && optional(metric.value, int) && typeof metric.confirmed === "boolean" &&
    (metric.value !== null || !metric.confirmed);
}

function validCheckEffect(effect) {
  return effect && typeof effect === "object" && !Array.isArray(effect) &&
    (Object.hasOwn(effect, "value") ? validMetric(effect) :
      Object.entries(effect).every(([player, fields]) => side(player) && fields &&
        typeof fields === "object" && !Array.isArray(fields) &&
        Object.entries(fields).every(([key, prior]) =>
          (Object.hasOwn(metrics, key) || legacyPileMetrics.includes(key)) && validMetric(prior))));
}

function validTurn(value) {
  return value && int(value.number, 1) && side(value.active) &&
    (value.flowConfirmed === undefined || typeof value.flowConfirmed === "boolean") &&
    (value.scheduledPlayer === undefined || side(value.scheduledPlayer)) &&
    (value.battlefields === undefined ? !value.flowConfirmed :
      value.battlefields && Object.keys(battlefieldNames).every(key => {
        const field = value.battlefields[key];
        return field && string(field.control) && Object.hasOwn(battlefieldControls, field.control) &&
          (validBattlefieldPoint(field.scored) ||
            (field.scored && typeof field.scored === "object" && !Array.isArray(field.scored) &&
              sides.every(player => validBattlefieldPoint(field.scored[player]))));
      })) &&
    (value.pendingScore === undefined || (int(value.pendingScore) && value.pendingScore <= 2)) &&
    [value.draw, value.rune].every(check => int(check) && check < checks.length) &&
    string(value.notes) && sides.every(player =>
      Object.keys(metrics).every(key => validMetric(value.players?.[player]?.[key])) &&
      legacyPileMetrics.every(key => value.players[player][key] === undefined || validMetric(value.players[player][key]))) &&
    (value.drawEvent === undefined || (value.draw === 1 && value.drawEvent &&
      int(value.drawEvent.recycled) && value.drawEvent.drew === (value.drawEvent.recycled > 0))) &&
    (value.checkEffects === undefined || (value.checkEffects && !Array.isArray(value.checkEffects) &&
      typeof value.checkEffects === "object" && Object.entries(value.checkEffects).every(([check, prior]) =>
        Object.hasOwn(flowChecks, check) && value[check] === 1 && validCheckEffect(prior))));
}

function validOpening(value) {
  const opening = value.opening;
  if (opening === undefined) return true;
  return opening && (opening.initialRunes === undefined || opening.initialRunes === openingRunes) &&
    (opening.initialScore === undefined || opening.initialScore === 0) &&
    (opening.initialDeck === undefined || opening.initialDeck === 39) &&
    (opening.selections === undefined || sides.every(player =>
      ["legend", "battlefield"].every(key => string(opening.selections?.[player]?.[key])))) &&
    sides.every(player => optional(opening.mulligans?.[player], count => mulliganCounts.includes(count))) &&
    (openingPending(value)
      ? value.history.length === 0 && value.current.number === 1
      : date(opening.confirmedAt) && sides.every(player => mulliganCounts.includes(opening.mulligans[player])));
}

function validGame(value) {
  return value && int(value.number, 1) && side(value.starter) &&
    validTurn(value.current) && list(value.history, record => record && date(record.time) &&
      validTurn(record.original) && list(record.revisions, revision => revision &&
        date(revision.time) && validTurn(revision.turn) &&
        revision.turn.number === record.original.number)) &&
    optional(value.result, result => result && Object.hasOwn(results, result.outcome) &&
      date(result.time) && string(result.notes)) &&
    value.history.every((record, index) => record.original.number === index + 1) &&
    validOpening(value) &&
    (openingPending(value) || value.current.number === value.history.length + (value.result ? 0 : 1));
}

function validGames(games, first) {
  return list(games, validGame) && games.length > 0 &&
    games.every((record, index) => record.number === first + index &&
      (index === games.length - 1 || record.result));
}

export function validBackup(value) {
  if (!value || value.version !== 1 || !["light", "dark"].includes(value.theme)) return false;
  if (!list(value.matches, match => {
    if (!match?.fields || !string(match.id) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(match.id) || !date(match.created) ||
      !optional(match.closed, date)) return false;
    const f = match.fields;
    if (!["event", "round", "a", "b"].every(key => string(f[key]) && f[key].trim()) ||
      !(f.table === undefined || string(f.table)) ||
      !string(f.judge) || !["legendA", "legendB"].every(key => f[key] === undefined || string(f[key])) ||
      !["1", "2", "3"].includes(f.game) || !side(f.starter) ||
      !["0", "1", "2"].includes(f.winsA) || !["0", "1", "2"].includes(f.winsB) ||
      Number(f.winsA) + Number(f.winsB) >= Number(f.game) ||
      !validGames(match.games, Number(f.game)) || match.games[0].starter !== f.starter) return false;
    return optional(match.undo, entry => entry && string(entry.label) &&
      validGames(entry.games, Number(f.game)) && optional(entry.closed, date)) &&
      list(match.calls, call => call && date(call.time) &&
        int(call.game, 1) &&
        int(call.turn, 1) && ["A", "B", "both", "other"].includes(call.players) &&
        ["no", "yes", "pending"].includes(call.appeal) &&
        optional(call.extension, int) &&
        ["incident", "ruling", "notes"].every(key => string(call[key])));
  })) return false;
  const ids = new Set(value.matches.map(match => match.id));
  return ids.size === value.matches.length && optional(value.selected, id => ids.has(id));
}

export function csv(match) {
  const f = match.fields;
  const prefix = [match.id, f.event, f.round, f.table, f.judge, f.a, f.b];
  const countText = metric => metric.value === null ? "未知" :
    metric.confirmed ? metric.value : metric.value + "（未重新確認）";
  const rows = [[
    "類型", "Match ID", "賽事", "Round", "桌號", "裁判", "Player A", "Player B",
    "Game", "Turn", "Active Player", "時間", "Draw Check", "Rune Check",
    ...sides.flatMap(side => Object.keys(metrics).map(key => side + " " + metrics[key])),
    "備註", "結果", "涉及玩家", "事件", "處理", "延長（分鐘）", "Appeal", "Player A 調度", "Player B 調度",
    ...Object.values(battlefieldNames).flatMap(label => [
      label + "控制權", label + " A 本回合計分", label + " B 本回合計分"
    ]),
    "原分數未知時的本回合加分", "延後的預定玩家（額外回合）"
  ]];
  for (const record of match.games) {
    if (record.opening) rows.push([
      openingPending(record) ? "開局（未確認）" : "開局", ...prefix, record.number, "", record.starter,
      record.opening.confirmedAt, "", "",
      ...sides.flatMap(player => [openingHand, recordedOpeningRunes(record, player),
        record.opening.initialScore ?? (openingPending(record) || record.opening.initialDeck === 39 ? 0 : "")]),
      "", "", "", "", "", "", "", ...sides.map(player => record.opening.mulligans[player])
    ]);
    const addTurn = (type, value, time) => rows.push([
      type, ...prefix, record.number, value.number, value.active, time, checks[value.draw], checks[value.rune],
      ...sides.flatMap(side => Object.keys(metrics).map(key => countText(value.players[side][key]))), value.notes,
      "", "", "", "", "", "", "", "",
      ...Object.keys(battlefieldNames).flatMap(key => {
        const field = value.battlefields?.[key];
        return field ? [battlefieldControls[field.control], ...sides.map(player =>
          battlefieldPoints[battlefieldScore(value, key, player)] ?? "未計分")] : ["", "", ""];
      }), value.pendingScore, value.scheduledPlayer
    ]);
    for (const row of record.history) {
      addTurn("原始回合", row.original, row.time);
      for (const revision of row.revisions) addTurn("回合修正", revision.turn, revision.time);
    }
    if (!record.result && !openingPending(record)) addTurn("目前回合（草稿）", record.current, "");
    if (record.result) rows.push(["Game 結果", ...prefix, record.number, "", "", record.result.time,
      "", "", "", "", "", "", "", "", record.result.notes, results[record.result.outcome]]);
  }
  for (const call of match.calls) {
    rows.push(["Judge Call", ...prefix, call.game, call.turn, "", call.time,
      "", "", "", "", "", "", "", "", call.notes, "", call.players, call.incident,
      call.ruling, call.extension, call.appeal]);
  }
  rows.push(["Match 狀態", ...prefix, "", "", "", match.closed ?? "",
    "", "", "", "", "", "", "", "", "", wins(match, "A") + " - " + wins(match, "B")]);
  return "\uFEFF" + rows.map(row => Array.from({ length: rows[0].length }, (_, index) => {
    let value = String(row[index] ?? "");
    if (/^[\s\uFEFF]*[=+@＝＋＠－-]|^[\t\r\n]/u.test(value)) value = "'" + value;
    return '"' + value.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n") + "\r\n";
}
