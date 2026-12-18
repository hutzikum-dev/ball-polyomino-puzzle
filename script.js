// ==========================================================
// Ball Polyomino Puzzle - script.js
// Полная игровая логика: drag & drop, поворот/отражение,
// солвер для подсказок, прогресс, звёзды, монеты, звуки и MP3.
// Без рекламы и VK Bridge.
// ==========================================================
'use strict';

// ---------- Фигуры (канонические формы) ----------
const SHAPES = {
  A: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]],
  B: [[0, 0], [1, 0], [2, 0]],
  C: [[0, 0], [1, 0], [0, 1], [1, 1]],
  D: [[0, 0], [1, 0], [0, 1]],
  E: [[0, 0], [1, 0], [2, 0], [1, 1]],
  F: [[0, 0], [1, 0], [1, 1], [2, 1]],
  G: [[0, 0], [0, 1], [0, 2], [1, 0]],
  H: [[0, 0], [0, 1], [0, 2], [1, 2]],
  I: [[0, 0], [2, 0], [0, 1], [1, 1], [2, 1]],
  J: [[0, 0], [0, 1], [0, 2], [1, 0], [2, 0]],
  K: [[0, 0], [0, 1], [0, 2], [0, 3], [1, 1]],
  L: [[0, 0], [0, 1], [1, 1], [2, 1], [3, 1]],
};

const PIECE_LABELS = {
  A: 'Линия 5', B: 'Линия 3', C: 'Квадрат', D: 'Уголок', E: 'Т-форма',
  F: 'Z-форма', G: 'L-форма', H: 'J-форма', I: 'U-форма', J: 'V-форма',
  K: 'Y-форма', L: 'N-форма',
};

const HINT_COST = 10;

// ---------- Геометрия ----------
function normalizeCells(cells) {
  let minR = Infinity, minC = Infinity;
  for (const [r, c] of cells) {
    if (r < minR) minR = r;
    if (c < minC) minC = c;
  }
  return cells.map(([r, c]) => [r - minR, c - minC]);
}

function rotateCells(cells) {
  return normalizeCells(cells.map(([r, c]) => [c, -r]));
}

function reflectCells(cells) {
  return normalizeCells(cells.map(([r, c]) => [r, -c]));
}

function cellsEqual(a, b) {
  const sa = new Set(a.map(([r, c]) => r + ',' + c));
  const sb = new Set(b.map(([r, c]) => r + ',' + c));
  if (sa.size !== sb.size) return false;
  for (const k of sa) if (!sb.has(k)) return false;
  return true;
}

const orientCache = {};
function orientationsOf(name, allowReflect) {
  const key = name + (allowReflect ? '+' : '-');
  if (orientCache[key]) return orientCache[key];
  const seen = [];
  const result = [];
  let current = SHAPES[name].map(([r, c]) => [r, c]);
  for (let i = 0; i < 4; i++) {
    const variants = allowReflect ? [current, reflectCells(current)] : [current];
    for (const v of variants) {
      const norm = normalizeCells(v);
      if (!seen.some(s => cellsEqual(s, norm))) {
        seen.push(norm);
        result.push(norm);
      }
    }
    current = rotateCells(current);
  }
  orientCache[key] = result;
  return result;
}

// ---------- Сохранение ----------
const SAVE_KEY = 'ballPuzzleSave';
const DEFAULT_SAVE = {
  unlocked: 1,
  stars: {},
  coins: 20,
  sound: true,
  music: true,
  musicVolume: 0.35,
  theme: 'dark',
  tutorialSeen: false,
  lastLevel: 1,
};
let save = loadSave();

function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const merged = Object.assign({}, DEFAULT_SAVE, parsed);
      merged.unlocked = Math.max(1, Number.isFinite(Number(merged.unlocked)) ? Number(merged.unlocked) : 1);
      merged.coins = Math.max(0, Number.isFinite(Number(merged.coins)) ? Number(merged.coins) : DEFAULT_SAVE.coins);
      merged.theme = merged.theme === 'light' ? 'light' : 'dark';
      merged.sound = Boolean(merged.sound);
      merged.tutorialSeen = Boolean(merged.tutorialSeen);
      merged.music = parsed.music === undefined ? true : Boolean(parsed.music);
      const vol = Number(parsed.musicVolume);
      merged.musicVolume = Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : DEFAULT_SAVE.musicVolume;
      if (!merged.stars || typeof merged.stars !== 'object') merged.stars = {};
      return merged;
    }
  } catch (e) { /* ignore */ }
  return Object.assign({}, DEFAULT_SAVE);
}

