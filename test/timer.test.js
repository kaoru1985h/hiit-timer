const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../timer.js');

const tabata = { warmup: 60, work: 20, rest: 10, rounds: 8, sets: 1, setRest: 60 };

test('タバタ: 合計は 60 + 8*20 + 7*10 = 290 秒（最後の休憩は入らない）', () => {
  const s = T.buildSchedule(tabata);
  assert.equal(s.total, 290);
  assert.equal(s.phases.at(-1).type, 'work');
});

test('複数セット: セットの境目は休憩ではなくセット間休憩', () => {
  const s = T.buildSchedule({ warmup: 0, work: 20, rest: 10, rounds: 2, sets: 2, setRest: 60 });
  assert.deepEqual(
    s.phases.map((p) => p.type),
    ['work', 'rest', 'work', 'setRest', 'work', 'rest', 'work']
  );
  assert.equal(s.total, 20 + 10 + 20 + 60 + 20 + 10 + 20);
});

test('0 秒のフェーズは作られない', () => {
  const s = T.buildSchedule({ warmup: 0, work: 30, rest: 0, rounds: 3, sets: 1, setRest: 0 });
  assert.deepEqual(s.phases.map((p) => p.type), ['work', 'work', 'work']);
  assert.equal(s.total, 90);
});

test('locate: 境界ちょうどは次のフェーズに入る', () => {
  const s = T.buildSchedule(tabata);
  assert.equal(T.locate(s, 0).phase.type, 'warmup');
  assert.equal(T.locate(s, 59.9).phase.type, 'warmup');
  assert.equal(T.locate(s, 60).phase.type, 'work');
  assert.equal(T.locate(s, 80).phase.type, 'rest');
});

test('locate: 残り時間と終了判定', () => {
  const s = T.buildSchedule(tabata);
  assert.equal(T.locate(s, 65).remaining, 15);
  assert.equal(T.locate(s, 290).done, true);
  assert.equal(T.locate(s, 99999).done, true);
});

test('locate: 経過時間さえ合っていれば何度呼んでもずれない（差分方式）', () => {
  const s = T.buildSchedule(tabata);
  // 10 分走ったあとでも、途中のフェーズを飛ばして呼べる
  // ラウンド k の運動は 60 + 30*(k-1) 秒から。ラウンド 6 は 210 秒から。
  const r = T.locate(s, 215);
  assert.equal(r.phase.type, 'work');
  assert.equal(r.phase.round, 6);
  assert.equal(r.remaining, 15);
  assert.equal(T.locate(s, 200).phase.type, 'rest'); // ラウンド 5 の運動は 200 秒で終わる
});

test('buildBeeps: 開始音・3-2-1・終了音が時刻順に並ぶ', () => {
  const s = T.buildSchedule({ warmup: 0, work: 10, rest: 0, rounds: 1, sets: 1, setRest: 0 });
  const b = T.buildBeeps(s);
  const times = b.map((x) => x.t);
  assert.deepEqual(times, [0, 7, 8, 9, 10, 10.35, 10.7]);
  assert.deepEqual([...times].sort((a, c) => a - c), times);
});

test('buildBeeps: 3 秒以下のフェーズはカウントダウンが開始音と重ならない', () => {
  const s = T.buildSchedule({ warmup: 0, work: 3, rest: 0, rounds: 1, sets: 1, setRest: 0 });
  const counts = T.buildBeeps(s).filter((x) => x.kind === 'count').map((x) => x.t);
  assert.deepEqual(counts, [1, 2]); // 3 秒前 (=0秒) は開始音と同時なので除外
});

test('normalizeConfig: 不正な値を丸める', () => {
  const c = T.normalizeConfig({ work: -5, rounds: 'abc', sets: 1000, rest: 2.9 });
  assert.equal(c.work, 1);
  assert.equal(c.rounds, 8);
  assert.equal(c.sets, 99);
  assert.equal(c.rest, 2);
});

test('formatClock / formatTotal', () => {
  assert.equal(T.formatClock(90), '1:30');
  assert.equal(T.formatClock(5), '5');
  assert.equal(T.formatClock(4.2), '5');
  assert.equal(T.formatClock(0), '0');
  assert.equal(T.formatTotal(290), '4分50秒');
  assert.equal(T.formatTotal(120), '2分');
});

test('使い方の例: 運動・休憩を 4 回 → 30 秒の休憩 → もう 4 回', () => {
  const s = T.buildSchedule({ warmup: 0, work: 30, rest: 15, rounds: 4, sets: 2, setRest: 30 });
  assert.deepEqual(
    s.phases.map((p) => p.type),
    ['work', 'rest', 'work', 'rest', 'work', 'rest', 'work', 'setRest',
     'work', 'rest', 'work', 'rest', 'work', 'rest', 'work']
  );
  // 4 回目の運動のあとは「休憩 15 秒 + 30 秒」ではなく 30 秒だけ
  assert.equal(s.phases[7].dur, 30);
  assert.equal(s.total, 8 * 30 + 6 * 15 + 30);
});

test('準備: opts.prepare を付けたときだけ先頭に入り、全体が後ろにずれる', () => {
  const cfg = { warmup: 0, work: 20, rest: 10, rounds: 2, sets: 1, setRest: 0 };
  const plain = T.buildSchedule(cfg);
  const withPrep = T.buildSchedule(cfg, { prepare: 3 });
  assert.equal(plain.phases[0].type, 'work');
  assert.equal(withPrep.phases[0].type, 'prepare');
  assert.equal(withPrep.total, plain.total + 3);
  assert.equal(withPrep.phases[1].start, 3);
  assert.equal(T.locate(withPrep, 2.5).phase.type, 'prepare');
  assert.equal(T.locate(withPrep, 3).phase.type, 'work');
});

test('準備: 音は 0,1,2 秒に短い 3 回、4 回目(3 秒)は運動の開始音', () => {
  const s = T.buildSchedule({ warmup: 0, work: 20, rest: 0, rounds: 1, sets: 1, setRest: 0 }, { prepare: 3 });
  const b = T.buildBeeps(s);
  assert.deepEqual(b.slice(0, 4).map((x) => [x.t, x.kind]), [[0, 'count'], [1, 'count'], [2, 'count'], [3, 'start']]);
  assert.ok(b[3].freq > b[0].freq); // 運動の開始音のほうが高い
});
