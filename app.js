// 소리 데이터는 크기만 계산하고, 기록에는 시간과 건물 수만 저장합니다.
const $ = (id) => document.getElementById(id);
// ── 프로필 ──
// 한 컴퓨터를 여러 사람이 쓸 때 사람마다 도감·도시·기록을 따로 저장해요.
// 첫 프로필('me', 이름 '나')은 예전 저장 이름을 그대로 써서 원래 기록이 그대로 이어지고,
// 다른 프로필은 저장 이름 뒤에 '@프로필번호'를 붙여 따로 보관해요.
const profilesKey = 'quiet-city-profiles';      // 프로필 목록(모두 같이 써요)
const activeProfileKey = 'quiet-city-profile';  // 지금 고른 프로필
function readProfiles() {
  try {
    const list = JSON.parse(localStorage.getItem(profilesKey));
    if (Array.isArray(list)) {
      const ok = list.filter(p => p && typeof p.id === 'string' && typeof p.name === 'string' && p.name.trim()).slice(0, 6);
      if (ok.some(p => p.id === 'me')) return ok;
    }
  } catch { /* 처음 쓰는 기기예요. */ }
  return [{ id: 'me', name: '나' }];
}
let profiles = readProfiles();
let profileId = 'me';
try { const saved = localStorage.getItem(activeProfileKey); if (profiles.some(p => p.id === saved)) profileId = saved; } catch { /* '나'로 시작해요. */ }
const pkey = base => (profileId === 'me' ? base : `${base}@${profileId}`);
const storageKey = pkey('quiet-city-history');
// 소리 크기(RMS) 기본 기준입니다. 낮추면 작은 소리에도 괴물이 깨어납니다.
// (0.04는 노트북 마이크에서 평소 목소리가 잘 안 넘어서 0.02로 낮췄어요.)
const LOUD_THRESHOLD = 0.02;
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
const levelKey = pkey('quiet-city-level');   // 프로필마다 따로
let levelKind = 'normal';
try { if (LEVELS[localStorage.getItem(levelKey)]) levelKind = localStorage.getItem(levelKey); } catch { /* 보통으로 시작합니다. */ }
let level = LEVELS[levelKind];
// 지금 난이도에서 '시끄럽다'고 보는 소리 크기입니다.
// 주변 소음 보정값: '3초 측정하기'로 잰 우리 방의 평소 소리 크기(RMS)입니다. 0이면 보정하지 않아요.
// 효과음 켜기/끄기: localStorage에 기억합니다. 처음엔 켜져 있어요.
// 집중 목표(분): 이 시간 전에 집중을 끝내면 '포기 벌칙'으로 건물 1채가 무너져요. 0이면 목표 없음.
const goalKey = pkey('quiet-city-goal');   // 프로필마다 따로
const GOALS = [0, 10, 25, 50, 90];
let goalMinutes = 25;
// 목표는 0(없음) 또는 1~300분 사이 정수만 받아요(직접 쓰기도 같은 범위).
const validGoal = g => Number.isInteger(g) && g >= 0 && g <= 300;
try { const g = Number(localStorage.getItem(goalKey)); if (localStorage.getItem(goalKey) !== null && validGoal(g)) goalMinutes = g; } catch { /* 25분으로 시작해요. */ }
// 공부 방식: 'paper'(종이 공부: 다른 창에 오래 가면 딴짓) / 'laptop'(노트북 공부: 창은 자유, 대신 가끔 출석 체크)
const modeKey = pkey('quiet-city-mode');   // 프로필마다 따로
let studyMode = 'paper';
try { if (localStorage.getItem(modeKey) === 'laptop') studyMode = 'laptop'; } catch { /* 종이 공부로 시작해요. */ }
const AWAY_GRACE = 10;        // 종이 공부: 다른 창에 이만큼(초) 넘게 있으면 딴짓으로 봐요.
let awaySince = null;         // 이 화면을 떠난 시각(performance.now). 화면에 있으면 null
let awayTotal = 0;            // 이번 집중에서 딴짓한 시간(초)
const CHECK_MIN = 10 * 60, CHECK_MAX = 20 * 60, CHECK_WAIT = 90;   // 노트북 공부: 출석 체크 간격(초)과 기다리는 시간
let sessionMemos = [];        // 출석 체크 때 적은 '방금 공부한 내용'(기록에 함께 남아요)
let nextCheck = 0;            // 다음 출석 체크가 뜨는 집중 시간(초)
let checkShownAt = null;      // 출석 체크가 뜬 집중 시간(초). 안 떠 있으면 null
let goalCheered = false;    // 이번 집중에서 '목표 달성' 알림을 이미 띄웠는지
let penaltyNow = false;     // 벌칙으로 무너지는 중인지(괴물 없이 건물이 무너지는 연출)
const sfxKey = 'quiet-city-sfx';
let sfxOn = true;
try { sfxOn = localStorage.getItem(sfxKey) !== 'off'; } catch { /* 기본값(켜짐)으로 시작해요. */ }
const ambientKey = 'quiet-city-ambient';
const AMBIENT_MAX = 0.04;  // 측정 중 큰 소리가 섞여도 괴물이 영영 안 오지 않게 막는 상한(기본 기준 0.02의 두 배까지만)
let ambient = 0;
try {
  const saved = Number(localStorage.getItem(ambientKey));
  if (Number.isFinite(saved) && saved > 0) ambient = Math.min(saved, AMBIENT_MAX);
} catch { /* 보정 없이 시작합니다. */ }
// 지금 난이도에서 '시끄럽다'고 보는 소리 크기 = 우리 방 평소 소리 + 기본 기준 × 난이도 배율
// 민감도: 내 마이크에 맞게 기준을 올리고 내립니다. 배율이 작을수록 작은 소리에도 괴물이 와요.
const SENSITIVITY = [
  { name: '매우 둔감', mul: 2 },
  { name: '둔감', mul: 1.4 },
  { name: '보통', mul: 1 },
  { name: '예민', mul: 0.7 },
  { name: '매우 예민', mul: 0.45 }
];
const sensitivityKey = 'quiet-city-sensitivity';
let sensitivity = 2;   // SENSITIVITY의 번호(0~4). 처음엔 '보통'
try {
  const saved = Number(localStorage.getItem(sensitivityKey));
  if (localStorage.getItem(sensitivityKey) !== null && Number.isInteger(saved) && saved >= 0 && saved < SENSITIVITY.length) sensitivity = saved;
} catch { /* 보통으로 시작해요. */ }
// '시끄럽다' 기준 = 우리 방 평소 소리 + 기본 기준 × 난이도 배율 × 민감도 배율
// (0.006 아래로는 내려가지 않아요. 그보다 작으면 마이크 자체 잡음만으로도 괴물이 계속 와요.)
const threshold = () => Math.max(0.006, ambient + LOUD_THRESHOLD * level.ear * SENSITIVITY[sensitivity].mul);
const HISTORY_LIMIT = 200; // 리포트 계산용으로 넉넉히 보관하고, 목록은 페이지로 나누어 보여 줍니다.
let interval, track, sessionDate, startedAt, lastSave, average, loud, loudSince;
// 같은 세션과 자리 번호로 항상 같은 건물 모양을 고릅니다.
let citySeed = Math.random();
let drawnBuildings = 0;
let sceneWidth = 0;
let toastTimer;
let strikeUntil = 0;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const rewards = [[5, '길가에 나무와 가로등이 생겼어요!'], [10, '작은 공원에 분수가 솟아요!'],
  [15, '거리에 이웃들이 찾아왔어요!'], [20, '도시의 첫 야경이에요!']];
let stream, audioContext, analyser, samples, animation;
let running = false, starting = false, buildings = 0, elapsed = 0, quietTime = 0, loudTime = 0, lastTime = 0;

// ── 도시 이어짓기 ──
// 지금 키우는 도시의 건물 수와 모양 시드(citySeed)를 저장해 두고, 다시 열면 그 도시를 그대로 보여 줍니다.
// (기록·리포트는 따로 저장되므로 이 값과 상관없이 그대로 남아요.)
const cityKey = pkey('quiet-city-current');   // 프로필마다 따로
function readCity() {
  try {
    const saved = JSON.parse(localStorage.getItem(cityKey));
    if (saved && Number.isInteger(saved.buildings) && saved.buildings >= 0 && Number.isFinite(saved.citySeed)) return saved;
  } catch { /* 저장된 도시가 없거나 망가졌으면 새 도시로 시작합니다. */ }
  return null;
}
function saveCity() {
  try { localStorage.setItem(cityKey, JSON.stringify({ buildings, citySeed, citizens, savedAt: new Date().toISOString() })); }
  catch { /* 저장 공간을 못 쓰면 이번 화면에서만 기억합니다. */ }
}
let citizens = [];   // 도시에 이사 온 주민 종류(최대 12명). 어떤 종류인지는 아래 주민 목록에서 확인해요.
const savedCity = readCity();
if (savedCity) {
  buildings = savedCity.buildings;
  citySeed = savedCity.citySeed;
  if (Array.isArray(savedCity.citizens)) citizens = savedCity.citizens.filter(k => typeof k === 'string').slice(-12);
}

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
    name: '공룡', line: '쿵쿵 뛰어다니는 아기 티라노', face: '0 1 32 28', rarity: 'common',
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
    name: '괴수왕', line: '등지느러미가 빛나는 바다 괴수', face: '0 1 30 24', rarity: 'epic',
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
    name: '마왕', line: '높은 망토 깃을 세운 꼬마 마왕', face: '0 0 32 27', rarity: 'legendary',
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
    name: '신', line: '번개 지팡이를 든 수염 신', face: '1 0 30 30', rarity: 'mythic',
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
  },
  // ── 새 괴물들 (모두 왼쪽을 보고, 왼손(paw)으로 건물을 칩니다) ──
  slime: {
    name: '슬라임', line: '뭐든 삼키는 말랑 젤리', face: '2 6 42 36', rarity: 'common',
    draw() {
      const G = '#5fd38a';
      return {
        body: figure([[4, 18, 40, 25, G, 10], [10, 9, 28, 13, G, 6]]) + blob(11, 13, 9, 4, '#c4f7da', 2) + blob(33, 30, 5, 3, '#c4f7da', 1) +
          rect(8, 41, 4, 2, '#3fae68') + rect(36, 41, 4, 2, '#3fae68') + rect(13, 29, 3, 1, PINK) + rect(30, 29, 3, 1, PINK),
        eyes: cuteEyes(14, 26, 20, 7),
        mouth: rect(19, 31, 9, 2, '#1f5a3a') + rect(18, 30, 1, 1, '#1f5a3a') + rect(28, 30, 1, 1, '#1f5a3a'),
        paw: figure([[1, 27, 8, 6, G, 2]])
      };
    }
  },
  // 유령: 둥근 머리 + 곧은 몸 + 물결 자락
  ghost: {
    name: '유령', line: '밤마다 수학 문제를 묻는 유령', face: '4 2 38 34', rarity: 'common',
    draw() {
      const W = '#f4f6ff';
      const hem = [];
      for (let x = 8; x < 38; x += 6) hem.push([x, 38, 4, 4, W, 1]);
      return {
        body: `<g opacity=".92">${figure([...hem, [8, 16, 30, 24, W], [8, 4, 30, 22, W, 9]]) + blob(12, 8, 7, 4, '#ffffff', 2) + rect(12, 22, 3, 1, PINK) + rect(31, 22, 3, 1, PINK)}</g>`,
        eyes: cuteEyes(14, 25, 14, 7),
        mouth: blob(20, 24, 6, 5, '#3a3550', 2),
        paw: figure([[2, 22, 8, 5, W, 2]])
      };
    }
  },
  goblin: {
    name: '고블린', line: '몽둥이를 든 장난꾸러기', face: '0 4 38 26', rarity: 'rare',
    draw() {
      const G = '#7fbf4a';
      return {
        body: figure([[1, 12, 8, 5, G], [0, 9, 4, 4, G], [28, 12, 8, 5, G], [33, 9, 4, 4, G], [12, 24, 20, 14, '#8a5a3a', 3],
          [14, 36, 6, 7, G, 1], [24, 36, 6, 7, G, 1], [6, 6, 24, 20, G, 6]]) +
          rect(12, 31, 20, 2, '#5b3a29') + rect(20, 31, 3, 2, GOLD) + rect(9, 21, 3, 1, PINK) + rect(25, 21, 3, 1, PINK) + rect(14, 7, 3, 1, '#5e9a36'),
        eyes: cuteEyes(10, 20, 11, 6, '#ffd23f'),
        mouth: rect(13, 21, 10, 2, '#3a2420') + rect(15, 21, 1, 1, BONE) + rect(20, 21, 1, 1, BONE),
        paw: figure([[1, 8, 4, 17, '#a0663c', 1], [4, 24, 8, 4, G, 1]]) + rect(1, 9, 1, 3, '#7a4a2a')   // 나무 몽둥이
      };
    }
  },
  robot: {
    name: '로봇', line: '숙제를 대신 하다 고장 난 로봇', face: '2 0 34 26', rarity: 'rare',
    draw() {
      const M = '#b8c4d4', M2 = '#9aa7ba';
      return {
        body: figure([[18, 1, 2, 5, INK], [15, 0, 8, 3, '#ef5a43', 1], [10, 24, 26, 14, M2, 2], [13, 36, 7, 7, M2], [26, 36, 7, 7, M2], [6, 6, 26, 18, M, 3]]) +
          rect(15, 27, 16, 8, '#6f7d92') + rect(17, 29, 3, 2, '.w') + rect(22, 29, 3, 2, '#ffd23f') + rect(27, 29, 2, 2, '#ef5a43') +
          rect(9, 19, 3, 1, PINK) + rect(26, 19, 3, 1, PINK) + rect(12, 41, 9, 2, INK) + rect(25, 41, 9, 2, INK),
        eyes: rect(10, 10, 7, 7, INK) + rect(21, 10, 7, 7, INK) + rect(12, 12, 3, 3, '#7ff0ff') + rect(23, 12, 3, 3, '#7ff0ff') + rect(11, 11, 1, 1, '#fff') + rect(22, 11, 1, 1, '#fff'),
        mouth: rect(13, 19, 12, 3, INK) + rect(15, 20, 1, 1, M) + rect(18, 20, 1, 1, M) + rect(21, 20, 1, 1, M),
        paw: figure([[4, 26, 8, 4, M2, 1], [1, 24, 3, 3, M], [1, 29, 3, 3, M]])
      };
    }
  },
  octopus: {
    name: '거대 문어', line: '다리 여덟 개로 건물을 휘감는 문어', face: '4 0 38 30', rarity: 'rare',
    draw() {
      const C = '#e8708a';
      return {
        body: figure([[9, 26, 5, 14, C, 2], [16, 28, 5, 15, C, 2], [23, 28, 5, 15, C, 2], [30, 28, 5, 14, C, 2], [37, 25, 5, 13, C, 2], [8, 2, 32, 27, C, 10]]) +
          blob(14, 5, 8, 4, '#f7a6b8', 2) + blob(31, 9, 4, 3, '#f7a6b8', 1) + rect(10, 22, 3, 1, '#ffd0dc') + rect(34, 22, 3, 1, '#ffd0dc') +
          rect(10, 38, 2, 1, '#ffd0dc') + rect(17, 40, 2, 1, '#ffd0dc') + rect(24, 40, 2, 1, '#ffd0dc') + rect(31, 38, 2, 1, '#ffd0dc'),
        eyes: cuteEyes(13, 26, 12, 7),
        mouth: blob(21, 22, 5, 4, '#7a2a40', 1),
        paw: figure([[1, 9, 4, 11, C, 2], [3, 18, 7, 4, C, 1]])
      };
    }
  },
  yeti: {
    name: '눈사람 거인', line: '목도리를 두른 설산의 거인', face: '8 2 32 28', rarity: 'epic',
    draw() {
      const W = '#f4f8ff';
      return {
        body: figure([[14, 39, 8, 5, W, 1], [27, 39, 8, 5, W, 1], [10, 22, 30, 20, W, 8], [12, 4, 26, 21, W, 8]]) +
          blob(16, 9, 18, 14, '#a9c9e6', 5) + rect(11, 23, 28, 3, '#ef5a43') + rect(31, 26, 4, 7, '#ef5a43') + rect(31, 32, 4, 1, '#c8323f') +
          rect(18, 32, 3, 2, '#dfe8f5') + rect(28, 34, 3, 2, '#dfe8f5') + rect(17, 18, 3, 1, PINK) + rect(31, 18, 3, 1, PINK),
        eyes: cuteEyes(18, 26, 11, 6),
        mouth: rect(21, 19, 8, 2, '#2a3550') + rect(22, 19, 1, 2, BONE) + rect(27, 19, 1, 2, BONE),
        paw: figure([[3, 25, 10, 6, W, 2]]) + rect(1, 25, 2, 1, '#8b96a8') + rect(1, 28, 2, 1, '#8b96a8')
      };
    }
  },
  dragon: {
    name: '드래곤', line: '보물 대신 상장을 모으는 용', face: '0 0 30 26', rarity: 'legendary',
    draw() {
      const C = '#c8323f';
      return {
        body: figure([[26, 4, 18, 16, '#8f1f2b', 4], [36, 0, 9, 8, '#8f1f2b', 2], [31, 30, 13, 6, C, 2], [42, 26, 5, 6, C, 1],
          [12, 16, 26, 22, C, 5], [14, 36, 7, 7, C, 1], [28, 36, 7, 7, C, 1], [6, 0, 3, 5, BONE], [19, 0, 3, 5, BONE], [0, 12, 7, 8, C, 2], [3, 4, 24, 18, C, 6]]) +
          rect(30, 8, 12, 1, '#6a1520') + rect(32, 12, 10, 1, '#6a1520') + blob(15, 22, 16, 14, '#ffcf4d', 4) +
          rect(16, 26, 14, 1, '#e8a83a') + rect(16, 30, 14, 1, '#e8a83a') + rect(5, 17, 3, 1, PINK) + rect(22, 17, 3, 1, PINK) +
          rect(13, 42, 2, 1, BONE) + rect(17, 42, 2, 1, BONE) + rect(27, 42, 2, 1, BONE) + rect(31, 42, 2, 1, BONE),
        eyes: cuteEyes(8, 17, 9, 6, '#ffd23f'),
        mouth: rect(1, 17, 8, 2, '#3a0f1a') + rect(2, 17, 1, 2, BONE) + rect(7, 17, 1, 2, BONE),
        paw: figure([[5, 25, 8, 5, C, 1]]) + rect(3, 25, 2, 1, BONE) + rect(3, 27, 2, 1, BONE) + rect(3, 29, 2, 1, BONE)
      };
    }
  },
  alien: {
    name: '외계 황제', line: '비행접시를 탄 은하의 황제', face: '8 0 32 28', rarity: 'mythic',
    draw() {
      const S = '#b8c4d4', A = '#7fe08a';
      let lights = '';
      for (let x = 7; x < 42; x += 6) lights += rect(x, 30, 3, 2, '.fin');
      return {
        body: figure([[2, 26, 44, 8, S, 4], [10, 32, 28, 6, '#8b96a8', 2]]) + lights + rect(20, 38, 8, 4, '.fin') +
          `<g opacity=".55">${blob(11, 4, 26, 26, '#bfefff', 10)}</g>` +
          figure([[15, 8, 18, 18, A, 7]]) + rect(16, 7, 16, 2, GOLD) + rect(16, 5, 2, 2, GOLD) + rect(23, 4, 2, 3, GOLD) + rect(30, 5, 2, 2, GOLD) +
          rect(16, 20, 3, 1, PINK) + rect(29, 20, 3, 1, PINK),
        eyes: cuteEyes(17, 25, 11, 6),
        mouth: rect(22, 21, 4, 1, '#2a5a30'),
        paw: figure([[4, 22, 9, 4, A, 1]]) + rect(0, 20, 5, 3, GOLD) + rect(0, 21, 1, 1, '#ef5a43')
      };
    }
  },
  // 비밀 괴물: 확률표에는 없어요. 어딘가를 여러 번 누르면 나타납니다.
  cat: {
    name: '냥냥 대왕', line: '쉿, 공부하는 척하는 고양이 왕', face: '2 0 38 30', rarity: 'secret', secret: true,
    draw() {
      const O = '#f2a65a';
      return {
        body: figure([[37, 18, 6, 20, O, 3], [10, 26, 26, 14, O, 6], [13, 38, 7, 5, O, 1], [26, 38, 7, 5, O, 1], [4, 6, 30, 22, O, 8]]) +
          stairs(9, 9, 6, INK) + stairs(9, 8, 5, O) + stairs(29, 9, 6, INK) + stairs(29, 8, 5, O) + rect(8, 5, 2, 2, '#ffb3a0') + rect(28, 5, 2, 2, '#ffb3a0') +
          rect(17, 7, 4, 1, '#d9843a') + rect(16, 10, 6, 1, '#d9843a') + rect(38, 24, 4, 1, '#d9843a') + rect(38, 30, 4, 1, '#d9843a') +
          blob(12, 18, 14, 8, '#fff3e0', 3) + rect(12, 2, 14, 3, GOLD) + rect(12, 0, 2, 2, GOLD) + rect(18, 0, 2, 2, GOLD) + rect(24, 0, 2, 2, GOLD) + rect(18, 3, 2, 1, '#ef5a43') +
          rect(1, 20, 7, 1, INK) + rect(30, 20, 7, 1, INK) + rect(7, 22, 3, 1, PINK) + rect(28, 22, 3, 1, PINK),
        eyes: cuteEyes(10, 22, 11, 6, '#7fe08a'),
        mouth: rect(18, 20, 2, 1, '#ff8fa3') + rect(16, 22, 2, 1, INK) + rect(20, 22, 2, 1, INK) + rect(18, 21, 2, 1, INK),
        paw: figure([[3, 24, 8, 6, O, 2]]) + rect(4, 26, 1, 2, '#d9843a') + rect(6, 26, 1, 2, '#d9843a')
      };
    }
  }

};

