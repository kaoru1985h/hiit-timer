/*
 * タイマーの計算ロジック（DOM・音に依存しない純粋関数だけ）。
 * ブラウザでは window.HiitTimer、Node では module.exports として使える。
 *
 * 構造:
 *   (準備) → ウォームアップ → [ セット × ( ラウンド × (運動 → 休憩) ) ] → 終了
 *   ・準備は実行時だけ付く短いカウントダウン（opts.prepare 秒）
 *   ・各セットの最後のラウンドの後ろは「休憩」ではなく「セット間休憩」
 *   ・最後のセットの最後のラウンドの後ろには休憩を入れない
 */
(function (root) {
  'use strict';

  var TYPE = {
    PREPARE: 'prepare',
    WARMUP: 'warmup',
    WORK: 'work',
    REST: 'rest',
    SET_REST: 'setRest',
  };

  function toInt(v, min, max, fallback) {
    var n = Math.floor(Number(v));
    if (!isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  /** 入力値を安全な範囲に丸める */
  function normalizeConfig(c) {
    c = c || {};
    return {
      warmup: toInt(c.warmup, 0, 3600, 0),
      work: toInt(c.work, 1, 3600, 20),
      rest: toInt(c.rest, 0, 3600, 10),
      rounds: toInt(c.rounds, 1, 99, 8),
      sets: toInt(c.sets, 1, 99, 1),
      setRest: toInt(c.setRest, 0, 3600, 60),
    };
  }

  /**
   * 設定からフェーズ一覧を作る。start は開始からの秒数。
   * opts.prepare: 最初に付ける準備カウントダウンの秒数（省略時は付けない）
   */
  function buildSchedule(config, opts) {
    var c = normalizeConfig(config);
    var phases = [];
    var t = 0;

    function push(type, dur, set, round) {
      if (dur <= 0) return;
      phases.push({ type: type, dur: dur, start: t, set: set, round: round });
      t += dur;
    }

    push(TYPE.PREPARE, toInt(opts && opts.prepare, 0, 60, 0), 0, 0);
    push(TYPE.WARMUP, c.warmup, 0, 0);
    for (var s = 1; s <= c.sets; s++) {
      for (var r = 1; r <= c.rounds; r++) {
        push(TYPE.WORK, c.work, s, r);
        var lastRound = r === c.rounds;
        var lastSet = s === c.sets;
        if (!lastRound) push(TYPE.REST, c.rest, s, r);
        else if (!lastSet) push(TYPE.SET_REST, c.setRest, s, r);
      }
    }
    return { phases: phases, total: t, config: c };
  }

  /**
   * 経過秒数から現在の状態を求める。
   * 経過時間は「開始時刻との差」から計算する前提（setInterval の積み上げはしない）。
   */
  function locate(schedule, elapsed) {
    var phases = schedule.phases;
    if (elapsed < 0) elapsed = 0;
    if (elapsed >= schedule.total) {
      return { done: true, index: phases.length, phase: null, remaining: 0, elapsed: schedule.total };
    }
    // フェーズ数は高々数百なので線形探索で十分
    for (var i = phases.length - 1; i >= 0; i--) {
      if (elapsed >= phases[i].start) {
        var p = phases[i];
        return {
          done: false,
          index: i,
          phase: p,
          remaining: p.start + p.dur - elapsed,
          elapsed: elapsed,
        };
      }
    }
    return { done: true, index: 0, phase: null, remaining: 0, elapsed: elapsed };
  }

  var FREQ = { prepare: 660, warmup: 523, work: 880, rest: 440, setRest: 330 };

  /**
   * 鳴らす音の一覧。t は開始からの秒数。
   * ・各フェーズの開始音（運動は高く長め、休憩は低め）
   * ・終了3秒前からのカウントダウン（短い音）
   * ・全体の終了音
   * Web Audio にまとめて予約するために、事前に全部計算しておく。
   */
  function buildBeeps(schedule) {
    var beeps = [];
    schedule.phases.forEach(function (p) {
      if (p.type === TYPE.PREPARE) {
        // 準備は 1 秒ごとに短い音（3・2・1）。次のフェーズの開始音が「スタート」の合図になる
        for (var i = 0; i < p.dur; i++) beeps.push({ t: p.start + i, freq: FREQ.prepare, dur: 0.12, kind: 'count' });
        return;
      }
      beeps.push({ t: p.start, freq: FREQ[p.type], dur: p.type === TYPE.WORK ? 0.6 : 0.4, kind: 'start' });
      // 短いフェーズでは開始音と重なるのでカウントダウンを間引く
      for (var k = 3; k >= 1; k--) {
        if (p.dur > k + 0.5) {
          beeps.push({ t: p.start + p.dur - k, freq: 660, dur: 0.12, kind: 'count' });
        }
      }
    });
    var end = schedule.total;
    beeps.push({ t: end, freq: 784, dur: 0.25, kind: 'end' });
    beeps.push({ t: end + 0.35, freq: 988, dur: 0.25, kind: 'end' });
    beeps.push({ t: end + 0.7, freq: 1319, dur: 0.6, kind: 'end' });
    beeps.sort(function (a, b) { return a.t - b.t; });
    return beeps;
  }

  /** 画面表示用: 90 → "1:30", 5 → "5" */
  function formatClock(sec) {
    sec = Math.max(0, Math.ceil(sec - 1e-9));
    if (sec < 60) return String(sec);
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  /** 合計時間表示用: 270 → "4分30秒" */
  function formatTotal(sec) {
    sec = Math.round(sec);
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    if (m === 0) return s + '秒';
    return s === 0 ? m + '分' : m + '分' + s + '秒';
  }

  var api = {
    TYPE: TYPE,
    normalizeConfig: normalizeConfig,
    buildSchedule: buildSchedule,
    locate: locate,
    buildBeeps: buildBeeps,
    formatClock: formatClock,
    formatTotal: formatTotal,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HiitTimer = api;
})(typeof self !== 'undefined' ? self : this);
