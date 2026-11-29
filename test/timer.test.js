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
