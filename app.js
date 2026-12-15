// 소리 데이터는 크기만 계산하고, 기록에는 시간과 건물 수만 저장합니다.
const $ = (id) => document.getElementById(id);
const storageKey = 'quiet-city-history';
// 소리 크기(RMS) 기준입니다. 낮추면 작은 소리에도 괴물이 깨어납니다.
const LOUD_THRESHOLD = 0.04;
const SAMPLE_MS = 200;
// 난이도: grow초 조용하면 1채가 생기고, 시끄러운 hit초마다 1채가 무너집니다.
// ear가 작을수록 작은 소리에도 괴물이 깨고, confirm초만큼 이어진 소리부터 괴물로 칩니다.
// '보통'이 기획서 규칙(10초에 1채, 3초에 1채 파괴)입니다.
const LEVELS = {
  easy:   { name: '쉬움',   grow: 8,  hit: 4, ear: 1.4,  confirm: 0.8 },
  normal: { name: '보통',   grow: 10, hit: 3, ear: 1,    confirm: 0.5 },
  hard:   { name: '어려움', grow: 15, hit: 2, ear: 0.6,  confirm: 0.3 },
  hell:   { name: '지옥',   grow: 20, hit: 1, ear: 0.35, confirm: 0.2 }
};
const levelKey = 'quiet-city-level';
let levelKind = 'normal';
try { if (LEVELS[localStorage.getItem(levelKey)]) levelKind = localStorage.getItem(levelKey); } catch { /* 보통으로 시작합니다. */ }
let level = LEVELS[levelKind];
// 지금 난이도에서 '시끄럽다'고 보는 소리 크기입니다.
const threshold = () => LOUD_THRESHOLD * level.ear;
const HISTORY_LIMIT = 200; // 리포트 계산용으로 넉넉히 보관하고, 목록은 페이지로 나누어 보여 줍니다.
let interval, track, sessionDate, startedAt, lastSave, average, loud, loudSince;
// 같은 세션과 자리 번호로 항상 같은 건물 모양을 고릅니다.
let citySeed = Math.random();
let drawnBuildings = 0;
let columns = 0;
let sceneWidth = 0;
let toastTimer;
let strikeUntil = 0;
const visibleLots = new Map();
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const rewards = [[5, '길가에 나무와 가로등이 생겼어요!'], [10, '작은 공원에 분수가 솟아요!'],
  [15, '거리에 이웃들이 찾아왔어요!'], [20, '도시의 첫 야경이에요!']];
let stream, audioContext, analyser, samples, animation;
let running = false, starting = false, buildings = 0, elapsed = 0, quietTime = 0, loudTime = 0, lastTime = 0;

// ── 픽셀 그림 도구 ───────────────────────────────────────────
// 모든 그림은 작은 네모(픽셀)를 모아 SVG로 만듭니다. SVG 안의 1칸이 화면에서 픽셀 하나가 됩니다.
const INK = '#141a26';
const BLOCK = 4; // 건물 1칸의 화면 크기(px)입니다. 건물 자리 계산이 px 단위라 고정합니다.

// 네모 하나. 색 이름이 '.'으로 시작하면 CSS 클래스로 칠해서 시대·밤낮에 따라 색을 바꿀 수 있습니다.
function rect(x, y, w, h, fill) {
  if (w <= 0 || h <= 0) return '';
  const paint = !fill ? '' : fill.startsWith('.') ? ` class="${fill.slice(1)}"` : ` fill="${fill}"`;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}"${paint}/>`;
}

// 모서리를 계단처럼 깎은 네모(둥근 덩어리)입니다.
function blob(x, y, w, h, fill, cut = 0) {
  let out = rect(x, y + cut, w, h - cut * 2, fill);
  for (let i = 0; i < cut; i++) {
    const edge = cut - i;
    out += rect(x + edge, y + i, w - edge * 2, 1, fill) + rect(x + edge, y + h - 1 - i, w - edge * 2, 1, fill);
  }
  return out;
}

// 여러 조각을 한 덩어리로 그립니다. 테두리를 먼저 모두 칠한 뒤 색을 칠해서 이어진 실루엣이 됩니다.
// 조각 = [x, y, 너비, 높이, 색, 모서리 깎기]
function figure(parts) {
  const ink = parts.map(([x, y, w, h, , cut = 0]) => blob(x - 1, y - 1, w + 2, h + 2, INK, cut)).join('');
  return ink + parts.map(([x, y, w, h, fill, cut = 0]) => blob(x, y, w, h, fill, cut)).join('');
}

// 계단 모양 세모(지붕, 피라미드). 한 줄 내려갈 때마다 양쪽으로 한 칸씩 넓어지고, 오른쪽 반은 그림자 색입니다.
function stairs(cx, bottom, h, fill, shade) {
  let out = '';
  for (let i = 0; i < h; i++) {
    out += rect(cx - i, bottom - h + i, i * 2 + 1, 1, fill);
    if (shade) out += rect(cx + 1, bottom - h + i, i, 1, shade);
  }
  return out;
}

// 그림 조각을 SVG로 감쌉니다. --w, --h는 CSS가 1칸 크기(--u)를 곱해 화면 크기를 정할 때 씁니다.
function svg(w, h, body, extra = '') {
  return `<svg class="pix" viewBox="0 0 ${w} ${h}" style="--w:${w};--h:${h}" shape-rendering="crispEdges" aria-hidden="true" ${extra}>${body}</svg>`;
}

// 0~1 사이의 고정된 난수. 같은 번호면 항상 같은 값이라 다시 그려도 모양이 같습니다.
function fixedRandom(n) {
  const v = Math.sin(n * 91.7) * 43758.5453;
  return v - Math.floor(v);
}

// ── 픽셀 글자 (5×7 점) ─────────────────────────────────────
const glyphs = {
  '0': ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  '3': ['#####', '...#.', '..#..', '...#.', '....#', '#...#', '.###.'],
  '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
  '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  '9': ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
  ':': ['.', '#', '.', '.', '.', '#', '.'],
  'S': ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  'I': ['###', '.#.', '.#.', '.#.', '.#.', '.#.', '###'],
  'L': ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  'E': ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  'N': ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  'T': ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  'C': ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  'Y': ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
  '!': ['#', '#', '#', '#', '#', '.', '#'],
  ' ': ['..', '..', '..', '..', '..', '..', '..']
};

// 글자를 5×7 점으로 찍어 게임 글씨처럼 만듭니다.
function pixelText(text, color = '#1d1f24', shadow = '') {
  let x = 0, front = '', back = '';
  for (const ch of text) {
    const glyph = glyphs[ch] || glyphs[' '];
    glyph.forEach((row, y) => [...row].forEach((dot, i) => {
      if (dot !== '#') return;
      back += rect(x + i + 1, y + 1, 1, 1);
      front += rect(x + i, y, 1, 1);
    }));
    x += glyph[0].length + 1;
  }
  // 그림자 색을 주면 한 칸 어긋난 그림자를 깔고, 안 주면 글자만 그립니다.
  return svg(x, 8, (shadow ? `<g fill="${shadow}">${back}</g>` : '') + `<g fill="${color}">${front}</g>`);
}

// 숫자 칸을 픽셀 글자로 바꿉니다. 같은 글자면 다시 그리지 않고, 화면 읽기용 글자도 함께 둡니다.
function setPixel(id, text) {
  const el = $(id);
  if (el.dataset.shown === text) return;
  el.dataset.shown = text;
  el.innerHTML = pixelText(text) + `<span class="sr">${text}</span>`;
}

// ── 장면 그림 ──────────────────────────────────────────────
// 괴물 네 종류. 모두 왼쪽을 보고 서 있고, 48×44칸 그림입니다.
// 덩치와 실루엣은 멋있게, 큰 눈·볼터치·작은 송곳니는 귀엽게 그립니다.
const BONE = '#fff1d0', PINK = '#ff9fb0', GOLD = '#ffcf4d';

// 귀여운 큰 눈 두 개. iris(눈동자 색)를 주면 색 테두리가 있는 눈이 됩니다.
function cuteEyes(lx, rx, y, s, iris) {
  let out = '';
  for (const x of [lx, rx]) {
    out += blob(x, y, s, s, INK, 2);
    if (iris) out += blob(x + 1, y + 1, s - 2, s - 2, iris, 1) + rect(x + 2, y + 2, s - 4, s - 4, INK);
    out += rect(x + 1, y + 1, 2, 2, '#fff') + rect(x + s - 2, y + s - 3, 1, 1, '#fff');
  }
  return out;
}