function persist() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* ignore */ }
}

// ---------- Звук (WebAudio, без внешних файлов) ----------
const FX = {
  ctx: null,
  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        try { this.ctx = new AC(); } catch (e) { this.ctx = null; }
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  },
  tone(freq, dur, type, vol, delay) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + (delay || 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol || 0.15, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  },
  play(name) {
    if (!save.sound) return;
    switch (name) {
      case 'pick': this.tone(440, 0.08, 'triangle', 0.12); break;
      case 'place': this.tone(320, 0.12, 'sine', 0.2); this.tone(480, 0.1, 'sine', 0.12, 0.05); break;
      case 'error': this.tone(160, 0.18, 'sawtooth', 0.12); break;
      case 'rotate': this.tone(520, 0.06, 'triangle', 0.1); this.tone(640, 0.06, 'triangle', 0.1, 0.06); break;
      case 'coin': this.tone(988, 0.08, 'square', 0.08); this.tone(1319, 0.12, 'square', 0.08, 0.07); break;
      case 'hint': this.tone(660, 0.1, 'sine', 0.12); this.tone(880, 0.14, 'sine', 0.12, 0.09); break;
      case 'win':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.16, i * 0.13));
        break;
    }
  },
};

// ---------- Фоновая музыка (MP3) ----------
const BGM_SRC = 'assets/bgm.mp3';

const BGM = {
  audio: null,
  ensureAudio() {
    if (this.audio) return this.audio;
    const el = new Audio(BGM_SRC);
    el.loop = true;
    el.preload = 'auto';
    el.volume = save.music ? save.musicVolume : 0;
    this.audio = el;
    return el;
  },
  applyVolume() {
    if (!this.audio) return;
    this.audio.volume = save.music ? Math.max(0, Math.min(1, save.musicVolume)) : 0;
  },
  start() {
    if (!save.music || save.musicVolume <= 0) return;
    const el = this.ensureAudio();
    this.applyVolume();
    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => { });
    }
  },
  stop() {
    if (this.audio) {
      this.audio.pause();
    }
    this.applyVolume();
  },
};

// ---------- DOM ----------
const $ = id => document.getElementById(id);
const els = {
  splash: $('screen-splash'),
  menu: $('screen-menu'),
  game: $('screen-game'),
  levelGrid: $('level-grid'),
  board: $('game-board'),
  boardWrap: $('board-wrap'),
  hand: $('hand-pieces'),
  timer: $('timer-display'),
  moves: $('moves-display'),
  levelNum: $('level-display'),
  difficulty: $('difficulty-display'),
  coinsMenu: $('coins-menu'),
  coinsGame: $('coins-game'),
  starsTotal: $('stars-total'),
  toast: $('toast'),
};

// ---------- Состояние игры ----------
const G = {
  levelIdx: 0,
  level: null,
  occ: new Map(),
  hand: [],
  selectedId: null,
  draggingId: null,
  moves: 0,
  hintsUsed: 0,
  seconds: 0,
  timerId: null,
  finished: false,
  cell: 32,
};

function showScreen(name) {
  for (const s of ['splash', 'menu', 'game']) {
    els[s].classList.toggle('active', s === name);
  }
}

function buildMenu() {
  els.coinsMenu.textContent = save.coins;
  const totalStars = Object.values(save.stars).reduce((s, v) => s + v, 0);
  els.starsTotal.textContent = totalStars + ' / ' + (LEVELS.length * 3);

  const grid = els.levelGrid;
  grid.innerHTML = '';
  LEVELS.forEach((level, i) => {
    const n = i + 1;
    const btn = document.createElement('button');
    btn.className = 'level-btn diff-' + level.difficulty;
    const unlocked = n <= save.unlocked;
    if (!unlocked) {
      btn.classList.add('locked');
      btn.disabled = true;
      btn.innerHTML = '<span class="lock">🔒</span>';
    } else {
      const stars = save.stars[String(n)] || 0;
      btn.innerHTML =
        '<span class="num">' + n + '</span>' +
        '<span class="mini-stars">' + starRow(stars) + '</span>';
      btn.addEventListener('click', () => startLevel(i));
    }
    grid.appendChild(btn);
  });
}

function starRow(count, cls) {
  let html = '';
  for (let i = 1; i <= 3; i++) {
    html += '<span class="' + (cls || 'ms') + (i <= count ? ' on' : '') + '">★</span>';
  }
  return html;
}

