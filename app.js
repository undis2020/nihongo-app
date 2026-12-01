'use strict';
const APP_VERSION = '0.7';

// ================= 저장 =================
const STORE_KEY = 'nihongo-app-v1';
const DAY = 24 * 60 * 60 * 1000;
// 상자 번호별 다음 복습까지 걸리는 일수 (간격 반복)
const INTERVALS = [0, 1, 3, 7, 14, 30, 60];

const defaultState = () => ({
  cards: {},          // 카드 id → { box, due, right, wrong }
  settings: { rate: 0.85, direction: 'jp', autoSpeak: true, theme: 'system' },
  plan: null,         // { goal, pace, since }
  dayLog: {},         // 일차(0부터) → 마친 날짜
  streak: { count: 0, last: '' },
});

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return defaultState();
    const s = JSON.parse(raw);
    const d = defaultState();
    return { ...d, ...s, settings: { ...d.settings, ...s.settings } };
  } catch (e) {
    return defaultState();
  }
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch (e) { toast('저장 공간이 부족해서 저장하지 못했어요'); }
}

function todayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function startOfToday() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
function markStudied() {
  const t = todayStr();
  if (state.streak.last === t) return;
  const y = new Date(startOfToday() - DAY);
  const ys = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
  state.streak.count = state.streak.last === ys ? state.streak.count + 1 : 1;
  state.streak.last = t;
}

// ================= 테마 =================
const THEME_BG = { light: '#f6f3ef', dark: '#161514' };
function applyTheme() {
  const t = state.settings.theme;
  const root = document.documentElement;
  if (t === 'light' || t === 'dark') root.dataset.theme = t; else delete root.dataset.theme;
  // 상태 표시줄 색도 테마에 맞춰요
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => {
    if (t === 'light' || t === 'dark') { m.content = THEME_BG[t]; m.removeAttribute('media'); }
    else { const dark = m.dataset.media === 'dark'; m.content = dark ? THEME_BG.dark : THEME_BG.light; m.media = '(prefers-color-scheme: ' + (dark ? 'dark' : 'light') + ')'; }
  });
}
document.querySelectorAll('meta[name="theme-color"]').forEach(m => { m.dataset.media = /dark/.test(m.media) ? 'dark' : 'light'; });
applyTheme();

// ================= 카드 상태 =================
const deckById = Object.fromEntries(DECKS.map(d => [d.id, d]));
const cardById = {}, deckOfCard = {};
for (const d of DECKS) for (const c of d.cards) { cardById[c.id] = c; deckOfCard[c.id] = d; }
function cs(id) { return state.cards[id]; }
function isDue(id) { const c = cs(id); return c && c.due <= Date.now(); }
function isLearned(id) { const c = cs(id); return c && c.box >= 3; }

// 평가: 0=모름, 1=애매, 2=알아요
function grade(card, g) {
  const prev = cs(card.id);
  const s = prev ? { ...prev } : { box: 0, due: 0, right: 0, wrong: 0 };
  if (g === 0) { s.box = 0; s.wrong++; s.due = Date.now(); }
  else if (g === 1) { s.box = Math.max(1, s.box); s.right++; s.due = startOfToday() + INTERVALS[s.box] * DAY; }
  else { s.box = prev ? Math.min(INTERVALS.length - 1, s.box + 1) : 2; // 처음부터 아는 카드는 3일 뒤로
    s.right++; s.due = startOfToday() + INTERVALS[s.box] * DAY; }
  state.cards[card.id] = s;
  markStudied();
  save();
  return s;
}

// ================= 소리 (듣기) =================
// 아이폰 사파리 주의점:
//  - 소리는 사용자가 화면을 누른 순간에 처음 한 번 재생해야 그 뒤로도 재생돼요 (unlockAudio).
//  - cancel() 직후 바로 speak()하면 무시되는 경우가 있어 약간 늦춰서 재생해요.
//  - 마이크를 쓰는 동안에는 소리가 작게(수화기 쪽으로) 나올 수 있어서, 마이크를 다 쓴 뒤에 재생해요.
const synth = window.speechSynthesis || null;
const diagLog = [];
function dlog(msg) {
  const t = new Date().toTimeString().slice(0, 8);
  diagLog.push(t + ' ' + msg);
  if (diagLog.length > 40) diagLog.shift();
  const el = document.getElementById('diagLog');
  if (el) el.textContent = diagLog.join('\n');
}

let jaVoice = null;
function pickVoice() {
  if (!synth) return null;
  const voices = synth.getVoices().filter(v => /^ja/i.test(v.lang));
  jaVoice = voices.find(v => /kyoko|otoya|o-ren|hattori/i.test(v.name) && v.localService) ||
            voices.find(v => v.localService) || voices[0] || null;
  return jaVoice;
}
if (synth) {
  pickVoice();
  if ('onvoiceschanged' in synth) synth.addEventListener('voiceschanged', pickVoice);
}

let audioUnlocked = false;
function unlockAudio() {
  if (audioUnlocked || !synth) return;
  audioUnlocked = true;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0; u.lang = 'ja-JP';
    synth.speak(u);
  } catch (e) {}
}
['touchend', 'click'].forEach(ev => document.addEventListener(ev, unlockAudio, { capture: true, passive: true }));

let speakTimer = null;
function speak(text, rate) {
  if (!synth) { toast('이 기기에서는 음성 읽기를 지원하지 않아요'); dlog('듣기: 지원 안 함'); return; }
  if (!text) return;
  if (micBusy()) stopMic();
  const busy = synth.speaking || synth.pending;
  if (busy) synth.cancel();
  clearTimeout(speakTimer);
  const run = () => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ja-JP';
    const v = jaVoice || pickVoice();
    if (v) u.voice = v;
    u.rate = rate || state.settings.rate;
    u.volume = 1;
    u.onstart = () => dlog('듣기 시작: ' + text.slice(0, 12));
    u.onend = () => dlog('듣기 끝');
    u.onerror = e => {
      dlog('듣기 오류: ' + e.error);
      if (e.error !== 'interrupted' && e.error !== 'canceled') toast('소리 재생 실패 (' + e.error + ')');
    };
    synth.speak(u);
    if (synth.paused) synth.resume();
  };
  // 아이폰에서 cancel 직후 speak가 무시되는 문제 회피
  if (busy) speakTimer = setTimeout(run, 120); else run();
}

// ================= 말하기 (음성 인식 / 녹음) =================
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognizer = null, recognizing = false;
let mediaRec = null, recStream = null, recChunks = [], lastRecUrl = null;
const playback = new Audio();
playback.setAttribute('playsinline', '');