const monsters = {
  dino: {
    name: '공룡', line: '쿵쿵 뛰어다니는 아기 티라노', face: '0 1 32 28',
    draw() {
      const G = '#5cc463', D = '#3f9a4a', P = '#ffa53d';
      return {
        body: figure([
          [26, 12, 4, 4, P], [27, 10, 2, 2, P], [32, 15, 4, 4, P], [33, 13, 2, 2, P], [37, 20, 4, 4, P], [38, 18, 2, 2, P], // 등판
          [32, 28, 12, 7, G, 2], [42, 24, 5, 6, G, 1],          // 꼬리
          [14, 16, 26, 20, G, 5],                                // 몸통
          [16, 34, 8, 9, G, 1], [30, 34, 8, 9, G, 1],            // 다리
          [2, 4, 28, 20, G, 6]                                   // 큰 머리
        ]) + blob(17, 22, 18, 12, '#fff0b3', 3) +
          rect(20, 6, 3, 2, D) + rect(25, 9, 2, 2, D) + rect(36, 26, 3, 2, D) +
          rect(15, 42, 2, 1, BONE) + rect(19, 42, 2, 1, BONE) + rect(29, 42, 2, 1, BONE) + rect(33, 42, 2, 1, BONE) +
          rect(4, 17, 3, 1, PINK) + rect(24, 17, 3, 1, PINK),
        eyes: cuteEyes(7, 18, 9, 7),
        mouth: rect(10, 19, 10, 2, '#5a1a2a') + rect(9, 18, 1, 1, '#5a1a2a') + rect(20, 18, 1, 1, '#5a1a2a') +
          rect(13, 20, 4, 1, '#ff7b8a') + rect(11, 19, 1, 1, BONE) + rect(18, 19, 1, 1, BONE),
        paw: figure([[7, 26, 7, 4, G, 1]]) + rect(5, 26, 2, 1, BONE) + rect(5, 28, 2, 1, BONE)
      };
    }
  },
  kaiju: {
    name: '괴수왕', line: '등지느러미가 빛나는 바다 괴수', face: '0 1 30 24',
    draw() {
      const K = '#4f6079', D = '#38465c';
      return {
        body: figure([
          [27, 5, 5, 6, '.fin'], [28, 2, 3, 3, '.fin'], [32, 10, 5, 6, '.fin'], [33, 7, 3, 3, '.fin'],
          [36, 16, 5, 6, '.fin'], [37, 13, 3, 3, '.fin'], [39, 23, 4, 5, '.fin'],                    // 빛나는 등지느러미
          [30, 34, 14, 6, K, 2], [42, 29, 5, 7, K, 1],          // 꼬리
          [13, 13, 25, 25, K, 5],                                // 몸통
          [14, 36, 9, 7, K, 1], [28, 36, 9, 7, K, 1],            // 다리
          [1, 11, 8, 8, K, 3],                                   // 주둥이
          [4, 3, 22, 18, K, 6]                                   // 머리
        ]) + blob(17, 19, 16, 18, '#a9b8cc', 3) +
          rect(18, 23, 14, 1, '#8597b0') + rect(18, 27, 14, 1, '#8597b0') + rect(18, 31, 14, 1, '#8597b0') +
          rect(10, 5, 2, 1, D) + rect(16, 4, 3, 1, D) + rect(36, 30, 3, 1, D) +
          rect(6, 7, 3, 1, INK) + rect(9, 8, 3, 1, INK) + rect(16, 8, 3, 1, INK) + rect(19, 7, 3, 1, INK) +
          rect(13, 42, 2, 1, BONE) + rect(18, 42, 2, 1, BONE) + rect(27, 42, 2, 1, BONE) + rect(32, 42, 2, 1, BONE) +
          rect(3, 15, 2, 1, PINK) + rect(22, 15, 3, 1, PINK),
        eyes: cuteEyes(6, 16, 9, 6, '#ffd23f'),
        mouth: rect(3, 17, 9, 2, '#2a1420') + rect(5, 18, 4, 1, '.fin') + rect(4, 17, 1, 2, BONE) + rect(10, 17, 1, 2, BONE),
        paw: figure([[8, 22, 7, 4, K, 1]]) + rect(6, 22, 2, 1, BONE) + rect(6, 24, 2, 1, BONE)
      };
    }
  },
  demon: {
    name: '마왕', line: '높은 망토 깃을 세운 꼬마 마왕', face: '0 0 32 27',
    draw() {
      const SKIN = '#3b4266', CAPE = '#1f2233', RED = '#d0343f';
      return {
        body: figure([
          [1, 11, 6, 13, RED, 1], [25, 11, 7, 13, RED, 1],       // 세운 망토 깃(머리 뒤)
          [5, 5, 3, 4, BONE], [3, 2, 3, 4, BONE], [2, 0, 2, 3, BONE],       // 왼쪽 뿔(위로 휘어짐)
          [23, 5, 3, 4, BONE], [25, 2, 3, 4, BONE], [27, 0, 2, 3, BONE],    // 오른쪽 뿔
          [8, 18, 32, 24, CAPE, 4],                              // 망토 몸통
          [14, 40, 7, 3, CAPE], [27, 40, 7, 3, CAPE],            // 발
          [5, 6, 21, 17, SKIN, 6]                                // 얼굴
        ]) + rect(33, 21, 5, 19, RED) + rect(30, 24, 3, 16, '#a0222d') +       // 망토 안감
          rect(14, 23, 4, 3, GOLD) + rect(15, 24, 2, 1, '#ff4d6d') +           // 망토 브로치
          rect(11, 4, 9, 2, GOLD) + rect(11, 2, 1, 2, GOLD) + rect(15, 1, 1, 3, GOLD) + rect(19, 2, 1, 2, GOLD) + rect(15, 4, 1, 1, '#ff4d6d') + // 작은 왕관
          rect(7, 8, 4, 1, INK) + rect(20, 8, 4, 1, INK) +                    // 치켜 올라간 눈썹
          rect(7, 17, 2, 1, '#c86b8f') + rect(22, 17, 2, 1, '#c86b8f'),
        eyes: cuteEyes(8, 17, 9, 7, '#ffd23f'),
        mouth: rect(11, 19, 9, 1, '#14101c') + rect(10, 18, 1, 1, '#14101c') + rect(20, 18, 1, 1, '#14101c') +
          rect(12, 20, 1, 1, BONE) + rect(18, 20, 1, 1, BONE),
        paw: figure([[6, 25, 7, 5, SKIN, 1]]) + rect(12, 25, 1, 5, GOLD) + rect(4, 25, 2, 1, BONE) + rect(4, 27, 2, 1, BONE) + rect(4, 29, 2, 1, BONE)
      };
    }
  },
  god: {
    name: '신', line: '번개 지팡이를 든 수염 신', face: '1 0 30 30',
    draw() {
      const SKIN = '#ffd9b5', ROBE = '#fff6dc', WHITE = '#ffffff';
      let sash = '';
      for (let i = 0; i < 9; i++) sash += rect(12 + i * 2, 24 + i * 2, 3, 2, GOLD);
      return {
        body: `<g class="halo">${blob(0, 0, 34, 30, '#fff3b0', 10) + blob(3, 2, 28, 25, '#fff9d6', 8)}</g>` + // 머리 뒤 빛 원반
          figure([
            [9, 22, 26, 19, ROBE, 4],                            // 옷
            [3, 37, 14, 7, WHITE, 3], [14, 38, 18, 6, WHITE, 2], [29, 37, 13, 7, WHITE, 3], // 구름
            [6, 5, 20, 16, SKIN, 6],                             // 얼굴
            [5, 3, 22, 6, WHITE, 3],                             // 흰 머리
            [6, 16, 20, 14, WHITE, 5]                            // 풍성한 수염
          ]) + sash + rect(8, 6, 16, 1, GOLD) + rect(15, 5, 2, 1, '#7ff0ff') +   // 금 머리띠와 보석
          rect(8, 8, 5, 1, '#e6e6e6') + rect(19, 8, 5, 1, '#e6e6e6') +            // 하얀 눈썹
          rect(10, 16, 5, 2, '#eeeeee') + rect(17, 16, 5, 2, '#eeeeee') +         // 콧수염
          rect(7, 14, 3, 1, '#ffaebd') + rect(22, 14, 3, 1, '#ffaebd'),
        eyes: cuteEyes(9, 17, 9, 6),
        mouth: rect(14, 19, 4, 2, '#8a4a3a'),
        paw: rect(3, 7, 2, 34, GOLD) +                                           // 지팡이
          figure([[3, 0, 3, 1, '#ffe14d'], [2, 1, 3, 1, '#ffe14d'], [1, 2, 3, 1, '#ffe14d'], [1, 3, 5, 1, '#ffe14d'],
            [3, 4, 3, 1, '#ffe14d'], [2, 5, 3, 1, '#ffe14d'], [1, 6, 3, 1, '#ffe14d']]) + // 번개 모양 지팡이 머리
          figure([[6, 25, 6, 5, SKIN, 1]])
      };
    }
  }
};

// 고른 괴물을 기억합니다. 저장된 값이 이상하면 공룡으로 시작합니다.
const monsterKey = 'quiet-city-monster';
let monsterKind = 'dino';
try { if (monsters[localStorage.getItem(monsterKey)]) monsterKind = localStorage.getItem(monsterKey); } catch { /* 기본 괴물을 씁니다. */ }

function monsterParts(kind) {
  const p = monsters[kind].draw();
  // .turn은 걸어가는 방향으로 몸을 돌리고, .beast는 걸음·숨쉬기·내려치기를 맡습니다.
  return `<g class="turn"><g class="beast">${p.body}<g class="beast-eyes">${p.eyes}</g><g class="beast-mouth">${p.mouth}</g><g class="paw">${p.paw}</g></g></g>`;
}

// 얼굴 부분만 잘라 보여 주는 작은 그림(프로필, 고르기 버튼에 씁니다)
function monsterFace(kind) {
  return `<svg class="face" viewBox="${monsters[kind].face}" shape-rendering="crispEdges" aria-hidden="true">${monsterParts(kind)}</svg>`;
}

function drawMonster() {
  $('monster').innerHTML = svg(48, 44, monsterParts(monsterKind));
  $('monster').setAttribute('aria-label', '소음 괴물: ' + monsters[monsterKind].name);
  $('avatarSmall').innerHTML = monsterFace(monsterKind);
  $('avatarBig').innerHTML = monsterFace(monsterKind);
  $('monsterName').textContent = monsters[monsterKind].name;
}

// 괴물 고르기 버튼 네 개를 만들고, 누르면 바로 바꿔 그립니다.
function drawPicker() {
  const list = $('monsterPicker');
  list.replaceChildren();
  for (const [kind, m] of Object.entries(monsters)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pick';
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', String(kind === monsterKind));
    button.innerHTML = `<span class="pick-face">${monsterFace(kind)}</span><strong></strong><small></small>`;
    button.querySelector('strong').textContent = m.name;
    button.querySelector('small').textContent = m.line;
    button.addEventListener('click', () => {
      monsterKind = kind;
      try { localStorage.setItem(monsterKey, kind); } catch { /* 이번 화면에서만 바뀝니다. */ }
      drawMonster();
      drawPicker();
      list.querySelector('[aria-checked="true"]').focus();
    });
    list.append(button);
  }
}

// ── 도감에 쓰는 저장 칸 ─────────────────────────────────────
// 도착한 시대, 만난 괴물, 받은 배지를 '처음 얻은 날짜'와 함께 기억합니다.
const dexKey = 'quiet-city-dex';
let landmarkArt = {};      // 시대 건축물 그림(도감 썸네일에도 씁니다)
let currentTask = null;    // 이번 집중에서 고른 할 일 id
let sessionVisits = 0;     // 이번 집중에서 괴물이 찾아온 횟수
let dexReady = false;      // 도감 화면을 그릴 준비가 끝났는지(파일 맨 아래에서 true)
function readDex() {
  try {
    const saved = JSON.parse(localStorage.getItem(dexKey));
    if (saved && typeof saved === 'object') return { eras: saved.eras || {}, monsters: saved.monsters || {}, badges: saved.badges || {} };
  } catch { /* 처음부터 모읍니다. */ }
  return { eras: {}, monsters: {}, badges: {} };
}
const dex = readDex();

// 새로 얻었을 때만 저장하고 true를 돌려줍니다. 장면 위에 "도감 등록" 알림을 띄웁니다.
function unlock(group, key, label) {
  if (dex[group][key]) return false;
  dex[group][key] = new Date().toISOString();
  try { localStorage.setItem(dexKey, JSON.stringify(dex)); } catch { /* 이번 화면에서만 기억합니다. */ }
  if (label) showToast('도감에 등록! ' + label);
  if (dexReady) renderDex();
  return true;
}