// 고른 괴물을 기억합니다. 저장된 값이 이상하면 공룡으로 시작합니다.
// ── 등급표 ──────────────────────────────────────────────────
// 괴물·대표 건물·주민 모두 같은 5단계 등급과 확률을 씁니다. (p = 그 등급이 나올 확률 %)
const RARITY = [
  { key: 'common', name: '일반', p: 55 },
  { key: 'rare', name: '희귀', p: 25 },
  { key: 'epic', name: '영웅', p: 13 },
  { key: 'legendary', name: '전설', p: 6 },
  { key: 'mythic', name: '신화', p: 1 }
];
const rarityName = key => key === 'secret' ? '비밀' : (RARITY.find(r => r.key === key) || RARITY[0]).name;

// 0~1 사이 숫자(r)로 등급을 뽑습니다. 확률을 차례로 더해 가다 r이 들어가는 칸이 그 등급이에요.
function rollRarity(r = Math.random()) {
  let sum = 0;
  for (const tier of RARITY) {
    sum += tier.p / 100;
    if (r < sum) return tier.key;
  }
  return RARITY[RARITY.length - 1].key;
}
// 목록(list)에서 등급을 뽑고, 그 등급 안에서 하나를 고릅니다. 비밀 항목은 뽑기에서 빠져요.
function rollFrom(list, r1 = Math.random(), r2 = Math.random()) {
  const tier = rollRarity(r1);
  const pool = list.filter(item => item.rarity === tier && !item.secret);
  return pool[Math.floor(r2 * pool.length)];
}
// 한 항목이 실제로 나올 확률(%) = 등급 확률 ÷ 같은 등급 안의 개수
function chanceOf(list, item) {
  const same = list.filter(x => x.rarity === item.rarity && !x.secret).length;
  return (RARITY.find(r => r.key === item.rarity).p / same);
}

// 시끄러울 때마다 확률로 괴물을 뽑습니다. 마지막으로 나타난 괴물은 프로필 얼굴로 기억해요.
const monsterKey = pkey('quiet-city-monster');   // 프로필마다 따로
const monsterList = Object.entries(monsters).map(([kind, m]) => ({ kind, ...m }));
let monsterKind = 'dino';
try { if (monsters[localStorage.getItem(monsterKey)]) monsterKind = localStorage.getItem(monsterKey); } catch { /* 기본 얼굴을 씁니다. */ }
let secretNext = false;   // 숨은 클릭 이스터에그: 다음 괴물을 비밀 괴물로

function rollMonster() {
  if (secretNext) { secretNext = false; return 'cat'; }
  return rollFrom(monsterList).kind;
}

function monsterParts(kind) {
  const p = monsters[kind].draw();
  // .turn은 걸어가는 방향으로 몸을 돌리고, .beast는 걸음·숨쉬기·내려치기를 맡습니다.
  return `<g class="turn"><g class="beast">${p.body}<g class="beast-eyes">${p.eyes}</g><g class="beast-mouth">${p.mouth}</g><g class="paw">${p.paw}</g></g></g>`;
}

// 얼굴 부분만 잘라 보여 주는 작은 그림(프로필, 확률표, 도감에 씁니다)
function monsterFace(kind) {
  return `<svg class="face" viewBox="${monsters[kind].face}" shape-rendering="crispEdges" aria-hidden="true">${monsterParts(kind)}</svg>`;
}

function drawMonster() {
  $('monster').innerHTML = svg(48, 44, monsterParts(monsterKind));
  $('monster').setAttribute('aria-label', '소음 괴물: ' + monsters[monsterKind].name);
  $('avatarSmall').innerHTML = monsterFace(monsterKind);
  $('avatarBig').innerHTML = monsterFace(monsterKind);
}

// 괴물 출현표: 등급별 확률과 괴물 칸을 보여 줍니다. 아직 만나지 않은 괴물은 검은 실루엣과 ???로 가려요.
function drawPicker() {
  const list = $('monsterPicker');
  list.replaceChildren();
  for (const tier of RARITY) {
    const row = document.createElement('div');
    row.className = 'odds-row';
    row.innerHTML = `<span class="rar rar-${tier.key}"></span><strong class="odds-p"></strong><div class="odds-list"></div>`;
    row.querySelector('.rar').textContent = tier.name;
    row.querySelector('.odds-p').textContent = tier.p + '%';
    for (const m of monsterList.filter(x => x.rarity === tier.key && !x.secret)) {
      const met = Boolean(dex.monsters[m.kind]);
      const cell = document.createElement('div');
      cell.className = 'odds-cell' + (met ? '' : ' locked');
      cell.innerHTML = `<span class="pick-face">${monsterFace(m.kind)}</span><span class="odds-name"></span><small></small>`;
      cell.querySelector('.odds-name').textContent = met ? m.name : '???';
      cell.querySelector('small').textContent = chanceOf(monsterList, m).toFixed(1).replace('.0', '') + '%';
      cell.title = met ? m.line : '아직 만나지 못한 괴물';
      row.querySelector('.odds-list').append(cell);
    }
    list.append(row);
  }
  const open = monsterList.filter(m => !m.secret);   // 비밀 괴물은 출현표 개수에서 빼요.
  $('monsterName').textContent = `발견 ${open.filter(m => dex.monsters[m.kind]).length} / ${open.length}`;
}

// ── 도감에 쓰는 저장 칸 ─────────────────────────────────────
// 도착한 시대, 만난 괴물, 받은 배지를 '처음 얻은 날짜'와 함께 기억합니다.
const dexKey = pkey('quiet-city-dex');   // 프로필마다 따로
let landmarkArt = {};      // 시대 건축물 그림(도감 썸네일에도 씁니다)
let currentTask = null;    // 이번 집중에서 고른 할 일 id
let sessionVisits = 0;     // 이번 집중에서 괴물이 찾아온 횟수
let dexReady = false;      // 도감 화면을 그릴 준비가 끝났는지(파일 맨 아래에서 true)
function readDex() {
  try {
    const saved = JSON.parse(localStorage.getItem(dexKey));
    if (saved && typeof saved === 'object') {
      const groups = ['eras', 'monsters', 'badges', 'buildings', 'people', 'golden', 'eggs'];
      return Object.fromEntries(groups.map(g => [g, saved[g] && typeof saved[g] === 'object' ? saved[g] : {}]));
    }
  } catch { /* 처음부터 모읍니다. */ }
  // 시대·괴물·배지에 더해 대표 건물, 주민, 황금 괴물, 이스터에그를 모읍니다.
  return { eras: {}, monsters: {}, badges: {}, buildings: {}, people: {}, golden: {}, eggs: {} };
}
const dex = readDex();

// 새로 얻었을 때만 저장하고 true를 돌려줍니다. 장면 위에 "도감 등록" 알림을 띄웁니다.
function unlock(group, key, label) {
  if (dex[group][key]) return false;
  dex[group][key] = new Date().toISOString();
  try { localStorage.setItem(dexKey, JSON.stringify(dex)); } catch { /* 이번 화면에서만 기억합니다. */ }
  if (label) showToast('도감에 등록! ' + label);
  if (dexReady) renderDex();
  if (group === 'monsters' && dexReady) drawPicker();   // 처음 만난 괴물은 출현표에서도 정체가 공개돼요.
  return true;
}

