'use strict';

const API_BASE = 'https://munteancd--storyteller-web.modal.run';
const LS_SAVES = 'storyteller-saves';
const LS_CODE = 'storyteller-code';
const SUMMARIZE_EVERY = 10;      // ture GM între rezumate
const HISTORY_KEEP = 20;         // mesaje trimise la server (~10 ture)

const SCENARIO_LABELS = {
  fantasy: '🐉 Fantasy', scifi: '🚀 SF', horror: '👻 Horror',
  detective: '🕵️ Detectiv', western: '🤠 Western',
};

const $ = id => document.getElementById(id);
let state = null; // povestea activă

// ---------- salvări ----------
const loadSaves = () => JSON.parse(localStorage.getItem(LS_SAVES) || '[]');
const persistSaves = saves => localStorage.setItem(LS_SAVES, JSON.stringify(saves));

function persistState() {
  const saves = loadSaves();
  const i = saves.findIndex(s => s.id === state.id);
  if (i >= 0) saves[i] = state; else saves.unshift(state);
  persistSaves(saves);
}

// ---------- ecrane ----------
function show(screen) {
  for (const s of ['screen-gate', 'screen-setup', 'screen-game'])
    $(s).classList.toggle('hidden', s !== screen);
}

function renderSaves() {
  const saves = loadSaves();
  $('saves-block').classList.toggle('hidden', saves.length === 0);
  const ul = $('saves-list');
  ul.innerHTML = '';
  for (const s of saves) {
    const li = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${SCENARIO_LABELS[s.scenario]} — ${s.hero} (${s.turnCount} ture)`;
    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = '✕';
    del.onclick = ev => {
      ev.stopPropagation();
      if (confirm('Ștergi povestea?')) { persistSaves(saves.filter(x => x.id !== s.id)); renderSaves(); }
    };
    li.append(label, del);
    li.onclick = () => resumeStory(s);
    ul.appendChild(li);
  }
}

// ---------- API ----------
async function api(path, payload) {
  const res = await fetch(API_BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: localStorage.getItem(LS_CODE), ...payload }),
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))).detail || `Eroare ${res.status}`;
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// ---------- log-ul poveștii ----------
function addMsg(cls, text) {
  const div = document.createElement('div');
  div.className = `msg ${cls}`;
  div.textContent = text;
  $('story-log').appendChild(div);
  div.scrollIntoView({ block: 'end' });
  return div;
}

function addSceneImage(dataB64) {
  const img = document.createElement('img');
  img.className = 'scene-img';
  img.src = 'data:image/png;base64,' + dataB64;
  return img;
}

function renderLog() {
  $('story-log').innerHTML = '';
  for (const entry of state.log) {
    if (entry.type === 'img') $('story-log').appendChild(addSceneImage(entry.data));
    else addMsg(entry.cls, entry.text);
  }
  $('story-log').lastElementChild?.scrollIntoView({ block: 'end' });
}

// ---------- imaginile de scenă ----------
async function fetchScene(scenePrompt) {
  const ph = document.createElement('div');
  ph.className = 'scene-loading';
  $('story-log').appendChild(ph);
  ph.scrollIntoView({ block: 'end' });
  try {
    const { image } = await api('/image', { scenario: state.scenario, prompt: scenePrompt });
    ph.replaceWith(addSceneImage(image));
    state.log.push({ type: 'img', data: image });
    persistState();
  } catch (e) {
    ph.remove(); // fără imagine nu stricăm povestea; 429 = limita de imagini
    if (e.status !== 429) console.warn('scene image failed:', e.message);
  }
}

// ---------- tura de joc ----------
async function playTurn(action) {
  addMsg('player', action);
  state.log.push({ type: 'text', cls: 'player', text: action });
  state.history.push({ role: 'user', content: action });
  const typing = addMsg('typing', '…');
  $('btn-send').disabled = true;
  try {
    const { text, scene } = await api('/turn', {
      lang: state.lang, scenario: state.scenario, hero: state.hero,
      summary: state.summary, history: state.history.slice(-HISTORY_KEEP), action,
    });
    typing.remove();
    addMsg('gm', text);
    state.log.push({ type: 'text', cls: 'gm', text });
    state.history.push({ role: 'assistant', content: text });
    state.turnCount += 1;
    persistState();
    if (scene) fetchScene(scene);                    // async, nu blocăm
    if (state.turnCount % SUMMARIZE_EVERY === 0) updateSummary(); // async
  } catch (e) {
    typing.remove();
    if (e.status === 401) { localStorage.removeItem(LS_CODE); show('screen-gate'); return; }
    addMsg('error', e.status === 429 ? e.message : `Povestitorul a rămas fără glas (${e.message}). Încearcă din nou.`);
    state.history.pop(); // acțiunea n-a fost procesată — o poate retrimite
  } finally {
    $('btn-send').disabled = false;
    $('action-input').focus();
  }
}

async function updateSummary() {
  try {
    const { summary } = await api('/turn', {
      mode: 'summarize', lang: state.lang, scenario: state.scenario,
      summary: state.summary, history: state.history.slice(-HISTORY_KEEP),
    });
    state.summary = summary;
    state.history = state.history.slice(-6); // rezumatul acoperă restul
    persistState();
  } catch (e) {
    console.warn('summary failed:', e.message); // reîncercăm la următorul prag
  }
}

// ---------- pornire / reluare ----------
function openGame() {
  $('game-title').textContent = `${SCENARIO_LABELS[state.scenario]} — ${state.hero}`;
  show('screen-game');
  renderLog();
  $('action-input').focus();
}

function startStory() {
  const hero = $('hero-name').value.trim() || 'Alex';
  state = {
    id: Date.now(),
    lang: document.querySelector('#lang-choices .selected').dataset.lang,
    scenario: document.querySelector('#scenario-choices .selected').dataset.scenario,
    hero, summary: '', history: [], log: [], turnCount: 0,
  };
  persistState();
  openGame();
  playTurn(state.lang === 'en' ? 'Begin the story.' : 'Începe povestea.');
}

function resumeStory(save) {
  state = save;
  openGame();
}

// ---------- gate ----------
async function enter() {
  const code = $('invite-code').value.trim();
  if (!code) return;
  localStorage.setItem(LS_CODE, code);
  $('gate-error').classList.add('hidden');
  $('btn-enter').disabled = true;
  try {
    // validăm codul cu o cerere summarize goală (consumă 1 tură, acceptabil)
    await api('/turn', { mode: 'summarize', lang: 'ro', scenario: 'fantasy', summary: '', history: [] });
    show('screen-setup');
    renderSaves();
  } catch (e) {
    if (e.status === 401) {
      localStorage.removeItem(LS_CODE);
      $('gate-error').textContent = 'Cod de invitație invalid.';
    } else {
      $('gate-error').textContent = e.message;
    }
    $('gate-error').classList.remove('hidden');
  } finally {
    $('btn-enter').disabled = false;
  }
}

// ---------- wiring ----------
for (const box of ['lang-choices', 'scenario-choices']) {
  $(box).addEventListener('click', e => {
    if (e.target.tagName !== 'BUTTON') return;
    for (const b of $(box).querySelectorAll('button')) b.classList.remove('selected');
    e.target.classList.add('selected');
  });
}
$('btn-enter').onclick = enter;
$('invite-code').addEventListener('keydown', e => { if (e.key === 'Enter') enter(); });
$('hero-name').addEventListener('keydown', e => { if (e.key === 'Enter') startStory(); });
$('btn-start').onclick = startStory;
$('btn-back').onclick = () => { show('screen-setup'); renderSaves(); };
$('action-form').addEventListener('submit', e => {
  e.preventDefault();
  const v = $('action-input').value.trim();
  if (!v || $('btn-send').disabled) return;
  $('action-input').value = '';
  playTurn(v);
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

if (localStorage.getItem(LS_CODE)) { show('screen-setup'); renderSaves(); }
else show('screen-gate');