function micBusy() { return recognizing || (mediaRec && mediaRec.state === 'recording'); }
function stopMic() {
  if (recognizer && recognizing) { try { recognizer.abort(); } catch (e) {} }
  if (mediaRec && mediaRec.state === 'recording') { try { mediaRec.stop(); } catch (e) {} }
}

function normalize(s) {
  return (s || '')
    .replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s、。！？!?,.・「」『』〜～ー\-()（）]/g, '')
    .toLowerCase();
}

const REC_ERRORS = {
  'not-allowed': '마이크/음성 인식 권한이 꺼져 있어요',
  'service-not-allowed': '아이폰 설정에서 Siri 또는 받아쓰기를 켜야 해요',
  'no-speech': '목소리가 들리지 않았어요',
  'audio-capture': '마이크를 쓸 수 없어요 (다른 앱이 사용 중일 수 있어요)',
  'network': '인터넷 연결이 필요해요',
  'aborted': '중단됐어요',
  'language-not-supported': '일본어 인식을 지원하지 않아요',
};

// 음성 인식
// 아이폰에서는 한 글자만 듣고 "최종 결과"로 끝내 버리는 경우가 있어서,
// 계속 듣기(continuous)로 받다가 말이 1.5초 멈추거나, 정답과 맞거나, 버튼을 다시 누르면 끝내요.
let listenSeq = 0;
function stopListening() { if (recognizer && recognizing) { try { recognizer.stop(); } catch (e) {} } }

// 말해보기 듣는 시간: 읽기(가나) 길이에 맞춰 짧은 단어는 짧게, 긴 문장은 길게
// 말을 시작하기까지 여유 2초 + 한 글자(박자)당 0.4초, 최소 3초 ~ 최대 12초
function listenDuration(c) {
  const pureKana = t => t && /^[\u3040-\u30ff\s。、？！?!・\/～〜]+$/.test(t);
  const src = pureKana(c.reading) ? c.reading : (c.speak || c.front || '');
  const kana = (src.match(/[\u3041-\u3096\u30a1-\u30fa\u30fc]/g) || []).length;
  const kanji = (src.match(/[\u4e00-\u9faf]/g) || []).length; // 한자는 글자당 약 2박자로 계산
  const morae = kana + kanji * 2;
  return Math.round(Math.min(12, Math.max(3, 2 + morae * 0.4)) * 10) / 10;
}

async function listen(targets, onResult, seconds) {
  const maxMs = (seconds || 10) * 1000;
  if (!Recognition) return false;
  if (synth && (synth.speaking || synth.pending)) synth.cancel();
  if (mediaRec && mediaRec.state === 'recording') mediaRec.stop();
  const seq = ++listenSeq;

  // 이전 인식이 아직 안 끝났으면 완전히 끝날 때까지 기다려요 (연속으로 켜면 두 번째부터 안 되는 문제 방지)
  if (recognizer && recognizing) {
    const old = recognizer;
    await new Promise(res => {
      const t = setTimeout(res, 700);
      old.addEventListener('end', () => { clearTimeout(t); res(); }, { once: true });
      try { old.abort(); } catch (e) { clearTimeout(t); res(); }
    });
    recognizing = false;
  }
  if (seq !== listenSeq) return true;

  const goal = targets.map(normalize).filter(Boolean);
  const matches = cands => cands.some(a => {
    const n = normalize(a);
    return n && goal.some(t => n === t || n.includes(t) || (n.length > 1 && t.includes(n) && n.length >= t.length * 0.7));
  });

  let text = '', alts = [], finished = false, silenceTimer = null, maxTimer = null;
  const finish = r => {
    if (finished) return;
    finished = true; clearTimeout(silenceTimer); clearTimeout(maxTimer);
    onResult(r);
  };

  try {
    const r = new Recognition();
    recognizer = r;
    r.lang = 'ja-JP';
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 5;
    r.onstart = () => {
      dlog('인식 시작 (' + maxMs / 1000 + '초)');
      // 마이크가 실제로 켜진 순간부터 시간을 재요
      clearTimeout(maxTimer);
      maxTimer = setTimeout(() => { try { r.stop(); } catch (e) {} }, maxMs);
      onResult({ started: true, ms: maxMs });
    };
    r.onresult = e => {
      if (r !== recognizer || finished) return;
      const parts = Array.from(e.results).map(x => x[0].transcript);
      // 아이폰은 결과를 누적해서 주기도 하고 나눠서 주기도 해서 두 경우 모두 처리
      text = parts.reduce((acc, p) => (p.startsWith(acc) ? p : acc.endsWith(p) ? acc : acc + p), '');
      alts = Array.from(e.results[e.results.length - 1]).map(a => a.transcript);
      dlog('들림: ' + text);
      if (matches([text, ...alts])) {
        finish({ text, ok: true });
        try { r.stop(); } catch (err) {}
        return;
      }
      onResult({ interim: text });
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => { try { r.stop(); } catch (err) {} }, 1500);
    };
    r.onerror = e => {
      dlog('인식 오류: ' + e.error);
      if (e.error === 'aborted' || (e.error === 'no-speech' && text)) return;
      finish({ error: e.error, message: REC_ERRORS[e.error] || e.error });
    };
    r.onend = () => {
      dlog('인식 끝');
      if (r === recognizer) recognizing = false;
      finish(text ? { text, ok: matches([text, ...alts]) } : { error: 'no-speech', message: REC_ERRORS['no-speech'] });
    };
    r.start();
    recognizing = true;
    // 시작 신호가 안 오는 경우를 대비한 안전장치
    maxTimer = setTimeout(() => { try { r.stop(); } catch (e) {} }, maxMs + 2000);
  } catch (e) {
    dlog('인식 시작 실패: ' + e);
    recognizing = false;
    finish({ error: 'start', message: '음성 인식을 시작하지 못했어요' });
  }
  return true;
}