function showToast(text) {
  // 완공 연출 중에는 알림이 가려지니 연출이 끝난 뒤(약 2.7초 뒤)에 보여 줘요.
  if ($('scene').classList.contains('cinema')) return void setTimeout(() => showToast(text), 2700);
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

// ══ 판타지 도시: 건물 수 → 도시 모습 ══════════════════════════════
// 건물 수(buildings)는 그대로 세고, 그 수로 '도시가 지금 어떤 모습인지'를 정합니다.
//  1단계 진화: 자리(lot)마다 오두막 → 2층집 → 탑 → 대표 건물(4단)로 자랍니다.
//  2단계 합체: 대표 건물 두 채가 다리와 돔으로 이어진 요새가 됩니다.
//  3단계 하늘섬: 가운데 뒤로 하늘섬이 떠올라 다섯 단계에 걸쳐 왕궁이 됩니다.
//  4단계 확장: 뒤쪽에 마을이 생기고, 하늘에 비행선이 늘어납니다.
// 괴물이 건물을 부수면 같은 규칙으로 한 단계 뒤로 돌아갑니다.
// 대표 건물 종류와 등급. 자리마다 확률로 하나가 정해져요(같은 도시면 늘 같은 결과).
const LINES = [
  { key: 'mill', name: '바람 풍차', accent: '#f2c14e', rarity: 'common' },
  { key: 'tree', name: '거목 나무집', accent: '#4f9a5a', rarity: 'common' },
  { key: 'light', name: '하늘 등대', accent: '#ef5a43', rarity: 'rare' },
  { key: 'ship', name: '뱃머리 여관', accent: '#2fa3b5', rarity: 'rare' },
  { key: 'clock', name: '별빛 시계탑', accent: '#3f6fb5', rarity: 'epic' },
  { key: 'magic', name: '수정 마법탑', accent: '#2b8f9a', rarity: 'epic' },
  { key: 'dragon', name: '용의 탑', accent: '#c8323f', rarity: 'legendary' },
  { key: 'gold', name: '황금 성', accent: '#e0a91b', rarity: 'mythic' }
];
// i번째 자리의 대표 건물: 도시 시드로 만든 고정 난수로 등급과 종류를 뽑습니다.
function lotLine(i) {
  return rollFrom(LINES, lotRandom(i, 9), lotRandom(i, 10));
}
const PAIR_NAMES = ['하늘 다리 성문', '거목 풍차 마을', '수정 항구 요새'];
const GRAND_STAGES = ['하늘섬이 떠올랐어요', '하늘섬에 성벽이 생겼어요', '하늘섬에 탑이 솟았어요', '첨탑과 깃발이 올라갔어요', '하늘섬 왕궁 완성!'];
const STONE = '#c9c2b4', WOOD = '#a0663c', DARKWOOD = '#7a4a2a', PLASTER = '#f1dfb8';
// 시대별 재질: 같은 모양의 건물도 시대에 따라 흙·돌·벽돌·유리·흰 금속으로 바뀌어요.
// stone(주 벽) · plaster(밝은 벽) · wood(나무) · dark(어두운 띠) · dome(돔 지붕) · hall(큰 홀 벽)
const PALETTE = {
  ancient:    { key: 'ancient', stone: '#e2bd7f', plaster: '#f1dcae', wood: '#a0663c', dark: '#7a4a2a', dome: GOLD, hall: '#e9d3a6' },
  medieval:   { key: 'medieval', stone: STONE, plaster: PLASTER, wood: WOOD, dark: DARKWOOD, dome: GOLD, hall: '#e9e1d0' },
  industrial: { key: 'industrial', stone: '#b5654a', plaster: '#d8c3a5', wood: '#6b4a3a', dark: '#3a2a20', dome: '#8b96a8', hall: '#c98a6e' },
  modern:     { key: 'modern', stone: '#8fb8d6', plaster: '#f4f6f8', wood: '#6f7d92', dark: '#3a4458', dome: '#8fb8d6', hall: '#dfe7ef' },
  future:     { key: 'future', stone: '#eef3f8', plaster: '#dff6ff', wood: '#9aa7ba', dark: '#2b6f7a', dome: '#7ff0ff', hall: '#eef3f8' }
};
let P = PALETTE.medieval;   // 지금 그리는 건물의 재질(그리기 직전에 시대에 맞춰 바꿔요)
// 잠깐 다른 시대 재질로 그리고 원래대로 돌려놓기(도감 썸네일용)
function withEra(key, draw) {
  const saved = P;
  P = PALETTE[key];
  try { return draw(); } finally { P = saved; }
}
const drawn = new Map();   // 지금 장면에 있는 것: id → { node, sig }
let lots = 0;              // 앞줄 자리 수(넓은 화면 6, 좁은 화면 4)
let lastBuilt = null;      // 가장 최근에 지어진 건물(괴물이 노려봅니다)
const grandLift = () => Math.round(($('scene').clientHeight || 360) * 0.3);   // 하늘섬이 땅에서 떠 있는 높이(px)
// 그림 1칸의 화면 크기(px): 좁으면 3, 보통 4, 넓고 높은 장면이면 5
const unit = () => (sceneWidth < 520 ? 3 : sceneWidth >= 760 && ($('scene').clientHeight || 0) >= 420 ? 5 : 4);

function cityPlan(n) {
  const plan = [];
  const era = eras.filter(e => n >= e.from).pop().key;   // 지금 시대: 도시 전체가 이 시대 모습으로 그려져요.
  const front = Math.min(n, lots * 4);
  for (let i = 0; i < lots; i++) {
    const tier = Math.floor(front / lots) + (i < front % lots ? 1 : 0);
    if (tier) plan.push({ id: 'lot' + i, kind: 'lot', lot: i, line: lotLine(i), tier });
  }
  let rest = n - lots * 4;
  const pairs = Math.floor(lots / 2);
  for (let k = 0; k < Math.min(pairs, Math.max(0, rest)); k++) {
    plan.splice(plan.findIndex(p => p.id === 'lot' + 2 * k), 2,
      { id: 'pair' + k, kind: 'pair', lot: 2 * k, k, a: lotLine(2 * k), b: lotLine(2 * k + 1), tier: 5 });
  }
  rest -= pairs;
  if (rest > 0) plan.push({ id: 'grand', kind: 'grand', tier: Math.min(5, rest) });
  rest -= 5;
  for (let i = 0; i < Math.min(lots * 2, Math.max(0, rest)); i++) plan.push({ id: 'back' + i, kind: 'back', i, line: LINES[(i * 5) % 6], tier: 2 });
  rest -= lots * 2;
  for (let i = 0; i < Math.min(8, Math.max(0, rest)); i++) plan.push({ id: 'sky' + i, kind: 'sky', i, line: LINES[i % 6], tier: 1 });
  plan.forEach(item => { item.era = era; });
  return plan;
}
// coreOf: 건물 자체(종류·단계)가 바뀌었는지 / sigOf: 시대 모습까지 포함해서 바뀌었는지
const coreOf = item => `${item.kind}-${item.tier}-${lots}-${item.line ? item.line.key : ''}`;
const sigOf = item => coreOf(item) + '-' + item.era;

// 색을 조금 어둡게(그림자 색)
function shade(hex, k = 0.72) {
  const v = parseInt(hex.slice(1), 16);
  const c = [v >> 16, (v >> 8) & 255, v & 255].map(x => Math.round(x * k));
  return '#' + c.map(x => x.toString(16).padStart(2, '0')).join('');
}

// ── 1~2단: 오두막, 2층집 ──
function hutArt(c) {
  if (P.key === 'ancient') return { w: 11, h: 12, art:   // 흙으로 빚은 둥근 집
    figure([[1, 4, 9, 8, '#d9a86c', 3]]) + rect(4, 8, 3, 4, '#5b3a29') + rect(3, 6, 2, 1, '#ecc48e') + rect(1, 11, 9, 1, '#b5844f') + rect(7, 6, 1, 1, c) };
  if (P.key === 'industrial') return { w: 11, h: 13, art:   // 굴뚝 달린 벽돌집
    figure([[1, 7, 9, 6, '#b5654a'], [7, 1, 2, 5, '#8a4a37']]) + stairs(5, 8, 6, INK) + stairs(5, 7, 5, '#5a6270') +
    rect(1, 9, 9, 1, '#8a4a37') + rect(1, 11, 9, 1, '#8a4a37') + rect(2, 9, 2, 2, '.w') + rect(6, 10, 2, 3, c) + rect(7, 0, 2, 1, '#d9d4c7') };
  if (P.key === 'modern') return { w: 12, h: 12, art:   // 동네 가게
    figure([[1, 3, 10, 9, '#f4f6f8']]) + rect(0, 2, 12, 1, '#3a4458') + rect(1, 3, 10, 2, c) + rect(2, 6, 5, 5, '.w') + rect(8, 6, 2, 6, '#8fb8d6') };
  if (P.key === 'future') return { w: 12, h: 12, art:   // 캡슐 하우스
    figure([[1, 3, 10, 8, '#eef3f8', 3], [5, 0, 1, 3, '#9aa7ba']]) + blob(3, 4, 6, 4, '#7ff0ff', 2) + rect(1, 9, 10, 1, '.neon') +
    rect(2, 11, 1, 1, INK) + rect(9, 11, 1, 1, INK) + rect(5, 0, 1, 1, c) };
  return { w: 11, h: 12, art: figure([[1, 6, 9, 6, WOOD]]) + rect(8, 7, 2, 5, 'rgba(0,0,0,.18)') +
    stairs(5, 7, 7, INK) + stairs(5, 6, 6, '#e8c26a', '#c99a45') + rect(4, 9, 2, 3, c) + rect(7, 8, 2, 2, '.w') };
}
function houseArt(c) {
  if (P.key === 'ancient') return { w: 14, h: 21, art:   // 평지붕 흙벽돌집 + 사다리
    figure([[1, 10, 12, 11, '#e2bd7f'], [3, 4, 8, 6, '#e9c995']]) + rect(0, 10, 14, 1, '#8a5a3a') + rect(2, 4, 10, 1, '#8a5a3a') +
    rect(5, 6, 2, 2, '#5b3a29') + rect(3, 13, 2, 2, '#5b3a29') + rect(9, 13, 2, 2, '#5b3a29') + rect(6, 16, 3, 5, '#5b3a29') + rect(1, 11, 12, 1, c) +
    rect(12, 11, 1, 10, '#a0663c') + rect(12, 13, 2, 1, '#a0663c') + rect(12, 16, 2, 1, '#a0663c') };
  if (P.key === 'industrial') {   // 굴뚝이 둘 달린 벽돌 연립주택
    let a = figure([[1, 4, 12, 17, '#b5654a'], [2, 0, 2, 4, '#8a4a37'], [10, 0, 2, 4, '#8a4a37']]) + rect(0, 4, 14, 1, '#5a6270');
    for (let y = 6; y < 18; y += 4) a += rect(2, y, 3, 2, '.w') + rect(9, y, 3, 2, '.w') + rect(2, y + 2, 3, 1, '#f1dfb8') + rect(9, y + 2, 3, 1, '#f1dfb8');
    return { w: 14, h: 21, art: a + rect(6, 16, 2, 5, c) + rect(1, 12, 12, 1, '#3a2a20') };
  }
  if (P.key === 'modern') {   // 발코니가 있는 아파트
    let a = figure([[1, 2, 12, 22, '#dfe7ef'], [9, 0, 3, 2, '#8b96a8']]) + rect(6, 2, 2, 22, c);
    for (let y = 4; y < 20; y += 4) a += rect(2, y, 3, 2, '.w') + rect(9, y, 3, 2, '.w') + rect(1, y + 2, 12, 1, '#8b96a8');
    return { w: 14, h: 24, art: a + rect(5, 20, 4, 4, '#8fb8d6') };
  }
  if (P.key === 'future') {   // 네온 띠가 빛나는 미래 타워 + 착륙장
    let a = figure([[3, 4, 8, 22, '#eef3f8', 2], [0, 14, 14, 3, '#dff6ff', 1]]) + blob(4, 1, 6, 4, '#7ff0ff', 2);
    for (let y = 7; y < 24; y += 4) a += rect(4, y, 6, 1, '.neon');
    return { w: 14, h: 26, art: a + rect(6, 22, 2, 4, '#2b6f7a') + rect(1, 14, 2, 1, c) + rect(11, 14, 2, 1, c) };
  }
  return { w: 14, h: 21, art: figure([[1, 14, 12, 7, STONE], [1, 7, 12, 7, PLASTER], [10, 1, 2, 5, STONE]]) +
    rect(1, 7, 12, 1, DARKWOOD) + rect(1, 13, 12, 1, DARKWOOD) + rect(4, 8, 1, 5, DARKWOOD) + rect(9, 8, 1, 5, DARKWOOD) +
    rect(2, 9, 2, 2, '.w') + rect(6, 9, 2, 2, '.w') + rect(10, 9, 2, 2, '.w') +
    stairs(7, 8, 8, INK) + stairs(7, 7, 7, c, shade(c)) +
    rect(5, 16, 3, 5, '#5b3a29') + rect(9, 16, 3, 2, '.w') + rect(1, 15, 12, 1, 'rgba(0,0,0,.12)') };
}

// ── 3~4단: 자리마다 다른 대표 건물 (4단이 더 높고 장식이 많습니다) ──
function signatureArt(line, tier) {
  // 현대·미래 시대에는 대표 건물이 고층 빌딩이 되고, 원래 건물의 특징은 지붕 장식으로 남아요.
  const r = (P.key === 'modern' || P.key === 'future') ? towerArt(line, tier) : signatureBase(line, tier);
  if (P.key === 'future') {
    // 미래 시대: 바닥에 네온 띠, 4단이면 꼭대기 위에 빙글 도는 홀로그램 고리
    r.art += rect(0, r.h - 1, r.w, 1, '.neon');
    if (tier >= 4) r.art += `<g class="holo">${rect(1, 1, r.w - 2, 1, '#7ff0ff') + rect(1, 4, r.w - 2, 1, '#7ff0ff') + rect(0, 2, 1, 2, '#7ff0ff') + rect(r.w - 1, 2, 1, 2, '#7ff0ff')}</g>`;
  }
  if (P.key === 'industrial') r.art += rect(0, r.h - 3, r.w, 1, '#3a2a20');   // 산업 시대: 그을음 띠
  return r;
}
// 현대(유리 빌딩)·미래(흰 타워 + 네온) 대표 건물. line마다 높이·폭·실루엣과 지붕 장식(crown)이 달라요.
// 실루엣: slim(가는 첨탑) · stack(계단식) · round(둥근 지붕) · twin(쌍둥이 타워 + 연결 다리)
const TOWER_SHAPES = {
  light: { h: 52, w: 14, s: 'slim' }, clock: { h: 46, w: 16, s: 'stack' }, mill: { h: 40, w: 16, s: 'round' },
  tree: { h: 44, w: 18, s: 'stack' }, ship: { h: 38, w: 18, s: 'round' }, magic: { h: 50, w: 14, s: 'slim' },
  dragon: { h: 54, w: 18, s: 'twin' }, gold: { h: 48, w: 16, s: 'stack' }
};
function towerArt(line, tier) {
  const c = line.accent, big = tier >= 4, future = P.key === 'future', gold = line.key === 'gold';
  const shape = TOWER_SHAPES[line.key] || TOWER_SHAPES.clock;
  const w = shape.w, h = big ? shape.h : Math.round(shape.h * 0.72), top = big ? 12 : 8, cx = Math.floor(w / 2);
  const main = gold ? '#f2c94c' : future ? '#eef3f8' : '#8fb8d6';       // 주 벽(미래는 흰 금속, 현대는 유리)
  const light = gold ? '#f7dd7a' : future ? '#dff6ff' : '#a9cbe3';
  // 1) 실루엣
  let parts;
  if (shape.s === 'slim') parts = [[cx - 5, h - 10, 10, 10, light, future ? 2 : 0], [cx - 3, top, 6, h - top, main, future ? 1 : 0]];
  else if (shape.s === 'stack') parts = [[1, h - 14, w - 2, 14, main], [3, h - 26, w - 6, 12, light], [5, top, w - 10, h - 26 - top, main]];
  else if (shape.s === 'round') parts = [[2, top + 4, w - 4, h - top - 4, main], [2, top, w - 4, 9, light, 4]];
  else parts = [[1, top + 8, 6, h - top - 8, main], [w - 7, top, 6, h - top, main], [7, top + 14, w - 14, 3, light]];
  let a = figure(parts);
  // 2) 창문: 미래는 네온 띠(건물 고유 색과 하늘색이 번갈아), 현대는 가로 줄 유리창
  const left = Math.min(...parts.map(p => p[0])) + 1, right = Math.max(...parts.map(p => p[0] + p[2])) - 1;
  for (let y = top + 4, k = 0; y < h - 3; y += future ? 5 : 3, k++) {
    const row = parts.filter(p => y >= p[1] + 1 && y < p[1] + p[3] - 1);
    for (const p of row) a += rect(p[0] + 1, y, p[2] - 2, 1, future ? (k % 2 ? c : '.neon') : '.w');
  }
  if (!future) a += rect(left, top + 2, 1, h - top - 2, c);   // 현대: 옆면 색 띠
  a += rect(cx - 2, h - 4, 4, 4, future ? '#2b6f7a' : '#3a4458');   // 입구
  // 3) 지붕 장식: 원래 대표 건물의 특징
  const k = line.key, tx = shape.s === 'twin' ? w - 4 : cx;   // 쌍둥이는 높은 쪽 타워 위에
  if (k === 'light') a += rect(tx - 1, top - 6, 2, 6, INK) + rect(tx - 1, top - 7, 2, 1, '.beacon') +
    (future && big ? `<g class="beam">${rect(tx + 1, top - 7, 16, 1, '#fff3b0') + rect(tx + 1, top - 6, 20, 1, '#fff3b0')}</g>` : '');
  if (k === 'clock') a += future ? rect(cx - 3, top + 2, 6, 3, INK) + rect(cx - 2, top + 3, 4, 1, '.neon') : blob(cx - 3, top + 1, 6, 6, '#fff7ea', 2) +
    `<g class="hands" style="transform-origin:${cx}px ${top + 4}px">${rect(cx, top + 2, 1, 2, INK) + rect(cx, top + 4, 2, 1, INK)}</g>`;
  if (k === 'mill') a += rect(cx - 1, top - 8, 2, 8, '#dfe7ef') + `<g class="blades" style="transform-origin:${cx}px ${top - 8}px">` +
    rect(cx - 1, top - 14, 2, 6, '#ffffff') + rect(cx - 7, top - 8, 6, 2, '#ffffff') + rect(cx + 1, top - 7, 6, 2, '#ffffff') + rect(cx - 1, top - 9, 2, 2, INK) + '</g>';
  if (k === 'tree') a += figure([[cx - 7, top - 5, 6, 5, '#3f9a4a', 2], [cx - 1, top - 7, 7, 7, '#4f9a5a', 2]]) + blob(cx - 6, top - 4, 3, 2, '#6fcf5f', 1) +
    (future ? `<g opacity=".55">${blob(cx - 8, top - 9, 16, 10, '#bfefff', 4)}</g>` : rect(left + 1, top + 12, 3, 1, '#62c95a') + rect(right - 3, top + 18, 3, 1, '#62c95a'));
  if (k === 'ship') a += rect(0, top - 1, w, 2, INK) + rect(1, top - 1, w - 2, 1, future ? '#7ff0ff' : '#ffd23f') +
    (future ? figure([[cx - 5, top - 6, 9, 4, '#eef3f8', 2]]) + rect(cx - 3, top - 6, 4, 1, '#7ff0ff') : rect(cx - 2, top - 2, 4, 1, '#ffffff'));
  if (k === 'magic') a += `<g class="crystal">${figure([[cx - 2, top - 8, 4, 8, '#7ff0ff', 1]]) + rect(cx - 1, top - 7, 1, 3, '#ffffff')}</g>`;
  if (k === 'dragon') { for (let y = top + 6; y < h - 6; y += 8) a += rect(w - 7, y, 6, 2, c) + rect(1, y + 4, 6, 2, c);
    a += `<g class="crystal">${figure([[tx - 2, top - 6, 4, 6, '#ff8a3d', 2]]) + rect(tx - 1, top - 7, 2, 2, '#ffd23f')}</g>`; }
  if (gold) a += rect(cx - 4, top - 2, 8, 2, GOLD) + rect(cx - 4, top - 4, 2, 2, GOLD) + rect(cx - 1, top - 5, 2, 3, GOLD) + rect(cx + 2, top - 4, 2, 2, GOLD) + rect(cx - 1, top - 1, 2, 1, '#ef5a43');
  return { w, h, art: a };
}

function signatureBase(line, tier) {
  const c = line.accent, big = tier >= 4;
  if (line.key === 'dragon') {
    // 용의 탑(전설): 검은 돌탑을 붉은 용이 휘감고, 꼭대기 화로에 불이 타요.
    const h = big ? 46 : 32;
    let a = figure([[3, 10, 10, h - 10, '#4a4f60'], [1, h - 5, 14, 5, '#3a3f50']]) + rect(10, 11, 2, h - 11, 'rgba(0,0,0,.2)');
    for (let y = 14; y < h - 6; y += 6) a += rect(7, y, 2, 3, '.lamp');
    a += figure([[2, 6, 12, 4, '#3a3f50']]) + `<g class="crystal">${figure([[5, 1, 6, 5, '#ff8a3d', 2]]) + rect(7, 0, 2, 2, '#ffd23f')}</g>`;
    if (big) {
      for (let k = 0; k < 4; k++) a += rect(k % 2 ? 2 : 4, 16 + k * 7, 10, 2, c) + rect(k % 2 ? 12 : 2, 17 + k * 7, 2, 4, c);
      a += figure([[12, 12, 5, 4, c, 1]]) + rect(16, 13, 1, 1, '#ffd23f') + rect(11, 11, 2, 2, BONE);
    }
    return { w: 18, h, art: a };
  }
  if (line.key === 'gold') {
    // 황금 성(신화): 금빛 벽, 세 개의 첨탑, 보석, 반짝이는 깃발
    const h = big ? 44 : 30, G = '#f2c94c', G2 = '#d4a017';
    let a = figure([[1, h - 18, 18, 18, G], [0, h - 28, 5, 28, G], [15, h - 28, 5, 28, G], [7, h - 34, 6, 22, G]]) +
      rect(1, h - 18, 18, 1, G2) + blob(7, h - 8, 6, 8, '#7a4a2a', 2) + rect(3, h - 22, 2, 3, '.w') + rect(16, h - 22, 2, 3, '.w') + rect(9, h - 28, 2, 3, '.w') +
      stairs(2, h - 28, 4, INK) + stairs(2, h - 29, 3, '#ef5a43') + stairs(17, h - 28, 4, INK) + stairs(17, h - 29, 3, '#ef5a43') +
      stairs(10, h - 34, 6, INK) + stairs(10, h - 35, 5, '#3f6fb5') + rect(9, h - 15, 2, 2, '#7ff0ff') + rect(4, h - 13, 2, 2, '#ef5a43') + rect(14, h - 13, 2, 2, '#62c95a');
    if (big) a += rect(10, h - 44, 1, 5, INK) + `<g class="flag">${rect(11, h - 44, 4, 2, '#ef5a43')}</g>` + `<g class="crystal">${rect(1, 2, 1, 1, '#fff6c8') + rect(18, 5, 1, 1, '#fff6c8') + rect(4, 9, 1, 1, '#fff6c8')}</g>`;
    return { w: 20, h, art: a };
  }
  if (line.key === 'light') {
    const h = big ? 42 : 30;
    let a = figure([[4, 10, 6, 8, '#fff7ea'], [3, 18, 8, 8, '#fff7ea'], [2, 26, 10, h - 31, '#fff7ea'], [1, h - 5, 12, 5, P.stone], [4, 4, 6, 5, '#ffe9a8']]);
    for (let y = 12; y < h - 6; y += 6) a += rect(y < 18 ? 4 : y < 26 ? 3 : 2, y, y < 18 ? 6 : y < 26 ? 8 : 10, 3, c);
    a += rect(3, 9, 8, 1, INK) + rect(6, 5, 2, 3, '.lamp') + stairs(7, 4, 4, INK) + stairs(7, 3, 3, c) + rect(6, h - 4, 2, 4, '#5b3a29');
    if (big) a += `<g class="beam">${rect(10, 5, 14, 1, '#fff3b0') + rect(10, 6, 18, 1, '#fff3b0') + rect(10, 7, 14, 1, '#fff3b0')}</g>`;
    return { w: 14, h, art: a };
  }
  if (line.key === 'clock') {
    const h = big ? 44 : 30;
    let a = figure([[2, 10, 10, h - 10, P.stone]]) + rect(9, 11, 2, h - 11, 'rgba(0,0,0,.15)') +
      stairs(7, 11, 9, INK) + stairs(7, 10, 8, c, shade(c)) + rect(7, 0, 1, 3, GOLD) +
      blob(3, 13, 8, 8, INK, 2) + blob(4, 14, 6, 6, '#fff7ea', 2) +
      `<g class="hands" style="transform-origin:7.5px 17.5px">${rect(7, 15, 1, 3, INK) + rect(7, 17, 3, 1, INK)}</g>`;
    for (let y = 24; y < h - 6; y += 6) a += rect(6, y, 2, 3, '.w');
    if (big) a += rect(1, 22, 12, 2, P.dark) + rect(1, 21, 1, 1, P.dark) + rect(12, 21, 1, 1, P.dark) + rect(5, h - 6, 4, 6, '#5b3a29') + rect(6, 1, 3, 1, GOLD);
    return { w: 14, h, art: a };
  }
  if (line.key === 'mill') {
    const h = big ? 40 : 30, len = big ? 9 : 6;
    const blade = figure([[7, 11 - len, 2, len - 1, '#fff7ea'], [7, 13, 2, len - 1, '#fff7ea'], [9 - len - 1, 11, len - 1, 2, '#fff7ea'], [10, 11, len - 1, 2, '#fff7ea']]);
    const a = figure([[5, 13, 6, 8, P.wood], [4, 21, 8, h - 21, P.plaster]]) + stairs(8, 14, 5, INK) + stairs(8, 13, 4, c, shade(c)) +
      rect(7, 26, 2, 2, '.w') + rect(6, h - 5, 4, 5, '#5b3a29') + rect(4, 21, 8, 1, P.dark) +
      `<g class="blades" style="transform-origin:8px 12px">${blade}${rect(7, 11, 2, 2, INK)}</g>`;
    return { w: 16, h, art: a };
  }
  if (line.key === 'tree') {
    const h = big ? 44 : 30, G = '#3f9a4a';
    let a = figure([[7, 12, 4, h - 12, P.dark], [5, h - 3, 8, 3, P.dark], [0, 4, 18, 11, G, 3], [3, 0, 12, 7, G, 3]]) +
      blob(2, 5, 6, 3, '#6fcf5f', 1) + blob(9, 1, 5, 3, '#6fcf5f', 1) + rect(10, 18, 1, h - 21, '#c99a45');
    for (let y = 19; y < h - 3; y += 3) a += rect(9, y, 3, 1, '#c99a45');
    if (big) a += figure([[5, 8, 8, 5, P.wood]]) + stairs(9, 9, 4, INK) + stairs(9, 8, 3, '#c8473b') + rect(7, 10, 2, 2, '.w') + rect(12, 16, 2, 2, '.lamp');
    return { w: 18, h, art: a };
  }
  if (line.key === 'ship') {
    const h = big ? 40 : 30;
    let a = figure([[0, h - 9, 18, 5, '#8a5a3a'], [2, h - 4, 14, 4, '#8a5a3a'], [3, h - 16, 12, 7, P.plaster]]) +
      rect(0, h - 7, 18, 1, c) + rect(5, h - 14, 2, 2, '.w') + rect(9, h - 14, 2, 2, '.w') + rect(13, h - 14, 1, 2, '.w') + stairs(9, h - 15, 7, INK) + stairs(9, h - 16, 6, c, shade(c));
    if (big) a += rect(9, 2, 1, h - 21, INK) + figure([[4, 5, 10, 9, '#fff7ea', 1]]) + rect(4, 9, 10, 1, c) + `<g class="flag">${rect(10, 2, 4, 2, c)}</g>`;
    return { w: 18, h, art: a };
  }
  // 수정 마법탑: 돌 덩어리가 엇갈려 쌓이고, 꼭대기에 빛나는 수정
  const h = big ? 44 : 30;
  const parts = [];
  for (let y = h, k = 0; y > 14; y -= 7, k++) parts.push([2 + (k % 2), Math.max(14, y - 7), 10, Math.min(7, y - 14), '#9aa3b5']);
  let a = figure(parts) + stairs(7, 15, 9, INK) + stairs(7, 14, 8, '#2b6f7a', '#1d4f57') + rect(9, 4, 2, 2, '#2b6f7a');
  for (let y = 18; y < h - 4; y += 7) a += rect(6, y, 2, 3, '.w');
  a += `<g class="crystal">${figure([[6, 0, 3, 4, '#7ff0ff', 1]])}</g>`;
  if (big) a += `<g class="float">${figure([[0, 20, 2, 2, '#9aa3b5'], [13, 28, 2, 2, '#9aa3b5']])}</g>`;
  return { w: 14, h, art: a };
}

// 합체 요새: 양옆 대표 건물 + 가운데 큰 홀과 금빛 돔, 다리, 깃발
function pairArt(item) {
  const A = signatureArt(item.a, 4), B = signatureArt(item.b, 4);
  const w = 46, h = 50;
  const hall = figure([[13, 28, 20, 22, P.hall], [15, 14, 16, 14, P.dome, 6]]) + blob(19, 38, 8, 12, '#5b3a29', 3) +
    rect(12, 20, 22, 3, P.dark) + rect(12, 19, 22, 1, INK) + rect(16, 29, 3, 7, item.a.accent) + rect(27, 29, 3, 7, item.b.accent) +
    rect(22, 10, 2, 5, GOLD) + `<g class="flag">${rect(24, 10, 5, 3, item.a.accent)}</g>` + rect(17, 17, 3, 2, '#fff6c8');
  return { w, h, art: `<g transform="translate(0 ${h - A.h})">${A.art}</g>${hall}<g transform="translate(${w - B.w} ${h - B.h})">${B.art}</g>` };
}

// 하늘섬 왕궁: 단계(tier 1~5)가 오를 때마다 성벽 → 탑 → 첨탑 → 수정이 더해집니다.
function grandArt(stage) {
  const w = 64, h = 64;
  let a = '';
  if (stage >= 5) a += `<g class="aura">${blob(2, 0, 60, 44, 'rgba(255,240,170,.35)', 14)}</g>`;
  for (let i = 0; i < 18; i++) a += rect(4 + i, 44 + i, 56 - i * 2, 1, i % 3 ? '#8a7a6a' : '#76685a');
  a += rect(2, 41, 60, 3, '#62c95a') + rect(4, 44, 56, 1, '#3f9a4a') + `<g class="fall">${rect(51, 44, 3, 20, '#8fd3f0')}</g>`;
  a += rect(6, 36, 2, 5, P.dark) + figure([[3, 31, 8, 6, '#3f9a4a', 2]]);
  if (stage >= 2) {
    const crenels = [];
    for (let x = 14; x < 50; x += 4) crenels.push([x, 27, 2, 2, P.hall]);
    a += figure([...crenels, [14, 29, 36, 12, P.hall]]) + blob(28, 33, 8, 8, '#5b3a29', 3);
  }
  if (stage >= 3) a += figure([[12, 16, 8, 25, P.hall], [44, 16, 8, 25, P.hall], [25, 10, 14, 31, P.plaster]]) +
    rect(15, 22, 2, 3, '.w') + rect(47, 22, 2, 3, '.w') + rect(31, 16, 2, 3, '.w') + rect(28, 24, 2, 3, '.w') + rect(34, 24, 2, 3, '.w');
  const roof = P.key === 'future' ? '#2b8f9a' : '#3f6fb5', roof2 = P.key === 'future' ? '#1d6f78' : '#2c5089';
  if (P.key === 'future') a += `<g class="prop">${rect(16, 62, 4, 2, '#7ff0ff') + rect(30, 62, 4, 2, '#7ff0ff') + rect(44, 62, 4, 2, '#7ff0ff')}</g>`;   // 섬 아래 추진 불꽃
  if (stage >= 4) a += stairs(16, 16, 8, INK) + stairs(16, 15, 7, roof, roof2) + stairs(48, 16, 8, INK) + stairs(48, 15, 7, roof, roof2) +
    stairs(32, 10, 9, INK) + stairs(32, 9, 8, roof, roof2) + `<g class="flag">${rect(16, 5, 1, 4, INK) + rect(17, 5, 4, 2, GOLD) + rect(48, 5, 1, 4, INK) + rect(49, 5, 4, 2, '#ef5a43')}</g>`;
  if (stage >= 5) a += `<g class="crystal">${figure([[30, -3, 5, 6, '#7ff0ff', 1]])}</g>`;
  return { w, h, art: a };
}

// 비행선: 풍선 + 곤돌라 + 프로펠러
function airshipArt(c) {
  if (P.key === 'future') return { w: 20, h: 9, art:   // 미래: 하늘색 창이 달린 비행 자동차 + 추진 불꽃
    figure([[1, 3, 18, 4, '#eef3f8', 2]]) + blob(6, 0, 8, 4, '#7ff0ff', 2) + rect(2, 5, 16, 1, c) + `<g class="prop">${rect(19, 4, 1, 2, '#7ff0ff')}</g>` + rect(4, 7, 3, 1, INK) + rect(13, 7, 3, 1, INK) };
  return { w: 20, h: 13, art: figure([[2, 0, 16, 7, c, 3], [6, 9, 8, 3, P.wood]]) + rect(4, 2, 12, 1, 'rgba(255,255,255,.35)') +
    rect(6, 7, 1, 2, INK) + rect(13, 7, 1, 2, INK) + `<g class="prop">${rect(15, 9, 1, 3, INK)}</g>` + rect(8, 10, 2, 1, '.w') };
}

function itemArt(item) {
  P = PALETTE[item.era] || PALETTE.medieval;   // 이 건물은 지금 시대 재질로 그려요.
  if (item.kind === 'pair') return pairArt(item);
  if (item.kind === 'grand') return grandArt(item.tier);
  if (item.kind === 'sky') return airshipArt(item.line.accent);
  if (item.kind === 'back') return houseArt(item.line.accent);
  return item.tier === 1 ? hutArt(item.line.accent) : item.tier === 2 ? houseArt(item.line.accent) : signatureArt(item.line, item.tier);
}

function makeItem(item) {
  const {w, h, art} = itemArt(item);
  // 하늘섬은 장면 높이에 맞춰 줄여서 위로 잘리지 않게 합니다.
  const sceneH = $('scene').clientHeight || 360;
  const scale = item.kind === 'grand' ? Math.min(unit(), (sceneH - 36 - grandLift() - 14) / h)
    : unit() * (item.kind === 'back' ? 0.55 : item.kind === 'sky' ? 0.7 : item.kind === 'pair' ? 0.85 : 1);
  const node = document.createElement('div');
  node.className = 'building ' + item.kind;
  node.style.setProperty('--facade', (item.line || item.a || LINES[2]).accent);
  node.style.width = w * scale + 'px';
  node.style.height = h * scale + 'px';
  node.innerHTML = svg(w, h, art);
  return node;
}

// 장면 안 자리: 앞줄은 자리 칸의 가운데, 합체 요새는 두 칸 사이, 하늘섬은 한가운데 공중
function placeItem(node, item) {
  const margin = 12, lotW = (sceneWidth - margin * 2) / lots;
  const height = $('scene').clientHeight || 360;
  let cx, bottom = 36;
  if (item.kind === 'lot') cx = margin + (item.lot + 0.5) * lotW;
  else if (item.kind === 'pair') cx = margin + (item.lot + 1) * lotW;
  else if (item.kind === 'grand') { cx = sceneWidth / 2; bottom = 36 + grandLift(); }
  else if (item.kind === 'back') cx = margin + (item.i + 0.5) * (sceneWidth - margin * 2) / (lots * 2);
  else {
    // 비행선은 하늘섬을 가리지 않게 왼쪽·오른쪽 하늘에 번갈아 띄웁니다.
    const side = item.i % 2 ? 0.7 : 0.04;
    cx = sceneWidth * (side + 0.06 + Math.floor(item.i / 2) * 0.055);
    bottom = height * (0.6 + (item.i % 4) * 0.08);
  }
  node.style.left = cx - parseFloat(node.style.width) / 2 + 'px';
  node.style.bottom = bottom + 'px';
}

// ── 짓는 연출 ──
// 모든 건물: 땅에서 빛기둥이 솟고 건물이 밀려 올라옵니다.
// 대표 건물 완성·합체·하늘섬: 카메라가 다가가고, 위아래 검은 띠, '완공!' 현수막, 불꽃놀이.
function milestone(item) {
  if (item.kind === 'lot' && item.tier === 4) return [item.line.name + ' 완공!', `${rarityName(item.line.rarity)} 등급 대표 건물이 완성됐어요`];
  if (item.kind === 'pair') return [PAIR_NAMES[item.k % PAIR_NAMES.length] + ' 완공!', '두 건물이 하나로 합쳐졌어요'];
  if (item.kind === 'grand') return [GRAND_STAGES[item.tier - 1], item.tier === 5 ? '도시의 상징이 완성됐어요' : `하늘섬 ${item.tier} / 5단계`];
  if (item.kind === 'sky' && item.i === 0) return ['첫 비행선 출항!', '하늘길이 열렸어요'];
  return null;
}

function lightPillar(node) {
  const pillar = document.createElement('i');
  pillar.className = 'pillar';
  pillar.style.left = parseFloat(node.style.left) + node.offsetWidth / 2 - 14 + 'px';
  pillar.style.bottom = node.style.bottom;
  $('world').append(pillar);
  pillar.animate([{ opacity: 0, transform: 'scaleY(.2)' }, { opacity: 1, transform: 'scaleY(1)', offset: .3 }, { opacity: 0, transform: 'scaleY(1.1)' }],
    { duration: 900, easing: 'steps(6, end)' }).finished.then(() => pillar.remove());
}

// 불꽃놀이: 하늘 여러 군데에서 픽셀 불꽃이 퍼졌다가 떨어집니다. (bursts = 터지는 횟수, start = 첫 불꽃까지 기다리는 ms)
function fireworks(bursts, start) {
  const scene = $('scene');
  const colors = ['#ffd23f', '#ef5a43', '#7ff0ff', '#ffffff', '#62c95a'];
  for (let burst = 0; burst < bursts; burst++) {
    const bx = scene.clientWidth * (0.2 + Math.random() * 0.6), by = scene.clientHeight * (0.12 + Math.random() * 0.22);
    for (let i = 0; i < 14; i++) {
      const spark = document.createElement('i');
      spark.className = 'spark';
      spark.style.left = bx + 'px';
      spark.style.top = by + 'px';
      spark.style.background = colors[(i + burst) % colors.length];
      scene.append(spark);
      const angle = (i / 14) * Math.PI * 2, dist = 34 + Math.random() * 22;
      spark.animate([{ transform: 'translate(0,0)', opacity: 1 }, { transform: `translate(${Math.cos(angle) * dist}px, ${Math.sin(angle) * dist}px)`, opacity: 1, offset: .55 },
        { transform: `translate(${Math.cos(angle) * dist * 1.1}px, ${Math.sin(angle) * dist + 26}px)`, opacity: 0 }],
        { duration: 1100, delay: start + burst * 380, easing: 'steps(8, end)', fill: 'backwards' }).finished.then(() => spark.remove());
    }
  }
}

let cinemaUntil = 0;
function cinematic(node, [title, sub]) {
  if (reducedMotion.matches) return showToast(title);
  const now = performance.now();
  if (now < cinemaUntil) return showToast(title);  // 연출이 겹치면 알림으로만
  cinemaUntil = now + 2600;
  const scene = $('scene'), world = $('world');
  const cx = parseFloat(node.style.left) + node.offsetWidth / 2;
  const cy = scene.clientHeight - parseFloat(node.style.bottom) - node.offsetHeight / 2;
  world.style.transformOrigin = `${cx}px ${cy}px`;
  world.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)', offset: .22 }, { transform: 'scale(1.14)', offset: .78 }, { transform: 'scale(1)' }],
    { duration: 2600, easing: 'cubic-bezier(.4,0,.2,1)' });
  scene.classList.add('cinema');
  const banner = document.createElement('div');
  banner.className = 'banner';
  banner.innerHTML = '<strong></strong><small></small>';
  banner.querySelector('strong').textContent = title;
  banner.querySelector('small').textContent = sub;
  scene.append(banner);
  banner.animate([{ opacity: 0, transform: 'translate(-50%, 12px) scale(.9)' }, { opacity: 1, transform: 'translate(-50%, 0) scale(1)', offset: .15 },
    { opacity: 1, transform: 'translate(-50%, 0) scale(1)', offset: .85 }, { opacity: 0, transform: 'translate(-50%, -8px) scale(1)' }],
    { duration: 2400, delay: 200, easing: 'steps(12, end)', fill: 'backwards' });
  fireworks(3, 350);
  setTimeout(() => { scene.classList.remove('cinema'); banner.remove(); }, 2650);
}