function startLevel(idx) {
  const level = LEVELS[idx];
  if (!level) return;
  G.levelIdx = idx;
  G.level = level;
  G.occ = new Map();
  G.hand = level.hand.map((name, i) => ({
    id: name + '#' + i,
    name,
    cells: normalizeCells(SHAPES[name].map(([r, c]) => [r, c])),
    placed: null,
  }));
  G.selectedId = null;
  G.draggingId = null;
  G.moves = 0;
  G.hintsUsed = 0;
  G.seconds = 0;
  G.finished = false;

  for (const fp of level.fixed) {
    for (const [r, c] of fp.cells) {
      G.occ.set(r + ',' + c, { type: 'fixed', name: fp.name, pieceId: null });
    }
  }

  els.levelNum.textContent = level.level;
  const diffLabels = { easy: 'Лёгкий', medium: 'Средний', hard: 'Сложный', expert: 'Эксперт' };
  els.difficulty.textContent = diffLabels[level.difficulty] || level.difficulty;
  els.moves.textContent = '0/' + G.hand.length;
  els.coinsGame.textContent = save.coins;
  const guideEl = document.getElementById('level1-guide');
  if (guideEl) guideEl.style.display = (level.level === 1 ? 'flex' : 'none');

  buildBoard();
  renderHand();

  save.lastLevel = level.level;
  persist();

  showScreen('game');
  fitBoard();
  requestAnimationFrame(fitBoard);

  clearInterval(G.timerId);
  els.timer.textContent = '00:00';
  G.timerId = setInterval(() => {
    G.seconds++;
    els.timer.textContent = formatTime(G.seconds);
  }, 1000);
}