function pickRecMime() {
  if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
  return ['audio/mp4', 'audio/aac', 'audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t)) || '';
}

// onState: 'recording' | 'stopped' | 'error'
async function toggleRecord(onState) {
  if (mediaRec && mediaRec.state === 'recording') { mediaRec.stop(); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    toast('이 기기에서는 녹음을 지원하지 않아요'); dlog('녹음: 지원 안 함'); onState('error'); return;
  }
  if (synth && (synth.speaking || synth.pending)) synth.cancel();
  if (recognizing) stopMic();
  try {
    recStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    recChunks = [];
    const mime = pickRecMime();
    mediaRec = mime ? new MediaRecorder(recStream, { mimeType: mime }) : new MediaRecorder(recStream);
    mediaRec.ondataavailable = e => { if (e.data && e.data.size) recChunks.push(e.data); };
    mediaRec.onstop = () => {
      recStream.getTracks().forEach(t => t.stop());
      recStream = null;
      const blob = new Blob(recChunks, { type: mediaRec.mimeType || mime || 'audio/mp4' });
      dlog('녹음 끝: ' + Math.round(blob.size / 1024) + 'KB, ' + blob.type);
      if (lastRecUrl) URL.revokeObjectURL(lastRecUrl);
      lastRecUrl = blob.size ? URL.createObjectURL(blob) : null;
      if (!blob.size) toast('녹음된 소리가 없어요');
      onState('stopped');
    };
    mediaRec.start(250);
    dlog('녹음 시작 (' + (mediaRec.mimeType || mime || '기본 형식') + ')');
    onState('recording');
  } catch (e) {
    dlog('녹음 오류: ' + e.name + ' ' + e.message);
    toast(e.name === 'NotAllowedError' ? '마이크 권한이 필요해요' : '녹음을 시작하지 못했어요 (' + e.name + ')');
    onState('error');
  }
}
function playRecording() {
  if (!lastRecUrl) { toast('먼저 녹음해 주세요'); return; }
  if (synth && (synth.speaking || synth.pending)) synth.cancel();
  playback.src = lastRecUrl;
  playback.currentTime = 0;
  playback.play().then(() => dlog('내 목소리 재생')).catch(e => { dlog('재생 오류: ' + e.name); toast('재생하지 못했어요 (' + e.name + ')'); });
}

// ================= 화면 =================
const app = document.getElementById('app');
const titleEl = document.getElementById('title');
const backBtn = document.getElementById('backBtn');
const tabbar = document.getElementById('tabbar');
backBtn.onclick = () => history.length > 1 ? history.back() : go('#/');

function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function h(html) { app.innerHTML = html; window.scrollTo(0, 0); }
function setTop(title, back, tab) {
  titleEl.textContent = title; backBtn.hidden = !back;
  tabbar.hidden = !tab;
  document.body.classList.toggle('has-tabs', !!tab);
  tabbar.querySelectorAll('a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
}
let toastTimer;
function toast(msg) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

// ---------- 계획 / 일차 계산 ----------
let curCache = { key: '', days: [] };
function curriculum() {
  if (!state.plan) return [];
  const key = state.plan.goal + '/' + state.plan.pace;
  if (curCache.key !== key) curCache = { key, days: buildCurriculum(state.plan.goal, state.plan.pace) };
  return curCache.days;
}
function dayDone(i) { return curriculum()[i].every(id => cs(id)); }
function dayStarted(i) { return curriculum()[i].some(id => cs(id)); }
function currentDayIndex() {
  const days = curriculum();
  const i = days.findIndex((d, k) => !dayDone(k));
  return i === -1 ? days.length : i;
}
function doneTodayIndex() {
  // 오늘 마친 일차 중 가장 마지막
  const log = state.dayLog || {};
  let found = -1;
  for (const k in log) if (log[k] === todayStr() && +k > found && curriculum()[+k] && dayDone(+k)) found = +k;
  return found;
}
function dueCards() { return Object.keys(state.cards).filter(id => isDue(id) && cardById[id]); }

function daySummary(ids) {
  const groups = [];
  for (const id of ids) {
    const d = deckOfCard[id];
    let g = groups.find(x => x.deck === d);
    if (!g) groups.push(g = { deck: d, cards: [] });
    g.cards.push(cardById[id]);
  }
  return groups;
}
function summaryText(ids) {
  return daySummary(ids).map(g => {
    if (g.deck.id === 'hira' || g.deck.id === 'kata') {
      const f = g.cards[0].front, l = g.cards[g.cards.length - 1].front;
      return g.deck.name + ' ' + (f === l ? f : f + '~' + l);
    }
    return g.deck.name + ' ' + g.cards.length;
  }).join(' · ');
}
function fmtDate(ds) { if (!ds) return ''; const [, m, d] = ds.split('-'); return (+m) + '/' + (+d); }

function route() {
  stopMic();
  if (synth) synth.cancel();
  const parts = (location.hash || '#/').slice(2).split('/');
  const [page, a, b] = parts;
  if (!state.plan && page !== 'setup' && page !== 'settings') return renderSetup(true);
  if (page === 'setup') return renderSetup(false);
  if (page === 'plan') return renderPlan();
  if (page === 'days') return renderDayGrid();
  if (page === 'day' && curriculum()[+a - 1]) return renderDay(+a - 1);
  if (page === 'decks') return renderDecks();
  if (page === 'deck' && deckById[a]) return renderDeck(deckById[a]);
  if (page === 'list' && deckById[a]) return renderList(deckById[a]);
  if (page === 'study') return startStudy(a, b, parts[3]);
  if (page === 'settings') return renderSettings();
  renderHome();
}
window.addEventListener('hashchange', route);

// ---------- 처음 계획 세우기 ----------
function renderSetup(first) {
  setTop(first ? '학습 계획 세우기' : '계획 바꾸기', !first, null);
  let goal = state.plan ? state.plan.goal : null;
  let pace = state.plan ? state.plan.pace : 'normal';
  const draw = () => {
    const goals = Object.entries(GOALS).map(([id, g]) => `
      <button class="choice ${goal === id ? 'on' : ''}" data-goal="${id}">
        <span class="ci">${g.icon}</span><span><b>${esc(g.name)}</b><small>${esc(g.desc)}</small></span>
      </button>`).join('');
    const paces = Object.entries(PACES).map(([id, p]) => {
      const days = goal ? buildCurriculum(goal, id).length : 0;
      return `<button class="choice small ${pace === id ? 'on' : ''}" data-pace="${id}">
        <span><b>${p.name}</b><small>새 카드 ${p.perDay}장 · ${p.desc}${days ? ' · 약 ' + days + '일 과정' : ''}</small></span></button>`;
    }).join('');
    h(`${first ? `<p class="lead">안녕하세요! 👋<br>어떤 목표로 일본어를 공부할지 골라 주세요.<br><span class="muted">목표에 맞게 매일 공부할 내용을 일차별로 짜 드려요.</span></p>` : ''}
      <div class="notice">💡 계획은 나중에 <b>설정</b>이나 <b>과정</b> 탭에서 언제든 바꿀 수 있어요.${!first ? ' 바꿔도 지금까지 공부한 기록은 그대로 남아요.' : ''}</div>
      <h3 class="sec">1. 목표</h3>${goals}
      <h3 class="sec">2. 하루 공부량</h3>${paces}
      ${goal === 'travel' ? `<p class="muted">여행 목표는 <b>한국어를 보고 일본어로 말하는 카드</b>로 시작해요. 카드 방향은 설정에서 바꿀 수 있어요.</p>` : ''}
      <button class="btn primary" id="startPlan" ${goal ? '' : 'disabled'}>${first ? '이 계획으로 시작하기' : '계획 저장'}</button>`);
    app.querySelectorAll('[data-goal]').forEach(b => b.onclick = () => { goal = b.dataset.goal; draw(); });
    app.querySelectorAll('[data-pace]').forEach(b => b.onclick = () => { pace = b.dataset.pace; draw(); });
    document.getElementById('startPlan').onclick = () => {
      const changed = !state.plan || state.plan.goal !== goal;
      const reshaped = changed || state.plan.pace !== pace;
      state.plan = { goal, pace, since: reshaped ? todayStr() : state.plan.since };
      if (changed) state.settings.direction = GOALS[goal].direction;
      if (reshaped) state.dayLog = {}; // 일차 구성이 바뀌면 완료 날짜 표시는 새로 시작
      save();
      toast(first ? '계획을 세웠어요. 1일차부터 시작해요!' : '계획을 바꿨어요');
      go('#/');
    };
  };
  draw();
}

// ---------- 오늘 (홈) ----------
function renderHome() {
  setTop('오늘의 공부', false, 'home');
  const days = curriculum();
  const goal = GOALS[state.plan.goal];
  const cur = currentDayIndex();
  const todayDone = doneTodayIndex();
  const due = dueCards();
  const curIds = days[cur] || [];
  const newLeft = curIds.filter(id => !cs(id)).length;
  const finishedAll = cur >= days.length;
  const doneDays = days.filter((d, i) => dayDone(i)).length;
  const pct = Math.round(doneDays / days.length * 100);
  const learned = Object.values(state.cards).filter(c => c.box >= 3).length;
  const streak = state.streak.last === todayStr() || isYesterday(state.streak.last) ? state.streak.count : 0;

  let main;
  if (finishedAll) {
    main = `<div class="panel hero"><div class="big">🏆</div><h2>모든 과정을 마쳤어요!</h2>
      <p class="muted">복습을 계속하면서 다른 목표에도 도전해 보세요.</p>
      ${due.length ? `<button class="btn primary" data-go="#/study/review">복습하기 (${due.length}장)</button>` : ''}</div>`;
  } else if (todayDone >= 0) {
    main = `<div class="panel hero"><div class="big">🎉</div><h2>오늘 공부 완료!</h2>
      <p class="muted">${todayDone + 1}일차를 마쳤어요. 내일 ${cur + 1}일차에서 만나요.</p>
      ${due.length ? `<button class="btn primary" data-go="#/study/review">남은 복습 하기 (${due.length}장)</button>` : ''}
      <button class="btn" data-go="#/day/${todayDone + 1}">오늘 공부한 내용 보기</button>
      <button class="btn" data-go="#/day/${cur + 1}">${cur + 1}일차 미리 보기 · 미리 하기</button></div>`;
  } else {
    const total = due.length + newLeft;
    main = `<div class="panel hero">
      <div class="dayno">${cur + 1}일차 <span class="muted">/ ${days.length}일</span></div>
      <div class="chips">${daySummary(curIds).map(g => `<span class="chip">${esc(g.deck.name)} ${g.cards.length}</span>`).join('')}</div>
      <p class="muted">새 카드 ${newLeft}장${due.length ? ` + 복습 ${due.length}장` : ''}${dayStarted(cur) ? ' · 이어서 하기' : ''}</p>
      <button class="btn primary" data-go="#/study/today">${dayStarted(cur) ? '이어서 공부하기' : '오늘 공부 시작'} (${total}장)</button>
      <button class="btn" data-go="#/day/${cur + 1}">오늘 배울 내용 먼저 보기</button></div>`;
  }

  // 어제·오늘·내일 미리보기
  const near = [];
  for (let i = Math.max(0, cur - 1); i <= Math.min(days.length - 1, cur + 1); i++) near.push(i);
  const timeline = near.map(i => dayRow(i, cur)).join('');

  h(`<button class="planbar" data-go="#/plan">
      <span>${goal.icon} ${esc(goal.name)} · ${PACES[state.plan.pace].name}</span>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <small>${doneDays}/${days.length}일 완료 (${pct}%)</small>
    </button>
    ${main}
    <h3 class="sec">과정 <a class="more" href="#/plan">전체 보기 ›</a></h3>
    <div class="panel tight">${timeline}</div>
    <div class="summary">
      <button class="stat tap" data-go="#/days"><b>${streak}🔥</b><span>연속 공부일 ›</span></button>
      <div class="stat"><b>${learned}</b><span>외운 카드</span></div>
      <div class="stat"><b>${due.length}</b><span>복습 대기</span></div>
    </div>`);
  bindGo();
}
function isYesterday(ds) {
  const y = new Date(startOfToday() - DAY);
  return ds === y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
}
function bindGo() { app.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go)); }