function announceBuild(node, item, quiet) {
  lightPillar(node);
  node.classList.add('rising');
  const big = milestone(item);
  if (big && !quiet) cinematic(node, big);
  if (!quiet) playSfx(big ? 'fanfare' : 'build');   // 한꺼번에 여러 채가 생기면 마지막 한 번만 소리 내요.
  // 도감 '완공한 건축물': 처음 완공될 때 등록하고 알림을 띄워요.
  // (연출을 먼저 시작해야 알림이 연출에 가려지지 않고, 연출이 끝난 뒤에 보여요.)
  if (item.kind === 'lot' && item.tier === 4) unlock('buildings', item.line.key, item.line.name);
  if (item.kind === 'pair') unlock('buildings', 'pair' + item.k, PAIR_NAMES[item.k % PAIR_NAMES.length]);
  if (item.kind === 'grand' && item.tier === 5) unlock('buildings', 'grand', '하늘섬 왕궁');
  if (item.kind === 'sky') unlock('buildings', 'airship', '비행선');
}

// 다음 건물이 생길 자리(공사장 크레인 위치). 하늘에 생기는 것이면 공사장을 숨깁니다.
function nextBuildSpot() {
  const next = cityPlan(buildings + 1);
  const item = next.find(p => !drawn.has(p.id) || drawn.get(p.id).sig !== sigOf(p));
  if (!item || item.kind === 'sky' || item.kind === 'grand') return null;
  const margin = 12, lotW = (sceneWidth - margin * 2) / lots;
  if (item.kind === 'back') return margin + (item.i + 0.5) * (sceneWidth - margin * 2) / (lots * 2);
  return margin + (item.lot + (item.kind === 'pair' ? 1 : 0.5)) * lotW;
}

// 흔들림과 먼지는 화면 효과입니다. 기록에 쓰는 건물 수는 바꾸지 않습니다.
// fill이 'none'이면 기다리는 동안(delay)에는 원래 모션(걸음 등)이 그대로 보입니다.
function effect(node, frames, duration, delay = 0, fill = 'backwards') {
  if (reducedMotion.matches) return;
  return node.animate(frames, {duration, delay, easing: 'ease-in-out', fill});
}

// 건물이 무너지는 모습. style에 따라 조금씩 달라요.
//  기본: 하얗게 번쩍 → 좌우로 흔들림 → 계단식으로 땅속에 가라앉음 (+ 벽돌 조각, 먼지)
//  melt(녹음) · burn(불탐) · fade(흐려짐) · squeeze(쪼그라듦) · lift(위로 빨려 올라감) · snow · orb(파편 색만 다름)
function collapse(node, style = 'crumble') {
  if (reducedMotion.matches) return node.remove();
  const left = parseFloat(node.style.left), bottom = parseFloat(node.style.bottom);
  const w = node.offsetWidth, h = node.offsetHeight;
  const facade = node.style.getPropertyValue('--facade') || '#c98269';
  const chipColors = { melt: ['#5fd38a', '#3fae68'], burn: ['#ff8a3d', '#3a2a20'], snow: ['#ffffff', '#cfe8f5'], orb: ['#c8323f', '#3a0f1a'] }[style] || [facade, INK];
  const tint = { melt: 'hue-rotate(70deg) saturate(2) brightness(1.2)', burn: 'sepia(1) saturate(4) hue-rotate(-25deg) brightness(1.1)', snow: 'brightness(2) saturate(.2)' }[style] || 'brightness(2.4)';
  node.animate([{filter: tint}, {filter: tint, offset: .6}, {filter: 'none'}], {duration: style === 'crumble' ? 140 : 420});
  let end;
  if (style === 'fade') {
    // 유령이 지나간 건물: 깜빡이며 흐려져 사라져요.
    end = node.animate([{opacity: 1}, {opacity: .2}, {opacity: .8}, {opacity: .1}, {opacity: 0}], {duration: 700, easing: 'steps(5, end)', fill: 'forwards'});
  } else if (style === 'lift') {
    // 견인 광선: 흔들리다가 위로 빨려 올라가며 작아져요.
    end = node.animate([{transform: 'translateY(0) scale(1)'}, {transform: 'translateY(-10px) rotate(-4deg) scale(.95)', offset: .3},
      {transform: `translateY(${-h * 1.6}px) rotate(8deg) scale(.2)`, opacity: 0}], {duration: 900, delay: 150, easing: 'steps(9, end)', fill: 'forwards'});
  } else {
    node.animate([{transform: 'translateX(0)'}, {transform: 'translateX(-4px)'}, {transform: 'translateX(4px)'},
      {transform: 'translateX(-3px)'}, {transform: 'translateX(0)'}], {duration: 220, easing: 'steps(4, end)'});
    // 아래로 내려가는 만큼 아래쪽을 잘라 내서, 땅에 빨려 들어가는 것처럼 보입니다. (쪼그라들 때는 옆으로도 좁아져요)
    const squeeze = style === 'squeeze' ? ' scaleX(.4)' : '';
    end = node.animate([{transform: 'translateY(0)', clipPath: 'inset(0 0 0 0)'},
      {transform: `translateY(${h}px)${squeeze}`, clipPath: `inset(0 0 ${h}px 0)`}],
      {duration: style === 'melt' ? 900 : 560, delay: 200, easing: 'steps(7, end)', fill: 'forwards'});
  }
  end.finished.then(() => node.remove(), () => node.remove());

  for (let i = 0; i < 9; i++) {
    const chip = document.createElement('i');
    const r1 = Math.random(), r2 = Math.random();
    chip.className = 'chip';
    chip.style.left = left + w * r1 + 'px';
    chip.style.bottom = bottom + h * (.35 + .6 * r2) + 'px';
    chip.style.background = chipColors[i % 3 ? 0 : 1];
    $('world').append(chip);   // 괴물보다 앞에 보이도록 맨 위 층에 붙입니다.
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
    $('world').append(dust);
    dust.animate([{opacity: 0, transform: 'scale(.5)'}, {opacity: 1, transform: 'scale(1)', offset: .25},
      {opacity: 0, transform: 'translateY(-20px) scale(1.7)'}],
      {duration: 800, delay: 180 + i * 70, easing: 'steps(5, end)', fill: 'backwards'}).finished.then(() => dust.remove());
  }
}

// 괴물이 서야 할 자리. mode에 따라 달라요.
//  near: 앞발 끝(그림 왼쪽 5칸)이 건물 가운데쯤에 닿게 / far: 건물 오른쪽으로 떨어져서(멀리서 쏘는 공격)
//  over: 몸이 건물 바로 위에 오게(짓밟기). 늘 땅 위에 섭니다.
let walkTimer;
function aimMonster(node, mode = 'near') {
  const monster = $('monster');
  const u = monster.offsetWidth / 48;
  const center = node && node.isConnected ? parseFloat(node.style.left) + node.offsetWidth * .5 : 40;
  let x = mode === 'over' ? center - monster.offsetWidth * .45 : mode === 'far' ? center + 70 : center + node?.offsetWidth * .05 - 5 * u;
  // 멀리서 쏘는데 오른쪽에 설 자리가 없으면, 건물 왼쪽에 서서 몸을 오른쪽으로 돌려요.
  const aimRight = mode === 'far' && x + monster.offsetWidth > sceneWidth - 6;
  if (aimRight) x = center - 70 - monster.offsetWidth;
  monster.classList.toggle('aim-right', aimRight);
  const target = Math.max(0, Math.min(Number.isFinite(x) ? x : 40, sceneWidth - monster.offsetWidth - 6));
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

// ── 괴물별 공격 ─────────────────────────────────────────────
// 효과 조각(광선, 불꽃, 투사체 등)을 장면에 붙이는 도우미. left/bottom은 장면 안 px 위치.
function fxPiece(className, left, bottom, css = {}) {
  const el = document.createElement('i');
  el.className = 'fx ' + className;
  el.style.left = left + 'px';
  el.style.bottom = bottom + 'px';
  Object.assign(el.style, css);
  $('world').append(el);
  return el;
}
// P에서 T까지 이어지는 막대(광선): 길이와 기울기를 계산해 돌려 붙입니다.
function ray(className, P, T, thick, duration) {
  const dx = T.x - P.x, dy = T.y - P.y;
  const length = Math.hypot(dx, dy), angle = Math.atan2(-dy, dx) * 180 / Math.PI;
  const el = fxPiece(className, P.x, P.y - thick / 2, { width: length + 'px', height: thick + 'px', transform: `rotate(${angle}deg)` });
  el.animate([{transform: `rotate(${angle}deg) scaleX(0)`}, {transform: `rotate(${angle}deg) scaleX(1)`, offset: .25},
    {transform: `rotate(${angle}deg) scaleX(1)`, opacity: 1, offset: .8}, {transform: `rotate(${angle}deg) scaleX(1)`, opacity: 0}],
    {duration, easing: 'steps(6, end)'}).finished.then(() => el.remove());
}
// P에서 T까지 포물선으로 날아가는 투사체(눈덩이, 어둠 구슬, 로켓 주먹 등)
function lob(className, P, T, duration, arc = 40) {
  const el = fxPiece(className, P.x, P.y);
  el.animate([{transform: 'translate(0, 0)'}, {transform: `translate(${(T.x - P.x) / 2}px, ${-(T.y - P.y) / 2 - arc}px)`, offset: .5},
    {transform: `translate(${T.x - P.x}px, ${-(T.y - P.y)}px)`}], {duration, easing: 'linear'}).finished.then(() => el.remove());
}
// 맞은 자리에서 터지는 작은 조각들
function burst(T, colors, count = 10) {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2, d = 18 + Math.random() * 20;
    const p = fxPiece('spark-dot', T.x, T.y, { background: colors[i % colors.length] });
    p.animate([{transform: 'translate(0,0)', opacity: 1}, {transform: `translate(${Math.cos(a) * d}px, ${-Math.sin(a) * d}px)`, opacity: 0}],
      {duration: 500, easing: 'steps(5, end)'}).finished.then(() => p.remove());
  }
}
const shakeScene = (power = 4) => effect($('scene'), [{transform: 'translate(0, 0)'}, {transform: `translate(${-power}px, ${power * .75}px)`},
  {transform: `translate(${power * .75}px, ${-power / 2}px)`}, {transform: `translate(${-power / 2}px, ${power / 4}px)`}, {transform: 'translate(0, 0)'}], 260 + power * 15);

