// Silent City 집중 지킴이 (크롬·사파리 공용)
// 집중하는 동안 지금 보고 있는 탭이 '공부 사이트'인지 확인해요.
// 공부 사이트도 앱 탭도 아닌 곳에 10초 넘게 있으면, 마지막으로 공부하던 탭으로 돌려놓고 앱에 괴물을 불러 달라고 알려요.
// 주소는 이 컴퓨터 안에서 목록과 비교만 하고, 저장하거나 어디로 보내지 않아요.
const GRACE_MS = 10 * 1000;
const MAX_SITES = 5;   // 공부 사이트는 5곳까지
// 사파리는 browser, 크롬은 chrome이라는 이름을 써요. 둘 다 같은 기능이라 있는 쪽을 써요.
const api = globalThis.browser || globalThis.chrome;
// 사파리 버전에 따라 session 저장소가 없을 수 있어서, 없으면 local을 써요(집중이 끝나면 지워요).
const box = (api.storage && api.storage.session) || api.storage.local;

// 서비스 워커는 쉬다가 꺼질 수 있어서, 상태는 api.storage.session에 적어 둬요.
const blank = { active: false, appTabId: null, allow: [], homes: [], returnTabId: null, straySince: null, strayed: false, monster: '' };
const load = async () => ({ ...blank, ...((await box.get('guard')) || {}).guard });
const save = state => box.set({ guard: state });
let timer = null;