function dayRow(i, cur) {
  const ids = curriculum()[i];
  const done = dayDone(i), started = dayStarted(i);
  const status = done ? '✓' : i === cur ? '▶' : started ? '…' : '';
  const cls = done ? 'done' : i === cur ? 'cur' : '';
  const when = done && state.dayLog && state.dayLog[i] ? fmtDate(state.dayLog[i]) : i === cur ? '오늘' : '';
  return `<button class="dayrow ${cls}" data-go="#/day/${i + 1}">
    <span class="st">${status}</span>
    <span class="dt"><b>${i + 1}일차</b><small>${esc(summaryText(ids))}</small></span>
    <span class="when">${when}</span></button>`;
}

// ---------- 일차 한눈에 보기 (연속 공부일에서 들어와요) ----------
function renderDayGrid() {
  setTop('일차 한눈에 보기', true, null);
  const days = curriculum();
  const cur = currentDayIndex();
  const streak = state.streak.last === todayStr() || isYesterday(state.streak.last) ? state.streak.count : 0;
  const doneN = days.filter((d, i) => dayDone(i)).length;
  const cells = days.map((ids, i) => {
    const done = dayDone(i);
    const cls = done ? 'c-done' : i === cur ? 'c-cur' : dayStarted(i) ? 'c-started' : '';
    const sub = done ? (state.dayLog && state.dayLog[i] ? fmtDate(state.dayLog[i]) : '✓') : i === cur ? '오늘' : dayStarted(i) ? '진행 중' : '';
    return `<button class="cell ${cls}" data-go="#/day/${i + 1}" aria-label="${i + 1}일차"><b>${i + 1}</b><small>${sub}</small></button>`;
  }).join('');
  h(`<div class="panel row-between"><span><b style="font-size:22px">${streak}🔥</b> 일 연속 공부 중</span><span class="muted">${doneN}/${days.length}일 완료</span></div>
    <div class="legend"><span><i class="lg lg-done"></i>완료</span><span><i class="lg lg-cur"></i>오늘</span><span><i class="lg lg-started"></i>진행 중</span><span><i class="lg"></i>예정</span></div>
    <div class="grid5">${cells}</div>
    <p class="muted">칸을 누르면 그 일차의 카드를 보고 바로 공부할 수 있어요.</p>`);
  bindGo();
  const curCell = app.querySelector('.cell.c-cur');
  if (curCell && cur > 20) curCell.scrollIntoView({ block: 'center' });
}