// 각 괴물의 공격: name(말풍선), mode(서는 자리), style(무너지는 모습), mouth(입·손 위치, 그림 칸 좌표),
// run(c) → 공격을 그리고, 건물에 '맞는 순간'까지 걸리는 시간(ms)을 돌려줘요.
const ATTACKS = {
  dino: { name: '짓밟기!', mode: 'over', run: c => {
    // 높이 뛰어올랐다가 건물 위로 쿵 떨어져요.
    effect(c.pix, [{transform: 'translateY(0)'}, {transform: 'translateY(-14px) scaleY(.9)', offset: .15}, {transform: 'translateY(-95px)', offset: .5},
      {transform: 'translateY(4px) scaleY(.85)', offset: .78}, {transform: 'none'}], 760, 0, 'none');
    setTimeout(() => shakeScene(9), 590);
    return 590;
  } },
  kaiju: { name: '파괴 광선!', mode: 'far', mouth: [4, 18], run: c => {
    // 등지느러미가 빠르게 빛나며 힘을 모은 뒤, 입에서 하늘색 광선을 쏴요.
    c.monster.classList.add('charging');
    setTimeout(() => { c.monster.classList.remove('charging'); ray('beam-ray', c.P, c.T, 10, 700); }, 380);
    effect(c.beast, [{transform: 'none'}, {transform: 'translateX(3px)', offset: .3}, {transform: 'translateX(5px)', offset: .8}, {transform: 'none'}], 1100, 380, 'none');
    return 520;
  } },
  slime: { name: '덮치기!', mode: 'near', style: 'melt', run: c => {
    // 몸을 옆으로 쭉 늘였다가 건물을 덮쳐요.
    effect(c.beast, [{transform: 'none'}, {transform: 'scale(1.15, .8)', offset: .3}, {transform: 'translateX(-16px) scale(1.35, .75)', offset: .6}, {transform: 'none'}], 700, 0, 'none');
    return 420;
  } },
  ghost: { name: '스르륵~', mode: 'near', style: 'fade', run: c => {
    // 반투명해져서 건물을 통과해 지나갔다가 돌아와요.
    effect(c.pix, [{transform: 'none', opacity: 1}, {transform: 'translateX(-60px)', opacity: .4, offset: .45}, {transform: 'translateX(-60px)', opacity: .4, offset: .6}, {transform: 'none', opacity: 1}], 1000, 0, 'none');
    return 450;
  } },
  goblin: { name: '몽둥이 쾅!', mode: 'near', run: c => {
    // 몽둥이를 머리 뒤로 크게 젖혔다가 내려쳐요.
    effect(c.paw, [{transform: 'none'}, {transform: 'translate(6px, -6px) rotate(55deg)', offset: .45}, {transform: 'translate(-4px, 4px) rotate(-40deg)', offset: .65}, {transform: 'none'}], 560, 0, 'none');
    setTimeout(() => shakeScene(5), 360);
    return 360;
  } },
  robot: { name: '로켓 주먹!', mode: 'far', mouth: [3, 27], run: c => {
    // 주먹이 날아가서 건물을 치고 다시 돌아와요.
    const dx = (c.T.x - c.P.x) / c.u * c.dir, dy = -(c.T.y - c.P.y) / c.u;   // 몸을 돌렸으면 방향도 반대로
    effect(c.paw, [{transform: 'none'}, {transform: 'translateX(3px)', offset: .15}, {transform: `translate(${dx}px, ${dy}px)`, offset: .5},
      {transform: `translate(${dx}px, ${dy}px)`, offset: .6}, {transform: 'none'}], 900, 0, 'none');
    for (let i = 1; i < 5; i++) setTimeout(() => fxPiece('smoke-dot', c.P.x + (c.T.x - c.P.x) * i / 6, c.P.y + (c.T.y - c.P.y) * i / 6).animate([{opacity: .8}, {opacity: 0, transform: 'scale(2)'}], {duration: 400}).finished.then(e => e.effect.target.remove()), 150 + i * 60);
    return 450;
  } },
  octopus: { name: '휘감기!', mode: 'near', style: 'squeeze', run: c => {
    // 촉수를 쭉 뻗어 건물을 감고 조여요.
    effect(c.paw, [{transform: 'none'}, {transform: 'translate(-6px, 4px) rotate(-30deg) scaleY(1.4)', offset: .4}, {transform: 'translate(-7px, 5px) rotate(-38deg) scaleY(1.3)', offset: .8}, {transform: 'none'}], 800, 0, 'none');
    return 480;
  } },
  yeti: { name: '눈덩이!', mode: 'far', mouth: [4, 25], style: 'snow', run: c => {
    effect(c.paw, [{transform: 'none'}, {transform: 'translate(5px, -6px) rotate(40deg)', offset: .4}, {transform: 'translate(-3px, 0) rotate(-20deg)', offset: .6}, {transform: 'none'}], 600, 0, 'none');
    setTimeout(() => lob('snowball', c.P, c.T, 420, 50), 240);
    setTimeout(() => burst(c.T, ['#ffffff', '#cfe8f5']), 660);
    return 660;
  } },
  dragon: { name: '불꽃 브레스!', mode: 'far', mouth: [1, 18], style: 'burn', run: c => {
    // 입에서 불꽃 알갱이가 줄줄이 날아가요.
    effect(c.beast, [{transform: 'none'}, {transform: 'translateX(3px) rotate(4deg)', offset: .2}, {transform: 'rotate(-3deg)', offset: .5}, {transform: 'none'}], 1000, 0, 'none');
    for (let i = 0; i < 16; i++) {
      setTimeout(() => {
        const jitter = { x: c.T.x + (Math.random() - .5) * 20, y: c.T.y + (Math.random() - .5) * 30 };
        lob(i % 3 ? 'flame' : 'flame hot', c.P, jitter, 320, 6);
      }, 200 + i * 40);
    }
    return 520;
  } },
  demon: { name: '어둠 구슬!', mode: 'far', mouth: [5, 26], style: 'orb', run: c => {
    effect(c.paw, [{transform: 'none'}, {transform: 'translate(4px, -5px)', offset: .4}, {transform: 'translate(-4px, 0)', offset: .6}, {transform: 'none'}], 600, 0, 'none');
    setTimeout(() => lob('dark-orb', c.P, c.T, 450, 25), 260);
    setTimeout(() => burst(c.T, ['#c8323f', '#ff4d6d', '#3a0f1a'], 12), 710);
    return 710;
  } },
  god: { name: '천벌 번개!', mode: 'far', mouth: [4, 2], run: c => {
    // 지팡이를 들어 올리면 하늘에서 번개가 건물로 떨어져요.
    effect(c.paw, [{transform: 'none'}, {transform: 'translateY(-6px)', offset: .3}, {transform: 'translateY(-6px)', offset: .8}, {transform: 'none'}], 900, 0, 'none');
    setTimeout(() => {
      const sky = { x: c.T.x + 14, y: ($('scene').clientHeight || 360) };
      ray('bolt-ray', sky, c.T, 8, 420);
      $('scene').animate([{filter: 'brightness(1.8)'}, {filter: 'none'}], {duration: 220});
    }, 300);
    return 380;
  } },
  alien: { name: '견인 광선!', mode: 'far', mouth: [6, 32], style: 'lift', run: c => {
    // 비행접시가 둥실 떠올라 초록 광선으로 건물을 빨아올려요.
    effect(c.pix, [{transform: 'none'}, {transform: 'translateY(-30px)', offset: .3}, {transform: 'translateY(-30px)', offset: .85}, {transform: 'none'}], 1400, 0, 'none');
    setTimeout(() => ray('tractor-ray', { x: c.P.x, y: c.P.y + 30 }, c.T, 26, 1000), 380);
    return 520;
  } },
  cat: { name: '냥냥 펀치!', mode: 'near', run: c => {
    // 앞발로 빠르게 세 번 툭툭툭!
    effect(c.paw, [{transform: 'none'}, {transform: 'translateX(-5px)', offset: .15}, {transform: 'none', offset: .3}, {transform: 'translateX(-5px)', offset: .45},
      {transform: 'none', offset: .6}, {transform: 'translateX(-6px) translateY(2px)', offset: .75}, {transform: 'none'}], 700, 0, 'none');
    return 520;
  } }
};

// 공격 순서: (공격 방식에 맞는 자리로) 걸어가기 → 괴물별 공격 → 맞는 순간 화면이 흔들리고 건물이 무너짐.
// 무너진 자리에는 한 단계 낮은 건물이 다시 올라옵니다(then).
function strike(node, then) {
  const monster = $('monster');
  const attack = ATTACKS[monsterKind] || ATTACKS.dino;
  if (reducedMotion.matches) {
    collapse(node);
    playSfx('thud');
    return setTimeout(then, 0);
  }
  const walk = aimMonster(node, attack.mode);
  strikeUntil = performance.now() + walk + 2200;
  setTimeout(() => {
    // 괴물 그림 칸 좌표(mouth)를 장면 위치로 바꿉니다. 괴물은 왼쪽을 보고 있어요.
    const u = monster.offsetWidth / 48, left = parseFloat(monster.style.left) || 0;
    const [mx, my] = attack.mouth || [4, 26];
    const flipped = monster.classList.contains('aim-right');   // 오른쪽을 보고 있으면 입 위치도 좌우가 바뀌어요.
    const c = {
      monster, u, dir: flipped ? -1 : 1,
      pix: monster.querySelector('.pix'), beast: monster.querySelector('.beast'), paw: monster.querySelector('.paw'),
      P: { x: left + (flipped ? 48 - mx : mx) * u, y: 32 + (44 - my) * u },
      T: { x: parseFloat(node.style.left) + node.offsetWidth / 2, y: parseFloat(node.style.bottom) + node.offsetHeight * .55 }
    };
    speakShort(attack.name);
    const hit = attack.run(c);
    setTimeout(() => {
      if (attack.mode !== 'over' && monsterKind !== 'goblin') shakeScene(4);
      collapse(node, attack.style);
      playSfx('thud');
      setTimeout(() => monster.classList.remove('aim-right'), 700);
      setTimeout(then, 750);
    }, hit);
  }, walk);
}

// 기술 이름을 괴물 머리 위에 잠깐 띄워요.
function speakShort(text) {
  const tag = document.createElement('div');
  tag.className = 'attack-name';
  tag.textContent = text;
  const monster = $('monster');
  tag.style.left = parseFloat(monster.style.left || 0) + monster.offsetWidth * 0.25 + 'px';
  tag.style.bottom = 32 + monster.offsetHeight + 8 + 'px';
  $('world').append(tag);
  tag.animate([{opacity: 0, transform: 'translateY(6px) scale(.8)'}, {opacity: 1, transform: 'none', offset: .2}, {opacity: 1, offset: .8}, {opacity: 0, transform: 'translateY(-8px)'}],
    {duration: 1100, easing: 'steps(8, end)'}).finished.then(() => tag.remove());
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
  const layoutChanged = width !== sceneWidth || lots === 0;
  sceneWidth = width;
  lots = width < 520 ? 4 : 6;
  const previous = drawnBuildings;
  if (previous !== buildings || layoutChanged) {
    paintEra(buildings);
    const plan = cityPlan(buildings);
    const growing = !layoutChanged && buildings > previous;
    const attacked = !layoutChanged && buildings === previous - 1 && (loud || scene.classList.contains('noisy'));
    // 1) 바뀐 것 치우기: 괴물에게 맞은 건물은 내려쳐서 무너뜨리고, 나머지는 조용히 없앱니다.
    //    (시대만 바뀐 건물은 '맞은 건물'로 치지 않고, 새 시대 모습으로 바꿔 그리기만 해요.)
    const struck = [];
    const oldCore = {};
    for (const [id, d] of drawn) {
      const item = plan.find(p => p.id === id);
      if (item && !layoutChanged && sigOf(item) === d.sig) continue;
      drawn.delete(id);
      oldCore[id] = d.core;
      const realChange = !item || coreOf(item) !== d.core;
      if ((attacked || penaltyNow) && realChange && !struck.length) struck.push(d.node);
      else d.node.remove();
    }
    // 2) 새로 생기거나 단계가 바뀐 것 그리기. 시대만 바뀐 건물(restyled)은 반짝이며 새 모습으로 바뀌어요.
    const fresh = [], restyled = [];
    for (const item of plan) {
      if (drawn.has(item.id)) { placeItem(drawn.get(item.id).node, item); continue; }
      const node = makeItem(item);
      $('buildings').append(node);
      placeItem(node, item);
      drawn.set(item.id, { node, sig: sigOf(item), core: coreOf(item) });
      if (!layoutChanged && oldCore[item.id] === coreOf(item)) restyled.push(node);
      else fresh.push([node, item]);
    }
    if (restyled.length && !reducedMotion.matches) {
      restyled.forEach((node, i) => { node.style.animationDelay = i * 60 + 'ms'; node.classList.add('era-shift'); });
      showToast(`도시가 ${eras.find(e => e.key === plan[0].era).name} 모습으로 바뀌었어요!`);
    }
    if (struck.length) {
      // 무너진 뒤에 낮은 단계 건물이 다시 솟습니다.
      fresh.forEach(([node]) => node.classList.add('pending'));
      const reveal = () => fresh.forEach(([node]) => { node.classList.remove('pending'); if (!reducedMotion.matches) node.classList.add('rising'); });
      if (penaltyNow) {
        // 벌칙: 괴물 없이 그 자리에서 바로 무너져요.
        collapse(struck[0]);
        playSfx('thud');
        setTimeout(reveal, reducedMotion.matches ? 0 : 750);
      } else strike(struck[0], reveal);
    } else if (growing && !reducedMotion.matches) {
      // 한꺼번에 여러 채가 생기면(오랜만에 열었을 때 등) 마지막 것만 크게 보여 줍니다.
      fresh.forEach(([node, item], i) => announceBuild(node, item, i < fresh.length - 1));
    }
    if (growing && fresh.length) {
      lastBuilt = fresh[fresh.length - 1][0];
      if (Math.random() < 0.45) moveIn();   // 새 건물이 생기면 45% 확률로 주민이 이사 와요.
    }
    const reward = rewards.filter(([n]) => previous < n && buildings >= n).pop();
    if (buildings === 0 || buildings < previous) $('cityToast').textContent = '';
    if (reward && growing) showToast(reward[1]);
    for (const [n] of rewards) scene.classList.toggle('level-' + n, buildings >= n);
    drawnBuildings = buildings;
    saveCity();   // 건물 수가 바뀔 때마다 지금 도시를 저장합니다.
    setPixel('buildingCount', String(buildings));
    $('sceneCaption').textContent = buildings ? `차곡차곡 자라는 중 · 건물 ${buildings}채` : '첫 번째 건물을 기다리고 있어요';
  }
  if (performance.now() >= strikeUntil) {
    const front = [...drawn.values()].map(d => d.node).filter(n => n.classList.contains('lot') || n.classList.contains('pair'));
    aimMonster(lastBuilt && lastBuilt.isConnected && !lastBuilt.classList.contains('sky') ? lastBuilt : front[front.length - 1]);
  }
  const site = $('worksite');
  const spot = running && !loud ? nextBuildSpot() : null;
  site.hidden = spot === null;
  if (!site.hidden) {
    site.style.left = spot - 14 + 'px';
    site.style.bottom = '36px';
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
    // 확률표대로 괴물을 뽑습니다. 1% 확률로 금빛 '황금 괴물'(이스터에그)이 나와요.
    monsterKind = rollMonster();
    const golden = Math.random() < 0.01;
    try { localStorage.setItem(monsterKey, monsterKind); } catch { /* 얼굴 기억은 이번 화면에서만 */ }
    drawMonster();
    const m = monsters[monsterKind];
    showToast(`${golden ? '황금 ' : ''}${rarityName(m.rarity)} 등급 · ${m.name} 등장!`);
    unlock('monsters', monsterKind, m.name);
    if (golden) { unlock('golden', monsterKind); unlock('eggs', 'golden', '황금 괴물'); }
    monster.className = 'monster arriving' + (golden ? ' golden' : '');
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
    // 노트북 공부 때 출석 체크로 적은 '방금 공부한 내용'
    if (Array.isArray(item.notes) && item.notes.length) {
      const notes = document.createElement('div');
      notes.className = 'history-detail';
      notes.textContent = '📝 ' + item.notes.filter(n => typeof n === 'string').join(' · ');
      info.append(notes);
    }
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
  // 노트북 뚜껑을 닫아 컴퓨터가 잠들었다 깨면 시간이 한꺼번에 흘러요. 그 시간에는 건물이 자라지도 부서지지도 않아요.
  if (delta > 90) {
    showToast(`컴퓨터가 ${Math.round(delta / 60)}분 동안 잠들어 있었어요. 그 시간은 빼고 셌어요`);
    return;
  }
  if (loud) damage(delta);
  else if (loudSince === null && awaySince === null && !missedCheck() && !phoneUp() && !guardStray()) grow(delta);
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
    if (average < threshold() * 0.8 && !forcedMonster()) {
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
  $('status').textContent = loud ? (guardStray() ? '공부 사이트 밖이라 괴물이 왔어요!' : awaySince !== null ? '딴짓하는 사이 괴물이 왔어요!' : phoneUp() ? '휴대폰을 들어서 괴물이 왔어요!' : missedCheck() ? '출석 체크를 놓쳐서 괴물이 왔어요!' : '괴물이 나타났어요!') : '도시가 자라는 중';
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
  checkTimeEgg();   // 자정·3시 33분 이스터에그
  if (goalMinutes > 0 && !goalCheered && elapsed >= goalMinutes * 60) {
    goalCheered = true;
    showToast(`목표 ${goalMinutes}분 달성! 이제 끝내도 벌칙이 없어요`);
    playSfx('fanfare');
  }
  if (track.readyState === 'ended') return disconnected();
  const now = performance.now();
  advance(now);
  sampleSound(now);
  watchFocus(now);
  if (phoneGuardOn) showFaceDown();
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
  if (running || starting || calibrating) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setNotice('마이크를 사용할 수 없어요. localhost 또는 HTTPS 주소에서 열어 주세요.', true);
    return;
  }
  starting = true;
  $('startButton').disabled = true;
  await askTiltPermission();
  setNotice('마이크 사용 권한을 확인하고 있어요.');
  try {
    // 에코 제거를 켜 두면 스피커로 나온 공부 음악을 브라우저가 한 번 더 걸러 줍니다.
    stream = await openMic();
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    audioContext = new AudioContextClass();
    await audioContext.resume();
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;
    audioContext.createMediaStreamSource(stream).connect(analyser);
    samples = new Float32Array(analyser.fftSize);
    elapsed = 0; quietTime = 0; loudTime = 0;   // 건물 수는 지우지 않고 이어서 키웁니다.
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
    lastBuilt = null;
    strikeUntil = 0;
    clearTimeout(toastTimer);
    $('cityToast').textContent = '';
    running = true;
    lockLevels(true);
    goalCheered = false;
    awayTotal = 0;
    sessionMemos = [];
    awaySince = studyMode === 'paper' && isAway() ? performance.now() : null;
    startPhoneGuard();
    startGuard();
    hideCheckIn();
    nextCheck = randomCheckGap();
    if (goalMinutes > 0) setTimeout(() => showToast(`목표 ${goalMinutes}분! 그 전에 끝내면 건물 1채가 무너져요`), 600);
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
  history.push({ date: sessionDate, elapsed: Math.floor(elapsed), buildings, level: levelKind, taskId: task ? task.id : undefined, taskTitle: task ? task.title : undefined, notes: sessionMemos.length ? sessionMemos.slice(0, 12) : undefined });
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
  // 허점 막기: 괴물이 와 있는데 끝내면(도망) 1채, 목표 시간 전에 끝내면(포기) 1채가 무너져요.
  // 괴물 앞에서 마이크를 빼는 것도 도망으로 쳐요. 평소에 마이크가 끊긴 건 내 잘못이 아니니 포기 벌칙은 없어요.
  const fled = loud || $('scene').classList.contains('noisy');
  // 시작 후 10초 안에 끝내면 실수로 누른 것으로 보고 포기 벌칙은 없어요(그 사이엔 건물도 안 자라요).
  const quitEarly = !lostMic && goalMinutes > 0 && elapsed >= 10 && elapsed < goalMinutes * 60;
  const penalty = Math.min(buildings, (fled ? 1 : 0) + (quitEarly ? 1 : 0));
  stopAudio();
  hideCheckIn();
  stopPhoneGuard();
  stopGuard();
  awaySince = null;
  window.removeEventListener('beforeunload', warnBeforeLeaving);
  if (penalty) {
    loud = false;
    $('scene').classList.remove('noisy');
    buildings -= penalty;
    penaltyNow = true;
    renderBuildings();
    penaltyNow = false;
  }
  saveCity();   // 집중을 끝낼 때도 지금 도시를 저장합니다.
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
    setNotice('마이크 연결이 끊겼어요. 다시 시작해 주세요.' + (penalty ? ' 괴물 앞이라 건물 1채가 무너졌어요.' : '') + (saved ? '' : ' 기록을 저장하지 못했어요.'), true);
  } else if (penalty) {
    const why = [fled && '괴물 앞에서 도망쳐서', quitEarly && `목표 ${goalMinutes}분 전에 그만둬서`].filter(Boolean).join(', ');
    setNotice(`${why} 건물 ${penalty}채가 무너졌어요. 다음엔 끝까지 버텨 봐요!`, true);
    showToast(`벌칙! 건물 ${penalty}채가 무너졌어요`);
  } else if (saved) {
    setNotice(elapsed < 10 ? '10초 이상 집중하면 기록이 남아요.' : '오늘의 도시를 기록했어요. 수고했어요!' + (awayTotal >= 1 ? ` (다른 창에 있던 시간 ${awayTotal < 60 ? Math.round(awayTotal) + '초' : minutesText(awayTotal)})` : ''));
  }
  afterSession();
}

$('olderBack').addEventListener('click', () => { recordPage--; renderHistory(); });
$('olderNext').addEventListener('click', () => { recordPage++; renderHistory(); });
$('endButton').addEventListener('click', () => {
  if (!running) return;
  const now = (performance.now() - startedAt) / 1000;
  if (goalMinutes > 0 && now >= 10 && now < goalMinutes * 60) {
    const left = Math.ceil((goalMinutes * 60 - now) / 60);
    const monsterHere = loud || $('scene').classList.contains('noisy');
    const lose = 1 + (monsterHere ? 1 : 0);
    if (!window.confirm(`아직 목표 ${goalMinutes}분까지 ${left}분 남았어요.\n지금 끝내면 포기 벌칙으로 건물 ${lose}채가 무너져요.${monsterHere ? '\n(괴물 앞에서 도망치는 벌칙 포함)' : ''}\n그래도 끝낼까요?`)) return;
  }
  finishSession();
});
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
  if (!calibrating) showCalibration();   // 난이도가 바뀌면 기준값 안내도 바뀝니다.
  showSensitivity();   // 민감도 안내의 기준값도 같이 바뀌어요.
}
function lockLevels(locked) {
  $('levelPicker').querySelectorAll('button').forEach(b => { b.disabled = locked; });
  $('newCityButton').disabled = locked;   // 집중하는 동안에는 도시를 지울 수 없어요.
  $('goalSelect').disabled = locked;       // 목표를 낮춰서 빠져나가지 못하게 잠가요.
  $('goalCustom').disabled = locked;
  $('micSelect').disabled = locked;        // 집중 중에 마이크를 바꾸면 기준이 달라져요.
  if (typeof showMode === 'function') showMode();   // 공부 방식도 집중 중에는 못 바꿔요.
  lockCalibration();
}

