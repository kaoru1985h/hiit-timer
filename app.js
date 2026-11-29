(function () {
  'use strict';

  var T = window.HiitTimer;
  var $ = function (id) { return document.getElementById(id); };

  var STORAGE_KEY = 'hiit.presets.v1';
  var PREPARE_SEC = 3; // スタートを押してから最初のフェーズが始まるまで
  var LABEL = { prepare: '準備', warmup: 'ウォームアップ', work: '運動', rest: '休憩', setRest: 'セット間休憩' };
  var FIELDS = ['warmup', 'work', 'rest', 'rounds', 'sets', 'setRest'];

  /* ------------------------------------------------------------------
   * プリセットの保存（localStorage。使えない環境でも動くように try/catch）
   * ------------------------------------------------------------------ */
  var DEFAULT_PRESETS = [
    { id: 'tabata', name: 'タバタ', warmup: 60, work: 20, rest: 10, rounds: 8, sets: 1, setRest: 60 },
  ];
  var presets = loadPresets();
  var editingId = null;

  function loadPresets() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var list = JSON.parse(raw);
        if (Array.isArray(list) && list.length) return list;
      }
    } catch (e) { /* 読めなければ初期値 */ }
    return DEFAULT_PRESETS.map(function (p) { return Object.assign({}, p); });
  }

  function savePresets() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(presets)); } catch (e) { /* 保存できなくても動作は続ける */ }
  }

  function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  /* ------------------------------------------------------------------
   * 画面切り替え
   * ------------------------------------------------------------------ */
  function show(name) {
    ['list', 'edit', 'run'].forEach(function (n) { $('screen-' + n).hidden = n !== name; });
    window.scrollTo(0, 0);
  }

  /* ------------------------------------------------------------------
   * 1. 一覧
   * ------------------------------------------------------------------ */
  function describe(p) {
    var s = T.buildSchedule(p);
    var c = s.config;
    var parts = [];
    if (c.warmup) parts.push('ウォームアップ ' + T.formatTotal(c.warmup));
    parts.push('運動 ' + c.work + '秒 / 休憩 ' + c.rest + '秒');
    parts.push(c.rounds + 'ラウンド × ' + c.sets + 'セット');
    if (c.sets > 1) parts.push('セット間 ' + c.setRest + '秒');
    return { text: parts.join(' ・ '), total: T.formatTotal(s.total) };
  }

  function renderList() {
    var ul = $('preset-list');
    ul.textContent = '';
    presets.forEach(function (p) {
      var d = describe(p);
      var li = document.createElement('li');
      li.className = 'preset';

      var name = document.createElement('div');
      name.className = 'preset-name';
      name.textContent = p.name;

      var detail = document.createElement('div');
      detail.className = 'preset-detail';
      detail.textContent = d.text + '（合計 ' + d.total + '）';

      var actions = document.createElement('div');
      actions.className = 'preset-actions';
      var start = document.createElement('button');
      start.type = 'button'; start.className = 'btn btn-primary'; start.textContent = 'スタート';
      start.addEventListener('click', function () { startRun(p); });
      var edit = document.createElement('button');
      edit.type = 'button'; edit.className = 'btn btn-secondary'; edit.textContent = '編集';
      edit.addEventListener('click', function () { openEdit(p.id); });
      actions.appendChild(start);
      actions.appendChild(edit);

      li.appendChild(name); li.appendChild(detail); li.appendChild(actions);
      ul.appendChild(li);
    });
  }

  $('btn-new').addEventListener('click', function () { openEdit(null); });

  /* ------------------------------------------------------------------
   * 2. 編集
   * ------------------------------------------------------------------ */
  function openEdit(id) {
    editingId = id;
    var p = id
      ? presets.filter(function (x) { return x.id === id; })[0]
      : { name: '', warmup: 60, work: 30, rest: 15, rounds: 8, sets: 1, setRest: 60 };
    $('edit-title').textContent = id ? 'プリセットを編集' : '新しいプリセット';
    $('f-name').value = p.name;
    FIELDS.forEach(function (k) { $('f-' + k).value = p[k]; });
    $('btn-delete').hidden = !id || presets.length <= 1; // 最後の 1 つは消せない
    updateSummary();
    show('edit');
  }

  function readForm() {
    var cfg = {};
    FIELDS.forEach(function (k) { cfg[k] = $('f-' + k).value; });
    return T.normalizeConfig(cfg);
  }

  function updateSummary() {
    var s = T.buildSchedule(readForm());
    $('edit-summary').textContent = '合計時間: ' + T.formatTotal(s.total);
  }

  FIELDS.forEach(function (k) { $('f-' + k).addEventListener('input', updateSummary); });

  $('edit-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var cfg = readForm();
    var name = $('f-name').value.trim() || 'プリセット';
    if (editingId) {
      presets = presets.map(function (p) {
        return p.id === editingId ? Object.assign({ id: p.id, name: name }, cfg) : p;
      });
    } else {
      presets.push(Object.assign({ id: newId(), name: name }, cfg));
    }
    savePresets();
    renderList();
    show('list');
  });

  $('btn-delete').addEventListener('click', function () {
    if (!editingId) return;
    if (!window.confirm('このプリセットを削除しますか？')) return;
    presets = presets.filter(function (p) { return p.id !== editingId; });
    savePresets();
    renderList();
    show('list');
  });

  $('btn-edit-back').addEventListener('click', function () { show('list'); });

  /* ------------------------------------------------------------------
   * 3. 実行
   *
   * 時間のずれを防ぐ方針:
   *  - 残り時間は「開始時刻との差」から毎回計算する（setInterval の積み上げはしない）。
   *    画面が止まって復帰しても、正しい位置にすぐ戻る。
   *  - 音は Web Audio の時計に全部まとめて予約する。JS が止まっても予約済みの音は鳴る。
   *  - 画面を消さないように Wake Lock を取る。
   * ------------------------------------------------------------------ */
  var run = null;            // 実行中の状態。null なら実行していない
  var audioCtx = null;
  var audioNodes = [];
  var wakeLock = null;
  var tickTimer = null;
  var stopConfirmTimer = null;

  function elapsedNow() {
    if (!run) return 0;
    if (run.paused) return run.pausedElapsed;
    return (Date.now() - run.t0) / 1000;
  }

  function ensureAudio() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) {
      audioCtx = new AC();
      // iOS: マナーモード（消音スイッチ）でも鳴らす
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* 非対応 */ }
    }
    if (audioCtx.state !== 'running') { try { audioCtx.resume(); } catch (e) { /* 無視 */ } }
    return audioCtx;
  }

  function stopAudio() {
    audioNodes.forEach(function (n) {
      try { n.osc.stop(); } catch (e) { /* 既に停止済み */ }
      try { n.osc.disconnect(); n.gain.disconnect(); } catch (e) { /* 無視 */ }
    });
    audioNodes = [];
  }

  /** from（秒）以降の音を、Web Audio の時計に予約する */
  function scheduleAudio(from) {
    var ctx = ensureAudio();
    if (!ctx || !run) return;
    stopAudio();
    var base = ctx.currentTime - from;
    var now = ctx.currentTime;
    run.beeps.forEach(function (b) {
      var at = base + b.t;
      if (at < now - 0.02) return; // 過ぎた音は鳴らさない
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = b.freq;
      var start = Math.max(at, now);
      // クリックノイズを避けるため、短い立ち上がり/立ち下がりを付ける
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.9, start + 0.01);
      gain.gain.setValueAtTime(0.9, start + Math.max(0.02, b.dur - 0.05));
      gain.gain.exponentialRampToValueAtTime(0.0001, start + b.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + b.dur + 0.02);
      audioNodes.push({ osc: osc, gain: gain });
    });
  }

  function acquireWakeLock() {
    if (!('wakeLock' in navigator)) return;
    navigator.wakeLock.request('screen').then(function (lock) {
      wakeLock = lock;
      lock.addEventListener('release', function () { if (wakeLock === lock) wakeLock = null; });
    }).catch(function () { /* 取れなくても動作は続ける */ });
  }

  function releaseWakeLock() {
    if (wakeLock) { try { wakeLock.release(); } catch (e) { /* 無視 */ } wakeLock = null; }
  }

  function startRun(preset) {
    var schedule = T.buildSchedule(preset, { prepare: PREPARE_SEC });
    if (!schedule.phases.length) return;
    run = {
      preset: preset,
      schedule: schedule,
      beeps: T.buildBeeps(schedule),
      t0: Date.now(),
      paused: false,
      pausedElapsed: 0,
      finished: false,
      lastKey: '',
    };
    $('btn-pause').textContent = '一時停止';
    resetStopButton();
    show('run');
    ensureAudio();       // ボタンを押した直後（ユーザー操作の中）で音を有効化する
    scheduleAudio(0);
    acquireWakeLock();
    clearInterval(tickTimer);
    tickTimer = setInterval(tick, 100);
    tick();
  }

  function finishRun() {
    run.finished = true;
    clearInterval(tickTimer);
    tickTimer = null;
    releaseWakeLock();
    // 終了音は予約済みなので止めない
  }

  function leaveRun() {
    clearInterval(tickTimer);
    tickTimer = null;
    stopAudio();
    releaseWakeLock();
    resetStopButton();
    run = null;
    renderList();
    show('list');
  }

  function tick() {
    if (!run) return;
    var e = elapsedNow();
    var loc = T.locate(run.schedule, e);
    var screen = $('screen-run');
    var c = run.schedule.config;

    if (loc.done) {
      screen.dataset.phase = 'done';
      $('run-label').textContent = '完了！';
      $('run-clock').textContent = '✓';
      $('run-progress-text').textContent = '';
      $('run-next').textContent = 'お疲れさまでした';
      $('run-remaining').textContent = '合計 ' + T.formatTotal(run.schedule.total);
      $('run-bar').style.width = '100%';
      $('btn-pause').hidden = true;
      $('btn-stop').textContent = '戻る';
      if (!run.finished) finishRun();
      return;
    }

    var p = loc.phase;
    var clock = T.formatClock(loc.remaining);
    // 表示が変わらない tick では DOM を触らない
    var key = loc.index + ':' + clock + ':' + run.paused;
    if (key === run.lastKey) { updateBar(e); return; }
    run.lastKey = key;

    screen.dataset.phase = p.type;
    $('run-label').textContent = LABEL[p.type];
    $('run-clock').textContent = clock;
    $('run-progress-text').textContent = (p.type === 'warmup' || p.type === 'prepare') ? ''
      : 'セット ' + p.set + '/' + c.sets + '　ラウンド ' + p.round + '/' + c.rounds;
    var next = run.schedule.phases[loc.index + 1];
    $('run-next').textContent = next ? '次: ' + LABEL[next.type] + ' ' + next.dur + '秒' : '次: 完了';
    $('run-remaining').textContent = '残り ' + T.formatTotal(run.schedule.total - e);
    updateBar(e);
  }

  function updateBar(e) {
    $('run-bar').style.width = Math.min(100, (e / run.schedule.total) * 100).toFixed(2) + '%';
  }

  /* 一時停止 / 再開 */
  $('btn-pause').addEventListener('click', function () {
    if (!run || run.finished) return;
    if (!run.paused) {
      run.pausedElapsed = elapsedNow();
      run.paused = true;
      stopAudio();
      $('btn-pause').textContent = '再開';
    } else {
      run.paused = false;
      run.t0 = Date.now() - run.pausedElapsed * 1000;
      scheduleAudio(run.pausedElapsed);
      $('btn-pause').textContent = '一時停止';
    }
    run.lastKey = '';
    tick();
  });

  /* 終了: 運動中の押し間違いを防ぐため、2 回押さないと終わらない */
  function resetStopButton() {
    clearTimeout(stopConfirmTimer);
    var b = $('btn-stop');
    b.classList.remove('confirming');
    b.textContent = '終了';
    $('btn-pause').hidden = false;
  }

  $('btn-stop').addEventListener('click', function () {
    var b = $('btn-stop');
    if (!run || run.finished) { leaveRun(); return; }
    if (b.classList.contains('confirming')) { leaveRun(); return; }
    b.classList.add('confirming');
    b.textContent = 'もう一度';
    clearTimeout(stopConfirmTimer);
    stopConfirmTimer = setTimeout(resetStopButton, 3000);
  });

  /* 画面ロック・アプリ切替から戻ってきたとき:
     音の予約は Web Audio の時計基準なので、壁時計とずれた可能性がある。作り直す。 */
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible' || !run || run.finished) return;
    if (!run.paused) {
      scheduleAudio(elapsedNow());
      acquireWakeLock(); // バックグラウンドに行くと Wake Lock は自動で外れる
    }
    run.lastKey = '';
    tick();
  });

  /* ------------------------------------------------------------------
   * 起動
   * ------------------------------------------------------------------ */
  renderList();
  show('list');

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* オフライン対応が無くても使える */ });
    });
  }
})();