// ---------- 전체 과정 ----------
const openWeeks = new Set();
function renderPlan() {
  setTop('전체 과정', false, 'plan');
  const days = curriculum();
  const cur = currentDayIndex();
  const curWeek = Math.floor(Math.min(cur, days.length - 1) / 7);
  if (!openWeeks.size) openWeeks.add(curWeek);
  const weeks = [];
  for (let w = 0; w * 7 < days.length; w++) {
    const from = w * 7, to = Math.min(days.length, from + 7);
    let doneN = 0; for (let i = from; i < to; i++) if (dayDone(i)) doneN++;
    const open = openWeeks.has(w);
    const rows = open ? Array.from({ length: to - from }, (_, k) => dayRow(from + k, cur)).join('') : '';
    weeks.push(`<div class="week ${open ? 'open' : ''}">
      <button class="weekhead" data-week="${w}"><b>${w + 1}주차</b><span class="muted">${from + 1}~${to}일차 · ${doneN}/${to - from} 완료</span><span class="chev ${open ? 'open' : ''}">›</span></button>
      ${rows}</div>`);
  }
  const goal = GOALS[state.plan.goal];
  h(`<p class="muted">${goal.icon} ${esc(goal.name)} · ${PACES[state.plan.pace].name} · 총 ${days.length}일. 일차를 누르면 내용을 보고 바로 공부할 수 있어요.</p>
    <div class="panel tight">${weeks.join('')}</div>
    <button class="btn" data-go="#/setup">계획 바꾸기</button>`);
  app.querySelectorAll('[data-week]').forEach(b => b.onclick = () => {
    const w = +b.dataset.week; openWeeks.has(w) ? openWeeks.delete(w) : openWeeks.add(w);
    const y = window.scrollY; renderPlan(); window.scrollTo(0, y);
  });
  bindGo();
}

// ---------- 일차 상세 ----------
function renderDay(i) {
  const ids = curriculum()[i];
  const cur = currentDayIndex();
  setTop((i + 1) + '일차', true, null);
  const done = dayDone(i), left = ids.filter(id => !cs(id)).length;
  const groups = daySummary(ids).map(g => `<div class="group-title">${esc(g.deck.name)} (${g.cards.length})</div>` +
    g.cards.map(cardItem).join('')).join('');
  let status = done ? `✓ 완료${state.dayLog && state.dayLog[i] ? ' (' + fmtDate(state.dayLog[i]) + ')' : ''}` :
    i === cur ? '오늘 할 일차' : i < cur ? '' : '앞으로 할 일차';
  h(`<div class="panel">
      <div class="row-between"><b>${ids.length}장</b><span class="muted">${status}</span></div>
      ${left ? `<button class="btn primary" data-go="#/study/day/${i + 1}">${i > cur ? '미리 공부하기' : dayStarted(i) ? '이어서 공부하기' : '공부하기'} (새 카드 ${left}장)</button>` : ''}
      ${done ? `<button class="btn" data-go="#/study/day/${i + 1}/again">이 일차 다시 복습하기</button>` : ''}
      <div class="row">
        ${i > 0 ? `<button class="btn" data-go="#/day/${i}">‹ ${i}일차</button>` : ''}
        ${i < curriculum().length - 1 ? `<button class="btn" data-go="#/day/${i + 2}">${i + 2}일차 ›</button>` : ''}
      </div>
    </div>
    <p class="muted">항목을 누르면 발음을 들을 수 있어요.</p>
    <div class="panel">${groups}</div>`);
  bindGo();
  bindSay();
}
// 목록 한 줄: 위에 원문(왼쪽), 아래에 읽기 → 뜻 → 설명·예문(오른쪽)
function cardItem(c) {
  const s = cs(c.id);
  const lv = !s ? '' : s.box >= 3 ? '외움' : '학습 중';
  return `<div class="list-item" data-say="${esc(c.speak)}">
    <div class="li-top"><div class="f">${esc(c.front)}</div>${lv ? `<div class="lv">${lv}</div>` : ''}</div>
    <div class="m">
      ${c.reading ? `<div class="rd jp">${esc(c.reading)}</div>` : ''}
      <div class="mn">${esc(c.meaning)}</div>
      ${c.note ? `<small>${esc(c.note)}</small>` : ''}
      ${c.ex ? `<small class="jp">${esc(c.ex)}</small><small>${esc(c.exKo)}</small>` : ''}
    </div></div>`;
}
function bindSay() { app.querySelectorAll('.list-item').forEach(el => el.onclick = () => speak(el.dataset.say)); }