// 새 도시로 시작: 확인을 받은 뒤 지금 도시만 고대 시대 0채로 되돌립니다. 기록·리포트·도감은 그대로예요.
$('newCityButton').addEventListener('click', () => {
  if (running || starting) return;
  if (!window.confirm(`지금 도시(건물 ${buildings}채)를 지우고 새 도시로 시작할까요?\n기록·리포트·도감은 그대로 남아요.`)) return;
  buildings = 0;
  citySeed = Math.random();
  citizens = [];
  renderPeople();
  $('buildings').replaceChildren();
  drawn.clear();
  lots = 0;            // 다음 그리기에서 도시를 처음부터 다시 그립니다.
  lastBuilt = null;
  drawnBuildings = 0;
  renderBuildings();
  saveCity();
  showToast('새 도시를 시작했어요. 고대 시대부터 다시 키워 봐요!');
});

// ── 주변 소음 맞추기 ──
// 마이크를 3초만 켜서 소리 크기(RMS) 평균을 재고, 바로 끕니다. 녹음하거나 소리를 저장하지 않아요.
let calibrating = false;

// 집중 중이거나 측정 중이면 두 버튼을 잠급니다.
function lockCalibration() {
  const busy = running || starting || calibrating;
  $('calibrateButton').disabled = busy;
  $('calibrateReset').disabled = busy || ambient === 0;
}

function showCalibration(message) {
  $('calibrateStatus').textContent = message || (ambient
    ? `우리 방 평소 소리 ${ambient.toFixed(3)}만큼 기준을 올려서, ${threshold().toFixed(3)}보다 크면 시끄럽다고 봐요.`
    : `보정 전이에요. 기본 기준 ${threshold().toFixed(3)}보다 크면 시끄럽다고 봐요.`);
}

async function calibrate() {
  if (running || starting || calibrating) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setNotice('마이크를 사용할 수 없어요. localhost 또는 HTTPS 주소에서 열어 주세요.', true);
    return;
  }
  calibrating = true;
  lockCalibration();
  $('startButton').disabled = true;
  showCalibration('마이크 사용 권한을 확인하고 있어요.');
  let micStream = null, micContext = null;
  // 공부 음악이 나오고 있으면 3초 동안만 소리를 줄여서, 방 소리만 정확히 잽니다.
  const quietMusic = musicOn && musicMaster;
  if (quietMusic) musicMaster.gain.setTargetAtTime(0, musicCtx.currentTime, 0.05);
  try {
    // 집중할 때와 같은 설정으로 켜야 같은 기준으로 잴 수 있어요.
    micStream = await openMic();
    micContext = new (window.AudioContext || window.webkitAudioContext)();
    await micContext.resume();
    const meter = micContext.createAnalyser();
    meter.fftSize = 2048;
    micContext.createMediaStreamSource(micStream).connect(meter);
    const data = new Float32Array(meter.fftSize);
    let sum = 0, count = 0;
    if (quietMusic) await new Promise(resolve => setTimeout(resolve, 400));   // 음악 울림이 사라질 때까지 잠깐 기다려요.
    const end = performance.now() + 3000;
    // 0.1초마다 소리 크기를 재서 더합니다.
    while (performance.now() < end) {
      showCalibration(`조용히 기다려 주세요… ${Math.ceil((end - performance.now()) / 1000)}초 남았어요.`);
      meter.getFloatTimeDomainData(data);
      let squares = 0;
      for (const x of data) squares += x * x;
      sum += Math.sqrt(squares / data.length);
      count++;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const measured = sum / count;
    ambient = Math.min(measured, AMBIENT_MAX);
    try { localStorage.setItem(ambientKey, String(ambient)); }
    catch { setNotice('보정값을 저장하지 못했어요. 브라우저 저장 공간 설정을 확인해 주세요.', true); }
    showCalibration((measured > AMBIENT_MAX ? '주변이 아주 시끄러워서 최대값으로 맞췄어요. ' : '측정을 마쳤어요. ') +
      `우리 방 평소 소리 ${ambient.toFixed(3)} → 이제 ${threshold().toFixed(3)}보다 크면 시끄럽다고 봐요.`);
  } catch (error) {
    const denied = error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError';
    const message = denied ? '마이크 사용이 거절되었어요. 브라우저 주소창의 사이트 설정에서 마이크를 허용한 뒤 다시 시도해 주세요.' : '마이크를 시작할 수 없어요. 마이크 연결과 브라우저 설정을 확인해 주세요.';
    setNotice(message, true);
    showCalibration(message);
  } finally {
    // 측정이 끝나면 마이크를 바로 끕니다.
    if (micStream) micStream.getTracks().forEach(t => t.stop());
    if (micContext && micContext.state !== 'closed') micContext.close();
    if (quietMusic) musicMaster.gain.setTargetAtTime(Number($('musicVolume').value) / 100 * 0.6, musicCtx.currentTime, 0.2);
    calibrating = false;
    $('startButton').disabled = running;
    lockCalibration();
  }
}

$('calibrateButton').addEventListener('click', calibrate);
$('calibrateReset').addEventListener('click', () => {
  if (running || calibrating) return;
  ambient = 0;
  try { localStorage.removeItem(ambientKey); } catch { /* 이번 화면에서만 되돌려요. */ }
  showCalibration(`기본값으로 되돌렸어요. ${threshold().toFixed(3)}보다 크면 시끄럽다고 봐요.`);
  lockCalibration();
  $('calibrateButton').focus();
});

drawLevels();
showCalibration();
lockCalibration();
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
const studyKey = pkey('quiet-city-study-v1');   // 프로필마다 따로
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
    setTimeout(() => playSfx('chime'), 0);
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

function dexTile(open, art, name, hint, rarity, extra = '') {
  const tile = document.createElement('div');
  tile.className = 'dex-tile' + (open ? '' : ' locked');
  // 등급이 있으면 왼쪽 위에 등급 딱지를 붙입니다. (못 얻은 칸도 등급은 보여 줘요)
  tile.innerHTML = (rarity ? `<span class="rar rar-${rarity}">${rarityName(rarity)}</span>` : '') + extra +
    `<span class="dex-art">${art}</span><strong></strong><small></small>`;
  tile.querySelector('strong').textContent = open ? name : '???';
  tile.querySelector('small').textContent = open ? new Date(open).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' }) + ' 획득' : hint;
  return tile;
}

// 완공한 건축물 도감 목록: 대표 건물 8종 + 합체 요새 3종 + 하늘섬 왕궁 + 비행선 (key는 도감 저장 이름)
const BUILD_DEX = [
  ...LINES.map(l => ({ key: l.key, name: l.name, rarity: l.rarity, hint: '자리에서 4단까지 키우면 완공', art: () => withEra('medieval', () => signatureArt(l, 4)) })),
  ...PAIR_NAMES.map((name, k) => ({ key: 'pair' + k, name, hint: k < 2 ? '대표 건물 두 채를 합체' : '넓은 화면(6칸)에서 세 번째 합체',
    art: () => withEra('medieval', () => pairArt({ k, a: LINES[(2 * k) % LINES.length], b: LINES[(2 * k + 1) % LINES.length] })) })),
  { key: 'grand', name: '하늘섬 왕궁', hint: '하늘섬을 5단계까지 키우기', art: () => withEra('future', () => grandArt(5)) },
  { key: 'airship', name: '비행선', hint: '도시가 아주 커지면 하늘에 떠요', art: () => {
    // 비행선은 그림이 작아서 칸을 꽉 채우지 않게 둘레에 여백을 둡니다.
    const a = withEra('future', () => airshipArt('#ef5a43'));
    return { w: a.w + 16, h: a.h + 20, art: `<g transform="translate(8 10)">${a.art}</g>` };
  } }
];