function showToast(text) {
  $('cityToast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('cityToast').textContent = ''; }, 2600);
}

// 시대마다 오른쪽 뒤편에 서 있는 큰 건축물입니다. (가로 80칸, 세로 46칸)
function drawLandmarks() {
  const sand = '#f5d58a', sandShade = '#d9a85f';
  const ancient =
    stairs(16, 46, 13, INK) + stairs(16, 46, 12, sand, sandShade) +
    stairs(48, 46, 25, INK) + stairs(48, 46, 24, sand, sandShade) +
    figure([[71, 20, 5, 26, '#f5d58a']]) + rect(74, 20, 2, 26, '#d9a85f') + stairs(73, 20, 4, INK) + stairs(73, 20, 3, '#ffd23f') +
    `<g class="birds">${rect(20, 10, 1, 1, INK) + rect(21, 11, 1, 1, INK) + rect(22, 10, 1, 1, INK) +
      rect(28, 6, 1, 1, INK) + rect(29, 7, 1, 1, INK) + rect(30, 6, 1, 1, INK)}</g>`;

  const merlons = [];
  for (let x = 8; x < 72; x += 4) merlons.push([x, 29, 2, 3, '#a3a9b3']);
  const medieval =
    figure([...merlons, [8, 32, 64, 14, '#a3a9b3'], [10, 18, 10, 28, '#8d939e'], [60, 18, 10, 28, '#8d939e'], [32, 12, 16, 34, '#b3b8c2']]) +
    stairs(15, 18, 8, INK) + stairs(15, 18, 7, '#c0473b', '#8f2c34') +
    stairs(65, 18, 8, INK) + stairs(65, 18, 7, '#c0473b', '#8f2c34') +
    stairs(40, 12, 10, INK) + stairs(40, 12, 9, '#c0473b', '#8f2c34') +
    rect(36, 38, 8, 8, '#3b2b2a') + rect(37, 37, 6, 1, '#3b2b2a') +
    rect(14, 24, 2, 3, INK) + rect(64, 24, 2, 3, INK) + rect(39, 18, 2, 3, INK) +
    rect(40, 0, 1, 4, INK) + `<g class="banner">${rect(41, 0, 4, 2, '#ffd23f')}</g>`;

  let saw = '';
  for (let i = 0; i < 3; i++) for (let r = 0; r < 6; r++) saw += rect(4 + i * 15, 29 - r, 14 - r * 2, 1, '#8c4a37');
  let factoryWindows = '';
  for (let x = 7; x < 48; x += 5) factoryWindows += rect(x, 35, 3, 4, '.w');
  const industrial =
    figure([[4, 30, 46, 16, '#b5654a'], [54, 10, 5, 36, '#9c4a3a'], [64, 16, 5, 30, '#9c4a3a'], [72, 26, 7, 20, '#7a8a99', 1]]) +
    saw + factoryWindows + rect(54, 14, 5, 1, '#fff1d0') + rect(64, 20, 5, 1, '#fff1d0') +
    `<g class="smoke">${blob(53, 4, 6, 4, '#e8e4da', 1) + blob(58, 0, 8, 4, '#d9d4c7', 1) + blob(64, 10, 6, 4, '#e8e4da', 1)}</g>`;

  const towers = [[4, 20, 12, 26, '#6f8fb5'], [18, 8, 10, 38, '#5b7aa3'], [30, 16, 14, 30, '#7fa7c9'], [46, 4, 9, 42, '#4f6d96'], [57, 22, 12, 24, '#8fb8d6'], [70, 14, 9, 32, '#6f8fb5']];
  let bands = '';
  for (const [x, y, w, h] of towers) for (let yy = y + 2; yy < y + h - 7; yy += 3) bands += rect(x + 2, yy, w - 4, 1, '.w');
  const modern =
    figure(towers) + bands + rect(50, 0, 1, 4, INK) + rect(50, 0, 1, 1, '.beacon') +
    rect(0, 40, 80, 2, '#3a3f58') + rect(10, 42, 2, 4, INK) + rect(40, 42, 2, 4, INK) + rect(70, 42, 2, 4, INK) +
    `<g class="train">${figure([[2, 36, 16, 4, '#ef5a43', 1]]) + rect(4, 37, 2, 1, '#cfe8f5') + rect(8, 37, 2, 1, '#cfe8f5') + rect(12, 37, 2, 1, '#cfe8f5')}</g>`;

  const spires = [[10, 18, 10, 28, '#3fa9a0', 2], [22, 26, 8, 20, '#5fd3c4', 1], [34, 32, 13, 14, '#3fa9a0'], [36, 20, 9, 26, '#5fd3c4'], [38, 6, 5, 40, '#8ff0e0'], [56, 14, 9, 32, '#5fd3c4', 2], [68, 24, 10, 22, '#3fa9a0', 1]];
  let glow = '';
  for (const [x, y, w, h] of spires) for (let yy = y + 3; yy < y + h - 2; yy += 4) glow += rect(x + 2, yy, w - 4, 1, '.w');
  const future =
    figure(spires) + glow + rect(40, 0, 1, 6, '#b8fff1') +
    `<g class="ring">${rect(28, 12, 25, 1, '#b8fff1') + rect(28, 16, 25, 1, '#b8fff1') + rect(27, 13, 1, 3, '#b8fff1') + rect(53, 13, 1, 3, '#b8fff1')}</g>` +
    `<g class="shuttle">${figure([[4, 4, 8, 3, '#e8f1ff', 1]]) + rect(1, 5, 2, 1, '#ffd23f') + rect(9, 5, 1, 1, '#3fa9a0')}</g>`;

  landmarkArt = { ancient, medieval, industrial, modern, future };
  $('landmarks').innerHTML = svg(80, 46, [['ancient', ancient], ['medieval', medieval], ['industrial', industrial], ['modern', modern], ['future', future]]
    .map(([key, art]) => `<g class="epoch ${key}">${art}</g>`).join(''));
}

// 해(밤에는 달), 구름, 별, 계단 모양 언덕입니다.
function drawSky() {
  $('sun').innerHTML = svg(12, 12, blob(2, 2, 8, 8, '.sun-core', 2) +
    rect(5, 0, 2, 1, '.sun-ray') + rect(5, 11, 2, 1, '.sun-ray') + rect(0, 5, 1, 2, '.sun-ray') + rect(11, 5, 1, 2, '.sun-ray'));
  const cloud = svg(16, 6, blob(0, 2, 16, 4, '.puff', 1) + blob(4, 0, 7, 4, '.puff', 1));
  document.querySelectorAll('.cloud').forEach(c => { c.innerHTML = cloud; });

  let stars = '';
  for (let i = 0; i < 46; i++) stars += rect(Math.floor(fixedRandom(i) * 160), Math.floor(fixedRandom(i + 99) * 40), 1, 1, i % 5 ? '.star' : '.star twinkle');
  $('stars').innerHTML = svg(160, 60, stars, 'preserveAspectRatio="xMidYMin slice"');

  // 사인 곡선 두 개를 더해 높낮이를 정하고, 2칸씩 끊어서 계단처럼 보이게 합니다.
  let far = '', near = '';
  for (let x = 0; x < 160; x += 2) {
    const a = Math.round(10 + Math.sin(x / 11) * 5 + Math.sin(x / 4.7) * 2);
    const b = Math.round(18 + Math.sin(x / 8 + 2) * 4 + Math.sin(x / 3.1) * 1.5);
    far += rect(x, a, 2, 30 - a, '.hill-far');
    near += rect(x, b, 2, 30 - b, '.hill-near');
  }
  $('hills').innerHTML = svg(160, 30, far + near, 'preserveAspectRatio="xMidYMax slice"');
}

// 길가 풍경(나무·가로등, 분수 공원, 사람·자동차)입니다. 건물 수가 늘면 CSS가 하나씩 보여 줍니다.
function drawStreet() {
  const trees =
    rect(5, 8, 2, 4, '#6b4226') + figure([[2, 2, 8, 7, '#3f9a4a', 2]]) + rect(4, 3, 2, 1, '#6fcf5f') +
    rect(15, 9, 2, 3, '#6b4226') + figure([[13, 4, 6, 6, '#3f9a4a', 2]]) + rect(14, 5, 2, 1, '#6fcf5f') +
    rect(24, 3, 1, 9, INK) + rect(23, 2, 3, 1, INK) + rect(25, 3, 1, 1, '#ffd23f');
  const park =
    figure([[36, 9, 16, 3, '#8fb8d6', 1]]) +
    `<g class="jet">${rect(43, 3, 2, 6, '#cfe8f5') + rect(41, 4, 1, 1, '#cfe8f5') + rect(46, 4, 1, 1, '#cfe8f5') + rect(40, 6, 1, 1, '#cfe8f5') + rect(47, 6, 1, 1, '#cfe8f5')}</g>`;
  const traffic =
    `<g class="walker">${rect(58, 5, 2, 2, '#f1c27d') + rect(58, 7, 2, 3, '#3a7bd5') + rect(58, 10, 1, 2, INK) + rect(59, 10, 1, 2, INK)}</g>` +
    `<g class="car">${figure([[66, 8, 11, 3, '#ef5a43', 1], [68, 6, 6, 2, '#ef5a43']]) + rect(69, 6, 3, 1, '#cfe8f5') + rect(67, 11, 2, 1, INK) + rect(74, 11, 2, 1, INK)}</g>`;
  $('street').innerHTML = svg(90, 12, `<g class="trees">${trees}</g><g class="park">${park}</g><g class="traffic">${traffic}</g>`);
}

$('logo').innerHTML = pixelText('SILENT CITY?!', '#f2502a');
setPixel('timer', '00:00');
drawSky();
drawLandmarks();
drawStreet();
drawMonster();
drawPicker();

function formatTime(seconds) {
  const total = Math.floor(seconds);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
function lotRandom(number, detail) {
  const value = Math.sin((number + citySeed) * 127.1 + detail * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

// 앞줄과 가운데 줄은 그대로 두고, 먼 줄에는 가장 최근에 지은 구역을 보여 줍니다.
function lotPosition(number) {
  const row = Math.min(2, Math.floor((number - 1) / columns));
  const column = (number - 1) % columns;
  const pitch = Math.min(52, (sceneWidth - 112) / columns);
  return { row, x: 9 + column * pitch + row * 5, y: 36 + row * 26 };
}

function placeLot(node, number) {
  const {row, x, y} = lotPosition(number);
  node.style.left = x + 'px';
  node.style.bottom = y + 'px';
  node.dataset.row = row;
}

// 건물 종류마다 지붕과 창문 모양이 다른 픽셀 그림입니다. w, h는 칸 수이고 roof는 벽 위로 올라가는 칸 수입니다.
function buildingArt(kind, w, h) {
  const roof = {house: Math.ceil(w / 2) + 1, shop: 0, flats: 1, tower: 5}[kind];
  const top = roof, bottom = roof + h, cx = Math.floor(w / 2);
  let art = figure([[1, top + 1, w - 2, h, '.wall']]) + rect(w - 3, top + 1, 2, h - 1, 'rgba(0,0,0,.18)');
  if (kind === 'house') {
    art += stairs(cx, top + 2, roof + 1, INK) + stairs(cx, top + 1, roof, '#b8473a', '#8f2c34');
    if (h >= 8) art += rect(2, top + 4, 2, 2, '.w') + rect(w - 4, top + 4, 2, 2, '.w');
    art += rect(cx - 1, bottom - 3, 2, 3, '#5b3a29');
  } else if (kind === 'shop') {
    for (let x = 0; x < w; x++) art += rect(x, top + 2, 1, 2, x % 2 ? '#fff1d0' : '#ef5a43');
    if (h >= 10) art += rect(2, top + 6, w - 4, 2, '.w');
    for (let y = top + 10; y < bottom - 5; y += 3) art += rect(2, y, 2, 2, '.w') + rect(w - 4, y, 2, 2, '.w');
    art += rect(cx - 1, bottom - 3, 2, 3, '#5b3a29');
  } else if (kind === 'flats') {
    art += rect(0, 0, w, 1, INK);
    for (let y = top + 3; y < bottom - 2; y += 3) for (let x = 2; x <= w - 4; x += 3) art += rect(x, y, 2, 2, '.w');
  } else {
    art += rect(cx, 0, 1, roof, INK) + rect(cx, 0, 1, 1, '.beacon') + rect(2, roof - 1, w - 4, 1, INK);
    for (let y = top + 3; y < bottom - 2; y += 2) art += rect(2, y, w - 4, 1, '.w');
  }
  return { art: svg(w, bottom, art), height: bottom };
}

function makeBuilding(number) {
  const kind = number <= 3 ? 'house' : number <= 8 ? 'shop' : number <= 15 ? 'flats' : 'tower';
  const base = {house: 6, shop: 10, flats: 15, tower: 19}; // 벽 높이(칸)
  const colors = ['#e2725b', '#f2c14e', '#7fb069', '#8fb8d6', '#d9b48f', '#e89a5d'];
  const w = 7 + Math.floor(lotRandom(number, 2) * 3);
  const {art, height} = buildingArt(kind, w, base[kind] + Math.floor(lotRandom(number, 3) * 7));
  const node = document.createElement('div');
  node.className = 'building ' + kind;
  node.style.setProperty('--facade', colors[Math.floor(lotRandom(number, 1) * colors.length)]);
  node.style.width = w * BLOCK + 'px';
  node.style.height = height * BLOCK + 'px';
  node.innerHTML = art;
  return node;
}

// 흔들림과 먼지는 화면 효과입니다. 기록에 쓰는 건물 수는 바꾸지 않습니다.
// fill이 'none'이면 기다리는 동안(delay)에는 원래 모션(걸음 등)이 그대로 보입니다.
function effect(node, frames, duration, delay = 0, fill = 'backwards') {
  if (reducedMotion.matches) return;
  return node.animate(frames, {duration, delay, easing: 'ease-in-out', fill});
}

// 건물이 무너지는 순서: 하얗게 번쩍 → 좌우로 흔들림 → 계단식으로 땅속에 가라앉음.
// 동시에 벽돌 조각이 포물선으로 튀고, 바닥에서 먼지가 피어오릅니다.
function collapse(node) {
  if (reducedMotion.matches) return node.remove();
  const left = parseFloat(node.style.left), bottom = parseFloat(node.style.bottom);
  const w = node.offsetWidth, h = node.offsetHeight;
  const color = node.style.getPropertyValue('--facade') || '#c98269';
  node.animate([{filter: 'brightness(2.4)'}, {filter: 'none'}], {duration: 140});
  node.animate([{transform: 'translateX(0)'}, {transform: 'translateX(-4px)'}, {transform: 'translateX(4px)'},
    {transform: 'translateX(-3px)'}, {transform: 'translateX(0)'}], {duration: 220, easing: 'steps(4, end)'});
  // 아래로 내려가는 만큼 아래쪽을 잘라 내서, 땅에 빨려 들어가는 것처럼 보입니다.
  const sink = node.animate([{transform: 'translateY(0)', clipPath: 'inset(0 0 0 0)'},
    {transform: `translateY(${h}px)`, clipPath: `inset(0 0 ${h}px 0)`}],
    {duration: 560, delay: 200, easing: 'steps(7, end)', fill: 'forwards'});
  sink.finished.then(() => node.remove(), () => node.remove());

  for (let i = 0; i < 9; i++) {
    const chip = document.createElement('i');
    const r1 = Math.random(), r2 = Math.random();
    chip.className = 'chip';
    chip.style.left = left + w * r1 + 'px';
    chip.style.bottom = bottom + h * (.35 + .6 * r2) + 'px';
    chip.style.background = i % 3 ? color : INK;
    $('scene').append(chip);   // 괴물보다 앞에 보이도록 장면 맨 위 층에 붙입니다.
    const dx = (r1 - .5) * 110, up = 24 + r2 * 46;
    chip.animate([{transform: 'translate(0, 0)'}, {transform: `translate(${dx * .55}px, ${-up}px)`, offset: .4},
      {transform: `translate(${dx}px, ${h * .45 + 30}px)`, opacity: 0}],
      {duration: 650 + r2 * 250, easing: 'cubic-bezier(.25,.6,.45,1)'}).finished.then(() => chip.remove());
  }
  for (let i = 0; i < 3; i++) {
    const dust = document.createElement('span');
    dust.className = 'dust';
    dust.style.left = left - 8 + i * (w / 2) + 'px';
    dust.style.bottom = bottom - 2 + 'px';
    $('scene').append(dust);
    dust.animate([{opacity: 0, transform: 'scale(.5)'}, {opacity: 1, transform: 'scale(1)', offset: .25},
      {opacity: 0, transform: 'translateY(-20px) scale(1.7)'}],
      {duration: 800, delay: 180 + i * 70, easing: 'steps(5, end)', fill: 'backwards'}).finished.then(() => dust.remove());
  }
}

// 괴물이 서야 할 자리: 앞발 끝(그림 왼쪽 5칸)이 건물 가운데쯤에 닿게 섭니다. 늘 땅 위에 섭니다.
let walkTimer;
function aimMonster(number, width) {
  const monster = $('monster');
  const node = visibleLots.get(number);
  const u = monster.offsetWidth / 48;
  const {x} = lotPosition(Math.max(1, number));
  const target = Math.max(0, Math.min(x + (width || (node ? node.offsetWidth : 32)) * .55 - 5 * u, sceneWidth - monster.offsetWidth - 6));
  const from = parseFloat(monster.style.left) || 0;
  monster.style.bottom = '32px';
  if (Math.abs(target - from) < 2) return 0;
  monster.style.left = target + 'px';
  // 보이는 동안에만 걸음 모션을 붙입니다. 오른쪽으로 갈 때는 몸을 돌립니다.
  if (!monster.classList.contains('arriving')) return 0;
  monster.classList.toggle('facing-right', target > from);
  monster.classList.add('walking');
  clearTimeout(walkTimer);
  walkTimer = setTimeout(() => monster.classList.remove('walking', 'facing-right'), 650);
  return 650;
}

// 내려치기: 걸어가기 → 팔을 뒤로 젖히기 → 내려치기 → 맞는 순간 화면이 흔들리고 건물이 무너짐
function strike(node, number) {
  const monster = $('monster');
  const walk = aimMonster(number, node.offsetWidth);
  const hit = walk + 240;
  strikeUntil = performance.now() + hit + 500;
  effect(monster.querySelector('.beast'), [{transform: 'none'}, {transform: 'translate(2px, 0) rotate(5deg)', offset: .5},
    {transform: 'translate(-2px, 1px) rotate(-6deg)', offset: .72}, {transform: 'none'}], 460, walk, 'none');
  effect(monster.querySelector('.paw'), [{transform: 'none'}, {transform: 'translate(3px, -4px) rotate(-25deg)', offset: .5},
    {transform: 'translate(-5px, 3px)', offset: .72}, {transform: 'none'}], 460, walk, 'none');
  setTimeout(() => {
    effect($('scene'), [{transform: 'translate(0, 0)'}, {transform: 'translate(-4px, 3px)'}, {transform: 'translate(3px, -2px)'},
      {transform: 'translate(-2px, 1px)'}, {transform: 'translate(0, 0)'}], 260);
    collapse(node);
  }, reducedMotion.matches ? 0 : hit);
}

// 건물 수로 시대를 정하므로 건물이 무너질 때도 배경과 안내가 함께 바뀝니다.
const eras = [
  { key: 'ancient', name: '고대 시대', from: 0 },
  { key: 'medieval', name: '중세 시대', from: 5 },
  { key: 'industrial', name: '산업 시대', from: 10 },
  { key: 'modern', name: '현대 도시', from: 15 },
  { key: 'future', name: '미래 도시', from: 20 }
];

function paintEra(count) {
  const index = eras.filter(era => count >= era.from).length - 1;
  const era = eras[index];
  const scene = $('scene');
  if (scene.dataset.era !== era.key) {
    const transitioning = Boolean(scene.dataset.era);
    scene.dataset.era = era.key;
    unlock('eras', era.key, index ? era.name : '');
    $('eraName').textContent = era.name;
    Array.from($('eraTrack').children).forEach((step, i) => {
      step.classList.toggle('reached', i <= index);
      if (i === index) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    });
    if (transitioning) effect($('eraName'), [{opacity: 0, transform: 'translateY(7px)'}, {opacity: 1, transform: 'none'}], 550);
  }
  const next = eras[index + 1];
  $('eraNext').textContent = next ? next.name + '까지 ' + (next.from - count) + '채' : '모든 시대에 도착했어요';
}

function renderBuildings() {
  const scene = $('scene');
  // 다른 화면에서 공부하는 동안에도 마지막 장면 너비로 도시를 계산합니다.
  const width = scene.clientWidth || sceneWidth;
  const layoutChanged = width !== sceneWidth || columns === 0;
  sceneWidth = width;
  columns = Math.max(1, Math.floor((width - 112) / 40));
  const previous = drawnBuildings;
  const changed = previous !== buildings;
  if (changed || layoutChanged) {
    paintEra(buildings);
    const wanted = new Set();
    for (let n = 1; n <= Math.min(buildings, columns * 2); n++) wanted.add(n);
    for (let n = Math.max(columns * 2 + 1, buildings - columns + 1); n <= buildings; n++) wanted.add(n);
    for (const [n, node] of visibleLots) {
      if (wanted.has(n)) continue;
      visibleLots.delete(n);
      if ((loud || scene.classList.contains('noisy')) && n === previous && previous === buildings + 1 && !layoutChanged) {
        strike(node, n);
      } else node.remove();
    }
    for (const n of wanted) {
      let node = visibleLots.get(n);
      if (!node) {
        node = makeBuilding(n);
        if (n === buildings && n > previous && !reducedMotion.matches) node.classList.add('rising');
        visibleLots.set(n, node);
        $('buildings').append(node);
      }
      placeLot(node, n);
    }
    const reward = rewards.filter(([n]) => previous < n && buildings >= n).pop();
    if (buildings === 0 || buildings < previous) $('cityToast').textContent = '';
    if (reward) {
      $('cityToast').textContent = reward[1];
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { $('cityToast').textContent = ''; }, 2400);
    }
    for (const [n] of rewards) scene.classList.toggle('level-' + n, buildings >= n);
    drawnBuildings = buildings;
    setPixel('buildingCount', String(buildings));
    $('sceneCaption').textContent = buildings ? `차곡차곡 자라는 중 · 건물 ${buildings}채` : '첫 번째 건물을 기다리고 있어요';
  }
  if (performance.now() >= strikeUntil) aimMonster(buildings);
  const site = $('worksite');
  site.hidden = !running || loud;
  if (!site.hidden) {
    placeLot(site, buildings + 1);
    site.style.setProperty('--built', 0.18 + 0.82 * quietTime / level.grow);
  }
}

function showMonster(awake, volume = 0) {
  const scene = $('scene');
  const monster = $('monster');
  const waking = awake && !scene.classList.contains('noisy');
  const leaving = !awake && scene.classList.contains('noisy');
  scene.classList.toggle('noisy', awake);
  monster.style.setProperty('--puff', Math.min(1.13, 1 + volume / threshold() * .025));
  monster.style.setProperty('--jaw', Math.min(1.85, 1 + volume / threshold() * .16));
  if (waking) {
    sessionVisits++;
    unlock('monsters', monsterKind, monsters[monsterKind].name);
    monster.className = 'monster arriving';
    // 마지막 걸음으로 땅을 디딜 때 화면이 쿵 흔들립니다.
    effect(scene, [{transform: 'translateY(0)'}, {transform: 'translateY(4px)'}, {transform: 'translateY(-2px)'}, {transform: 'translateY(0)'}], 280, 950);
  }
  if (leaving) monster.className = 'monster leaving';
}

function getHistory() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
    if (!Array.isArray(saved)) return [];
    const recent = saved.filter(item => item && typeof item.date === 'string').slice(0, HISTORY_LIMIT);
    if (saved.length > HISTORY_LIMIT) {
      // 이전 버전에 쌓인 긴 기록도 처음 읽을 때 정리합니다.
      try { localStorage.setItem(storageKey, JSON.stringify(recent)); } catch { /* 읽은 기록은 표시합니다. */ }
    }
    return recent;
  } catch { return []; }
}
const recordsPerPage = 5;
let recordPage = 0;
function renderHistory() {
  const list = $('historyList');
  list.replaceChildren();
  const history = getHistory();
  const pages = Math.ceil(history.length / recordsPerPage);
  recordPage = Math.min(recordPage, Math.max(0, pages - 1));
  $('recordPager').hidden = pages <= 1;
  $('pageNumber').textContent = pages ? (recordPage + 1) + ' / ' + pages : '';
  $('olderBack').disabled = recordPage === 0;
  $('olderNext').disabled = recordPage + 1 >= pages;
  $('clearHistory').disabled = history.length === 0;
  if (!history.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '아직 기록이 없어요. 첫 번째 도시를 만들어 볼까요?';
    list.appendChild(empty);
    return;
  }
  history.slice(recordPage * recordsPerPage, (recordPage + 1) * recordsPerPage).forEach((item) => {
    const row = document.createElement('div');
    row.className = 'history-item';
    const info = document.createElement('div');
    const date = document.createElement('div');
    date.className = 'history-date';
    date.textContent = new Date(item.date).toLocaleString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const detail = document.createElement('div');
    detail.className = 'history-detail';
    detail.textContent = `집중 시간 ${formatTime(item.elapsed)}` + (LEVELS[item.level] ? ` · ${LEVELS[item.level].name}` : '') +
      (item.taskTitle ? ` · ${item.taskTitle}` : '');
    const count = document.createElement('div');
    count.className = 'history-count';
    count.textContent = `건물 ${item.buildings}채`;
    info.append(date, detail);
    row.append(info, count);
    list.appendChild(row);
  });
}
function setNotice(message, error = false) {
  $('notice').textContent = message;
  $('notice').classList.toggle('error', error);
}
function stopAudio() {
  clearInterval(interval);
  cancelAnimationFrame(animation);
  animation = null;
  if (track) track.removeEventListener('ended', disconnected);
  track = null;
  if (stream) stream.getTracks().forEach(track => track.stop());
  if (audioContext && audioContext.state !== 'closed') audioContext.close();
  stream = null;
  audioContext = null;
}
// 실제로 흐른 시간을 더합니다. 늦게 호출돼도 여러 건물과 남은 초를 모두 반영합니다.
function grow(seconds) {
  quietTime += seconds;
  const count = Math.floor((quietTime + 1e-9) / level.grow);
  buildings += count;
  quietTime = Math.max(0, quietTime - count * level.grow);
}

function damage(seconds) {
  loudTime += seconds;
  const count = Math.floor((loudTime + 1e-9) / level.hit);
  buildings = Math.max(0, buildings - count);
  loudTime = Math.max(0, loudTime - count * level.hit);
}

function advance(now) {
  const delta = (now - lastTime) / 1000;
  lastTime = now;
  elapsed = (now - startedAt) / 1000;
  if (loud) damage(delta);
  else if (loudSince === null) grow(delta);
}

function sampleSound(now) {
  analyser.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  // 공부 음악이 마이크에 들어온 몫은 빼고 잽니다. 음악은 소음이 아니니까요.
  const volume = withoutMusic(Math.sqrt(sum / samples.length));
  average = average === null ? volume : average + 0.5 * (volume - average);
  // 한 번의 기침은 지나가게 하고, 이미 깨어난 괴물은 조금 더 조용해지면 재웁니다.
  if (loud) {
    if (average < threshold() * 0.8) {
      loud = false;
      loudSince = null;
      loudTime = 0;
    }
  } else if (volume >= threshold() && average >= threshold()) {
    if (loudSince === null) loudSince = now;
    if ((now - loudSince) / 1000 >= level.confirm) {
      loud = true;
      quietTime = 0;
      damage((now - loudSince) / 1000);
    }
  } else if (loudSince !== null) {
    // 짧은 소리였다면 판정을 기다린 시간도 집중 진행도에 돌려줍니다.
    grow((now - loudSince) / 1000);
    loudSince = null;
  }
}

// 화면에 그리는 일만 다음 프레임에 맡깁니다.
function draw() {
  animation = null;
  renderBuildings();
  $('soundBar').style.width = `${Math.min(100, (average || 0) / threshold() * 35)}%`;
  $('soundBar').classList.toggle('loud', loud);
  $('soundLabel').textContent = loud ? '시끄러워요!' : '고요해요';
  $('status').textContent = loud ? '괴물이 나타났어요!' : '도시가 자라는 중';
  $('statusDot').className = loud ? 'loud' : 'active';
  showMonster(loud, average);
  setPixel('timer', formatTime(elapsed));
  const period = loud ? level.hit : level.grow;
  const progress = loud ? loudTime : quietTime;
  $('progressText').textContent = loud ? '조금 조용해지면 괴물이 돌아갈 거예요' : '다음 건물이 생기기까지';
  $('progressTime').textContent = `${Math.floor(progress)} / ${period}초`;
  $('progressBar').style.width = `${progress / period * 100}%`;
}

function tick() {
  if (!running) return;
  if (track.readyState === 'ended') return disconnected();
  const now = performance.now();
  advance(now);
  sampleSound(now);
  if (elapsed - lastSave >= 10) {
    saveRecord();
    lastSave = Math.floor(elapsed);
  }
  if (animation == null) animation = requestAnimationFrame(draw);
}

function warnBeforeLeaving(event) {
  event.preventDefault();
  event.returnValue = '';
}

function disconnected() {
  finishSession(true);
}

$('startButton').addEventListener('click', async () => {
  if (running || starting) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setNotice('마이크를 사용할 수 없어요. localhost 또는 HTTPS 주소에서 열어 주세요.', true);
    return;
  }
  starting = true;
  $('startButton').disabled = true;
  setNotice('마이크 사용 권한을 확인하고 있어요.');
  try {
    // 에코 제거를 켜 두면 스피커로 나온 공부 음악을 브라우저가 한 번 더 걸러 줍니다.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } });
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    audioContext = new AudioContextClass();
    await audioContext.resume();
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;
    audioContext.createMediaStreamSource(stream).connect(analyser);
    samples = new Float32Array(analyser.fftSize);
    buildings = 0; elapsed = 0; quietTime = 0; loudTime = 0;
    track = stream.getAudioTracks()[0];
    if (!track || track.readyState === 'ended') throw new Error('마이크 연결 종료');
    track.addEventListener('ended', disconnected);
    sessionDate = new Date().toISOString();
    currentTask = $('taskSelect').value || null;
    $('taskSelect').disabled = true;
    sessionVisits = 0;
    lastSave = 0;
    loudSince = null;
    average = null;
    loud = false;
    citySeed = Math.random();
    $('buildings').replaceChildren();
    visibleLots.clear();
    columns = 0;
    drawnBuildings = 0;
    strikeUntil = 0;
    clearTimeout(toastTimer);
    $('cityToast').textContent = '';
    running = true;
    lockLevels(true);
    $('endButton').disabled = false;
    setNotice('마이크는 소리의 크기만 확인해요. 소리는 녹음하거나 저장하지 않아요.');
    startedAt = performance.now();
    lastTime = startedAt;
    window.addEventListener('beforeunload', warnBeforeLeaving);
    interval = setInterval(tick, SAMPLE_MS);
    tick();
  } catch (error) {
    stopAudio();
    const denied = error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError';
    setNotice(denied ? '마이크 사용이 거절되었어요. 브라우저 주소창의 사이트 설정에서 마이크를 허용한 뒤 다시 시도해 주세요.' : '마이크를 시작할 수 없어요. 마이크 연결과 브라우저 설정을 확인해 주세요.', true);
    $('startButton').disabled = false;
  } finally { starting = false; }
});
// 같은 세션은 시작 날짜로 찾아 덮어씁니다. 소리 측정값은 저장하지 않습니다.
function saveRecord() {
  if (elapsed < 10) return true;
  const history = getHistory().filter(item => item.date !== sessionDate);
  const task = study.plans.find(p => p.id === currentTask);
  history.push({ date: sessionDate, elapsed: Math.floor(elapsed), buildings, level: levelKind, taskId: task ? task.id : undefined, taskTitle: task ? task.title : undefined });
  history.sort((a, b) => b.date.localeCompare(a.date));
  try {
    localStorage.setItem(storageKey, JSON.stringify(history.slice(0, HISTORY_LIMIT)));
    return true;
  } catch {
    setNotice('기록을 저장하지 못했어요. 브라우저 저장 공간 설정을 확인해 주세요.', true);
    return false;
  }
}