// ---------- 카드 모음 ----------
function renderDecks() {
  setTop('카드 모음', false, 'decks');
  const decks = DECKS.map(d => {
    const learned = d.cards.filter(c => isLearned(c.id)).length;
    const pct = Math.round(learned / d.cards.length * 100);
    return `<button class="deck" data-go="#/deck/${d.id}">
      <div class="badge">${esc(d.icon)}</div>
      <div class="info"><div class="name">${esc(d.name)}</div><div class="desc">${esc(d.desc)}</div>
        <div class="bar"><i style="width:${pct}%"></i></div></div>
      <div class="due"><b>${learned}</b>/${d.cards.length}</div>
    </button>`;
  }).join('');
  h(`<p class="muted">종류별로 모든 카드를 보거나 자유롭게 연습할 수 있어요. 숫자는 외운 카드 수예요.</p>${decks}`);
  bindGo();
}
function renderDeck(deck) {
  setTop(deck.name, true, null);
  const due = deck.cards.filter(c => isDue(c.id)).length;
  const seen = deck.cards.filter(c => cs(c.id)).length;
  const learned = deck.cards.filter(c => isLearned(c.id)).length;
  h(`<div class="panel">
      <div class="row" style="text-align:center">
        <div><b style="font-size:22px">${seen}</b><div class="muted">공부함</div></div>
        <div><b style="font-size:22px">${learned}</b><div class="muted">외움</div></div>
        <div><b style="font-size:22px">${deck.cards.length}</b><div class="muted">전체</div></div>
      </div>
      ${due ? `<button class="btn primary" data-go="#/study/deck/${deck.id}">복습하기 (${due}장)</button>` : ''}
      ${seen ? `<button class="btn" data-go="#/study/deck/${deck.id}/seen">공부한 카드 랜덤 연습</button>` : ''}
      <button class="btn" data-go="#/study/deck/${deck.id}/free">전체 랜덤 연습 (기록 안 함)</button>
      <button class="btn" data-go="#/list/${deck.id}">전체 카드 보기 · 검수</button>
    </div>
    <p class="muted">카드 평가: <b>모름</b>은 오늘 다시, <b>애매</b>는 다음 날, <b>알아요</b>는 점점 더 긴 간격(1→3→7→14→30→60일)으로 다시 나와요.</p>`);
  bindGo();
}
function renderList(deck) {
  setTop(deck.name + ' 전체', true, null);
  let lastGroup = null;
  const items = deck.cards.map(c => {
    let g = '';
    if (c.group && c.group !== lastGroup) { g = `<div class="group-title">${esc(c.group)}</div>`; lastGroup = c.group; }
    return g + cardItem(c);
  }).join('');
  h(`<p class="muted">항목을 누르면 발음을 들을 수 있어요. 틀린 내용이 보이면 알려주세요.</p><div class="panel">${items}</div>`);
  bindSay();
}

// ---------- 공부 ----------
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const byId = ids => ids.map(id => cardById[id]).filter(Boolean);

function startStudy(kind, arg, extra) {
  const cur = currentDayIndex();
  if (kind === 'today') {
    const ids = curriculum()[cur] || [];
    const queue = shuffle(byId(dueCards())).concat(byId(ids.filter(id => !cs(id))));
    return renderStudy({ title: (cur + 1) + '일차', queue, record: true, dayIndex: cur });
  }
  if (kind === 'day') {
    const i = +arg - 1, ids = curriculum()[i];
    if (!ids) return go('#/');
    if (extra === 'again') return renderStudy({ title: (i + 1) + '일차 복습', queue: shuffle(byId(ids)), record: true });
    return renderStudy({ title: (i + 1) + '일차', queue: byId(ids.filter(id => !cs(id))), record: true, dayIndex: i });
  }
  if (kind === 'review') return renderStudy({ title: '복습', queue: shuffle(byId(dueCards())), record: true });
  if (kind === 'deck' && deckById[arg]) {
    const d = deckById[arg];
    if (extra === 'free') return renderStudy({ title: d.name + ' 연습', queue: shuffle(d.cards.slice()).slice(0, 20), record: false });
    if (extra === 'seen') return renderStudy({ title: d.name + ' 연습', queue: shuffle(d.cards.filter(c => cs(c.id))).slice(0, 20), record: true });
    return renderStudy({ title: d.name + ' 복습', queue: shuffle(d.cards.filter(c => isDue(c.id))), record: true });
  }
  go('#/');
}