function formatTime(s) {
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

function buildBoard() {
  els.board.innerHTML = '';
  els.board.style.setProperty('--cols', G.level.width);
  for (let r = 0; r < G.level.height; r++) {
    for (let c = 0; c < G.level.width; c++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.dataset.r = r;
      cell.dataset.c = c;
      cell.addEventListener('pointerdown', onCellPointerDown);
      cell.addEventListener('click', onCellClick);
      els.board.appendChild(cell);
    }
  }
  refreshBoard();
}

function cellAt(r, c) {
  return els.board.children[r * G.level.width + c];
}

function refreshBoard() {
  for (let r = 0; r < G.level.height; r++) {
    for (let c = 0; c < G.level.width; c++) {
      updateCell(r, c);
    }
  }
}

function updateCell(r, c) {
  const el = cellAt(r, c);
  const occ = G.occ.get(r + ',' + c);
  el.className = 'cell';
  el.innerHTML = '';
  if (occ) {
    el.classList.add('filled');
    if (occ.type === 'fixed') el.classList.add('fixed');
    const ball = document.createElement('div');
    ball.className = 'ball color-' + occ.name;
    el.appendChild(ball);
  } else {
    el.classList.add('empty');
  }
}

function fitBoard() {
  const wrap = els.boardWrap;
  const availW = wrap.clientWidth - 30;
  const availH = Math.max(160, window.innerHeight - wrap.getBoundingClientRect().top - 250);
  const size = Math.max(20, Math.min(48, Math.floor(availW / G.level.width), Math.floor(availH / G.level.height)));
  G.cell = size;
  els.board.style.setProperty('--cell', size + 'px');
}

const MINI_BALL = 15;

function renderHand() {
  els.hand.innerHTML = '';
  for (const piece of G.hand) {
    if (piece.placed || piece.id === G.draggingId) continue;
    const card = document.createElement('div');
    card.className = 'hand-card';
    card.dataset.pieceId = piece.id;
    if (G.selectedId === piece.id) card.classList.add('selected');
    card.appendChild(pieceBallsHtml(piece.cells, MINI_BALL, piece.name));
    card.title = PIECE_LABELS[piece.name] || piece.name;
    card.addEventListener('pointerdown', e => startPieceDrag(e, piece, 'hand'));
    els.hand.appendChild(card);
  }
  if (!els.hand.children.length) {
    const empty = document.createElement('div');
    empty.className = 'hand-empty';
    empty.textContent = G.finished ? '🎉 Все фигуры размещены!' : 'Рука пуста';
    els.hand.appendChild(empty);
  }
}

function pieceBallsHtml(cells, ballPx, colorName) {
  let maxR = 0, maxC = 0;
  for (const [r, c] of cells) {
    if (r > maxR) maxR = r;
    if (c > maxC) maxC = c;
  }
  const wrap = document.createElement('div');
  wrap.className = 'piece-silhouette';
  wrap.style.width = (maxC + 1) * ballPx + 'px';
  wrap.style.height = (maxR + 1) * ballPx + 'px';
  for (const [r, c] of cells) {
    const ball = document.createElement('div');
    ball.className = 'ball color-' + colorName;
    ball.style.width = ballPx + 'px';
    ball.style.height = ballPx + 'px';
    ball.style.left = c * ballPx + 'px';
    ball.style.top = r * ballPx + 'px';
    wrap.appendChild(ball);
  }
  return wrap;
}

function selectedPiece() {
  return G.hand.find(p => p.id === G.selectedId) || null;
}

function selectPiece(id) {
  G.selectedId = id;
  document.querySelectorAll('.hand-card').forEach(card => {
    card.classList.toggle('selected', card.dataset.pieceId === id);
  });
}

function liftPiece(piece) {
  if (!piece.placed) return;
  for (const [r, c] of piece.placed) G.occ.delete(r + ',' + c);
  updateCells(piece.placed);
  piece.placed = null;
}

function transformPlaced(piece, next) {
  const old = piece.placed;
  const minR = Math.min(...old.map(p => p[0]));
  const minC = Math.min(...old.map(p => p[1]));
  const cand = next.map(([r, c]) => [r + minR, c + minC]);
  for (const [r, c] of old) G.occ.delete(r + ',' + c);
  if (!canPlace(cand)) {
    for (const [r, c] of old) G.occ.set(r + ',' + c, { type: 'placed', name: piece.name, pieceId: piece.id });
    return null;
  }
  piece.cells = next;
  piece.placed = cand;
  for (const [r, c] of cand) G.occ.set(r + ',' + c, { type: 'placed', name: piece.name, pieceId: piece.id });
  updateCells(old);
  updateCells(cand);
  return cand;
}

function rotatePiece(piece) {
  if (!piece) return;
  if (piece.placed) {
    if (!transformPlaced(piece, rotateCells(piece.cells))) {
      FX.play('error');
      showToast('Здесь фигуре тесно — передвиньте её и поверните', 'warn');
      return;
    }
  } else {
    piece.cells = rotateCells(piece.cells);
    renderHand();
  }
  FX.play('rotate');
}

function reflectPiece(piece) {
  if (!piece) return;
  if (!G.level.reflect) {
    showToast('На этом уровне отражение недоступно', 'warn');
    return;
  }
  if (piece.placed) {
    if (!transformPlaced(piece, reflectCells(piece.cells))) {
      FX.play('error');
      showToast('Здесь фигуре тесно — передвиньте её и отразите', 'warn');
      return;
    }
  } else {
    piece.cells = reflectCells(piece.cells);
    renderHand();
  }
  FX.play('rotate');
}

let lastTap = { id: null, time: 0 };
function registerTap(pieceId) {
  const now = performance.now();
  if (lastTap.id === pieceId && now - lastTap.time < 350) {
    lastTap = { id: null, time: 0 };
    return true;
  }
  lastTap = { id: pieceId, time: now };
  return false;
}

function canPlace(cells) {
  for (const [r, c] of cells) {
    if (r < 0 || r >= G.level.height || c < 0 || c >= G.level.width) return false;
    if (G.occ.has(r + ',' + c)) return false;
  }
  return true;
}

function placePiece(piece, cells) {
  for (const [r, c] of cells) {
    G.occ.set(r + ',' + c, { type: 'placed', name: piece.name, pieceId: piece.id });
  }
  piece.placed = cells;
  G.moves++;
  els.moves.textContent = G.moves + '/' + G.hand.length;
  G.selectedId = null;
  FX.play('place');
  updateCells(cells);
  renderHand();

  if (checkWin()) {
    onWin();
    return;
  }
  if (!hasSolution()) {
    showToast('Тупик! Верните фигуру в руку и попробуйте иначе', 'warn');
  }
}

function updateCells(cells) {
  for (const [r, c] of cells) updateCell(r, c);
}

function onCellPointerDown(e) {
  if (G.finished) return;
  const r = parseInt(e.currentTarget.dataset.r, 10);
  const c = parseInt(e.currentTarget.dataset.c, 10);
  const occ = G.occ.get(r + ',' + c);
  if (!occ || occ.type !== 'placed') return;
  const piece = G.hand.find(p => p.id === occ.pieceId);
  if (!piece) return;
  startPieceDrag(e, piece, 'board');
}

function onCellClick(e) {
  if (G.finished) return;
  const r = parseInt(e.currentTarget.dataset.r, 10);
  const c = parseInt(e.currentTarget.dataset.c, 10);
  if (G.occ.has(r + ',' + c)) return;
  const piece = selectedPiece();
  if (!piece || piece.placed) return;

  let minR = Infinity, minC = Infinity;
  for (const [pr, pc] of piece.cells) {
    minR = Math.min(minR, pr); minC = Math.min(minC, pc);
  }
  const anchored = piece.cells.map(([pr, pc]) => [r + pr - minR, c + pc - minC]);
  if (canPlace(anchored)) {
    placePiece(piece, anchored);
    return;
  }
  for (const [pr, pc] of piece.cells) {
    const candidate = piece.cells.map(([ar, ac]) => [r + ar - pr, c + ac - pc]);
    if (canPlace(candidate)) {
      placePiece(piece, candidate);
      return;
    }
  }
  FX.play('error');
  showToast('Здесь не помещается. Попробуйте другое место или поверните фигуру', 'warn');
}

let drag = null;

function startPieceDrag(e, piece, from) {
  if (G.finished) return;
  e.preventDefault();
  selectPiece(piece.id);
  FX.play('pick');

  let grabR = 0, grabC = 0;
  if (from === 'hand') {
    const card = e.currentTarget;
    const grid = card.querySelector('.piece-silhouette');
    const gridRect = grid.getBoundingClientRect();
    const cellMini = gridRect.width / bboxCols(piece.cells);
    const relX = (e.clientX - gridRect.left) / cellMini;
    const relY = (e.clientY - gridRect.top) / cellMini;
    grabR = Math.max(0, Math.min(Math.floor(relY), bboxRows(piece.cells) - 1));
    grabC = Math.max(0, Math.min(Math.floor(relX), bboxCols(piece.cells) - 1));
  } else {
    const r = parseInt(e.currentTarget.dataset.r, 10);
    const c = parseInt(e.currentTarget.dataset.c, 10);
    let minR = Infinity, minC = Infinity;
    for (const [pr, pc] of piece.placed) {
      minR = Math.min(minR, pr); minC = Math.min(minC, pc);
    }
    grabR = r - minR;
    grabC = c - minC;
  }

  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  ghost.style.display = 'none';
  ghost.appendChild(pieceBallsHtml(piece.cells, G.cell, piece.name));
  document.body.appendChild(ghost);

  drag = { piece, ghost, grabR, grabC, moved: false, startX: e.clientX, startY: e.clientY, valid: false, cells: null, from, lifted: false };
  drag.pressTimer = setTimeout(() => {
    if (drag && !drag.moved && G.level.reflect) {
      drag.longFired = true;
      lastTap = { id: null, time: 0 };
      reflectPiece(drag.piece);
      if (navigator.vibrate) { try { navigator.vibrate(30); } catch (err) { /* ignore */ } }
      drag.ghost.innerHTML = '';
      drag.ghost.appendChild(pieceBallsHtml(drag.piece.cells, G.cell, drag.piece.name));
    }
  }, 600);

  moveGhost(e.clientX, e.clientY);
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragEnd, { once: true });
  window.addEventListener('pointercancel', onDragCancel, { once: true });
}