function finishSession(lostMic = false) {
  if (!running) return;
  running = false;
  lockLevels(false);
  if (lostMic) elapsed = (performance.now() - startedAt) / 1000;
  else advance(performance.now());
  stopAudio();
  window.removeEventListener('beforeunload', warnBeforeLeaving);
  const saved = saveRecord();
  renderHistory();
  renderBuildings();
  setPixel('timer', formatTime(elapsed));
  $('startButton').disabled = false;
  $('endButton').disabled = true;
  $('status').textContent = '집중을 마쳤어요';
  $('statusDot').className = '';
  showMonster(false);
  $('soundLabel').textContent = '측정 종료';
  $('soundBar').style.width = '0%';
  $('soundBar').classList.remove('loud');
  $('progressTime').textContent = `0 / ${level.grow}초`;
  $('progressBar').style.width = '0%';
  $('progressText').textContent = '수고했어요! 다시 시작하면 새로운 도시가 생겨요';
  if (lostMic) {
    setNotice('마이크 연결이 끊겼어요. 다시 시작해 주세요.' + (saved ? '' : ' 기록을 저장하지 못했어요.'), true);
  } else if (saved) {
    setNotice(elapsed < 10 ? '10초 이상 집중하면 기록이 남아요.' : '오늘의 도시를 기록했어요. 수고했어요!');
  }
  afterSession();
}