function renderStudy(opt) {
  setTop(opt.title, true, null);
  const queue = opt.queue.slice();
  const total = queue.length;
  const studied = [];
  let done = 0, flipped = false, current = null;

  function next() {
    current = queue.shift();
    flipped = false;
    if (!current) return finish();
    draw();
    if (!isReverse(current) && state.settings.autoSpeak) speak(current.speak);
  }

  function finish() {
    let dayMsg = '', nextBtn = '';
    const i = opt.dayIndex;
    if (i != null && curriculum()[i] && dayDone(i)) {
      state.dayLog = state.dayLog || {};
      if (!state.dayLog[i]) state.dayLog[i] = todayStr();
      save();
      dayMsg = `<p><b>${i + 1}일차 완료!</b></p>`;
    }
    const nxt = currentDayIndex();
    const days = curriculum();
    if (nxt < days.length) {
      nextBtn = `<details class="panel fold"><summary><span><b>${nxt + 1}일차 미리 보기</b><span class="muted">${esc(summaryText(days[nxt]))}</span></span></summary>
        ${byId(days[nxt]).map(cardItem).join('')}
        <button class="btn" data-go="#/study/day/${nxt + 1}">${nxt + 1}일차 바로 공부하기</button></details>`;
    }
    const uniq = [...new Map(studied.map(c => [c.id, c])).values()];
    h(`<div class="done"><div class="big">🎉</div><h2>수고했어요!</h2>${dayMsg}
      <p class="muted">${total}장을 공부했어요.</p></div>
      ${uniq.length ? `<details class="panel fold"><summary><span><b>방금 공부한 카드 (${uniq.length})</b></span></summary>${uniq.map(cardItem).join('')}</details>` : ''}
      ${nextBtn}
      <button class="btn primary" data-go="#/">홈으로</button>
      <button class="btn" data-go="#/plan">전체 과정 보기</button>`);
    bindGo(); bindSay();
  }

  function draw() {
    const c = current;
    const reverse = isReverse(c);
    const longFront = c.front.length > 6;
    const frontHtml = reverse
      ? `<div class="front ko">${esc(c.meaning)}</div><div class="hint">일본어로 말해 보세요</div>`
      : `<div class="front ${longFront ? 'long' : ''}">${esc(c.front)}</div>`;
    const backHtml = !flipped ? `<div class="hint">카드를 눌러서 뒤집기</div>` : `
      ${reverse ? `<div class="front ${longFront ? 'long' : ''}">${esc(c.front)}</div>` : ''}
      ${c.reading ? `<div class="reading">${esc(c.reading)}</div>` : ''}
      ${!reverse ? `<div class="meaning">${esc(c.meaning)}</div>` : ''}
      ${c.note ? `<div class="note">${esc(c.note)}</div>` : ''}
      ${c.ex ? `<div class="ex"><div class="jp">${esc(c.ex)}</div><small>${esc(c.exKo)}</small></div>` : ''}`;
    const deckName = deckOfCard[c.id] ? deckOfCard[c.id].name : '';

    h(`<div class="progress"><span>${done + 1} / ${total}</span><span>${esc(deckName)}${opt.record ? '' : ' · 연습 모드'}</span></div>
      <div class="card" id="card">${frontHtml}${backHtml}</div>
      <div class="tools">
        <button class="tool" id="say">🔊 듣기</button>
        <button class="tool" id="slow">🐢 천천히</button>
        ${c.ex ? `<button class="tool" id="sayEx">🔊 예문</button>` : ''}
      </div>
      <div class="tools">
        ${Recognition ? `<button class="tool" id="mic">🎤 말해보기</button>` : ''}
        <button class="tool" id="rec">⏺ 녹음</button>
        <button class="tool" id="play" hidden>▶︎ 내 목소리</button>
      </div>
      <div class="mictime" id="mictime" hidden><i></i></div>
      <div class="heard" id="heard"></div>
      ${flipped ? `<div class="rate">
        <button class="r0" data-g="0">모름<small>오늘 다시</small></button>
        <button class="r1" data-g="1">애매<small>내일</small></button>
        <button class="r2" data-g="2">알아요<small>${nextLabel(c)}</small></button>
      </div>` : `<button class="btn primary" id="flip">정답 보기</button>`}`);

    const flip = () => {
      if (flipped) return;
      flipped = true; draw();
      if (reverse && state.settings.autoSpeak) speak(c.speak);
    };
    document.getElementById('card').onclick = flip;
    const fb = document.getElementById('flip'); if (fb) fb.onclick = flip;
    document.getElementById('say').onclick = () => speak(c.speak);
    document.getElementById('slow').onclick = () => speak(c.speak, 0.5);
    const se = document.getElementById('sayEx'); if (se) se.onclick = () => speak(c.exSpeak || c.ex);

    const heard = document.getElementById('heard');
    const mic = document.getElementById('mic');
    if (mic) mic.onclick = () => {
      if (mic.classList.contains('on')) { stopListening(); return; } // 듣는 중에 다시 누르면 듣기 끝
      mic.classList.add('on'); mic.textContent = '⏹ 그만 듣기';
      const secs = listenDuration(c);
      heard.className = 'heard'; heard.textContent = '마이크 켜는 중…';
      const bar = document.getElementById('mictime');
      const targets = [c.front, c.reading, c.speak].filter(t => t && /[぀-ヿ一-龯]/.test(t));
      listen(targets, r => {
        if (r.started) {
          heard.textContent = '듣고 있어요… 말해 보세요 (' + secs + '초)';
          bar.hidden = false; const i = bar.firstElementChild;
          i.style.transition = 'none'; i.style.width = '100%';
          requestAnimationFrame(() => requestAnimationFrame(() => { i.style.transition = 'width ' + r.ms + 'ms linear'; i.style.width = '0%'; }));
          return;
        }
        if (r.interim) { heard.textContent = '… ' + r.interim; return; }
        bar.hidden = true;
        mic.classList.remove('on'); mic.textContent = '🎤 말해보기';
        if (r.error) { heard.className = 'heard ng'; heard.textContent = r.message; return; }
        heard.className = 'heard ' + (r.ok ? 'ok' : 'ng');
        heard.textContent = (r.ok ? '✓ 좋아요! ' : '들린 말: ') + r.text;
      }, secs);
    };
    const rec = document.getElementById('rec'), play = document.getElementById('play');
    rec.onclick = () => toggleRecord(st => {
      const r = document.getElementById('rec'), p = document.getElementById('play');
      if (!r) return;
      r.classList.toggle('on', st === 'recording');
      r.textContent = st === 'recording' ? '⏹ 멈추기' : '⏺ 녹음';
      if (p) p.hidden = !lastRecUrl;
    });
    play.onclick = playRecording;
    if (mediaRec && mediaRec.state === 'recording') { rec.classList.add('on'); rec.textContent = '⏹ 멈추기'; }
    play.hidden = !lastRecUrl;

    app.querySelectorAll('.rate button').forEach(b => b.onclick = () => {
      const g = +b.dataset.g;
      if (opt.record) grade(c, g);
      studied.push(c);
      if (g === 0) queue.splice(Math.min(queue.length, 3), 0, c); // 모르는 카드는 조금 뒤에 다시
      else done++;
      stopMic();
      if (lastRecUrl) { URL.revokeObjectURL(lastRecUrl); lastRecUrl = null; }
      next();
    });
  }

  if (!total) {
    h(`<div class="done"><div class="big">✅</div><h2>지금 공부할 카드가 없어요</h2>
      <button class="btn" data-go="#/">홈으로</button></div>`);
    bindGo();
    return;
  }
  next();
}

// 가나 카드는 글자를 익히는 게 목적이라 항상 일본어가 앞면
function isReverse(c) {
  const d = deckOfCard[c.id];
  return state.settings.direction === 'ko' && !(d && (d.id === 'hira' || d.id === 'kata'));
}

function nextLabel(c) {
  const s = cs(c.id);
  const box = s ? Math.min(INTERVALS.length - 1, s.box + 1) : 2;
  return INTERVALS[box] + '일 뒤';
}

