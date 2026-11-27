import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true
});
const context = await browser.newContext({ viewport: { width: 1280, height: 850 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));
const name = key => page.locator('dialog [name="' + key + '"]');
const submit = () => page.locator("dialog [type=submit]").click();
const action = key => page.locator('[data-action="' + key + '"]');
const flow = (key, decision) => page.locator('#dialog[data-required] [name="' + key + '"][value="' + decision + '"]');
const field = key => page.locator('[data-battlefield="' + key + '"]');
const fieldChoice = (key, control) => field(key).locator('input[value="' + control + '"]');
const fieldConfirm = key => field(key).locator('[data-action="confirm-battlefield"]');
const choiceColor = (panel, control, property = "borderTopColor") => panel.locator('input[value="' + control + '"] + span')
  .evaluate((span, property) => getComputedStyle(span)[property], property);
const neutralBorder = "rgb(53, 65, 75)";
async function setField(key, control) {
  await fieldChoice(key, control).check();
  if (await fieldConfirm(key).isEnabled()) await fieldConfirm(key).click();
}
async function confirmFlow(draw = 3, rune = 3) {
  await flow("draw", draw).check();
  await flow("rune", rune).check();
  await submit();
  await page.locator("#dialog").waitFor({ state: "hidden" });
}
const mulligan = player => page.locator('[name="mulligan-' + player + '"]');
const countStep = (input, step = 1) => input.locator("..").locator('[data-count-step="' + step + '"]');
const data = () => page.evaluate(() => JSON.parse(localStorage.getItem("riftbound-judge-toolkit.v1")));
const current = async () => {
  const state = await data();
  return state.matches.find(match => match.id === state.selected);
};
const turn = async () => (await current()).games.at(-1).current;
async function create(player, starter) {
  await page.locator("#new").click();
  assert.equal(await page.locator("dialog form").getAttribute("autocomplete"), "off");
  for (const key of ["match-round", "match-table"]) {
    assert.equal(await name(key).inputValue(), "");
    assert.equal(await name(key).getAttribute("autocomplete"), "off");
  }
  for (const [key, value] of Object.entries({
    event: "台灣區域資格賽", "match-round": "5", "match-table": "12", a: player, b: "選手乙"
  })) await name(key).fill(value);
  await name("starter").selectOption(starter);
  await submit();
}
async function download(selector) {
  const [file] = await Promise.all([page.waitForEvent("download"), selector.click()]);
  return readFile(await file.path(), "utf8");
}
async function importFile(text) {
  await page.locator("#file").setInputFiles({
    name: "backup.json", mimeType: "application/json", buffer: Buffer.from(text)
  });
}
async function assertFits(width, height) {
  await page.setViewportSize({ width, height });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const controls = page.locator(".stepper button, .battlefield-choice, .battlefield button").filter({ visible: true });
  for (const button of await controls.all()) {
    const box = await button.boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44);
  }
}