function bboxRows(cells) { let m = 0; for (const [r] of cells) if (r > m) m = r; return m + 1; }
function bboxCols(cells) { let m = 0; for (const [, c] of cells) if (c > m) m = c; return m + 1; }

function moveGhost(x, y) {
  if (!drag) return;
  drag.ghost.style.left = (x - (drag.grabC + 0.5) * G.cell) + 'px';
  drag.ghost.style.top = (y - (drag.grabR + 0.5) * G.cell) + 'px';
}

function onDragMove(e) {
  if (!drag) return;
  if (!drag.moved && (Math.abs(e.clientX - drag.startX) > 4 || Math.abs(e.clientY - drag.startY) > 4)) {
    drag.moved = true;
    clearTimeout(drag.pressTimer);
    drag.ghost.style.display = '';
    if (drag.from === 'board' && !drag.lifted) {
      drag.lifted = true;
      liftPiece(drag.piece);
      G.draggingId = drag.piece.id;
      renderHand();
    }
  }
  if (!drag.moved) return;
  moveGhost(e.clientX, e.clientY);
  clearPreview();

  const first = els.board.children[0].getBoundingClientRect();
  const col = Math.floor((e.clientX - first.left) / G.cell);
  const row = Math.floor((e.clientY - first.top) / G.cell);
  const originR = row - drag.grabR;
  const originC = col - drag.grabC;
  const cells = drag.piece.cells.map(([r, c]) => [r + originR, c + originC]);
  drag.cells = cells;
  drag.valid = canPlace(cells);
  showPreview(cells, drag.valid);
}