$('olderBack').addEventListener('click', () => { recordPage--; renderHistory(); });
$('olderNext').addEventListener('click', () => { recordPage++; renderHistory(); });
$('endButton').addEventListener('click', () => finishSession());
window.addEventListener('pagehide', () => finishSession());
$('clearHistory').addEventListener('click', () => {
  if (!window.confirm('쌓인 집중 기록을 모두 지울까요?')) return;
  try {
    localStorage.removeItem(storageKey);
    renderHistory();
  } catch {
    setNotice('기록을 지우지 못했어요. 브라우저 저장 공간 설정을 확인해 주세요.', true);
  }
});
// 난이도 버튼. 집중하는 동안에는 바꿀 수 없습니다.
function drawLevels() {
  const box = $('levelPicker');
  box.replaceChildren();
  for (const [kind, l] of Object.entries(LEVELS)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = l.name;
    button.className = 'level-' + kind;
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', String(kind === levelKind));
    button.disabled = running;
    button.addEventListener('click', () => {
      levelKind = kind;
      level = LEVELS[kind];
      try { localStorage.setItem(levelKey, kind); } catch { /* 이번 화면에서만 바뀝니다. */ }
      drawLevels();
      box.querySelector('[aria-checked="true"]').focus();
    });
    box.append(button);
  }
  $('levelHint').textContent = `${level.grow}초 조용하면 1채 · 시끄러운 ${level.hit}초마다 1채 무너져요` +
    (level.ear < 1 ? ' · 작은 소리에도 괴물이 깨요' : level.ear > 1 ? ' · 웬만한 소리는 봐줘요' : '');
  if (!running) $('progressTime').textContent = `0 / ${level.grow}초`;
}
function lockLevels(locked) {
  $('levelPicker').querySelectorAll('button').forEach(b => { b.disabled = locked; });
}