function renderDex() {
  $('dexEras').replaceChildren(...eras.map(e => dexTile(dex.eras[e.key],
    `<svg class="era-thumb sky-${e.key}" viewBox="0 0 80 46" shape-rendering="crispEdges" aria-hidden="true">${landmarkArt[e.key]}</svg>`,
    e.name, `건물 ${e.from}채에서 열려요`)));
  // 괴물: 황금 괴물을 만난 적이 있으면 금별을 달아 줍니다.
  // 등급 순서(일반 → 신화 → 비밀)로 정렬해서 보여 줍니다.
  const order = m => m.secret ? 99 : RARITY.findIndex(r => r.key === m.rarity);
  $('dexMonsters').replaceChildren(...[...monsterList].sort((a, b) => order(a) - order(b)).map(m => dexTile(dex.monsters[m.kind], monsterFace(m.kind), m.name,
    m.secret ? '비밀이에요' : '시끄러울 때 만나요', m.rarity, dex.golden[m.kind] ? '<span class="gold-star" title="황금 버전 발견">★</span>' : '')));
  // 완공한 건축물: 기존 픽셀 그림 함수(signatureArt, pairArt, grandArt, airshipArt)를 그대로 써서 칸을 그려요.
  $('dexBuildings').replaceChildren(...BUILD_DEX.map(b => {
    const {w, h, art} = b.art();
    return dexTile(dex.buildings[b.key], `<svg viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges" aria-hidden="true">${art}</svg>`, b.name, b.hint, b.rarity);
  }));
  $('dexPeople').replaceChildren(...PEOPLE.map(p => dexTile(dex.people[p.kind], citizenSvg(p.kind), p.name, '건물을 지으면 이사 와요', p.rarity)));
  $('dexBadges').replaceChildren(...badgeList.map(b => dexTile(dex.badges[b.key], medalArt(b.mark, b.color), b.name, b.how)));
  $('dexEggs').replaceChildren(...EGGS.map(e => dexTile(dex.eggs[e.key], medalArt(e.mark, e.color), e.name, e.hint)));
  // 총 개수: 목록에 있는 칸 중 얻은 것만 셉니다. (예전 저장값에 목록에 없는 키가 있어도 개수가 틀리지 않게)
  const groups = [[eras, 'eras', e => e.key], [monsterList, 'monsters', m => m.kind], [BUILD_DEX, 'buildings', b => b.key],
    [PEOPLE, 'people', p => p.kind], [badgeList, 'badges', b => b.key], [EGGS, 'eggs', e => e.key]];
  const got = groups.reduce((sum, [list, g, key]) => sum + list.filter(item => dex[g][key(item)]).length, 0);
  $('dexCount').textContent = `${got} / ${groups.reduce((sum, [list]) => sum + list.length, 0)}`;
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
  { target: '.picker', title: '괴물 출현표', text: '시끄러우면 이 확률대로 괴물이 와요. 아직 못 만난 괴물은 ???로 가려져 있어요.' },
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

// ══ 주민 ══════════════════════════════════════════════════════
// 건물이 생길 때 확률로 주민이 이사 와서 길을 걸어 다닙니다. 등급표는 괴물과 같아요.
const PEOPLE = [
  { kind: 'student', name: '학생', rarity: 'common', shirt: '#3b82f6', pants: '#334155', hair: '#3a2a20' },
  { kind: 'merchant', name: '상인', rarity: 'common', shirt: '#e8c26a', pants: '#7a4a2a', hair: '#5b3a29' },
  { kind: 'mail', name: '우체부', rarity: 'rare', shirt: '#ef5a43', pants: '#2c3e50', hair: '#2a1d18' },
  { kind: 'gardener', name: '정원사', rarity: 'rare', shirt: '#4f9a5a', pants: '#6b4226', hair: '#e8c26a' },
  { kind: 'knight', name: '기사', rarity: 'epic', shirt: '#b8c4d4', pants: '#8b96a8', hair: '#b8c4d4' },
  { kind: 'wizard', name: '마법사', rarity: 'epic', shirt: '#2b8f9a', pants: '#1d4f57', hair: '#f4f6ff' },
  { kind: 'captain', name: '선장', rarity: 'legendary', shirt: '#c8323f', pants: '#1f2233', hair: '#1f2233' },
  { kind: 'ninja', name: '닌자', rarity: 'legendary', shirt: '#26283a', pants: '#26283a', hair: '#26283a' },
  { kind: 'king', name: '왕', rarity: 'mythic', shirt: '#c8323f', pants: '#7a1f2a', hair: '#f2c94c' },
  { kind: 'astronaut', name: '우주비행사', rarity: 'mythic', shirt: '#f4f6ff', pants: '#dfe7f2', hair: '#f4f6ff' }
];

// 주민 그림(오른쪽을 봄, 9×15칸): 머리 · 몸 · 다리에 종류마다 모자나 소품을 더합니다.
function citizenArt(kind) {
  const p = PEOPLE.find(x => x.kind === kind);
  const SKIN = '#f1c9a0';
  let a = rect(3, 12, 1, 3, p.pants) + rect(5, 12, 1, 3, p.pants) + figure([[2, 7, 5, 6, p.shirt, 1], [2, 2, 5, 5, SKIN, 1]]) +
    rect(5, 4, 1, 1, INK) + rect(2, 2, 5, 1, p.hair);
  if (kind === 'student') a += rect(1, 8, 1, 4, '#ef5a43');                                       // 책가방
  if (kind === 'merchant') a += rect(2, 10, 5, 3, '#fff7ea') + rect(1, 1, 7, 1, '#7a4a2a');       // 앞치마, 모자
  if (kind === 'mail') a += rect(2, 0, 5, 2, '#ef5a43') + rect(6, 9, 2, 3, '#a0663c');            // 모자, 가방
  if (kind === 'gardener') a += rect(0, 1, 9, 1, '#e8c26a') + rect(2, 0, 5, 1, '#e8c26a') + rect(7, 6, 1, 7, '#7a4a2a'); // 밀짚모자, 삽
  if (kind === 'knight') a += figure([[2, 1, 5, 5, '#b8c4d4', 1]]) + rect(5, 3, 2, 1, INK) + rect(4, 0, 1, 1, '#ef5a43') + rect(7, 5, 1, 8, '#dfe7f2'); // 투구, 칼
  if (kind === 'wizard') a += stairs(4, 3, 4, '#2b8f9a') + rect(0, 2, 9, 1, '#2b8f9a') + rect(7, 4, 1, 10, '#a0663c') + rect(7, 3, 1, 1, '#7ff0ff'); // 고깔, 지팡이
  if (kind === 'captain') a += rect(1, 0, 7, 2, '#1f2233') + rect(3, 0, 3, 1, GOLD) + rect(2, 8, 5, 1, GOLD);   // 삼각모, 금단추
  if (kind === 'ninja') a += rect(2, 2, 5, 2, '#26283a') + rect(2, 5, 5, 2, '#26283a') + rect(1, 3, 1, 2, '#ef5a43'); // 두건, 띠
  if (kind === 'king') a += rect(2, 0, 5, 2, GOLD) + rect(2, -1, 1, 1, GOLD) + rect(4, -1, 1, 1, GOLD) + rect(6, -1, 1, 1, GOLD) + rect(1, 7, 1, 6, '#fff7ea') + rect(7, 7, 1, 6, '#fff7ea'); // 왕관, 망토
  if (kind === 'astronaut') a += `<g opacity=".7">${blob(1, 0, 7, 7, '#bfefff', 2)}</g>` + rect(3, 9, 3, 2, '#ef5a43');   // 헬멧, 휘장
  return a;
}
const citizenSvg = kind => `<svg class="pix" viewBox="0 -1 9 16" style="--w:9;--h:16" shape-rendering="crispEdges" aria-hidden="true">${citizenArt(kind)}</svg>`;

// 주민들을 길 위에 그립니다. 각자 정해진 구간을 왔다 갔다 걸어요.
function renderPeople() {
  const layer = $('people');
  layer.replaceChildren();
  const width = sceneWidth || $('scene').clientWidth || 600;
  citizens.forEach((kind, i) => {
    const p = PEOPLE.find(x => x.kind === kind);
    if (!p) return;
    const node = document.createElement('div');
    node.className = `citizen rar-glow-${p.rarity}`;
    node.innerHTML = citizenSvg(kind);
    const start = 10 + fixedRandom(i + citySeed * 7) * (width - 90);
    node.style.left = start + 'px';
    node.style.setProperty('--d', (30 + fixedRandom(i + 5) * 60) + 'px');
    node.style.setProperty('--t', (6 + fixedRandom(i + 9) * 6) + 's');
    node.style.animationDelay = (-fixedRandom(i + 2) * 6) + 's';
    layer.append(node);
  });
}

// 이사 오기: 등급표대로 주민 한 명을 뽑아 도시에 더하고 도감에 올립니다.
function moveIn() {
  const p = rollFrom(PEOPLE);
  citizens.push(p.kind);
  if (citizens.length > 12) citizens.shift();   // 너무 붐비면 가장 오래된 주민이 이사 가요.
  saveCity();
  renderPeople();
  const isNew = unlock('people', p.kind);
  showToast(`${rarityName(p.rarity)} 주민 ${p.name}${isNew ? '(새 발견!)' : ''}이 이사 왔어요`);
}

// ══ 이스터에그 ═════════════════════════════════════════════════
const EGGS = [
  { key: 'golden', name: '황금 괴물', hint: '비밀이에요. 우연히 찾아보세요', mark: 'S', color: '#e0a91b' },
  { key: 'stars', name: '한밤의 별똥별', hint: '비밀이에요. 우연히 찾아보세요', mark: '?', color: '#3f6fb5' },
  { key: 'secret', name: '숨은 대왕', hint: '비밀이에요. 우연히 찾아보세요', mark: '!', color: '#f2a65a' },
  { key: 'talk', name: '괴물의 속마음', hint: '비밀이에요. 우연히 찾아보세요', mark: '?', color: '#2fa3b5' },
  { key: 'festival', name: '축제의 밤', hint: '비밀이에요. 우연히 찾아보세요', mark: '!', color: '#ef5a43' }
];

// 말풍선: 괴물(또는 다른 것) 머리 위에 잠깐 띄웁니다.
function speak(text) {
  const bubble = document.createElement('div');
  bubble.className = 'speech';
  bubble.textContent = text;
  const monster = $('monster');
  bubble.style.left = parseFloat(monster.style.left || 0) + monster.offsetWidth * 0.3 + 'px';
  bubble.style.bottom = 32 + monster.offsetHeight + 6 + 'px';
  $('world').append(bubble);
  setTimeout(() => bubble.remove(), 2800);
}

// 1) 시간 이스터에그: 자정(0시 0분)이나 3시 33분에 집중 중이면 별똥별이 쏟아져요.
let lastEggMinute = -1;
function checkTimeEgg() {
  const now = new Date(), hm = now.getHours() * 100 + now.getMinutes();
  if ((hm === 0 || hm === 333) && lastEggMinute !== hm) {
    lastEggMinute = hm;
    meteorShower();
    unlock('eggs', 'stars', '한밤의 별똥별');
  }
}
function meteorShower() {
  showToast('별똥별이 쏟아져요! 소원을 빌어 보세요');
  if (reducedMotion.matches) return;
  const scene = $('scene');
  for (let i = 0; i < 14; i++) {
    const star = document.createElement('i');
    star.className = 'meteor';
    star.style.left = scene.clientWidth * (0.2 + Math.random() * 0.8) + 'px';
    star.style.top = scene.clientHeight * Math.random() * 0.3 + 'px';
    $('world').append(star);
    star.animate([{ transform: 'translate(0,0)', opacity: 0 }, { opacity: 1, offset: .15 }, { transform: 'translate(-160px, 90px)', opacity: 0 }],
      { duration: 1200, delay: i * 260, easing: 'steps(10, end)', fill: 'backwards' }).finished.then(() => star.remove());
  }
}

// 2) 숨은 클릭: 로고를 4초 안에 10번 누르면 비밀 괴물 '냥냥 대왕'이 잠깐 얼굴을 내밀어요.
let logoClicks = [];
document.querySelector('.logo').addEventListener('click', () => {
  const now = Date.now();
  logoClicks = logoClicks.filter(t => now - t < 4000).concat(now);
  if (logoClicks.length < 10) return;
  logoClicks = [];
  unlock('eggs', 'secret', '숨은 대왕');
  if ($('scene').classList.contains('noisy')) { secretNext = true; return showToast('다음에 오는 괴물은… 쉿!'); }
  monsterKind = 'cat';
  drawMonster();
  unlock('monsters', 'cat', '냥냥 대왕');
  const monster = $('monster');
  monster.className = 'monster arriving';
  setTimeout(() => speak('냥… 들켰다! 비밀로 해 줘'), 1000);
  setTimeout(() => { if (!$('scene').classList.contains('noisy')) monster.className = 'monster leaving'; }, 4200);
});

// 3) 괴물 말 걸기: 괴물을 3초 안에 5번 누르면 속마음을 말해요.
const monsterLines = ['사실 나도 시험 기간이야…', '조용하면 나도 졸려…', '너 공부 잘하고 있어. 비밀이야!',
  '부수는 거 사실 별로 안 좋아해…', '도감 다 모으면 좋은 일이 생길걸?'];
let monsterClicks = [];
$('monster').addEventListener('click', () => {
  const now = Date.now();
  monsterClicks = monsterClicks.filter(t => now - t < 3000).concat(now);
  if (monsterClicks.length < 5) return;
  monsterClicks = [];
  speak(monsterLines[Math.floor(Math.random() * monsterLines.length)]);
  unlock('eggs', 'talk', '괴물의 속마음');
});

// 4) 비밀 코드: ↑↑↓↓←→←→ 를 누르면 8초 동안 축제 모드(무지개빛 도시 + 불꽃놀이)
const secretCode = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight'];
let codeIndex = 0;
document.addEventListener('keydown', event => {
  const typing = event.target instanceof Element && event.target.closest('input, select, textarea');
  if (typing) return;   // 글자를 입력하는 중에는 무시
  codeIndex = event.key === secretCode[codeIndex] ? codeIndex + 1 : (event.key === secretCode[0] ? 1 : 0);
  if (codeIndex < secretCode.length) return;
  codeIndex = 0;
  festival();
});
function festival() {
  unlock('eggs', 'festival', '축제의 밤');
  showToast('축제 모드! 도시가 신났어요');
  if (reducedMotion.matches) return;
  const scene = $('scene');
  scene.classList.add('festival');
  for (let k = 0; k < 6; k++) setTimeout(() => fireworks(2, 0), k * 1200);
  setTimeout(() => scene.classList.remove('festival'), 8000);
}

renderPeople();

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
// 지금 스피커로 나가는 공부 음악 + 효과음의 크기(RMS). 아무 소리도 안 나면 0에 가까워요.
function musicLevel() {
  if (!musicAnalyser) return 0;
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


// ══ 8비트 효과음 ═══════════════════════════════════════════════
// 음원 파일 없이 Web Audio로 직접 만듭니다. 효과음은 공부 음악과 같은 길(musicAnalyser)로 나가서
// withoutMusic()이 그 크기를 알고 마이크 소리에서 빼 줍니다. → 효과음 때문에 괴물이 깨지 않아요.
let sfxGain = null;

// 오디오 준비: 공부 음악 길을 만들고(없으면), 효과음 볼륨 노드를 분석기(musicAnalyser)에 연결합니다.
function ensureSfx() {
  if (!musicCtx) setupMusic();
  if (!sfxGain) {
    sfxGain = musicCtx.createGain();
    sfxGain.gain.value = 0.22;            // 너무 크지 않게, 부드럽게
    sfxGain.connect(musicAnalyser);      // 분석기를 거쳐 스피커로 나가요(크기가 함께 측정됨)
  }
  if (musicCtx.state === 'suspended') musicCtx.resume();
  return musicCtx.state !== 'closed';
}

// 음 하나: 파형(type), 주파수(freq), 시작 시각, 길이, 크기. 짧게 치고 빠르게 줄어드는 8비트 소리.
function blip(type, freq, start, length, volume = 1, slideTo) {
  const osc = musicCtx.createOscillator();
  const env = musicCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + length);
  env.gain.setValueAtTime(0.0001, start);
  env.gain.exponentialRampToValueAtTime(volume, start + 0.008);
  env.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(env).connect(sfxGain);
  osc.start(start);
  osc.stop(start + length + 0.05);
}

// 바스락 잡음(무너질 때 먼지 소리): 짧은 무작위 소리를 낮은 음만 남기고 거릅니다.
function rumble(start, length, volume) {
  const buffer = musicCtx.createBuffer(1, Math.floor(musicCtx.sampleRate * length), musicCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const noise = musicCtx.createBufferSource();
  const filter = musicCtx.createBiquadFilter();
  const env = musicCtx.createGain();
  noise.buffer = buffer;
  filter.type = 'lowpass';
  filter.frequency.value = 500;
  env.gain.value = volume;
  noise.connect(filter).connect(env).connect(sfxGain);
  noise.start(start);
}

const hz = n => 440 * 2 ** ((n - 69) / 12);   // MIDI 번호 → 주파수(Hz)

function playSfx(kind) {
  if (!sfxOn) return;                       // 효과음을 끄면 어떤 상황에서도 소리를 내지 않아요.
  try { if (!ensureSfx()) return; } catch { return; }
  const t = musicCtx.currentTime + 0.02;
  if (kind === 'build') {
    // 건물 1채 완공: 도-미-솔 짧은 상승음
    [72, 76, 79].forEach((n, i) => blip('square', hz(n), t + i * 0.06, 0.09, 0.5));
  } else if (kind === 'fanfare') {
    // 대표 건물·합체·하늘섬 완공: 빰-빰-빰-빠~ 짧은 팡파르 (네모파 멜로디 + 세모파 화음)
    [[67, 0, .1], [72, 0.1, .1], [76, 0.2, .1], [79, 0.3, .45]].forEach(([n, at, len]) => {
      blip('square', hz(n), t + at, len, 0.45);
      blip('triangle', hz(n - 12), t + at, len, 0.35);
    });
    blip('triangle', hz(84), t + 0.3, 0.45, 0.25);
  } else if (kind === 'thud') {
    // 괴물이 건물을 무너뜨릴 때: 낮게 떨어지는 쿵 + 먼지 소리
    blip('triangle', 140, t, 0.35, 0.9, 40);
    blip('square', 70, t, 0.18, 0.25, 35);
    rumble(t + 0.02, 0.45, 0.6);
  } else if (kind === 'chime') {
    // 타이머 종료: 맑은 종소리 두 번 (높은 사인파 + 한 옥타브 위 배음이 천천히 사라짐)
    [[88, 0], [84, 0.45]].forEach(([n, at]) => {
      blip('sine', hz(n), t + at, 1.4, 0.6);
      blip('sine', hz(n + 12), t + at, 0.7, 0.2);
      blip('triangle', hz(n - 12), t + at, 0.5, 0.15);
    });
  }
}

// 브라우저는 사람이 한 번 누르기 전에는 소리를 막아 둬요. 첫 클릭·키 입력 때 오디오를 깨워 둡니다.
function wakeAudio() {
  if (sfxOn) { try { ensureSfx(); } catch { /* 소리를 못 켜도 앱은 그대로 동작해요. */ } }
}
document.addEventListener('pointerdown', wakeAudio, { once: true });
document.addEventListener('keydown', wakeAudio, { once: true });

// 효과음 켜기/끄기 버튼
function showSfxToggle() {
  $('sfxToggle').textContent = sfxOn ? '효과음 켜짐' : '효과음 꺼짐';
  $('sfxToggle').setAttribute('aria-pressed', String(sfxOn));
  $('sfxHint').textContent = sfxOn ? '건물 완공, 무너짐, 타이머 종료 때 8비트 소리가 나요. 소음으로 세지 않아요.' : '효과음이 꺼져 있어요. 어떤 소리도 나지 않아요.';
}
$('sfxToggle').addEventListener('click', () => {
  sfxOn = !sfxOn;
  try { localStorage.setItem(sfxKey, sfxOn ? 'on' : 'off'); } catch { /* 이번 화면에서만 기억해요. */ }
  showSfxToggle();
  if (sfxOn) playSfx('build');   // 켰을 때 어떤 소리인지 한 번 들려줘요.
});
showSfxToggle();


// ══ 민감도 조절 ═══════════════════════════════════════════════
// 슬라이더를 움직이면 바로 기준이 바뀌어요(집중 중에도 가능). 위쪽 '주변 소리' 막대의 노란 선이 바로 그 기준이에요.
function showSensitivity() {
  const s = SENSITIVITY[sensitivity];
  $('sensitivity').value = sensitivity;
  $('sensitivity').setAttribute('aria-valuetext', s.name);
  $('sensitivityName').textContent = s.name;
  $('sensitivityHint').textContent = `지금 기준 ${threshold().toFixed(3)} · 말할 때 '주변 소리' 막대가 노란 선을 넘으면 괴물이 와요.`;
}
$('sensitivity').addEventListener('input', () => {
  sensitivity = Number($('sensitivity').value);
  try { localStorage.setItem(sensitivityKey, String(sensitivity)); } catch { /* 이번 화면에서만 기억해요. */ }
  showSensitivity();
  if (!calibrating) showCalibration();   // 주변 소음 안내의 기준값도 같이 바뀌어요.
});
showSensitivity();


// ══ 집중 목표 ═════════════════════════════════════════════════
function showGoal() {
  const preset = GOALS.includes(goalMinutes) && !$('goalSelect').dataset.custom;
  $('goalSelect').value = preset ? String(goalMinutes) : 'custom';
  $('goalCustomBox').hidden = preset;
  if (!preset && goalMinutes > 0 && document.activeElement !== $('goalCustom')) $('goalCustom').value = String(goalMinutes);
  $('goalCustom').disabled = running;
  $('goalHint').textContent = goalMinutes
    ? `${goalMinutes}분 전에 끝내면 건물 1채가 무너져요. 괴물 앞에서 끝내면 1채 더! (집중 중에는 바꿀 수 없어요)`
    : '목표 없이 집중해요. 대신 괴물 앞에서 끝내면 건물 1채가 무너져요.';
}
$('goalSelect').addEventListener('change', () => {
  if (running) return showGoal();
  if ($('goalSelect').value === 'custom') {
    // 직접 쓰기: 칸을 보여 주고, 숫자를 적으면 그때 목표로 정해요.
    $('goalSelect').dataset.custom = '1';
    if (!$('goalCustom').value) $('goalCustom').value = String(goalMinutes || 40);
    setGoal(Number($('goalCustom').value));
    $('goalCustom').focus();
    $('goalCustom').select();
    return;
  }
  delete $('goalSelect').dataset.custom;
  setGoal(Number($('goalSelect').value));
});
function setGoal(minutes) {
  if (running) return showGoal();
  goalMinutes = Math.min(300, Math.max(0, Math.round(minutes) || 0));
  try { localStorage.setItem(goalKey, String(goalMinutes)); } catch { /* 이번 화면에서만 기억해요. */ }
  showGoal();
}
$('goalCustom').addEventListener('change', () => {
  const v = Number($('goalCustom').value);
  if (!Number.isFinite(v) || v < 1) { $('goalCustom').value = String(goalMinutes || 40); return; }
  const fixed = Math.min(300, Math.round(v));
  $('goalCustom').value = String(fixed);
  setGoal(fixed);
});
$('goalCustom').addEventListener('keydown', event => { if (event.key === 'Enter') $('goalCustom').blur(); });
showGoal();

// ══ 프로필 창 ══════════════════════════════════════════════════
// 프로필을 바꾸면 저장 이름이 통째로 바뀌므로, 고른 뒤 페이지를 새로고침해서 그 사람의 기록으로 다시 그려요.
const PROFILE_BASES = ['quiet-city-history', 'quiet-city-level', 'quiet-city-goal', 'quiet-city-current', 'quiet-city-monster', 'quiet-city-dex', 'quiet-city-study-v1', 'quiet-city-mode', 'quiet-city-sites'];
const keyFor = (base, id) => (id === 'me' ? base : `${base}@${id}`);

function saveProfiles() {
  try { localStorage.setItem(profilesKey, JSON.stringify(profiles)); return true; }
  catch { $('profileStatus').textContent = '프로필을 저장하지 못했어요. 브라우저 저장 공간을 확인해 주세요.'; return false; }
}
function switchProfile(id) {
  if (running) return void ($('profileStatus').textContent = '집중하는 동안에는 프로필을 바꿀 수 없어요.');
  try { localStorage.setItem(activeProfileKey, id); } catch { /* 이번엔 그대로 두어요. */ }
  location.reload();
}

function renderProfiles() {
  const me = profiles.find(p => p.id === profileId);
  $('profileName').textContent = me ? me.name : '나';
  const list = $('profileList');
  list.replaceChildren();
  for (const p of profiles) {
    const row = document.createElement('li');
    const name = document.createElement('strong');
    name.textContent = p.name;
    row.append(name);
    if (p.id === profileId) {
      const now = document.createElement('span');
      now.className = 'pick-now';
      now.textContent = '사용 중';
      row.append(now);
    } else {
      const pick = document.createElement('button');
      pick.type = 'button'; pick.className = 'secondary'; pick.textContent = '이 프로필로';
      pick.setAttribute('aria-label', p.name + ' 프로필로 바꾸기');
      pick.disabled = running;
      pick.addEventListener('click', () => switchProfile(p.id));
      row.append(pick);
      if (p.id !== 'me') {
        const remove = document.createElement('button');
        remove.type = 'button'; remove.className = 'text-button'; remove.textContent = '지우기';
        remove.setAttribute('aria-label', p.name + ' 프로필 지우기');
        remove.addEventListener('click', () => {
          if (!window.confirm(`'${p.name}' 프로필과 그 도감·도시·기록을 모두 지울까요? 되돌릴 수 없어요.`)) return;
          try { PROFILE_BASES.forEach(base => localStorage.removeItem(keyFor(base, p.id))); } catch { /* 지울 수 있는 만큼만 지워요. */ }
          profiles = profiles.filter(x => x.id !== p.id);
          saveProfiles();
          renderProfiles();
        });
        row.append(remove);
      }
    }
    list.append(row);
  }
  $('profileForm').querySelector('button').disabled = profiles.length >= 6;
  $('profileNameInput').disabled = profiles.length >= 6;
  if (profiles.length >= 6) $('profileStatus').textContent = '프로필은 6개까지 만들 수 있어요.';
}

$('profileButton').addEventListener('click', () => { $('profileStatus').textContent = ''; renderProfiles(); $('profileDialog').showModal(); });
$('profileClose').addEventListener('click', () => $('profileDialog').close());
$('profileForm').addEventListener('submit', event => {
  event.preventDefault();
  const name = $('profileNameInput').value.trim().slice(0, 12);
  if (!name) return;
  if (profiles.some(p => p.name === name)) return void ($('profileStatus').textContent = '같은 이름의 프로필이 이미 있어요.');
  profiles.push({ id: 'p' + Date.now().toString(36), name });
  if (!saveProfiles()) return;
  $('profileNameInput').value = '';
  $('profileStatus').textContent = `'${name}' 프로필을 만들었어요. '이 프로필로'를 누르면 바뀌어요.`;
  renderProfiles();
});

// ── 저장 코드: 지금 프로필의 기록을 글자 하나로 묶어(내보내기) 다른 기기에서 다시 풀어요(불러오기). ──
// 한글도 안전하게 담으려고 UTF-8 바이트로 바꾼 뒤 base64 글자로 만들어요.
function toCode(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return 'SC1-' + btoa(bin);
}
function fromCode(code) {
  const clean = code.trim().replace(/\s+/g, '');
  if (!clean.startsWith('SC1-')) throw new Error('형식이 달라요');
  const bin = atob(clean.slice(4));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, ch => ch.charCodeAt(0))));
}

$('exportButton').addEventListener('click', () => {
  const data = {};
  for (const base of PROFILE_BASES) {
    try { const v = localStorage.getItem(keyFor(base, profileId)); if (v !== null) data[base] = v; } catch { /* 읽을 수 있는 것만 담아요. */ }
  }
  const box = $('exportCode');
  box.value = toCode({ app: 'silent-city', v: 1, data });
  box.hidden = false;
  $('copyCode').hidden = false;
  box.select();
  $('profileStatus').textContent = '저장 코드를 만들었어요. 복사해서 다른 기기의 불러오기 칸에 붙여 넣으세요.';
});
$('copyCode').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('exportCode').value); $('profileStatus').textContent = '복사했어요!'; }
  catch { $('exportCode').select(); $('profileStatus').textContent = '자동 복사가 안 돼요. 코드를 직접 선택해서 복사해 주세요.'; }
});
$('importButton').addEventListener('click', () => {
  if (running) return void ($('profileStatus').textContent = '집중하는 동안에는 불러올 수 없어요.');
  let pack;
  try { pack = fromCode($('importCode').value); } catch { pack = null; }
  // 우리 앱이 만든 코드인지, 알려진 저장 칸만 들어 있는지 확인해요.
  const valid = pack && pack.app === 'silent-city' && pack.data && typeof pack.data === 'object' &&
    Object.entries(pack.data).every(([k, v]) => PROFILE_BASES.includes(k) && typeof v === 'string');
  if (!valid) return void ($('profileStatus').textContent = '저장 코드가 올바르지 않아요. 처음부터 끝까지 빠짐없이 붙여 넣었는지 확인해 주세요.');
  const me = profiles.find(p => p.id === profileId);
  if (!window.confirm(`지금 프로필('${me ? me.name : '나'}')의 도감·도시·기록을 불러온 내용으로 바꿀까요? 지금 기록은 사라져요.`)) return;
  try {
    PROFILE_BASES.forEach(base => localStorage.removeItem(keyFor(base, profileId)));
    Object.entries(pack.data).forEach(([base, v]) => localStorage.setItem(keyFor(base, profileId), v));
  } catch { return void ($('profileStatus').textContent = '저장 공간이 부족해서 불러오지 못했어요.'); }
  location.reload();
});
renderProfiles();