// ---------- 설정 ----------
function renderSettings() {
  setTop('설정', false, 'settings');
  const st = state.settings;
  const plan = state.plan;
  h(`<div class="panel">
      <b>학습 계획</b>
      <p class="muted">${plan ? GOALS[plan.goal].icon + ' ' + esc(GOALS[plan.goal].name) + ' · ' + PACES[plan.pace].name + ' (새 카드 ' + PACES[plan.pace].perDay + '장/일)' : '아직 계획이 없어요'}</p>
      <button class="btn" data-go="#/setup">계획 바꾸기</button>
    </div>
    <div class="panel">
      <label class="field"><span>화면 테마</span>
        <select id="theme">
          <option value="system" ${st.theme === 'system' ? 'selected' : ''}>시스템 설정 따르기</option>
          <option value="light" ${st.theme === 'light' ? 'selected' : ''}>라이트</option>
          <option value="dark" ${st.theme === 'dark' ? 'selected' : ''}>다크</option>
        </select></label>
      <label class="field"><span>카드 앞면</span>
        <select id="dir">
          <option value="jp" ${st.direction === 'jp' ? 'selected' : ''}>일본어 → 뜻 맞히기 (듣기·읽기)</option>
          <option value="ko" ${st.direction === 'ko' ? 'selected' : ''}>한국어 → 일본어로 말하기</option>
        </select></label>
      <label class="field"><span>말하기 속도: <b id="rv">${st.rate}</b></span>
        <input type="range" id="rate" min="0.5" max="1.2" step="0.05" value="${st.rate}"></label>
      <label class="field"><span>카드가 나오면 자동으로 읽어주기</span>
        <select id="auto"><option value="1" ${st.autoSpeak ? 'selected' : ''}>켜기</option><option value="0" ${!st.autoSpeak ? 'selected' : ''}>끄기</option></select></label>
    </div>
    <div class="panel">
      <b>소리·마이크 점검</b>
      <p class="muted">문제가 있으면 아래 버튼을 차례로 눌러 보고, 이 화면을 캡처해서 보내 주세요.</p>
      <div class="row"><button class="btn" id="tSpeak">🔊 듣기</button><button class="btn" id="tMic">🎤 인식</button></div>
      <div class="row"><button class="btn" id="tRec">⏺ 녹음</button><button class="btn" id="tPlay">▶︎ 재생</button></div>
      <pre id="diagInfo" class="diag"></pre>
      <pre id="diagLog" class="diag"></pre>
    </div>
    <div class="panel">
      <b>기록 백업</b>
      <p class="muted">공부 기록은 이 아이폰 안에만 저장돼요. 가끔 백업 파일을 저장해 두세요.</p>
      <button class="btn" id="exp">백업 파일 만들기</button>
      <button class="btn" id="imp">백업 파일 불러오기</button>
      <input type="file" id="file" accept="application/json,.json" hidden>
      <button class="btn" id="reset" style="color:var(--bad)">기록 모두 지우기</button>
    </div>
    <div class="panel">
      <b>개발자에게 문의하기</b>
      <p class="muted">불편한 점, 틀린 내용, 원하는 기능을 메일로 보내 주세요. 아래 주소를 누르면 메일 앱이 열려요.</p>
      ${CONTACT_EMAIL ? `<a class="contact-mail" href="${contactMailto()}">✉️ ${esc(CONTACT_EMAIL)}</a>` : `<div class="contact-mail" style="opacity:.6">✉️ 문의 메일 주소 준비 중</div>`}
    </div>
    <p class="muted">버전 ${APP_VERSION}</p>`);

  bindGo();
  const upd = () => save();
  document.getElementById('theme').onchange = e => { st.theme = e.target.value; upd(); applyTheme(); };
  document.getElementById('dir').onchange = e => { st.direction = e.target.value; upd(); };
  document.getElementById('auto').onchange = e => { st.autoSpeak = e.target.value === '1'; upd(); };
  document.getElementById('rate').oninput = e => { st.rate = +e.target.value; document.getElementById('rv').textContent = st.rate; upd(); };
  document.getElementById('tSpeak').onclick = () => speak('こんにちは。日本語の勉強、がんばりましょう。');
  document.getElementById('tMic').onclick = () => {
    if (!Recognition) { dlog('인식: 이 환경에서는 지원 안 함'); return; }
    dlog('「こんにちは」라고 말해 보세요');
    listen(['こんにちは'], r => { if (!r.interim && !r.started) dlog(r.error ? '인식 실패: ' + r.message : '인식됨: ' + r.text + (r.ok ? ' ✓' : '')); }, 4);
  };
  const tRec = document.getElementById('tRec');
  tRec.onclick = () => toggleRecord(s => { tRec.textContent = s === 'recording' ? '⏹ 멈추기' : '⏺ 녹음'; });
  document.getElementById('tPlay').onclick = playRecording;
  renderDiagInfo();
  document.getElementById('exp').onclick = exportData;
  const file = document.getElementById('file');
  document.getElementById('imp').onclick = () => file.click();
  file.onchange = () => importData(file.files[0]);
  document.getElementById('reset').onclick = () => {
    if (confirm('정말 모든 공부 기록과 계획을 지울까요? 되돌릴 수 없어요.')) { state = defaultState(); save(); toast('기록을 지웠어요'); go('#/'); }
  };
}

// 문의 메일: 제목과 앱 정보(버전, iOS 버전)를 미리 채워 둬요
const CONTACT_EMAIL = ''; // 문의용 메일 주소 (정해지면 여기에 넣어요)
function contactMailto() {
  const ios = (navigator.userAgent.match(/OS (\d+)_(\d+)/) || []).slice(1).join('.');
  const body = '\n\n\n---\n앱 버전: ' + APP_VERSION + '\niOS: ' + (ios || '알 수 없음');
  return 'mailto:' + CONTACT_EMAIL + '?subject=' + encodeURIComponent('[니혼고] 문의') + '&body=' + encodeURIComponent(body);
}

function renderDiagInfo() {
  const el = document.getElementById('diagInfo');
  if (!el) return;
  const ios = (navigator.userAgent.match(/OS (\d+)_(\d+)/) || []).slice(1).join('.');
  const voices = synth ? synth.getVoices().filter(v => /^ja/i.test(v.lang)) : [];
  el.textContent = [
    'iOS ' + (ios || '?') + ' · ' + (navigator.standalone || matchMedia('(display-mode: standalone)').matches ? '홈 화면 앱' : '사파리'),
    '듣기(음성 읽기): ' + (synth ? '지원' : '지원 안 함'),
    '일본어 음성: ' + (voices.length ? voices.map(v => v.name + (v.localService ? '' : '(온라인)')).join(', ') : '못 찾음') + (jaVoice ? ' → ' + jaVoice.name : ''),
    '음성 인식: ' + (Recognition ? '지원' : '지원 안 함'),
    '녹음: ' + (window.MediaRecorder && navigator.mediaDevices ? '지원 (' + (pickRecMime() || '기본 형식') + ')' : '지원 안 함'),
  ].join('\n');
  dlog('점검 화면 열림');
}

async function exportData() {
  const json = JSON.stringify({ app: 'nihongo-app', version: 1, exported: new Date().toISOString(), state }, null, 1);
  const name = 'nihongo-backup-' + todayStr() + '.json';
  const f = new File([json], name, { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      await navigator.share({ files: [f], title: name });
      return;
    }
  } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(f); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
}
function importData(f) {
  if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      const data = JSON.parse(r.result);
      if (data.app !== 'nihongo-app' || !data.state) throw new Error('bad');
      if (!confirm('백업 파일로 지금 기록을 바꿀까요?')) return;
      const d = defaultState();
      state = { ...d, ...data.state, settings: { ...d.settings, ...data.state.settings } };
      save(); toast('불러왔어요'); go('#/');
    } catch (e) { toast('백업 파일이 아니거나 손상됐어요'); }
  };
  r.readAsText(f);
}

// ================= 시작 =================
route();
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