function showPreview(cells, valid) {
  for (const [r, c] of cells) {
    if (r < 0 || r >= G.level.height || c < 0 || c >= G.level.width) continue;
    const el = cellAt(r, c);
    if (el.classList.contains('empty')) {
      el.classList.add(valid ? 'preview-ok' : 'preview-bad');
    }
  }
}

function clearPreview() {
  els.board.querySelectorAll('.preview-ok,.preview-bad').forEach(el => {
    el.classList.remove('preview-ok', 'preview-bad');
  });
}

function onDragEnd() {
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointercancel', onDragCancel);
  if (!drag) return;
  clearTimeout(drag.pressTimer);
  const d = drag;
  drag = null;
  d.ghost.remove();
  clearPreview();

  if (!d.moved) {
    if (registerTap(d.piece.id)) rotatePiece(d.piece);
    return;
  }

  if (d.from === 'board') {
    G.draggingId = null;
    if (d.cells && d.valid) {
      placePiece(d.piece, d.cells);
    } else {
      if (d.cells) {
        FX.play('error');
        els.board.classList.add('shake');
        setTimeout(() => els.board.classList.remove('shake'), 400);
      }
      renderHand();
    }
    return;
  }

  if (d.cells && d.valid) {
    placePiece(d.piece, d.cells);
  } else if (d.cells) {
    FX.play('error');
    els.board.classList.add('shake');
    setTimeout(() => els.board.classList.remove('shake'), 400);
  }
}

function onDragCancel() {
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragEnd);
  if (!drag) return;
  clearTimeout(drag.pressTimer);
  drag.ghost.remove();
  clearPreview();
  if (drag.from === 'board' && drag.lifted) {
    G.draggingId = null;
    renderHand();
  }
  drag = null;
}

function checkWin() {
  if (G.hand.some(p => !p.placed)) return false;
  for (let r = 0; r < G.level.height; r++) {
    for (let c = 0; c < G.level.width; c++) {
      if (!G.occ.has(r + ',' + c)) return false;
    }
  }
  return true;
}

function onWin() {
  G.finished = true;
  clearInterval(G.timerId);
  FX.play('win');

  const stars = G.hintsUsed === 0 ? 3 : (G.hintsUsed <= 2 ? 2 : 1);
  const reward = 10 + 5 * stars;
  const key = String(G.level.level);
  save.stars[key] = Math.max(save.stars[key] || 0, stars);
  save.coins += reward;
  save.unlocked = Math.max(save.unlocked, G.level.level + 1);
  persist();

  $('win-stars').innerHTML = starRow(stars, 'ws');
  $('win-stats').textContent =
    'Время: ' + formatTime(G.seconds) + ' · Ходы: ' + G.moves +
    ' · +' + reward + ' монет';
  $('win-next-btn').style.display = G.levelIdx + 1 < LEVELS.length ? '' : 'none';
  $('win-title').textContent =
    G.levelIdx + 1 >= LEVELS.length ? '🏆 Все уровни пройдены!' : '🏆 Уровень ' + G.level.level + ' пройден!';
  openModal('modal-win');
}

function hasSolution() {
  const remaining = G.hand.filter(p => !p.placed);
  return solveFrom(G.occ, remaining, G.level.reflect, 60000) !== null;
}

