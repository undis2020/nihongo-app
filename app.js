'use strict';
const APP_VERSION = '0.3';

// ================= 저장 =================
const STORE_KEY = 'nihongo-app-v1';
const DAY = 24 * 60 * 60 * 1000;
// 상자 번호별 다음 복습까지 걸리는 일수 (간격 반복)
const INTERVALS = [0, 1, 3, 7, 14, 30, 60];

const defaultState = () => ({
  cards: {},          // 카드 id → { box, due, right, wrong }
  settings: { rate: 0.85, newPerDay: 10, direction: 'jp', autoSpeak: true },
  today: { date: '', newCount: {} },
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
function ensureToday() {
  if (state.today.date !== todayStr()) state.today = { date: todayStr(), newCount: {} };
}
function markStudied() {
  const t = todayStr();
  if (state.streak.last === t) return;
  const y = new Date(startOfToday() - DAY);
  const ys = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
  state.streak.count = state.streak.last === ys ? state.streak.count + 1 : 1;
  state.streak.last = t;
}

// ================= 카드 상태 =================
const deckById = Object.fromEntries(DECKS.map(d => [d.id, d]));
function cs(id) { return state.cards[id]; }
function isDue(id) { const c = cs(id); return c && c.due <= Date.now(); }
function isLearned(id) { const c = cs(id); return c && c.box >= 3; }

function deckStats(deck) {
  let due = 0, fresh = 0, learned = 0;
  for (const c of deck.cards) {
    const s = cs(c.id);
    if (!s) fresh++;
    else { if (s.due <= Date.now()) due++; if (s.box >= 3) learned++; }
  }
  ensureToday();
  const newLeft = Math.max(0, state.settings.newPerDay - (state.today.newCount[deck.id] || 0));
  return { due, fresh, learned, total: deck.cards.length, newToday: Math.min(newLeft, fresh) };
}

// 평가: 0=모름, 1=애매, 2=알아요
function grade(card, deckId, g) {
  const prev = cs(card.id);
  const s = prev ? { ...prev } : { box: 0, due: 0, right: 0, wrong: 0 };
  if (!prev) {
    ensureToday();
    state.today.newCount[deckId] = (state.today.newCount[deckId] || 0) + 1;
  }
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

async function listen(targets, onResult) {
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
    r.onstart = () => dlog('인식 시작');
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
    maxTimer = setTimeout(() => { try { r.stop(); } catch (e) {} }, 10000);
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
document.getElementById('settingsBtn').onclick = () => go('#/settings');
backBtn.onclick = () => history.length > 1 ? history.back() : go('#/');

function go(hash) { location.hash = hash; }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function h(html) { app.innerHTML = html; window.scrollTo(0, 0); }
function setTop(title, back) { titleEl.textContent = title; backBtn.hidden = !back; }
let toastTimer;
function toast(msg) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

function route() {
  stopMic();
  if (synth) synth.cancel();
  const [, page, arg, mode] = (location.hash || '#/').split('/');
  if (page === 'deck' && deckById[arg]) return renderDeck(deckById[arg]);
  if (page === 'study' && deckById[arg]) return renderStudy(deckById[arg], mode || 'srs');
  if (page === 'list' && deckById[arg]) return renderList(deckById[arg]);
  if (page === 'settings') return renderSettings();
  renderHome();
}
window.addEventListener('hashchange', route);

// ---------- 홈 ----------
function renderHome() {
  setTop('니혼고', false);
  let totalDue = 0, totalLearned = 0;
  const decks = DECKS.map(d => {
    const s = deckStats(d);
    totalDue += s.due + s.newToday; totalLearned += s.learned;
    const pct = Math.round(s.learned / s.total * 100);
    return `<button class="deck" data-id="${d.id}">
      <div class="badge">${esc(d.icon)}</div>
      <div class="info"><div class="name">${esc(d.name)}</div><div class="desc">${esc(d.desc)}</div>
        <div class="bar"><i style="width:${pct}%"></i></div></div>
      <div class="due"><b>${s.due + s.newToday}</b><br>오늘</div>
    </button>`;
  }).join('');
  const streak = state.streak.last === todayStr() || isYesterday(state.streak.last) ? state.streak.count : 0;
  h(`<div class="summary">
      <div class="stat"><b>${totalDue}</b><span>오늘 할 카드</span></div>
      <div class="stat"><b>${totalLearned}</b><span>외운 카드</span></div>
      <div class="stat"><b>${streak}🔥</b><span>연속 공부일</span></div>
    </div>${decks}`);
  app.querySelectorAll('.deck').forEach(b => b.onclick = () => go('#/deck/' + b.dataset.id));
}
function isYesterday(ds) {
  const y = new Date(startOfToday() - DAY);
  return ds === y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
}

// ---------- 덱 ----------
function renderDeck(deck) {
  setTop(deck.name, true);
  const s = deckStats(deck);
  const todayCount = s.due + s.newToday;
  h(`<div class="panel">
      <div class="row" style="text-align:center">
        <div><b style="font-size:22px">${s.due}</b><div class="muted">복습</div></div>
        <div><b style="font-size:22px">${s.newToday}</b><div class="muted">새 카드</div></div>
        <div><b style="font-size:22px">${s.learned}/${s.total}</b><div class="muted">외움</div></div>
      </div>
      <button class="btn primary" id="srs" ${todayCount ? '' : 'disabled'}>${todayCount ? `오늘 공부 시작 (${todayCount}장)` : '오늘 분량 끝! 🎉'}</button>
      <button class="btn" id="more" ${s.fresh - s.newToday > 0 ? '' : 'disabled'}>새 카드 10장 더</button>
      <button class="btn" id="free">전체 랜덤 연습 (기록 안 함)</button>
      <button class="btn" id="list">전체 카드 보기 · 검수</button>
    </div>
    <p class="muted">카드 평가: <b>모름</b>은 오늘 다시, <b>애매</b>는 다음 날, <b>알아요</b>는 점점 더 긴 간격(1→3→7→14→30→60일)으로 다시 나와요.</p>`);
  document.getElementById('srs').onclick = () => go('#/study/' + deck.id + '/srs');
  document.getElementById('more').onclick = () => {
    ensureToday();
    state.today.newCount[deck.id] = Math.max(0, (state.today.newCount[deck.id] || 0) - 10);
    save(); go('#/study/' + deck.id + '/srs');
  };
  document.getElementById('free').onclick = () => go('#/study/' + deck.id + '/free');
  document.getElementById('list').onclick = () => go('#/list/' + deck.id);
}

// ---------- 목록 (검수용) ----------
function renderList(deck) {
  setTop(deck.name + ' 전체', true);
  let lastGroup = null;
  const items = deck.cards.map(c => {
    let g = '';
    if (c.group && c.group !== lastGroup) { g = `<div class="group-title">${esc(c.group)}</div>`; lastGroup = c.group; }
    const s = cs(c.id);
    const lv = !s ? '새 카드' : s.box >= 3 ? '외움' : '학습 중';
    return g + `<div class="list-item" data-say="${esc(c.speak)}">
      <div class="f">${esc(c.front)}</div>
      <div class="m">${c.reading ? `<span class="jp">${esc(c.reading)}</span> · ` : ''}${esc(c.meaning)}
        ${c.note ? `<small>${esc(c.note)}</small>` : ''}
        ${c.ex ? `<small class="jp">${esc(c.ex)}</small><small>${esc(c.exKo)}</small>` : ''}</div>
      <div class="lv">${lv}</div></div>`;
  }).join('');
  h(`<p class="muted">항목을 누르면 발음을 들을 수 있어요. 틀린 내용이 보이면 알려주세요.</p><div class="panel">${items}</div>`);
  app.querySelectorAll('.list-item').forEach(el => el.onclick = () => speak(el.dataset.say));
}

// ---------- 공부 ----------
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

function buildQueue(deck, mode) {
  if (mode === 'free') return shuffle(deck.cards.slice()).slice(0, 20);
  const s = deckStats(deck);
  const due = shuffle(deck.cards.filter(c => isDue(c.id)));
  const fresh = deck.cards.filter(c => !cs(c.id)).slice(0, s.newToday);
  return due.concat(fresh);
}

function renderStudy(deck, mode) {
  setTop(deck.name + (mode === 'free' ? ' 연습' : ''), true);
  const queue = buildQueue(deck, mode);
  const total = queue.length;
  let done = 0, flipped = false, current = null;

  function next() {
    current = queue.shift();
    flipped = false;
    if (!current) return finish();
    draw();
    if (state.settings.direction === 'jp' && state.settings.autoSpeak) speak(current.speak);
  }

  function finish() {
    h(`<div class="done"><div class="big">🎉</div><h2>수고했어요!</h2>
      <p class="muted">${total}장을 공부했어요.</p>
      <button class="btn primary" id="home">홈으로</button></div>`);
    document.getElementById('home').onclick = () => go('#/');
  }

  function draw() {
    const c = current;
    const reverse = state.settings.direction === 'ko';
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

    h(`<div class="progress"><span>${done + 1} / ${total}</span><span>${mode === 'free' ? '연습 모드' : ''}</span></div>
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
      if (recognizing) { stopListening(); return; } // 다시 누르면 듣기 끝
      mic.classList.add('on'); mic.textContent = '⏹ 그만 듣기';
      heard.className = 'heard'; heard.textContent = '듣고 있어요… 말해 보세요';
      const targets = [c.front, c.reading, c.speak].filter(t => t && /[぀-ヿ一-龯]/.test(t));
      listen(targets, r => {
        if (r.interim) { heard.textContent = '… ' + r.interim; return; }
        mic.classList.remove('on'); mic.textContent = '🎤 말해보기';
        if (r.error) { heard.className = 'heard ng'; heard.textContent = r.message; return; }
        heard.className = 'heard ' + (r.ok ? 'ok' : 'ng');
        heard.textContent = (r.ok ? '✓ 좋아요! ' : '들린 말: ') + r.text;
      });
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
      if (mode !== 'free') grade(c, deck.id, g);
      if (g === 0) queue.splice(Math.min(queue.length, 3), 0, c); // 모르는 카드는 조금 뒤에 다시
      else done++;
      stopMic();
      if (lastRecUrl) { URL.revokeObjectURL(lastRecUrl); lastRecUrl = null; }
      next();
    });
  }

  if (!total) {
    h(`<div class="done"><div class="big">✅</div><h2>오늘 할 카드가 없어요</h2>
      <button class="btn" id="back">돌아가기</button></div>`);
    document.getElementById('back').onclick = () => history.back();
    return;
  }
  next();
}

function nextLabel(c) {
  const s = cs(c.id);
  const box = s ? Math.min(INTERVALS.length - 1, s.box + 1) : 2;
  return INTERVALS[box] + '일 뒤';
}

// ---------- 설정 ----------
function renderSettings() {
  setTop('설정', true);
  const st = state.settings;
  h(`<div class="panel">
      <label class="field"><span>카드 앞면</span>
        <select id="dir">
          <option value="jp" ${st.direction === 'jp' ? 'selected' : ''}>일본어 → 뜻 맞히기 (듣기·읽기)</option>
          <option value="ko" ${st.direction === 'ko' ? 'selected' : ''}>한국어 → 일본어로 말하기</option>
        </select></label>
      <label class="field"><span>하루 새 카드 수 (덱마다)</span>
        <select id="npd">${[5, 10, 15, 20, 30].map(n => `<option ${st.newPerDay === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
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
    <p class="muted">버전 ${APP_VERSION}</p>`);

  const upd = () => save();
  document.getElementById('dir').onchange = e => { st.direction = e.target.value; upd(); };
  document.getElementById('npd').onchange = e => { st.newPerDay = +e.target.value; upd(); };
  document.getElementById('auto').onchange = e => { st.autoSpeak = e.target.value === '1'; upd(); };
  document.getElementById('rate').oninput = e => { st.rate = +e.target.value; document.getElementById('rv').textContent = st.rate; upd(); };
  document.getElementById('tSpeak').onclick = () => speak('こんにちは。日本語の勉強、がんばりましょう。');
  document.getElementById('tMic').onclick = () => {
    if (!Recognition) { dlog('인식: 이 환경에서는 지원 안 함'); return; }
    dlog('「こんにちは」라고 말해 보세요');
    listen(['こんにちは'], r => { if (!r.interim) dlog(r.error ? '인식 실패: ' + r.message : '인식됨: ' + r.text + (r.ok ? ' ✓' : '')); });
  };
  const tRec = document.getElementById('tRec');
  tRec.onclick = () => toggleRecord(st => { tRec.textContent = st === 'recording' ? '⏹ 멈추기' : '⏺ 녹음'; });
  document.getElementById('tPlay').onclick = playRecording;
  renderDiagInfo();
  document.getElementById('exp').onclick = exportData;
  const file = document.getElementById('file');
  document.getElementById('imp').onclick = () => file.click();
  file.onchange = () => importData(file.files[0]);
  document.getElementById('reset').onclick = () => {
    if (confirm('정말 모든 공부 기록을 지울까요? 되돌릴 수 없어요.')) { state = defaultState(); save(); toast('기록을 지웠어요'); go('#/'); }
  };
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