drawLevels();
renderBuildings();
renderHistory();

// 화면 너비가 바뀌면 같은 건물을 새 줄 위치에 옮깁니다.
new ResizeObserver(renderBuildings).observe($('scene'));
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) {
    for (const movement of $('scene').getAnimations({subtree: true})) {
      if (movement.effect.getTiming().iterations !== Infinity) movement.finish();
    }
  }
});

// 공부 계획과 시계는 마이크 집중 기록과 다른 칸에 저장합니다.
const studyKey = 'quiet-city-study-v1';
function freshClock(mode = 'timer', minutes = 25) {
  return { mode, minutes, spent: 0, since: null, plan: null, finished: false };
}
function validMinutes(value) {
  return Number.isInteger(value) && value >= 1 && value <= 240;
}

function readStudy() {
  try {
    const saved = JSON.parse(localStorage.getItem(studyKey));
    const plans = saved.plans.filter(p => p && typeof p.id === 'string' && typeof p.title === 'string' && validMinutes(p.minutes));
    const clock = saved.clock;
    if (clock && ['timer', 'watch'].includes(clock.mode) && validMinutes(clock.minutes) &&
        Number.isFinite(clock.spent) && clock.spent >= 0 && (clock.since === null || Number.isFinite(clock.since))) {
      return { plans, clock };
    }
    return { plans, clock: freshClock() };
  } catch { return { plans: [], clock: freshClock() }; }
}

const study = readStudy();
let clockInterval;
function saveStudy() {
  try { localStorage.setItem(studyKey, JSON.stringify(study)); }
  catch { $('planStatus').textContent = '브라우저에 공부 계획을 저장할 수 없어요.'; }
}

// 시작 시각과 지금의 차이를 써서 탭을 옮기거나 새로고침해도 시간을 이어갑니다.
function studyElapsed() {
  const c = study.clock;
  return c.spent + (c.since === null ? 0 : Math.max(0, Date.now() - c.since));
}

function updateStudyTime() {
  const c = study.clock;
  const elapsedMs = studyElapsed();
  const isTimer = c.mode === 'timer';
  const remaining = Math.max(0, c.minutes * 60000 - elapsedMs);
  const time = formatTime(isTimer ? Math.ceil(remaining / 1000) : elapsedMs / 1000);
  setPixel('studyTime', time);
  $('miniClock').hidden = c.since === null;
  if ($('miniTime').textContent !== time) $('miniTime').textContent = time;
  if (isTimer && c.since !== null && remaining === 0) {
    c.spent = c.minutes * 60000;
    c.since = null;
    c.finished = true;
    const plan = study.plans.find(p => p.id === c.plan);
    if (plan) plan.done = true;
    c.plan = null;
    saveStudy();
    renderStudy();
  }
}

function planButton(text, label, action, disabled) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = text;
  button.setAttribute('aria-label', label);
  button.disabled = disabled;
  button.addEventListener('click', action);
  return button;
}

function renderPlans() {
  const list = $('planList');
  list.replaceChildren();
  for (const p of study.plans) {
    const row = document.createElement('li');
    const label = document.createElement('label');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = !!p.done;
    check.disabled = study.clock.plan === p.id;
    check.addEventListener('change', () => {
      p.done = check.checked;
      saveStudy();
      renderStudy();
    });
    const name = document.createElement('span');
    name.textContent = p.title + ' · ' + p.minutes + '분' + (p.focused >= 60 ? ` · 집중 ${Math.floor(p.focused / 60)}분` : '');
    label.append(check, name);
    const busy = study.clock.since !== null || (study.clock.spent > 0 && !study.clock.finished) || study.clock.plan !== null;
    const start = planButton('시작', p.title + ' 타이머 시작', () => {
      study.clock = freshClock('timer', p.minutes);
      study.clock.plan = p.id;
      study.clock.since = Date.now();
      saveStudy();
      renderStudy();
    }, busy || !!p.done);
    const remove = planButton('삭제', p.title + ' 계획 삭제', () => {
      study.plans = study.plans.filter(item => item.id !== p.id);
      saveStudy();
      renderStudy();
    }, study.clock.plan === p.id);
    row.append(label, start, remove);
    list.append(row);
  }
  refreshTasks();
}

function renderStudy() {
  clearInterval(clockInterval);
  const c = study.clock;
  const isTimer = c.mode === 'timer';
  const going = c.since !== null;
  const locked = going || (!c.finished && (c.spent > 0 || c.plan !== null));
  $('countMode').setAttribute('aria-pressed', String(isTimer));
  $('watchMode').setAttribute('aria-pressed', String(!isTimer));
  $('countMode').disabled = locked && !isTimer;
  $('watchMode').disabled = locked && isTimer;
  $('minuteField').hidden = !isTimer;
  $('clockMinutes').value = c.minutes;
  $('clockMinutes').disabled = locked;
  $('clockToggle').textContent = going ? '일시정지' : c.finished ? '다시 시작' : locked ? '이어서 시작' : '시작';
  const plan = study.plans.find(p => p.id === c.plan);
  $('studyStatus').textContent = c.finished ? '목표 시간을 채웠어요!' : plan ? plan.title : going ? '집중하는 중' : locked ? '잠시 쉬는 중' : '';
  renderPlans();
  if (going) clockInterval = setInterval(updateStudyTime, 200);
  updateStudyTime();
}

function changeMode(mode) {
  if (study.clock.mode === mode) return;
  study.clock = freshClock(mode, study.clock.minutes);
  saveStudy();
  renderStudy();
}
$('countMode').addEventListener('click', () => changeMode('timer'));
$('watchMode').addEventListener('click', () => changeMode('watch'));
$('clockToggle').addEventListener('click', () => {
  const c = study.clock;
  if (c.since !== null) {
    updateStudyTime();
    if (c.finished) return;
    c.spent = studyElapsed();
    c.since = null;
  } else {
    if (c.mode === 'timer' && !$('clockMinutes').reportValidity()) return;
    if (c.finished) c.spent = 0;
    c.finished = false;
    c.minutes = Number($('clockMinutes').value);
    c.since = Date.now();
  }
  saveStudy();
  renderStudy();
});
$('clockReset').addEventListener('click', () => {
  study.clock = freshClock(study.clock.mode, study.clock.minutes);
  saveStudy();
  renderStudy();
});
$('clockMinutes').addEventListener('change', () => {
  const value = Number($('clockMinutes').value);
  if (!validMinutes(value)) return;
  study.clock = freshClock('timer', value);
  saveStudy();
  renderStudy();
});
$('planForm').addEventListener('submit', event => {
  event.preventDefault();
  const title = $('planTitle').value.trim();
  const minutes = Number($('planMinutes').value);
  if (!title || !validMinutes(minutes)) {
    $('planStatus').textContent = '할 일과 1~240분 사이의 시간을 적어 주세요.';
    return;
  }
  study.plans.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2), title, minutes, done: false });
  $('planTitle').value = '';
  $('planStatus').textContent = '';
  saveStudy();
  renderPlans();
  $('planTitle').focus();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) updateStudyTime();
});
renderStudy();

// ══ 모각작에서 가져온 기능 ═════════════════════════════════════
// 1) 할 일과 집중 연결  2) 집중 리포트  3) 도감  4) 처음 사용자 안내