// ══ 딴짓 막기: 공부 방식 ══════════════════════════════════════
// 마이크는 소리만 들을 수 있어서, 이어폰을 끼고 조용히 딴짓하면 알 수 없어요.
// 그래서 브라우저가 알려 주는 '이 화면을 보고 있는지'만 써요. 어떤 사이트에 갔는지는 알 수 없고, 알려고 하지도 않아요.
// · 종이 공부: 다른 탭이나 앱으로 10초 넘게 가 있으면 딴짓 괴물이 와요.
// · 노트북 공부: 인강을 보러 다른 창에 가도 괜찮아요. 대신 15~30분마다 '아직 공부 중이에요?'가 떠서 1분 안에 눌러야 해요.
const isAway = () => document.hidden || !document.hasFocus();
const randomCheckGap = () => CHECK_MIN + Math.random() * (CHECK_MAX - CHECK_MIN);
const missedCheck = () => checkShownAt !== null && elapsed - checkShownAt >= CHECK_WAIT;
// 딴짓 10초가 넘었거나 출석 체크를 놓쳤으면, 소리가 조용해도 괴물이 돌아가지 않아요.
const forcedMonster = () => (studyMode === 'paper' && awaySince !== null && (performance.now() - awaySince) / 1000 >= AWAY_GRACE) || missedCheck() || phoneUpTooLong() || guardStray();
let titleBlink = null;
const baseTitle = document.title;

function watchFocus(now) {
  // 노트북 공부: 정해진 때가 되면 출석 체크를 띄우고 남은 시간을 보여 줘요.
  if (studyMode === 'laptop' && !guardOn() && checkShownAt === null && elapsed >= nextCheck) showCheckIn();
  if (checkShownAt !== null) {
    const left = Math.max(0, Math.ceil(CHECK_WAIT - (elapsed - checkShownAt)));
    if (!$('checkIn').classList.contains('wrong')) $('checkInLeft').textContent = left > 0 ? `${left}초 안에 적어 주세요` : '시간이 지나서 괴물이 왔어요! 적으면 돌아가요';
    $('checkIn').classList.toggle('late', left === 0);
  }
  // 딴짓 10초가 넘었거나 출석 체크를 놓쳤으면 괴물을 불러요. 다시 돌아와 조용하면 평소처럼 돌아가요.
  if (forcedMonster() && !loud) {
    loud = true;
    loudSince = null;
    quietTime = 0;
  }
}

function showCheckIn() {
  checkShownAt = elapsed;
  $('checkIn').hidden = false;
  $('checkInMemo').value = '';
  $('checkIn').classList.remove('wrong');
  playSfx('chime');
  if (!document.hidden) $('checkInMemo').focus();
  // 다른 창에 있어도 알아챌 수 있게 탭 제목을 깜빡여요.
  clearInterval(titleBlink);
  let on = false;
  titleBlink = setInterval(() => { on = !on; document.title = on ? '⏰ 출석 체크!' : baseTitle; }, 1000);
}
function hideCheckIn() {
  checkShownAt = null;
  $('checkIn').hidden = true;
  $('checkIn').classList.remove('late');
  clearInterval(titleBlink);
  titleBlink = null;
  document.title = baseTitle;
}
// 버튼만 누르고 다시 딴짓하기 어렵게, 방금 공부한 내용을 한 줄 적어야 출석이 돼요.
// 적은 내용은 기록에 남아서 나중에 복습 목록처럼 볼 수 있어요.
function memoProblem(text) {
  const plain = text.replace(/\s+/g, '');
  if (plain.length < 4) return '네 글자 이상 적어 주세요.';
  if (new Set(plain).size < 3) return '같은 글자만 반복하면 안 돼요.';
  if (sessionMemos.some(m => m.replace(/\s+/g, '') === plain)) return '아까와 다른 내용을 적어 주세요.';
  return '';
}
$('checkInForm').addEventListener('submit', event => {
  event.preventDefault();
  if (!running || checkShownAt === null) return;
  const text = $('checkInMemo').value.trim().slice(0, 60);
  const problem = memoProblem(text);
  if (problem) {
    $('checkIn').classList.add('wrong');
    $('checkInLeft').textContent = problem;
    setTimeout(() => $('checkIn').classList.remove('wrong'), 1800);
    return;
  }
  sessionMemos.push(text);
  const late = missedCheck();
  hideCheckIn();
  nextCheck = elapsed + randomCheckGap();
  saveRecord();
  showToast(late ? '돌아왔군요! 괴물이 조용해지면 돌아가요' : '출석 완료! 계속 집중해요');
});

// 화면을 떠나고 돌아오는 순간을 기록해요.
function leftOrBack() {
  if (!running || studyMode !== 'paper') return;
  const now = performance.now();
  if (isAway()) {
    if (awaySince === null) awaySince = now;
  } else if (awaySince !== null) {
    const away = (now - awaySince) / 1000;
    awaySince = null;
    if (away >= AWAY_GRACE) {
      awayTotal += away;
      showToast(`다른 창에 ${Math.round(away)}초 있었어요. 딴짓 괴물 등장!`);
    }
  }
}
document.addEventListener('visibilitychange', leftOrBack);
window.addEventListener('blur', leftOrBack);
window.addEventListener('focus', leftOrBack);

function showMode() {
  document.querySelectorAll('.study-mode button').forEach(b => {
    b.setAttribute('aria-checked', String(b.dataset.mode === studyMode));
    b.disabled = running;
  });
}
document.querySelectorAll('.study-mode button').forEach(b => b.addEventListener('click', () => {
  if (running) return;
  studyMode = b.dataset.mode;
  try { localStorage.setItem(modeKey, studyMode); } catch { /* 이번 화면에서만 기억해요. */ }
  showMode();
}));
showMode();


// ══ 휴대폰 엎어 두기 ═════════════════════════════════════════
// 휴대폰에서 '종이 공부'로 집중하면, 휴대폰을 화면이 아래로 가게 엎어 둬야 도시가 자라요.
// 기울기 센서로 '엎어져 있는지'만 확인해요(위치나 화면 내용은 알 수 없어요). 휴대폰을 10초 넘게 들고 있으면 괴물이 와요.
// 공부하면서 휴대폰으로 딴짓하는 걸 막으려면, 노트북 대신 휴대폰에서 이 앱을 켜 두면 돼요.
const phoneLike = matchMedia('(pointer: coarse)').matches && 'DeviceOrientationEvent' in window;
const PHONE_SETUP = 15;      // 시작 후 휴대폰을 엎을 시간(초)
let tiltAllowed = true;      // iOS에서 기울기 권한을 거절하면 false
let tiltSeen = false;        // 센서 값이 실제로 들어오는지
let faceDownNow = false;
let phoneUpSince = null;     // 휴대폰을 든 시각(performance.now). 엎어져 있으면 null
let phoneGuardOn = false;
let wakeLock = null;

async function askTiltPermission() {
  if (!phoneLike || studyMode !== 'paper') return;
  // iOS는 버튼을 누른 순간에 권한을 물어봐야 해요. 다른 기기는 권한이 필요 없어요.
  if (typeof DeviceOrientationEvent.requestPermission === 'function') {
    try { tiltAllowed = (await DeviceOrientationEvent.requestPermission()) === 'granted'; } catch { tiltAllowed = false; }
  }
}
function onTilt(event) {
  if (event.beta == null) return;
  tiltSeen = true;
  // 화면이 아래를 보면 앞뒤 기울기(beta)가 ±180도 가까이 돼요.
  const down = Math.abs(event.beta) > 150;
  if (down === faceDownNow && (down || phoneUpSince !== null)) return;
  faceDownNow = down;
  if (down) phoneUpSince = null;
  else if (phoneUpSince === null) phoneUpSince = performance.now();
  showFaceDown();
}
function phoneUp() { return phoneGuardOn && tiltSeen && !faceDownNow; }
function phoneUpTooLong() {
  if (!phoneUp() || phoneUpSince === null || elapsed < PHONE_SETUP) return false;
  return (performance.now() - Math.max(phoneUpSince, startedAt + PHONE_SETUP * 1000)) / 1000 >= AWAY_GRACE;
}
function showFaceDown() {
  const box = $('faceDown');
  box.hidden = !phoneUp();
  if (box.hidden) return;
  $('faceDownText').textContent = elapsed < PHONE_SETUP ? '엎어 두면 도시가 자라요' :
    phoneUpTooLong() ? '휴대폰을 들어서 괴물이 왔어요! 다시 엎어 두세요' : '10초 안에 다시 엎어 두세요';
}
async function keepScreenOn() {
  // 화면이 꺼지면 집중 화면을 떠난 것으로 보이니, 집중하는 동안 화면을 켜 둬요.
  if (!running || !phoneLike || !('wakeLock' in navigator) || document.hidden) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch { wakeLock = null; }
}
function startPhoneGuard() {
  phoneGuardOn = phoneLike && studyMode === 'paper' && tiltAllowed;
  tiltSeen = false; faceDownNow = false; phoneUpSince = performance.now();
  keepScreenOn();
  if (!phoneGuardOn) {
    if (phoneLike && studyMode === 'paper') setTimeout(() => showToast('기울기 센서를 못 써서 엎어 두기 확인은 꺼져요'), 1500);
    return;
  }
  window.addEventListener('deviceorientation', onTilt);
  setTimeout(() => {
    if (running && phoneGuardOn && !tiltSeen) { phoneGuardOn = false; showToast('이 기기는 기울기 센서가 없어서 엎어 두기 확인은 꺼져요'); }
    else showFaceDown();
  }, 3000);
}
function stopPhoneGuard() {
  window.removeEventListener('deviceorientation', onTilt);
  phoneGuardOn = false;
  phoneUpSince = null;
  $('faceDown').hidden = true;
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) keepScreenOn(); });
if (phoneLike) $('paperHint').textContent = '휴대폰을 엎어 두기 · 들면 괴물';


// ══ 마이크 고르기 ═════════════════════════════════════════════
// 블루투스 이어폰(에어팟 등)을 연결하면 브라우저가 이어폰 마이크를 고를 때가 많아요.
// 그러면 ① 입 가까이에서 재서 기준이 달라지고 ② 이어폰이 '통화 모드'가 되어 인강·음악 소리가 뭉개져요.
// 그래서 따로 고르지 않았다면 내장 마이크를 먼저 써요. 고른 마이크는 이 기기에서 기억해요(마이크 이름만 저장, 소리는 저장 안 해요).
const micKey = 'quiet-city-mic';
let micChoice = '';
try { micChoice = localStorage.getItem(micKey) || ''; } catch { /* 자동으로 골라요. */ }
const BLUETOOTH = /airpods|bluetooth|hands-?free|headset|buds|beats|블루투스|wh-|wf-|qcy|galaxy buds/i;
const BUILT_IN = /built-?in|내장|internal|macbook|iphone|ipad|기본 마이크|microphone array|마이크 배열|realtek/i;
const MIC_OPTIONS = { echoCancellation: true, noiseSuppression: false, autoGainControl: false };

async function micList() {
  try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications'); }
  catch { return []; }
}
async function openMic() {
  const ask = id => navigator.mediaDevices.getUserMedia({ audio: id ? { ...MIC_OPTIONS, deviceId: { exact: id } } : MIC_OPTIONS });
  let micStream;
  if (micChoice) {
    try { micStream = await ask(micChoice); }
    catch (error) {
      if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') throw error;
      // 고른 마이크가 빠져 있으면 자동으로 돌아가요.
      micChoice = '';
      try { localStorage.removeItem(micKey); } catch { /* 그대로 둬요. */ }
      setTimeout(() => showToast('고른 마이크가 없어서 자동으로 골랐어요'), 800);
    }
  }
  if (!micStream) micStream = await ask('');
  let label = micStream.getAudioTracks()[0]?.label || '';
  // 자동일 때 블루투스 마이크가 잡혔으면 내장 마이크로 바꿔요(권한을 받은 뒤라 이름을 알 수 있어요).
  if (!micChoice && BLUETOOTH.test(label)) {
    const builtIn = (await micList()).find(d => BUILT_IN.test(d.label) && !BLUETOOTH.test(d.label));
    if (builtIn) {
      try {
        const better = await ask(builtIn.deviceId);
        micStream.getTracks().forEach(t => t.stop());
        micStream = better;
        label = builtIn.label;
        setTimeout(() => showToast('이어폰 마이크 대신 내장 마이크를 쓸게요'), 800);
      } catch { /* 이어폰 마이크로 계속해요. */ }
    }
  }
  showMicHint(label);
  fillMicList();
  return micStream;
}
function showMicHint(label) {
  if (!label) return;
  $('micHint').textContent = BLUETOOTH.test(label)
    ? `지금 이어폰 마이크(${label})를 쓰고 있어요. 소리가 뭉개지거나 괴물이 이상하게 오면 내장 마이크로 바꿔 보세요.`
    : `지금 쓰는 마이크: ${label}`;
  $('micHint').classList.toggle('warn', BLUETOOTH.test(label));
}
async function fillMicList() {
  const list = await micList();
  const select = $('micSelect');
  select.replaceChildren(new Option('자동 (내장 마이크 우선)', ''));
  list.forEach((d, i) => {
    if (!d.label) return;   // 권한을 받기 전에는 이름이 비어 있어요.
    select.append(new Option(d.label + (BLUETOOTH.test(d.label) ? ' (이어폰)' : ''), d.deviceId));
  });
  select.value = list.some(d => d.deviceId === micChoice) ? micChoice : '';
}
$('micSelect').addEventListener('change', () => {
  if (running) return void fillMicList();
  micChoice = $('micSelect').value;
  try { if (micChoice) localStorage.setItem(micKey, micChoice); else localStorage.removeItem(micKey); } catch { /* 이번 화면에서만 기억해요. */ }
  const picked = $('micSelect').selectedOptions[0];
  $('micHint').textContent = micChoice ? `다음 집중부터 '${picked.textContent}'를 써요. 바꾼 뒤엔 '주변 소음 맞추기'를 다시 해 주세요.` : '자동으로 골라요. 이어폰 마이크보다 내장 마이크를 먼저 써요.';
  $('micHint').classList.remove('warn');
});
if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', fillMicList);
fillMicList();


// ══ 집중 지킴이(크롬 확장 프로그램)와 공부 사이트 ═════════════════
// 웹페이지는 다른 탭의 주소를 볼 수도, 사람을 원래 창으로 데려올 수도 없어요.
// 그래서 따로 설치하는 '집중 지킴이'(extension 폴더)가 그 일을 맡고, 앱은 공부 사이트 목록만 건네요.
// 노트북 공부 + 지킴이: 등록한 공부 사이트와 이 앱 말고 다른 곳에 10초 넘게 있으면 지킴이가 원래 탭으로 돌려놓고 괴물이 와요.
const sitesKey = pkey('quiet-city-sites');   // 프로필마다 따로
const MAX_SITES = 5;         // 공부 사이트는 5곳까지 등록해요.
let studySites = [];
try { const saved = JSON.parse(localStorage.getItem(sitesKey)); if (Array.isArray(saved)) studySites = saved.filter(x => typeof x === 'string').slice(0, MAX_SITES); } catch { /* 빈 목록으로 시작해요. */ }
let guardVersion = null;     // 지킴이가 설치돼 있으면 버전 글자
let guardActive = false;     // 이번 집중을 지킴이가 지키는 중인지
let guardPunishUntil = 0;    // 지킴이가 돌려놓은 뒤 괴물이 머무는 시각(performance.now)
const GUARD_PUNISH = 5;      // 돌려놓은 뒤 괴물이 머무는 시간(초)
const guardOn = () => guardActive;
function guardStray() { return guardActive && performance.now() < guardPunishUntil; }

function cleanSite(text) {
  return String(text || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[/?#:\s]/)[0];
}
function saveSites() {
  try { localStorage.setItem(sitesKey, JSON.stringify(studySites)); } catch { /* 이번 화면에서만 기억해요. */ }
}
function renderSites() {
  const list = $('siteList');
  list.replaceChildren();
  studySites.forEach(site => {
    const li = document.createElement('li');
    li.textContent = cleanSite(site);   // 목록에는 사이트 이름만, 저장은 입력한 주소 그대로
    li.title = site;
    const remove = document.createElement('button');
    remove.type = 'button'; remove.textContent = '✕';
    remove.setAttribute('aria-label', site + ' 지우기');
    remove.disabled = running;
    remove.addEventListener('click', () => { studySites = studySites.filter(x => x !== site); saveSites(); renderSites(); });
    li.append(remove);
    list.append(li);
  });
  const full = studySites.length >= MAX_SITES;
  $('siteInput').disabled = running || full;
  $('siteForm').querySelector('button').disabled = running || full;
  $('siteInput').placeholder = full ? `공부 사이트는 ${MAX_SITES}곳까지예요` : `공부할 주소 붙여 넣기 (${studySites.length}/${MAX_SITES})`;
  showGuardHint();
}
function showGuardHint() {
  const hint = $('guardHint');
  hint.classList.remove('ok', 'warn');
  if (!guardVersion) {
    hint.textContent = '집중 지킴이(사파리·크롬 확장 프로그램)를 켜면, 노트북 공부 때 이 사이트들 말고 다른 주소에 10초 넘게 있으면 괴물이 나타나 원래 화면으로 돌려놓아요. 설치 방법은 README에 있어요.';
    return;
  }
  if (!studySites.length) {
    hint.textContent = '집중 지킴이가 연결됐어요! 인강·공부 사이트 주소를 추가해 주세요.';
    hint.classList.add('warn');
    return;
  }
  hint.textContent = `집중 지킴이 연결됨 ✓ 노트북 공부로 시작하면 위 사이트 ${studySites.length}곳과 이 앱만 볼 수 있어요. (출석 체크 대신 지킴이가 지켜요)`;
  hint.classList.add('ok');
}
$('siteForm').addEventListener('submit', event => {
  event.preventDefault();
  if (running) return;
  // 딴 곳에 가면 지킴이가 이 주소로 돌려보내요. 그래서 입력한 주소(예: 강의 페이지)를 그대로 저장해요.
  const raw = $('siteInput').value.trim();
  const site = cleanSite(raw);
  if (!site || !site.includes('.')) { $('guardHint').textContent = '주소를 확인해 주세요. 예: ebsi.co.kr'; $('guardHint').classList.add('warn'); return; }
  const url = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
  if (!studySites.some(x => cleanSite(x) === site)) {
    if (studySites.length >= MAX_SITES) return renderSites();
    studySites.push(url);
  }
  saveSites();
  $('siteInput').value = '';
  renderSites();
});

function startGuard() {
  guardPunishUntil = 0;
  guardActive = !!guardVersion && studyMode === 'laptop' && studySites.length > 0;
  if (guardActive) {
    // 딴 곳에 가면 지킴이가 이 괴물을 전체 화면으로 띄워요(지금 내 얼굴 괴물).
    window.postMessage({ source: 'silent-city', type: 'session-start', allow: studySites, monster: svg(48, 44, monsterParts(monsterKind)) }, location.origin);
    setTimeout(() => showToast(`집중 지킴이 켜짐 · 공부 사이트 ${studySites.length}곳만 볼 수 있어요`), 1200);
  }
  renderSites();
}
function stopGuard() {
  if (guardActive) window.postMessage({ source: 'silent-city', type: 'session-end' }, location.origin);
  guardActive = false;
  guardPunishUntil = 0;
  renderSites();
}
window.addEventListener('message', event => {
  if (event.source !== window || !event.data || event.data.source !== 'silent-city-guard') return;
  const { type, version, host } = event.data;
  if (type === 'hello') {
    const first = !guardVersion;
    guardVersion = String(version || '1');
    if (first) renderSites();
    return;
  }
  if (!running || !guardActive) return;
  if (type === 'stray') {
    // 돌려놓자마자 괴물이 건물 1채를 부수고, 5초 동안 머물러요(그동안 건물도 안 자라요).
    guardPunishUntil = performance.now() + GUARD_PUNISH * 1000;
    awayTotal += AWAY_GRACE;
    loud = true; loudSince = null; quietTime = 0;
    damage(level.hit);
    const why = `${host ? host + '에 ' : '딴 곳에 '}10초 넘게 있어서 공부 탭으로 돌려놓았어요.`;
    setNotice(why + ' 괴물이 건물을 부쉈어요!', true);
    setTimeout(() => showToast('딴 곳에 가서 괴물 등장!'), 1800);   // '도감에 등록' 알림 뒤에 보여요.
    playSfx('thud');
  }
});
window.postMessage({ source: 'silent-city', type: 'ping' }, location.origin);
renderSites();