try {
  await page.goto(process.env.APP_URL || "http://127.0.0.1:8000");
  assert.ok(await page.locator("header #restore + #clear-records").isDisabled());
  await create('=表格測試,"選手甲"<img src=x>', "B");
  const firstId = (await current()).id;
  assert.match(await page.locator(".context").textContent(), /TABLE 12/);
  assert.equal((await current()).fields.table, "12");
  const openingBackup = JSON.parse(await download(page.locator("#backup")));
  assert.equal(openingBackup.matches[0].fields.table, "12");
  const openingCsv = await download(action("csv"));
  assert.match(openingCsv.split("\r\n")[0], /桌號/);
  assert.equal((await turn()).active, "B");
  assert.equal((await turn()).players.A.hand.value, 4);
  assert.equal((await turn()).players.B.hand.value, 4);
  assert.equal((await turn()).players.A.rune.value, 0);
  assert.equal((await turn()).players.B.rune.value, 0);
  assert.deepEqual(Object.keys((await turn()).players.A), ["hand", "rune", "score"]);
  assert.equal((await turn()).players.B.score.value, 0);
  assert.ok(await action("start-turn").isDisabled());
  assert.equal(await flow("draw", 1).count(), 0);
  assert.match(await page.locator(".opening-player").first().innerText(), /Player B · 先手/);
  await assertFits(320, 700);
  await page.setViewportSize({ width: 1280, height: 850 });
  assert.equal(await page.locator("datalist, [name^=legend-], [name^=battlefield-]").count(), 0);
  const bMulligan = mulligan("B");
  assert.equal(await bMulligan.inputValue(), "");
  assert.ok(await countStep(bMulligan, -1).isDisabled());
  await countStep(bMulligan).click();
  assert.equal(await bMulligan.inputValue(), "0");
  assert.ok(await action("start-turn").isDisabled());
  await countStep(bMulligan).press("Enter");
  assert.equal(await bMulligan.inputValue(), "1");
  await countStep(bMulligan).click();
  assert.equal(await bMulligan.inputValue(), "2");
  assert.ok(await countStep(bMulligan).isDisabled());
  await countStep(bMulligan, -1).click();
  assert.equal(await bMulligan.inputValue(), "1");
  await countStep(bMulligan).click();
  // Simulate a pending game saved by the previous version.
  await page.evaluate(() => {
    const key = "riftbound-judge-toolkit.v1";
    const stored = JSON.parse(localStorage.getItem(key));
    stored.matches[0].fields.table = "14";
    const { players } = stored.matches[0].games[0].current;
    players.A.rune.value = 3;
    players.B.rune.value = 2;
    localStorage.setItem(key, JSON.stringify(stored));
  });
  await page.reload();
  assert.equal(await mulligan("B").inputValue(), "2");
  assert.match(await page.locator(".context").textContent(), /TABLE 14/);
  assert.equal((await current()).fields.table, "14");
  assert.ok(await action("start-turn").isDisabled());
  await countStep(mulligan("A")).click();
  await action("start-turn").click();
  assert.deepEqual((await current()).games[0].opening.mulligans, { A: 0, B: 2 });
  assert.ok((await current()).games[0].opening.confirmedAt);
  assert.equal(await page.locator("#A-rune").inputValue(), "0");
  assert.equal(await page.locator("#B-rune").inputValue(), "0");
  assert.equal(await page.locator("#B-hand").inputValue(), "4");
  assert.equal(await page.locator("#B-deck, #B-discard").count(), 0);
  const gate = page.locator("#dialog[data-required]");
  assert.equal(await gate.isVisible(), true);
  assert.equal(await gate.getByRole("button", { name: "清除所有紀錄", exact: true }).count(), 0);
  assert.equal(await page.locator("#A-score").isDisabled(), true);
  assert.equal(await fieldChoice("upper", "A").isDisabled(), true);
  assert.ok(await action("advance").isDisabled());
  const optionalHeight = (await flow("draw", 3).locator("..").boundingBox()).height;
  const primaryHeight = (await flow("draw", 1).locator("..").boundingBox()).height;
  assert.ok(optionalHeight >= 44 && optionalHeight < primaryHeight);
  await flow("draw", 1).check();
  assert.equal(await gate.locator('[type="submit"]').isDisabled(), true);
  await page.keyboard.press("Escape");
  assert.equal(await gate.isVisible(), true);
  await gate.locator("[data-gate-call]").click();
  await page.locator("dialog [data-cancel]").click();
  await gate.waitFor();
  await gate.locator("[data-gate-undo]").click();
  await submit();
  assert.equal(await mulligan("A").inputValue(), "0");
  await action("start-turn").click();
  await page.reload();
  await gate.waitFor();
  await name("active").selectOption("A");
  await confirmFlow(1, 1);
  assert.equal((await turn()).active, "A");
  assert.equal(await page.locator("#A-hand").inputValue(), "5");
  assert.equal(await page.locator("#A-rune").inputValue(), "3");
  assert.equal(await page.locator("#B-hand").inputValue(), "4");
  assert.equal(await page.locator("img").count(), 0);
  await page.locator('[data-side="A"][data-key="hand"][data-step="1"]').click();
  await page.locator("#A-rune").fill("7");
  await page.locator("#B-rune").fill("4");
  await page.locator('[data-side="B"][data-key="rune"][data-step="-1"]').click();
  await page.locator("#B-rune").fill("-9");
  await page.locator("h1").click();
  assert.equal(await page.locator("#B-rune").inputValue(), "3");

  assert.deepEqual(await field("upper").locator(".battlefield-choice span").allTextContents(), ["A 玩家", "開放", "B 玩家"]);
  for (const key of ["upper", "lower"]) {
    assert.equal(await choiceColor(field(key), "A"), neutralBorder);
    assert.equal(await choiceColor(field(key), "B"), neutralBorder);
    assert.equal(await choiceColor(field(key), "A", "backgroundColor"), "rgb(32, 40, 48)");
    assert.equal(await choiceColor(field(key), "open", "backgroundColor"), "rgb(188, 199, 208)");
  }
  assert.ok(await fieldConfirm("upper").isDisabled());
  const beforeBattlefieldDraft = await data();
  await fieldChoice("upper", "B").check();
  assert.equal(await choiceColor(field("upper"), "A"), neutralBorder);
  assert.equal(await choiceColor(field("upper"), "B"), "rgb(255, 194, 138)");
  assert.equal(await choiceColor(field("upper"), "B", "backgroundColor"), "rgb(255, 194, 138)");
  assert.equal(await choiceColor(field("upper"), "open", "backgroundColor"), "rgb(32, 40, 48)");
  assert.match(await field("upper").locator("[data-battlefield-status]").textContent(), /目前：開放.*待確認：B 玩家/);
  assert.deepEqual(await data(), beforeBattlefieldDraft);
  assert.equal(await page.locator("#B-score").inputValue(), "0");
  await fieldChoice("lower", "A").check();
  assert.equal(await choiceColor(field("lower"), "A"), "rgb(141, 214, 255)");
  assert.equal(await choiceColor(field("lower"), "A", "backgroundColor"), "rgb(141, 214, 255)");
  assert.equal(await choiceColor(field("lower"), "B"), neutralBorder);
  await fieldConfirm("upper").click();
  assert.equal(await page.locator("#B-score").inputValue(), "1");
  assert.equal(await field("lower").getAttribute("data-control"), "open");
  assert.equal(await fieldChoice("lower", "A").isChecked(), true);
  await fieldChoice("lower", "open").check();
  assert.equal(await choiceColor(field("lower"), "A"), neutralBorder);
  assert.equal(await fieldConfirm("lower").isDisabled(), true);
  await setField("upper", "A");
  assert.equal(await page.locator("#A-score").inputValue(), "1");
  await setField("upper", "B");
  assert.equal(await page.locator("#B-score").inputValue(), "1");
  await setField("lower", "A");
  assert.equal(await page.locator("#A-score").inputValue(), "2");
  await setField("lower", "open");
  await setField("lower", "A");
  assert.equal(await page.locator("#A-score").inputValue(), "2");
  assert.deepEqual((await turn()).battlefields, {
    upper: { control: "B", scored: { A: "conquer", B: "conquer" } },
    lower: { control: "A", scored: { A: "conquer", B: null } }
  });
  await page.locator("#B-score").fill("6");
  await page.locator('[name="notes"]').fill('觀察,"一"\n第二行');
  await action("call").click();
  await name("incident").fill("確認流程");
  await name("ruling").fill("繼續對局");
  await name("extension").fill("2");
  await name("appeal").selectOption("yes");
  await submit();
  assert.equal((await current()).calls[0].turn, 1);
  assert.equal((await turn()).notes, '觀察,"一"\n第二行');

  await action("advance").evaluate(button => {
    button.click();
    document.querySelector('[data-action="advance"]').click();
  });
  let record = await current();
  assert.equal(record.games[0].history.length, 1);
  assert.equal(record.games[0].history[0].original.draw, 1);
  assert.equal(record.games[0].history[0].original.rune, 1);
  assert.equal(record.games[0].history[0].original.players.A.hand.value, 6);
  assert.equal(record.games[0].history[0].original.players.A.rune.value, 7);
  assert.equal(record.games[0].history[0].original.drawEvent, undefined);
  assert.equal((await turn()).number, 2);
  assert.equal((await turn()).active, "B");
  assert.equal((await turn()).draw, 0);
  assert.equal(await flow("rune", 1).isChecked(), false);
  assert.deepEqual((await turn()).players.B.rune, { value: 3, confirmed: false });
  assert.equal((await turn()).players.B.score.value, 6);
  assert.equal((await turn()).battlefields.upper.control, "B");
  assert.deepEqual((await turn()).battlefields.lower.scored, { A: null, B: null });
  await gate.locator("[data-gate-undo]").click();
  await submit();
  assert.equal((await turn()).number, 1);
  assert.equal((await turn()).players.A.score.value, 2);
  await page.waitForTimeout(500);
  await action("advance").click();
  await confirmFlow();
  assert.equal((await turn()).players.B.score.value, 7);
  assert.equal((await turn()).battlefields.upper.scored.B, "hold");
  await setField("upper", "open");
  await setField("upper", "B");
  assert.equal((await turn()).players.B.score.value, 7);
  await setField("lower", "open");
  await setField("lower", "B");
  assert.equal((await turn()).players.B.score.value, 8);
  await action("undo").click();
  await submit();
  assert.equal(await field("lower").getAttribute("data-control"), "open");
  assert.equal((await turn()).players.B.score.value, 7);
  await setField("lower", "B");
  await page.reload();
  assert.equal(await gate.isVisible(), false);
  assert.equal((await turn()).players.B.score.value, 8);
  assert.equal(await action("verify-win").isVisible(), true);
  await page.locator("#A-score").fill("8");
  assert.equal(await action("verify-win").isVisible(), false);
  await page.locator("#A-score").fill("1");
  assert.equal(await action("verify-win").isVisible(), true);

  await action("previous").click();
  await name("notes").fill("修正紀錄");
  await name("upper-control").selectOption("open");
  await submit();
  record = await current();
  assert.equal(record.games[0].history[0].revisions[0].turn.notes, "修正紀錄");
  assert.equal(record.games[0].history[0].original.notes, '觀察,"一"\n第二行');
  assert.ok(Date.parse(record.games[0].history[0].revisions[0].time));
  assert.equal(record.games[0].history[0].revisions[0].turn.battlefields.upper.control, "open");
  assert.equal((await turn()).battlefields.upper.control, "B");
  await action("undo").click();
  await page.locator("dialog [data-cancel]").click();
  assert.equal((await current()).games[0].history[0].revisions.length, 1);
  await action("undo").click();
  await submit();
  assert.equal((await current()).games[0].history[0].revisions.length, 0);
  assert.equal((await current()).calls.length, 1);

  await action("verify-win").click();
  assert.equal(await name("outcome").inputValue(), "B");
  await submit();
  await action("next-game").click();
  assert.equal(await name("starter").inputValue(), "A");
  await submit();
  record = await current();
  assert.equal(record.games[0].result.outcome, "B");
  assert.equal(record.games[0].history.length, 2);
  assert.equal(record.games[1].number, 2);
  assert.equal((await turn()).active, "A");
  assert.equal((await turn()).players.A.rune.value, 0);
  assert.equal((await turn()).players.B.rune.value, 0);
  assert.equal((await turn()).players.B.hand.value, 4);
  await countStep(mulligan("A")).click();
  await countStep(mulligan("A")).click();
  await countStep(mulligan("B")).click();
  await action("start-turn").click();

  await confirmFlow(3, 1);
  assert.equal(await page.locator("#A-rune").inputValue(), "2");
  assert.equal(await field("upper").getAttribute("data-control"), "open");
  await action("advance").click();
  assert.equal((await turn()).active, "B");
  assert.equal(await gate.locator("[data-gate-skip]").isVisible(), true);
  await gate.locator("[data-gate-skip]").click();
  await gate.waitFor();
  assert.equal((await turn()).active, "A");
  assert.equal((await turn()).number, 2);
  assert.equal((await turn()).scheduledPlayer, "B");
  assert.equal((await turn()).players.B.rune.value, 0);
  assert.equal((await current()).games[1].history.length, 1);
  await page.reload();
  await gate.waitFor();
  assert.match(await gate.innerText(), /原預定的 Player B 回合延後/);
  assert.equal(await name("active").inputValue(), "A");
  await confirmFlow(1, 1);
  assert.equal(await page.locator("#A-rune").inputValue(), "4");
  await page.waitForTimeout(500);
  await action("advance").click();
  assert.equal((await turn()).number, 3);
  assert.equal((await turn()).active, "B");
  await confirmFlow(3, 1);
  assert.equal(await page.locator("#B-rune").inputValue(), "3");
  await page.locator("#B-rune").fill("11");
  // The app deliberately debounces consecutive turn advances.
  await page.waitForTimeout(500);
  await action("advance").click();
  await confirmFlow();
  await page.waitForTimeout(500);
  await action("advance").click();
  await confirmFlow(1, 1);
  assert.equal((await turn()).active, "B");
  assert.equal(await page.locator("#B-rune").inputValue(), "12");
  await page.locator("#B-rune").fill("13");
  await page.locator("h1").click();
  assert.equal(await page.locator("#B-rune").inputValue(), "12");
  assert.equal(await page.locator("#B-hand").inputValue(), "5");
  await page.locator("#B-score").fill("");
  await setField("upper", "B");
  assert.equal((await turn()).players.B.score.value, null);
  assert.equal(await field("upper").getAttribute("data-control"), "open");
  assert.match(await page.locator("#notice").innerText(), /先填寫 Player B 的分數/);
  await page.locator("#B-score").fill("7");
  await setField("upper", "B");
  assert.equal((await turn()).players.B.score.value, 7);
  assert.equal((await turn()).players.B.hand.value, 6);
  assert.equal((await turn()).battlefields.upper.scored.B, "conquer-draw");
  assert.equal(await action("verify-win").isVisible(), false);
  await setField("upper", "open");
  await setField("upper", "B");
  assert.equal((await turn()).players.B.hand.value, 6);
  await setField("lower", "B");
  assert.equal((await turn()).players.B.score.value, 8);
  assert.equal((await turn()).players.B.hand.value, 6);
  assert.equal(await action("verify-win").isVisible(), true);
  await page.locator("#A-score").fill("2");

  await create("另一場", "B");
  assert.notEqual((await current()).id, firstId);
  assert.equal((await current()).calls.length, 0);
  for (let number = 1; number <= 3; number++) {
    await action("end-game").click();
    await name("outcome").selectOption("draw");
    await submit();
    await action("next-game").click();
    assert.equal(await name("starter").inputValue(), "B");
    await submit();
  }
  assert.equal((await current()).games[0].history.length, 0);
  assert.equal((await current()).games.at(-1).number, 4);
  await action("end-game").click();
  await name("outcome").selectOption("A");
  await submit();
  await action("next-game").click();
  assert.equal(await name("starter").inputValue(), "B");
  await name("starter").selectOption("A");
  await submit();
  assert.equal((await current()).games.at(-1).starter, "A");
  assert.match(await page.locator(".context").textContent(), /TABLE 12/);
  await page.locator("#matches").selectOption(firstId);
  assert.match(await page.locator(".context").textContent(), /TABLE 14/);
  await page.reload();
  assert.equal((await current()).id, firstId);
  assert.equal((await turn()).active, "B");
  assert.equal((await data()).matches.length, 2);

  const csv = await download(action("csv"));
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes(`"'=表格測試,""選手甲""<img src=x>"`));
  assert.ok(csv.includes('"觀察,""一""\n第二行"'));
  assert.ok(csv.includes('"Player A 調度","Player B 調度"'));
  assert.ok(csv.split("\r\n").some(line => line.startsWith('"開局"') &&
    line.endsWith(',"0","2","","","","","","","",""')));
  assert.ok(csv.includes('"上戰場控制權","上戰場 A 本回合計分","上戰場 B 本回合計分"'));
  assert.ok(csv.includes('"B 玩家","未計分","據守","B 玩家","未計分","征服"'));
  assert.ok(csv.includes('"B 玩家","未計分","征服改抽牌","B 玩家","未計分","征服"'));
  assert.ok(csv.split("\r\n").some(line => line.startsWith('"原始回合"') && line.endsWith(',"B"')));
  assert.doesNotMatch(csv.split("\r\n")[0], /Main Deck|Trash|Legend|Battlefield/);
  assert.ok(csv.includes('"Judge Call"'));
  const backup = await download(page.locator("#backup"));
  assert.equal(JSON.parse(backup).matches.length, 2);
  await importFile('{"version":1,"matches":[]}');
  await page.waitForFunction(() => document.querySelector("#notice").textContent.includes("匯入失敗"));
  assert.equal((await data()).matches.length, 2);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await importFile(backup);
  await submit();
  assert.equal((await current()).id, firstId);
  assert.equal((await data()).matches.length, 2);

  await page.locator("#theme").click();
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
  await fieldChoice("upper", "A").check();
  assert.equal(await choiceColor(field("upper"), "A", "backgroundColor"), "rgb(0, 92, 136)");
  assert.equal(await choiceColor(field("upper"), "A", "color"), "rgb(255, 255, 255)");
  await fieldChoice("upper", await field("upper").getAttribute("data-control")).check();
  await assertFits(375, 667);
  await assertFits(320, 700);
  await assertFits(1024, 768);
  await page.locator("#history > summary").click();
  await page.locator('[name="filter"]').selectOption("2");
  assert.equal(await page.locator(".history-row").count(), 4);
  await page.locator('[name="filter"]').selectOption("1");
  assert.equal(await page.locator(".history-row").count(), 2);
  await action("end-match").click();
  await name("outcome").selectOption("draw");
  await submit();
  assert.ok((await current()).closed);
  await action("reopen").click();
  assert.equal((await current()).closed, null);

  const oldBackup = JSON.parse(backup);
  oldBackup.matches = [oldBackup.matches[0]];
  const oldMatch = oldBackup.matches[0];
  oldMatch.fields.table = "18";
  const legacyTurn = oldMatch.games[0].history[0].original;
  legacyTurn.battlefields.upper.scored = "conquer";
  legacyTurn.battlefields.lower.scored = "conquer";
  oldMatch.fields.legendB = "舊版傳奇";
  oldMatch.games[0].opening.initialDeck = 39;
  oldMatch.games[0].opening.selections = {
    A: { legend: "", battlefield: "舊版戰場" }, B: { legend: "舊版傳奇", battlefield: "" }
  };
  delete oldMatch.games.at(-1).opening;
  const oldTurn = oldMatch.games.at(-1).current;
  delete oldTurn.flowConfirmed;
  delete oldTurn.battlefields;
  oldTurn.draw = 1;
  oldTurn.rune = 2;
  oldTurn.players.B.hand = { value: 5, confirmed: true };
  oldTurn.players.B.deck = { value: 2, confirmed: true };
  oldTurn.players.B.discard = { value: 0, confirmed: true };
  oldTurn.drawEvent = { recycled: 3, drew: true };
  oldTurn.checkEffects = { draw: {
    A: { score: { value: 1, confirmed: true } },
    B: { hand: { value: 4, confirmed: true }, deck: { value: 0, confirmed: true } }
  } };
  await importFile(JSON.stringify(oldBackup));
  await submit();
  assert.equal((await current()).fields.table, "18");
  assert.equal(await action("start-turn").count(), 0);
  assert.equal(await flow("draw", 1).isChecked(), true);
  assert.equal(await flow("rune", 1).isChecked(), false);
  await confirmFlow(1, 3);
  assert.equal(await page.locator("#B-deck").count(), 0);
  assert.doesNotMatch(await page.locator("#workspace").innerText(), /舊版傳奇|舊版戰場/);
  assert.equal(await page.locator("#B-hand").inputValue(), "5");
  assert.equal(await page.locator("#A-score").inputValue(), "2");
  assert.equal((await turn()).players.B.deck.value, 2);
  assert.equal((await current()).games[0].opening.selections.A.battlefield, "舊版戰場");
  const legacyCsv = await download(action("csv"));
  assert.ok(legacyCsv.includes('"B 玩家","征服","未計分","A 玩家","征服","未計分"'));

  const beforeClear = await data();
  await page.locator("#clear-records").click();
  assert.equal(await page.locator("#dialog-title").textContent(), "清除所有紀錄？");
  await page.locator("dialog [data-cancel]").click();
  assert.deepEqual(await data(), beforeClear);

  await page.locator("#clear-records").click();
  await submit();
  assert.equal(await page.locator("#dialog-title").textContent(), "最後確認清除");
  assert.ok(await page.locator("dialog [type=submit]").isDisabled());
  await page.locator("dialog [data-cancel]").click();
  assert.deepEqual(await data(), beforeClear);

  await page.locator("#clear-records").click();
  await submit();
  const otherTab = await page.context().newPage();
  await otherTab.goto(page.url());
  await otherTab.locator("#theme").click();
  await page.waitForFunction(() => document.querySelector("#storage").textContent.includes("另一個分頁"));
  const afterOtherTab = await data();
  await name("acknowledged").check();
  await submit();
  assert.match(await page.locator("dialog .form-error").textContent(), /先重新整理/);
  assert.deepEqual(await data(), afterOtherTab);
  await page.locator("dialog [data-cancel]").click();
  await page.locator("#theme").click();
  await page.locator("#theme").click();
  assert.equal((await data()).theme, afterOtherTab.theme);
  await otherTab.close();

  await importFile(backup);
  await submit();
  const beforeClearAll = await data();
  assert.equal(beforeClearAll.matches.length, 2);
  await page.locator("#clear-records").click();
  await submit();
  await name("acknowledged").check();
  await submit();
  await page.reload();
  assert.deepEqual(await data(), { version: 1, theme: beforeClearAll.theme, selected: null, matches: [] });
  assert.ok(await page.locator(".empty").isVisible());

  const blocked = await browser.newPage();
  await blocked.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException("Storage full", "QuotaExceededError"); };
  });
  await blocked.goto(page.url());
  await blocked.locator("#theme").click();
  assert.match(await blocked.locator("#storage").innerText(), /自動儲存失敗/);
  await blocked.close();
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true
  });
  await mobile.addInitScript(() => {
    Object.defineProperty(Crypto.prototype, "randomUUID", { value: undefined });
  });
  const phone = await mobile.newPage();
  phone.on("pageerror", error => errors.push(error.message));
  await phone.goto(page.url());
  const installable = await phone.locator('link[rel="manifest"]').count() > 0;
  if (installable) {
    await phone.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    const manifest = await phone.evaluate(async () => {
      const response = await fetch(document.querySelector('link[rel="manifest"]').href);
      return response.json();
    });
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.icons.length, 2);
    await mobile.setOffline(true);
    await phone.reload();
  }
  await phone.locator("#new").tap();
  const eventName = "符文戰場鑄魂淬鍊Regional Qualifier";
  assert.equal(await phone.locator('dialog [name="event"]').inputValue(), eventName);
  for (const [key, value] of Object.entries({ "match-round": "01", "match-table": "4", a: "甲", b: "乙" })) {
    await phone.locator('dialog [name="' + key + '"]').fill(value);
  }
  for (const [key, invalid, valid] of [["match-round", "1e2", "01"], ["match-table", "4.5", "4"]]) {
    const field = phone.locator('dialog [name="' + key + '"]');
    assert.equal(await field.getAttribute("inputmode"), "numeric");
    await field.fill(invalid);
    await phone.locator('dialog [type="submit"]').tap();
    assert.equal(await phone.locator("dialog").isVisible(), true);
    assert.equal(await field.evaluate(input => input.validity.patternMismatch), true);
    await field.fill(valid);
  }
  const phoneField = key => phone.locator('dialog [name="' + key + '"]');
  const phoneGame = phoneField("game");
  assert.equal(await phoneGame.inputValue(), "1");
  assert.ok(await countStep(phoneGame, -1).isDisabled());
  await countStep(phoneGame).tap();
  assert.equal(await phoneGame.inputValue(), "2");
  await countStep(phoneGame).tap();
  assert.equal(await phoneGame.inputValue(), "3");
  assert.ok(await countStep(phoneGame).isDisabled());
  await countStep(phoneGame, -1).tap();
  for (const key of ["winsA", "winsB"]) await countStep(phoneField(key)).tap();
  await countStep(phoneField("winsB")).tap();
  assert.equal(await phoneField("winsB").inputValue(), "2");
  assert.ok(await countStep(phoneField("winsB")).isDisabled());
  await countStep(phoneField("winsB"), -1).tap();
  await phone.locator('dialog [type="submit"]').tap();
  assert.match(await phone.locator("dialog .form-error").textContent(), /勝場總和/);
  await countStep(phoneField("winsA"), -1).tap();
  await phone.locator('dialog [type="submit"]').tap();
  assert.equal(await phone.locator("#workspace h1").textContent(), eventName);
  assert.match(await phone.locator(".context").textContent(), /ROUND 01.*TABLE 4/);
  assert.match(await phone.locator(".turn-title").textContent(), /Game 2/);
  assert.match(await phone.locator(".match-score strong").textContent(), /A 0 – 1 B/);
  for (const side of ["A", "B"]) await countStep(phone.locator('[name="mulligan-' + side + '"]')).tap();
  await phone.evaluate(() => {
    document.addEventListener("focusin", event => {
      if (event.target.matches('dialog select[name="active"]')) document.body.dataset.activeSelectFocused = "true";
    });
  });
  await phone.locator('[data-action="start-turn"]').tap();
  assert.equal(await phone.evaluate(() => document.activeElement.id), "dialog-title");
  assert.equal(await phone.locator("body").getAttribute("data-active-select-focused"), null);
  const activePlayer = phone.locator('dialog [name="active"]');
  assert.equal(await activePlayer.inputValue(), "A");
  await activePlayer.selectOption("B");
  assert.equal(await activePlayer.inputValue(), "B");
  await activePlayer.selectOption("A");
  for (const check of ["draw", "rune"]) await phone.locator('#dialog [name="' + check + '"][value="3"]').tap();
  await phone.locator("#dialog [type=submit]").tap();
  await phone.locator('[data-side="A"][data-key="hand"][data-step="1"]').tap();
  const phoneUpper = phone.locator('[data-battlefield="upper"]');
  await phoneUpper.locator('input[value="B"]').tap();
  assert.equal(await choiceColor(phoneUpper, "A"), neutralBorder);
  assert.equal(await choiceColor(phoneUpper, "B"), "rgb(255, 194, 138)");
  assert.equal(await choiceColor(phoneUpper, "B", "backgroundColor"), "rgb(255, 194, 138)");
  assert.equal(await phoneUpper.getAttribute("data-control"), "open");
  assert.equal(await phone.locator("#B-score").inputValue(), "0");
  await phoneUpper.locator('[data-action="confirm-battlefield"]').tap();
  assert.equal(await phone.locator("#B-score").inputValue(), "1");
  await phoneUpper.locator('input[value="A"]').tap();
  await phone.reload();
  assert.equal(await phone.locator("#A-hand").inputValue(), "5");
  assert.match(await phone.locator(".context").textContent(), /TABLE 4/);
  assert.equal(await phone.locator("#A-score").inputValue(), "0");
  assert.equal(await phone.locator("#B-score").inputValue(), "1");
  assert.equal(await phoneUpper.locator('input[value="B"]').isChecked(), true);
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await phone.locator("#theme").tap();
  await phone.evaluate(() => localStorage.setItem("unrelated-storage", "keep"));
  await phone.locator('[data-action="advance"]').tap();
  const phoneGate = phone.locator("dialog[data-required]");
  await phoneGate.waitFor();
  assert.equal(await phoneGate.getByRole("button", { name: "清除所有紀錄", exact: true }).count(), 0);
  for (const check of ["draw", "rune"]) await phoneGate.locator('[name="' + check + '"][value="3"]').tap();
  await phoneGate.locator('[type="submit"]').tap();
  const phoneClear = phone.locator("header #restore + #clear-records");
  assert.equal(await phone.getByRole("button", { name: "清除所有紀錄", exact: true }).count(), 1);
  const beforePhoneClear = await phone.evaluate(() => localStorage.getItem("riftbound-judge-toolkit.v1"));
  await phoneClear.tap();
  await phone.locator("dialog [type=submit]").tap();
  await phone.locator("dialog [data-cancel]").tap();
  assert.equal(await phone.evaluate(() => localStorage.getItem("riftbound-judge-toolkit.v1")), beforePhoneClear);
  await phoneClear.tap();
  await phone.locator("dialog [type=submit]").tap();
  await phone.locator('dialog [name="acknowledged"]').tap();
  await phone.evaluate(() => {
    const write = Storage.prototype.setItem;
    window.restoreStorageWrite = () => { Storage.prototype.setItem = write; };
    Storage.prototype.setItem = () => { throw new DOMException("Storage blocked", "QuotaExceededError"); };
  });
  await phone.locator("dialog [type=submit]").tap();
  assert.match(await phone.locator("dialog .form-error").textContent(), /清除失敗，現有紀錄已保留/);
  assert.equal(await phone.evaluate(() => localStorage.getItem("riftbound-judge-toolkit.v1")), beforePhoneClear);
  await phone.evaluate(() => window.restoreStorageWrite());
  await phone.locator("dialog [type=submit]").tap();
  await phone.reload();
  assert.ok(await phone.locator(".empty").isVisible());
  assert.equal(await phone.locator("html").getAttribute("data-theme"), "light");
  assert.equal(await phone.evaluate(() => localStorage.getItem("unrelated-storage")), "keep");
  await mobile.close();

  assert.deepEqual(errors, []);
  console.log("PASS Chromium: count steppers, clear-all confirmation and persistence, battlefield confirmation, extra turns, scoring, backup, mobile touch" +
    (installable ? ", PWA manifest and offline reload" : ""));
} finally {
  await browser.close();
}