function solveFrom(occ, pieces, allowReflect, budget) {
  let nodes = 0;
  const H = G.level.height, W = G.level.width;
  const board = [];
  for (let r = 0; r < H; r++) {
    board.push(new Array(W).fill(null));
  }
  for (const [key, v] of occ) {
    const [r, c] = key.split(',').map(Number);
    board[r][c] = v.type;
  }

  function findEmpty() {
    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) {
        if (board[r][c] === null) return [r, c];
      }
    }
    return null;
  }

  function componentsOk(remainingAreas) {
    const visited = new Set();
    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) {
        const k = r + ',' + c;
        if (board[r][c] !== null || visited.has(k)) continue;
        let size = 0;
        const stack = [[r, c]];
        visited.add(k);
        while (stack.length) {
          const [cr, cc] = stack.pop();
          size++;
          for (const [nr, nc] of [[cr - 1, cc], [cr + 1, cc], [cr, cc - 1], [cr, cc + 1]]) {
            if (nr < 0 || nr >= H || nc < 0 || nc >= W) continue;
            const nk = nr + ',' + nc;
            if (board[nr][nc] === null && !visited.has(nk)) {
              visited.add(nk);
              stack.push([nr, nc]);
            }
          }
        }
        if (!areaRepresentable(size, remainingAreas)) return false;
      }
    }
    return true;
  }

  function areaRepresentable(size, areas) {
    if (size === 0) return true;
    const reach = new Set([0]);
    for (const a of areas) {
      for (const s of Array.from(reach)) {
        if (s + a <= size) reach.add(s + a);
      }
    }
    return reach.has(size);
  }

  function backtrack(remaining) {
    if (nodes++ > budget) throw 'budget';
    const target = findEmpty();
    if (!target) return true;
    const areas = remaining.map(p => p.cells.length).sort((a, b) => a - b);
    if (!componentsOk(areas)) return false;
    const [tr, tc] = target;
    const order = remaining.map((p, i) => i).sort((a, b) => remaining[b].cells.length - remaining[a].cells.length);
    for (const idx of order) {
      const piece = remaining[idx];
      const rest = remaining.filter((_, i) => i !== idx);
      for (const orient of orientationsOf(piece.name, allowReflect)) {
        for (const [orr, orc] of orient) {
          const dr = tr - orr, dc = tc - orc;
          const abs = orient.map(([r, c]) => [r + dr, c + dc]);
          let ok = true;
          for (const [r, c] of abs) {
            if (r < 0 || r >= H || c < 0 || c >= W || board[r][c] !== null) { ok = false; break; }
          }
          if (!ok) continue;
          for (const [r, c] of abs) board[r][c] = 'placed';
          if (backtrack(rest)) {
            result.set(piece.id, abs);
            return true;
          }
          for (const [r, c] of abs) board[r][c] = null;
        }
      }
    }
    return false;
  }

  const result = new Map();
  try {
    return backtrack(pieces.slice()) ? result : null;
  } catch (e) {
    return null;
  }
}

function applyHint() {
  const remaining = G.hand.filter(p => !p.placed);
  if (!remaining.length) return false;

  const solution = solveFrom(G.occ, remaining, G.level.reflect, 120000);
  if (!solution) {
    showToast('Из этой позиции решения нет — верните фигуру в руку и попробуйте иначе', 'warn');
    return false;
  }
  G.hintsUsed++;
  persist();
  FX.play('hint');

  const [pieceId, cells] = solution.entries().next().value;
  const piece = G.hand.find(p => p.id === pieceId);
  if (piece) {
    piece.cells = normalizeCells(cells.map(([r, c]) => [r, c]));
    selectPiece(piece.id);
    renderHand();
  }
  clearPreview();
  for (const [r, c] of cells) {
    const el = cellAt(r, c);
    if (el.classList.contains('empty')) {
      el.classList.add('hint-pulse');
      setTimeout(() => el.classList.remove('hint-pulse'), 2000);
    }
  }
  showToast('Подсказка: подсвечено место для выбранной фигуры', 'info');
  return true;
}

function useHint() {
  if (G.finished) return;
  if (!G.hand.some(p => !p.placed)) return;

  if (save.coins < HINT_COST) {
    showToast('Не хватает монет для подсказки (' + HINT_COST + '). Пройдите уровни, чтобы заработать!', 'warn');
    return;
  }
  if (!applyHint()) return;
  save.coins -= HINT_COST;
  els.coinsGame.textContent = save.coins;
  persist();
}

let toastTimer = null;
function showToast(msg, type) {
  els.toast.textContent = msg;
  els.toast.className = 'show ' + (type || 'info');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.className = ''; }, 2600);
}

function openModal(id) {
  closeModal();
  $(id).classList.add('open');
}
function closeModal() {
  document.querySelectorAll('.modal-overlay.open').forEach(m => m.classList.remove('open'));
}