// 날짜를 'YYYY-MM-DD'(내 컴퓨터 시간 기준)로 바꿉니다. 하루 단위로 묶을 때 씁니다.
function dayKey(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function minutesText(seconds) {
  const m = Math.floor(seconds / 60);
  return m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분`;
}

// ── 1) 할 일과 집중 연결 ──
// '지금 하는 일' 목록은 공부 계획 중 아직 안 끝낸 일로 채웁니다.
function refreshTasks() {
  const select = $('taskSelect');
  const keep = select.value;
  select.replaceChildren(new Option('고르지 않음', ''));
  for (const p of study.plans) if (!p.done || p.id === currentTask) select.append(new Option(p.title, p.id));
  select.value = study.plans.some(p => p.id === keep) ? keep : '';
  $('doneCount').textContent = study.plans.filter(p => p.done).length + '개';
}

// 집중이 끝나면: 고른 할 일에 시간을 더하고, 배지를 확인하고, 리포트를 다시 그립니다.
function afterSession() {
  $('taskSelect').disabled = false;
  const task = study.plans.find(p => p.id === currentTask);
  if (task && elapsed >= 10) {
    task.focused = (task.focused || 0) + Math.floor(elapsed);
    saveStudy();
    renderPlans();
  }
  if (elapsed >= 10) {
    unlock('badges', 'first', '첫 기록');
    if (elapsed >= 600) unlock('badges', 'm10', '10분 집중');
    if (elapsed >= 1800) unlock('badges', 'm30', '30분 집중');
    if (elapsed >= 3600) unlock('badges', 'm60', '1시간 집중');
    if (elapsed >= 600 && sessionVisits === 0) unlock('badges', 'calm', '괴물 없이 10분');
    if (elapsed >= 600 && levelKind === 'hell') unlock('badges', 'hell', '지옥 10분 생존');
    if (buildings >= 20) unlock('badges', 'future', '미래 도시 도착');
    if (streakDays(getHistory()) >= 3) unlock('badges', 'streak3', '3일 연속 집중');
  }
  renderReport();
}

// ── 2) 집중 리포트 ──
// 오늘(또는 어제)부터 거꾸로 세어, 기록이 있는 날이 며칠 이어졌는지 셉니다.
function streakDays(history) {
  const days = new Set(history.map(h => dayKey(h.date)));
  const d = new Date();
  if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1);
  let count = 0;
  while (days.has(dayKey(d))) { count++; d.setDate(d.getDate() - 1); }
  return count;
}

function renderReport() {
  const history = getHistory();
  const today = dayKey(new Date());
  // 최근 7일(6일 전 ~ 오늘)을 날짜별 초 합계로 묶습니다.
  const week = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    week.push({ key: dayKey(d), date: d, seconds: 0 });
  }
  for (const h of history) {
    const day = week.find(w => w.key === dayKey(h.date));
    if (day) day.seconds += h.elapsed;
  }
  const total = history.reduce((sum, h) => sum + h.elapsed, 0);
  $('statToday').textContent = minutesText(week[6].seconds);
  $('statWeek').textContent = minutesText(week.reduce((sum, w) => sum + w.seconds, 0));
  $('statStreak').textContent = streakDays(history) + '일';
  $('statBest').textContent = history.reduce((best, h) => Math.max(best, h.buildings), 0) + '채';
  $('totalTime').textContent = minutesText(total);

  // 막대 그래프: 가장 긴 날을 100%로 두고, 오늘 막대만 강조색 + 값 표시. 마우스를 올리면 날짜와 시간이 보입니다.
  const max = Math.max(...week.map(w => w.seconds), 60);
  $('chartMax').textContent = `· 가장 긴 날 ${minutesText(Math.max(...week.map(w => w.seconds)))}`;
  const bars = $('weekBars');
  bars.replaceChildren();
  const rows = $('weekTable').querySelector('tbody');
  rows.replaceChildren();
  const names = ['일', '월', '화', '수', '목', '금', '토'];
  for (const w of week) {
    const isToday = w.key === today;
    const label = `${w.date.getMonth() + 1}월 ${w.date.getDate()}일(${names[w.date.getDay()]}) ${minutesText(w.seconds)}`;
    const col = document.createElement('div');
    col.className = 'bar-col' + (isToday ? ' today' : '');
    col.tabIndex = 0;
    col.setAttribute('aria-label', label);
    col.innerHTML = `<span class="tip"></span><span class="bar-area"><span class="wbar"></span></span><span class="day"></span>`;
    col.querySelector('.tip').textContent = label;
    col.querySelector('.day').textContent = isToday ? '오늘' : names[w.date.getDay()];
    const bar = col.querySelector('.wbar');
    bar.style.height = w.seconds ? Math.max(4, w.seconds / max * 100) + '%' : '0';
    if (isToday && w.seconds) bar.dataset.value = minutesText(w.seconds);
    bars.append(col);
    const tr = document.createElement('tr');
    tr.innerHTML = '<td></td><td></td>';
    tr.cells[0].textContent = w.key;
    tr.cells[1].textContent = Math.floor(w.seconds / 60);
    rows.append(tr);
  }
}

// ── 3) 도감 ──
const badgeList = [
  { key: 'first', name: '첫 기록', how: '10초 이상 집중하기', mark: '1', color: '#8fb8d6' },
  { key: 'm10', name: '10분 집중', how: '한 번에 10분', mark: '10', color: '#7fb069' },
  { key: 'm30', name: '30분 집중', how: '한 번에 30분', mark: '30', color: '#f2c14e' },
  { key: 'm60', name: '1시간 집중', how: '한 번에 1시간', mark: '60', color: '#f2502a' },
  { key: 'calm', name: '고요한 10분', how: '괴물 없이 10분', mark: 'S', color: '#5fd3c4' },
  { key: 'streak3', name: '3일 연속', how: '3일 내내 집중', mark: '3', color: '#e89a5d' },
  { key: 'future', name: '미래 도시', how: '한 번에 20채', mark: '20', color: '#4f6d96' },
  { key: 'hell', name: '지옥 생존', how: '지옥에서 10분', mark: '!', color: '#2a1416' }
];

// 메달 그림: 리본 + 동그란 메달 + 가운데 픽셀 글자
function medalArt(mark, color) {
  let dots = '', x = 0;
  const width = [...mark].reduce((w, ch) => w + glyphs[ch][0].length + 1, -1);
  const left = Math.round((20 - width) / 2);
  for (const ch of mark) {
    glyphs[ch].forEach((row, y) => [...row].forEach((dot, i) => { if (dot === '#') dots += rect(left + x + i, 9 + y, 1, 1, '#fff'); }));
    x += glyphs[ch][0].length + 1;
  }
  return `<svg viewBox="0 0 20 24" shape-rendering="crispEdges" aria-hidden="true">` +
    rect(5, 0, 4, 7, '#f2502a') + rect(11, 0, 4, 7, '#3b82f6') + figure([[2, 5, 16, 18, color, 5]]) + dots + `</svg>`;
}

function dexTile(open, art, name, hint) {
  const tile = document.createElement('div');
  tile.className = 'dex-tile' + (open ? '' : ' locked');
  tile.innerHTML = `<span class="dex-art">${art}</span><strong></strong><small></small>`;
  tile.querySelector('strong').textContent = open ? name : '???';
  tile.querySelector('small').textContent = open ? new Date(open).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' }) + ' 획득' : hint;
  return tile;
}

function renderDex() {
  $('dexEras').replaceChildren(...eras.map(e => dexTile(dex.eras[e.key],
    `<svg class="era-thumb sky-${e.key}" viewBox="0 0 80 46" shape-rendering="crispEdges" aria-hidden="true">${landmarkArt[e.key]}</svg>`,
    e.name, `건물 ${e.from}채에서 열려요`)));
  $('dexMonsters').replaceChildren(...Object.entries(monsters).map(([k, m]) => dexTile(dex.monsters[k], monsterFace(k), m.name, '시끄러울 때 만나요')));
  $('dexBadges').replaceChildren(...badgeList.map(b => dexTile(dex.badges[b.key], medalArt(b.mark, b.color), b.name, b.how)));
  const got = Object.keys(dex.eras).length + Object.keys(dex.monsters).length + Object.keys(dex.badges).length;
  $('dexCount').textContent = `${got} / ${eras.length + Object.keys(monsters).length + badgeList.length}`;
}

// 주소의 #이름으로 화면을 골라 새로고침과 뒤로 가기에서도 같은 메뉴를 엽니다.
const views = Array.from(document.querySelectorAll('[data-view]'));
const viewLinks = Array.from(document.querySelectorAll('.nav a'));
function viewFromAddress() {
  const name = location.hash.slice(1);
  return views.some(view => view.dataset.view === name) ? name : 'city';
}
function showView(name) {
  for (const view of views) view.hidden = view.dataset.view !== name;
  for (const link of viewLinks) {
    if (link.hash === '#' + name) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (name === 'report') renderReport();
  if (name === 'records') renderHistory();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', () => {
  if (!$('tour').hidden) closeTour();
  showView(viewFromAddress());
});
showView(viewFromAddress());

// ── 4) 처음 사용자 안내 ──
// 화면을 어둡게 하고 설명할 곳만 밝게 비춘 뒤, 옆에 설명 카드를 띄웁니다.
const tourKey = 'quiet-city-tour-done';
const tourSteps = [
  { target: '.picker', title: '괴물을 골라요', text: '시끄러울 때 쳐들어올 괴물이에요. 처음 만난 괴물은 도감에 등록돼요.' },
  { target: '.level-row', title: '난이도를 정해요', text: '어려울수록 작은 소리에도 괴물이 오고, 더 빨리 부숴요. 처음엔 보통을 추천해요.' },
  { target: '.task-row', title: '지금 하는 일을 골라요', text: '공부 계획에 적은 할 일을 고르면, 그 일에 집중한 시간이 따로 쌓여요.' },
  { target: '#startButton', title: '집중을 시작해요', text: '누르고 마이크를 허용하면 끝! 조용히 공부하는 동안 도시가 자라요.' }
];
let tourIndex = 0;
let settingsWereOpen = false;

function placeTour() {
  const step = tourSteps[tourIndex];
  const box = document.querySelector(step.target).getBoundingClientRect();
  const spot = document.querySelector('.tour-spot');
  const pad = 8;
  Object.assign(spot.style, { left: box.left - pad + 'px', top: box.top - pad + 'px', width: box.width + pad * 2 + 'px', height: box.height + pad * 2 + 'px' });
  // 설명 카드는 아래쪽에 자리가 있으면 아래, 없으면 위에 놓습니다.
  const card = document.querySelector('.tour-card');
  const below = box.bottom + pad + 12 + card.offsetHeight < innerHeight;
  card.style.top = (below ? box.bottom + pad + 12 : Math.max(12, box.top - pad - 12 - card.offsetHeight)) + 'px';
  card.style.left = Math.min(Math.max(12, box.left), innerWidth - card.offsetWidth - 12) + 'px';
}

function showTourStep() {
  const step = tourSteps[tourIndex];
  $('tourStep').textContent = `${tourIndex + 1} / ${tourSteps.length}`;
  $('tourTitle').textContent = step.title;
  $('tourText').textContent = step.text;
  $('tourPrev').hidden = tourIndex === 0;
  $('tourNext').textContent = tourIndex === tourSteps.length - 1 ? '시작해 볼게요' : '다음';
  const target = document.querySelector(step.target);
  $('citySettings').open = settingsWereOpen || $('citySettings').contains(target);
  target.scrollIntoView({ block: 'center', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  placeTour();
  $('tourNext').focus();
}

function openTour() {
  settingsWereOpen = $('citySettings').open;
  showView('city');
  tourIndex = 0;
  $('tour').hidden = false;
  showTourStep();
  addEventListener('scroll', placeTour, { passive: true });
  addEventListener('resize', placeTour);
}

function closeTour() {
  $('tour').hidden = true;
  $('citySettings').open = settingsWereOpen;
  showView(viewFromAddress());
  removeEventListener('scroll', placeTour);
  removeEventListener('resize', placeTour);
  try { localStorage.setItem(tourKey, '1'); } catch { /* 다음에 또 보일 수 있어요. */ }
  $('helpButton').focus();
}

$('tourNext').addEventListener('click', () => {
  if (tourIndex === tourSteps.length - 1) return closeTour();
  tourIndex++;
  showTourStep();
});
$('tourPrev').addEventListener('click', () => { tourIndex = Math.max(0, tourIndex - 1); showTourStep(); });
$('tourSkip').addEventListener('click', closeTour);
$('helpButton').addEventListener('click', openTour);
$('tour').addEventListener('keydown', event => {
  if (event.key === 'Escape') closeTour();
  // 안내 카드 안에서만 Tab이 돌게 합니다.
  if (event.key === 'Tab') {
    const buttons = [...document.querySelectorAll('.tour-card button:not([hidden])')];
    const i = buttons.indexOf(document.activeElement);
    if (event.shiftKey && i <= 0) { event.preventDefault(); buttons[buttons.length - 1].focus(); }
    else if (!event.shiftKey && i === buttons.length - 1) { event.preventDefault(); buttons[0].focus(); }
  }
});

dexReady = true;
renderDex();
renderReport();
refreshTasks();
let tourDone = false;
try { tourDone = localStorage.getItem(tourKey) === '1'; } catch { /* 안내를 보여 줍니다. */ }
if (!tourDone && viewFromAddress() === 'city') openTour();

// ══ 공부 음악 ═════════════════════════════════════════════════
// 저작권이 끝난(작곡가 사후 70년이 지난) 클래식 곡을 간단히 편곡해 악보로 넣고,
// 브라우저가 피아노 비슷한 소리로 직접 연주합니다. 음악 파일도, 인터넷도 필요 없어요.

// 'C4', 'F#3', 'Bb2' 같은 음 이름을 MIDI 번호로 바꿉니다. (C4 = 60, 가운데 도)
function midi(name) {
  const [, letter, accidental, octave] = name.match(/^([A-G])([#b]?)(-?\d)$/);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[letter];
  return 12 * (Number(octave) + 1) + base + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0);
}
// 음표 하나 = { t: 시작(초), m: MIDI 번호, d: 길이(초), v: 세기 0~1 }
function note(t, name, d, v = 0.5) { return { t, m: midi(name), d, v }; }

// 1) 바흐 - 평균율 1권 전주곡 C장조 (BWV 846): 마디마다 화음 다섯 음을 같은 모양으로 펼쳐 칩니다.
function bachPrelude() {
  const bars = ['C4 E4 G4 C5 E5', 'C4 D4 A4 D5 F5', 'B3 D4 G4 D5 F5', 'C4 E4 G4 C5 E5', 'C4 E4 A4 E5 A5', 'C4 D4 F#4 A4 D5',
    'B3 D4 G4 D5 G5', 'B3 C4 E4 G4 C5', 'A3 C4 E4 G4 C5', 'D3 A3 D4 F#4 C5', 'G3 B3 D4 G4 B4', 'G3 Bb3 E4 G4 C#5',
    'F3 A3 D4 A4 D5', 'F3 Ab3 D4 F4 B4', 'E3 G3 C4 G4 C5', 'E3 F3 A3 C4 F4', 'D3 F3 A3 C4 F4', 'G2 D3 G3 B3 F4',
    'C3 E3 G3 C4 E4', 'C3 G3 Bb3 C4 E4', 'F2 F3 A3 C4 E4', 'F#2 C3 A3 C4 Eb4', 'Ab2 F3 B3 C4 D4', 'G2 F3 G3 B3 D4',
    'G2 E3 G3 C4 E4', 'G2 D3 G3 C4 F4', 'G2 D3 G3 B3 F4', 'C2 C3 G3 Bb3 E4'];
  const s = 0.24; // 16분음표 길이(초)
  const out = [];
  bars.forEach((bar, b) => {
    const n = bar.split(' ');
    const start = b * s * 16;
    for (let half = 0; half < 2; half++) {
      const t0 = start + half * s * 8;
      out.push(note(t0, n[0], s * 8, 0.42), note(t0 + s, n[1], s * 7, 0.36));
      [2, 3, 4, 2, 3, 4].forEach((k, i) => out.push(note(t0 + s * (2 + i), n[k], s * 2, 0.3)));
    }
  });
  const end = bars.length * s * 16;
  ['C2', 'C3', 'E4', 'G4', 'C5'].forEach(n => out.push(note(end, n, 4, 0.4)));
  return out;
}

// 2) 파헬벨 - 캐논 D장조: 여덟 마디 같은 베이스 위에 화음과 유명한 선율을 차례로 쌓습니다.
function pachelbelCanon() {
  const bass = ['D2', 'A2', 'B2', 'F#2', 'G2', 'D2', 'G2', 'A2'];
  const chords = ['F#4 A4 D5', 'E4 A4 C#5', 'F#4 B4 D5', 'F#4 A4 C#5', 'G4 B4 D5', 'F#4 A4 D5', 'G4 B4 D5', 'E4 A4 C#5'];
  const tunes = [null, 'F#5 E5 D5 C#5 B4 A4 B4 C#5', 'D5 C#5 B4 A4 G4 F#4 G4 E4', 'F#5 E5 D5 C#5 B4 A4 B4 C#5', 'D5 C#5 B4 A4 G4 F#4 G4 E4', null];
  const beat = 1.0;
  const out = [];
  tunes.forEach((tune, cycle) => {
    bass.forEach((b, i) => {
      const t = (cycle * 8 + i) * beat * 2;
      out.push(note(t, b, beat * 2, 0.45));
      const c = chords[i].split(' ');
      [0, 1, 2, 1].forEach((k, j) => out.push(note(t + j * beat / 2, c[k], beat, 0.22)));
      if (tune) out.push(note(t, tune.split(' ')[i], beat * 2, 0.42));
    });
  });
  const end = tunes.length * 16 * beat;
  ['D2', 'D3', 'F#4', 'A4', 'D5'].forEach(n => out.push(note(end, n, 4, 0.4)));
  return out;
}

// 3) 브람스 - 자장가 (작품 49-4): 3/4박자 선율에 마디마다 베이스와 화음을 받칩니다. 두 번 반복합니다.
function brahmsLullaby() {
  const q = 0.78; // 4분음표 길이(초)
  const tune = 'E4:.5 E4:.5 G4:1.5 E4:.5 E4:1 G4:2 E4:.5 G4:.5 C5:1 B4:1.5 A4:.5 A4:1 G4:1 D4:.5 E4:.5 F4:1 D4:1 D4:.5 E4:.5 ' +
    'F4:2 D4:.5 F4:.5 B4:.5 A4:.5 G4:1 B4:1 C5:3 C4:.5 C4:.5 C5:2 A4:.5 F4:.5 G4:2 E4:.5 C4:.5 F4:1 G4:1 A4:1 G4:2 ' +
    'C4:.5 C4:.5 C5:2 A4:.5 F4:.5 G4:2 E4:.5 C4:.5 F4:1 E4:.5 D4:.5 C4:3';
  // 못갖춘마디(1박) 뒤로 마디마다 쓰는 화음
  const harmony = ['C', 'C', 'F', 'C', 'G', 'G', 'G', 'C', 'C', 'F', 'C', 'F', 'C', 'F', 'G', 'C'];
  const chordNotes = { C: ['C3', 'E4 G4'], F: ['F2', 'F4 A4'], G: ['G2', 'F4 B4'] };
  const out = [];
  const once = 1 + harmony.length * 3; // 한 번 부르는 길이(박)
  for (let round = 0; round < 2; round++) {
    const base = round * (once + 1) * q;
    let beat = 0;
    for (const token of tune.split(' ')) {
      const [n, len] = token.split(':');
      out.push(note(base + beat * q, round ? n.replace(/\d/, d => Number(d) + 1) : n, Number(len) * q, 0.4));
      beat += Number(len);
    }
    harmony.forEach((h, bar) => {
      const t = base + (1 + bar * 3) * q;
      const [b, upper] = chordNotes[h];
      out.push(note(t, b, q * 3, 0.32));
      for (const k of [1, 2]) upper.split(' ').forEach(n => out.push(note(t + k * q, n, q, 0.16)));
    });
  }
  return out;
}

const playlist = [
  { title: '전주곡 C장조', by: '바흐', notes: bachPrelude() },
  { title: '캐논', by: '파헬벨', notes: pachelbelCanon() },
  { title: '자장가', by: '브람스', notes: brahmsLullaby() }
];

let musicCtx = null, musicMaster = null, musicAnalyser = null, musicBus = null, musicLevelData = null;
let musicOn = false, trackIndex = 0, trackStart = 0, nextNote = 0, musicTimer = null;
const musicHold = [];   // 최근 0.8초 동안의 음악 크기
let coupling = 1.5;     // 스피커 음악이 마이크에 얼마나 들어오는지(처음엔 넉넉하게 잡고, 실제 값으로 줄여 갑니다)

// 소리 길: 음표 → (이번 재생 묶음) → 부드럽게 깎기 → [그대로 + 울림] → 전체 볼륨 → 크기 측정 → 스피커
function setupMusic() {
  musicCtx = new (window.AudioContext || window.webkitAudioContext)();
  musicMaster = musicCtx.createGain();
  musicMaster.gain.value = Number($('musicVolume').value) / 100 * 0.6;
  musicAnalyser = musicCtx.createAnalyser();
  musicAnalyser.fftSize = 2048;
  musicLevelData = new Float32Array(musicAnalyser.fftSize);
  // 울림(리버브): 2초 동안 줄어드는 잡음으로 넓은 방의 울림을 흉내 냅니다.
  const reverb = musicCtx.createConvolver();
  const length = musicCtx.sampleRate * 2.2;
  const impulse = musicCtx.createBuffer(2, length, musicCtx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
  }
  reverb.buffer = impulse;
  musicCtx.tone = musicCtx.createBiquadFilter();
  musicCtx.tone.type = 'lowpass';
  musicCtx.tone.frequency.value = 2600;
  const wet = musicCtx.createGain();
  wet.gain.value = 0.32;
  musicCtx.tone.connect(musicMaster);
  musicCtx.tone.connect(reverb).connect(wet).connect(musicMaster);
  musicMaster.connect(musicAnalyser).connect(musicCtx.destination);
}

// 피아노 비슷한 음 하나: 세모파 + 한 옥타브 위 사인파를 섞고, 치자마자 크게 → 천천히 줄어들게.
function playNote(n, when) {
  const freq = 440 * 2 ** ((n.m - 69) / 12);
  const env = musicCtx.createGain();
  env.gain.setValueAtTime(0.0001, when);
  env.gain.exponentialRampToValueAtTime(n.v, when + 0.012);
  env.gain.exponentialRampToValueAtTime(n.v * 0.35, when + 0.3);
  env.gain.exponentialRampToValueAtTime(0.0001, when + n.d + 0.8);
  const body = musicCtx.createOscillator();
  body.type = 'triangle';
  body.frequency.value = freq;
  const shine = musicCtx.createOscillator();
  shine.frequency.value = freq * 2;
  const shineGain = musicCtx.createGain();
  shineGain.gain.value = 0.12;
  body.connect(env);
  shine.connect(shineGain).connect(env);
  env.connect(musicBus);
  for (const osc of [body, shine]) { osc.start(when); osc.stop(when + n.d + 0.9); }
}

// 0.1초마다 앞으로 0.4초 안에 칠 음표를 미리 예약합니다. 곡이 끝나면 2초 쉬고 다음 곡.
function scheduleMusic() {
  const track = playlist[trackIndex];
  const now = musicCtx.currentTime;
  while (nextNote < track.notes.length && trackStart + track.notes[nextNote].t < now + 0.4) {
    playNote(track.notes[nextNote], Math.max(now, trackStart + track.notes[nextNote].t));
    nextNote++;
  }
  const last = track.notes.reduce((end, n) => Math.max(end, n.t + n.d), 0);
  if (nextNote >= track.notes.length && now > trackStart + last + 2) startTrack((trackIndex + 1) % playlist.length);
}

function startTrack(index) {
  trackIndex = index;
  // 재생 묶음을 새로 만들어서, 이전 곡에 남은 예약 음표는 소리 없이 끊습니다.
  if (musicBus) {
    const old = musicBus;
    old.gain.setTargetAtTime(0, musicCtx.currentTime, 0.15);
    setTimeout(() => old.disconnect(), 800);
  }
  musicBus = musicCtx.createGain();
  musicBus.connect(musicCtx.tone);
  trackStart = musicCtx.currentTime + 0.15;
  nextNote = 0;
  $('musicTitle').textContent = playlist[index].title;
  $('musicBy').textContent = playlist[index].by;
}

async function toggleMusic() {
  if (!musicCtx) setupMusic();
  musicOn = !musicOn;
  if (musicOn) {
    await musicCtx.resume();
    startTrack(trackIndex);
    musicTimer = setInterval(scheduleMusic, 100);
    scheduleMusic();
  } else {
    clearInterval(musicTimer);
    musicBus.gain.setTargetAtTime(0, musicCtx.currentTime, 0.12);
  }
  $('musicToggle').textContent = musicOn ? '음악 끄기' : '음악 켜기';
  $('musicToggle').setAttribute('aria-pressed', String(musicOn));
  $('musicNext').disabled = !musicOn;
  document.querySelector('.music').classList.toggle('playing', musicOn);
}

// 지금 스피커로 나가는 음악의 크기(RMS). 꺼져 있으면 0.
function musicLevel() {
  if (!musicOn || !musicAnalyser) return 0;
  musicAnalyser.getFloatTimeDomainData(musicLevelData);
  let sum = 0;
  for (const x of musicLevelData) sum += x * x;
  return Math.sqrt(sum / musicLevelData.length);
}

// 마이크 소리에서 음악 몫을 뺍니다.
// coupling = '음악이 이만큼 크면 마이크엔 이만큼 들어온다'는 비율. 조용할 때 잰 비율이 가장 작으므로
// 더 작은 값이 나오면 빨리 따라 내려가고, 큰 값(사람 소리가 섞임)에는 아주 천천히만 올라갑니다.
function withoutMusic(raw) {
  musicHold.push(musicLevel());
  if (musicHold.length > 4) musicHold.shift();
  const held = Math.max(...musicHold); // 스피커→마이크 지연을 생각해 최근 0.8초 중 가장 큰 값
  if (held < 0.003) return raw;
  const ratio = raw / held;
  coupling += (ratio < coupling ? 0.3 : 0.004) * (ratio - coupling);
  return Math.max(0, raw - coupling * held * 1.3);
}

$('musicToggle').addEventListener('click', toggleMusic);
$('musicNext').addEventListener('click', () => startTrack((trackIndex + 1) % playlist.length));
$('musicVolume').addEventListener('input', () => {
  if (musicMaster) musicMaster.gain.setTargetAtTime(Number($('musicVolume').value) / 100 * 0.6, musicCtx.currentTime, 0.05);
});