// 'https://www.ebsi.co.kr/abc' → 'ebsi.co.kr'
function cleanSite(text) {
  return String(text || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[/?#:]/)[0];
}
function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}
// 등록한 사이트이거나 그 하위 주소(예: ebsi.co.kr → www2.ebsi.co.kr)면 공부 사이트예요.
function allowed(state, tab) {
  if (!tab) return false;
  if (tab.id === state.appTabId) return true;
  const host = hostOf(tab.url || tab.pendingUrl || '');
  return !!host && state.allow.some(site => host === site || host.endsWith('.' + site));
}

async function tell(state, type, host = '') {
  if (state.appTabId == null) return;
  try { await api.tabs.sendMessage(state.appTabId, { type, host }); } catch { /* 앱 탭이 닫혔으면 그만둬요. */ }
}

// 지금 보고 있는 탭을 확인해요. 크롬 밖(다른 앱)에 있으면 tab이 없어요.
async function currentTab() {
  const win = await api.windows.getLastFocused({ populate: false }).catch(() => null);
  if (!win || !win.focused) return null;
  const [tab] = await api.tabs.query({ active: true, windowId: win.id });
  return tab || null;
}

async function check() {
  const state = await load();
  if (!state.active) return;
  const tab = await currentTab();
  if (allowed(state, tab)) {
    state.returnTabId = tab.id;   // 돌아올 곳을 기억해요.
    state.straySince = null;
    if (state.strayed) { state.strayed = false; await tell(state, 'back'); }
    clearTimeout(timer);
    return save(state);
  }
  if (state.straySince == null) state.straySince = Date.now();
  await save(state);
  clearTimeout(timer);
  timer = setTimeout(bringBack, Math.max(0, state.straySince + GRACE_MS - Date.now()));
}

async function bringBack() {
  const state = await load();
  if (!state.active || state.straySince == null) return;
  const tab = await currentTab();
  if (allowed(state, tab)) return check();
  if (Date.now() - state.straySince < GRACE_MS - 50) return check();
  state.strayed = true;
  await save(state);
  await tell(state, 'stray', tab ? hostOf(tab.url || '') : '');
  // ① 딴짓하던 화면 위에 괴물이 전체 화면으로 나타나 화면을 끌고 가요(넣을 수 없는 화면이면 건너뛰어요).
  const played = tab ? await playOverlay(tab.id, state.monster, 'grab') : false;
  // ② 설정한 공부 사이트로 돌려보내요.
  //    마지막으로 보던 공부 탭 → 열려 있는 다른 공부 탭 → (없으면) 딴짓하던 탭을 설정한 주소로 바꾸기 → 새 탭으로 열기
  let backId = null;
  const go = async (id, props) => {
    const back = await api.tabs.update(id, { active: true, ...props });
    await api.windows.update(back.windowId, { focused: true });
    backId = id;
  };
  try {
    const all = await api.tabs.query({});
    const study = all.filter(t => t.id !== state.appTabId && allowed(state, t));
    const target = study.find(t => t.id === state.returnTabId) || study[0];
    if (target) await go(target.id);
    else if (state.homes.length && tab) await go(tab.id, { url: state.homes[0] });
    else if (state.homes.length) {
      const made = await api.tabs.create({ url: state.homes[0], active: true });
      await api.windows.update(made.windowId, { focused: true });
      backId = made.id;
    } else if (state.appTabId != null) await go(state.appTabId);
  } catch { /* 돌려놓지 못하면 괴물만 보여 줘요. */ }
  // 크롬 밖(다른 앱)에 있었거나 연출을 못 넣었으면, 돌아온 화면에서 괴물이 '던져 놓는' 연출을 보여 줘요.
  // 페이지를 새 주소로 바꿨을 때는 로딩이 끝난 뒤에 보여 줘요.
  if (!played && backId != null && backId !== state.appTabId) setTimeout(() => playOverlay(backId, state.monster, 'drop'), 1500);
}

async function playOverlay(tabId, monster, mode) {
  try {
    await api.scripting.executeScript({ target: { tabId }, func: monsterOverlay, args: [monster, mode] });
    return true;
  } catch { return false; }   // chrome:// 페이지, 웹 스토어 등은 막혀 있어요.
}

// ↓ 이 함수는 딴짓하던 페이지 안에서 실행돼요. 그 페이지의 내용은 읽지 않고, 맨 위에 괴물 화면만 잠깐 덮어요.
function monsterOverlay(monster, mode) {
  return new Promise(resolve => {
    const old = document.getElementById('silent-city-monster');
    if (old) old.remove();
    const host = document.createElement('div');
    host.id = 'silent-city-monster';
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'closed' });
    // 앱이 보낸 괴물 그림에서 픽셀 사각형(rect, g, svg)만 골라 옮겨요. 다른 태그나 속성은 버려요.
    const art = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    art.setAttribute('viewBox', '0 0 48 44');
    art.setAttribute('shape-rendering', 'crispEdges');
    try {
      const parsed = new DOMParser().parseFromString(monster || '', 'image/svg+xml').documentElement;
      const copy = (from, to) => {
        for (const child of from.children) {
          const name = child.localName;
          if (name !== 'g' && name !== 'rect') continue;
          const el = document.createElementNS('http://www.w3.org/2000/svg', name);
          for (const attr of ['x', 'y', 'width', 'height', 'fill', 'class', 'opacity', 'transform']) {
            const v = child.getAttribute(attr);
            if (v !== null && !/[<>"]|url\(|javascript:/i.test(v)) el.setAttribute(attr, v);
          }
          to.append(el);
          if (name === 'g') copy(child, el);
        }
      };
      if (parsed && parsed.localName === 'svg') copy(parsed, art);
      const vb = parsed && parsed.getAttribute('viewBox');
      if (vb && /^[\d\s.]+$/.test(vb)) art.setAttribute('viewBox', vb);
    } catch { /* 그림이 없으면 글자만 보여요. */ }
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const style = document.createElement('style');
    style.textContent = `
      .fin { fill: #7ff0ff; }
      .stage { position: fixed; inset: 0; overflow: hidden; display: grid; place-items: end center;
        background: radial-gradient(circle at 50% 70%, #ff3b1f55, #0b0d1aee 70%); font-family: system-ui, sans-serif; }
      .beast { width: min(90vw, 96vh); height: auto; transform-origin: 50% 100%; image-rendering: pixelated;
        filter: drop-shadow(0 20px 40px #000a); }
      .shout { position: fixed; left: 50%; top: 9vh; transform: translateX(-50%); white-space: nowrap; padding: .4em .9em;
        font: 900 clamp(26px, 5vw, 64px)/1.1 system-ui, sans-serif; color: #fff; background: #f2502a; border: 6px solid #1d1f24;
        box-shadow: 8px 8px 0 #1d1f24; letter-spacing: -.02em; }
      .sub { position: fixed; left: 50%; top: calc(9vh + clamp(70px, 9vw, 110px)); transform: translateX(-50%); color: #fff;
        font: 700 clamp(15px, 1.8vw, 22px) system-ui, sans-serif; text-shadow: 0 2px 6px #000; white-space: nowrap; }
      .wipe { position: fixed; inset: 0; background: #0b0d1a; transform: translateX(-101%); }
    `;
    const stage = document.createElement('div');
    stage.className = 'stage';
    art.setAttribute('class', 'beast');
    const shout = document.createElement('div');
    shout.className = 'shout';
    shout.textContent = mode === 'drop' ? '공부하던 곳으로 데려왔어!' : '여긴 공부 사이트가 아니야!';
    const sub = document.createElement('div');
    sub.className = 'sub';
    sub.textContent = mode === 'drop' ? 'Silent City 집중 지킴이 · 건물 1채가 무너졌어요' : 'Silent City 괴물이 공부 탭으로 끌고 가요…';
    const wipe = document.createElement('div');
    wipe.className = 'wipe';
    stage.append(art, shout, sub, wipe);
    root.append(style, stage);
    (document.body || document.documentElement).append(host);

    const play = (el, frames, ms, delay = 0) => el.animate(frames, { duration: calm ? 1 : ms, delay: calm ? 0 : delay, fill: 'both', easing: 'cubic-bezier(.2,.8,.2,1)' });
    // 1) 화면이 어두워지고  2) 괴물이 바닥에서 거대하게 솟아올라 포효하고  3) 화면을 흔들며 붙잡아  4) 옆으로 확 끌고 가요.
    play(stage, [{ opacity: 0 }, { opacity: 1 }], 250);
    play(art, [{ transform: 'translateY(70%) scale(.35)' }, { transform: 'translateY(-4%) scale(1.06)' }, { transform: 'translateY(0) scale(1)' }], 700, 100);
    play(shout, [{ transform: 'translateX(-50%) scale(0) rotate(-8deg)' }, { transform: 'translateX(-50%) scale(1.15) rotate(3deg)' }, { transform: 'translateX(-50%) scale(1) rotate(-2deg)' }], 420, 650);
    play(sub, [{ opacity: 0 }, { opacity: 1 }], 300, 900);
    if (mode === 'grab') {
      play(stage, [{ transform: 'translate(0,0)' }, { transform: 'translate(-14px,8px)' }, { transform: 'translate(12px,-6px)' }, { transform: 'translate(-8px,4px)' }, { transform: 'translate(0,0)' }], 420, 1100);
      play(art, [{ transform: 'translateX(0) scale(1)' }, { transform: 'translateX(-6%) scale(1.12)' }, { transform: 'translateX(130%) scale(1.12) rotate(8deg)' }], 650, 1650);
      play(wipe, [{ transform: 'translateX(-101%)' }, { transform: 'translateX(0)' }], 450, 1750);
    } else {
      play(stage, [{ opacity: 1 }, { opacity: 0 }], 400, 2100);
    }
    const total = calm ? 900 : mode === 'grab' ? 2250 : 2550;
    setTimeout(() => { resolve(true); setTimeout(() => host.remove(), mode === 'grab' ? 700 : 0); }, total);
  });
}

api.runtime.onMessage.addListener((message, sender) => {
  (async () => {
    if (!message || !sender.tab) return;
    if (message.type === 'session-start') {
      // homes: 돌려보낼 주소(사용자가 입력한 그대로), allow: 비교할 사이트 이름
      const homes = (message.allow || []).map(String).filter(u => cleanSite(u)).slice(0, MAX_SITES)
        .map(u => (/^https?:\/\//i.test(u) ? u : 'https://' + u));
      const allow = [...new Set(homes.map(cleanSite))];
      const monster = typeof message.monster === 'string' ? message.monster.slice(0, 60000) : '';
      await save({ ...blank, active: true, appTabId: sender.tab.id, returnTabId: null, allow, homes, monster });
      check();
    } else if (message.type === 'session-end') {
      clearTimeout(timer);
      await save(blank);
    }
  })();
});

api.tabs.onActivated.addListener(() => check());
api.tabs.onUpdated.addListener((id, info) => { if (info.url) check(); });
api.windows.onFocusChanged.addListener(() => check());
api.tabs.onRemoved.addListener(async id => {
  const state = await load();
  if (state.active && id === state.appTabId) { clearTimeout(timer); await save(blank); }   // 앱을 닫으면 지킴이도 쉬어요.
});

// 테스트에서 쓰려고 꺼내 둬요(크롬에서는 아무 일도 안 해요).
if (typeof module !== 'undefined') module.exports = { cleanSite, hostOf, allowed, check, bringBack, monsterOverlay, GRACE_MS };