function applyTheme() {
  document.documentElement.dataset.theme = save.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = save.theme === 'dark' ? '#101426' : '#eef1fb';
}
function toggleTheme() {
  save.theme = save.theme === 'dark' ? 'light' : 'dark';
  persist();
  applyTheme();
}
function toggleSound() {
  save.sound = !save.sound;
  persist();
  updateSoundButtons();
  if (save.sound) FX.play('coin');
}
function updateSoundButtons() {
  document.querySelectorAll('.sound-toggle').forEach(btn => {
    btn.textContent = save.sound ? '🔊' : '🔇';
  });
}
function toggleMusic() {
  save.music = !save.music;
  persist();
  updateMusicControls();
  if (save.music) {
    BGM.start();
  } else {
    BGM.stop();
  }
}
function setMusicVolume(val) {
  const v = Math.max(0, Math.min(1, Number(val) / 100));
  save.musicVolume = v;
  persist();
  updateMusicControls();
  if (save.music && v > 0) {
    BGM.start();
  }
  BGM.applyVolume();
}
function updateMusicControls() {
  const pct = Math.round(save.musicVolume * 100);
  document.querySelectorAll('.music-control').forEach(wrap => {
    wrap.classList.toggle('muted', !save.music || save.musicVolume === 0);
    const btn = wrap.querySelector('.music-toggle');
    if (btn) btn.textContent = (!save.music || save.musicVolume === 0) ? '🔇' : '🎵';
    const slider = wrap.querySelector('.volume-slider');
    if (slider && document.activeElement !== slider) slider.value = String(pct);
  });
}

let resetArmed = false;
let resetArmTimer = null;
function resetProgress() {
  if (!resetArmed) {
    resetArmed = true;
    showToast('Нажмите ещё раз, чтобы сбросить весь прогресс', 'warn');
    clearTimeout(resetArmTimer);
    resetArmTimer = setTimeout(() => { resetArmed = false; }, 4000);
    return;
  }
  resetArmed = false;
  clearTimeout(resetArmTimer);
  try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
  save = Object.assign({}, DEFAULT_SAVE);
  applyTheme();
  updateSoundButtons();
  updateMusicControls();
  buildMenu();
  showToast('Прогресс сброшен', 'info');
}

function goMenu() {
  clearInterval(G.timerId);
  buildMenu();
  showScreen('menu');
}

function init() {
  applyTheme();
  updateSoundButtons();
  updateMusicControls();

  $('btn-continue').addEventListener('click', () => {
    FX.ensure();
    const idx = Math.min(save.unlocked, LEVELS.length) - 1;
    startLevel(Math.max(0, idx));
  });

  document.querySelectorAll('[data-action="menu"]').forEach(el =>
    el.addEventListener('click', goMenu));
  document.querySelectorAll('[data-action="theme"]').forEach(el =>
    el.addEventListener('click', toggleTheme));
  document.querySelectorAll('.sound-toggle').forEach(el =>
    el.addEventListener('click', toggleSound));
  document.querySelectorAll('.music-toggle').forEach(el =>
    el.addEventListener('click', toggleMusic));
  document.querySelectorAll('.volume-slider').forEach(el => {
    el.addEventListener('input', e => setMusicVolume(e.target.value));
    el.addEventListener('change', e => setMusicVolume(e.target.value));
  });
  window.addEventListener('pointerdown', () => {
    if (save.music) BGM.start();
  }, { once: true });

  $('hint-btn').addEventListener('click', useHint);
  $('reset-progress-btn').addEventListener('click', resetProgress);
  $('win-next-btn').addEventListener('click', () => {
    closeModal();
    if (G.levelIdx + 1 < LEVELS.length) startLevel(G.levelIdx + 1);
  });
  $('win-retry-btn').addEventListener('click', () => { closeModal(); startLevel(G.levelIdx); });
  $('win-menu-btn').addEventListener('click', () => { closeModal(); goMenu(); });
  $('tutorial-close').addEventListener('click', () => {
    closeModal();
    save.tutorialSeen = true;
    persist();
  });
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', e => {
      if (e.target === overlay && overlay.id !== 'modal-win') closeModal();
    });
  });

  window.addEventListener('resize', () => {
    if (els.game.classList.contains('active') && G.level) fitBoard();
  });
  window.addEventListener('keydown', e => {
    if (!els.game.classList.contains('active')) return;
    if (e.key === 'r' || e.key === 'R' || e.key === 'к' || e.key === 'К') rotatePiece(selectedPiece());
    if (e.key === 'f' || e.key === 'F' || e.key === 'а' || e.key === 'А') reflectPiece(selectedPiece());
    if (e.key === 'h' || e.key === 'H') useHint();
    if (e.key === 'Escape') { G.selectedId = null; renderHand(); }
  });

  showScreen('menu');
  if (!save.tutorialSeen) {
    openModal('modal-tutorial');
  }

  setTimeout(() => els.splash.classList.remove('active'), 400);
}

if (typeof LEVELS === 'undefined' || !LEVELS.length) {
  document.addEventListener('DOMContentLoaded', () => {
    alert('Не удалось загрузить уровни (js/levels.js). Сгенерируйте их: python3 level_generator.py');
  });
} else {
  document.addEventListener('DOMContentLoaded', init);
}