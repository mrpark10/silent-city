// 앱 화면(Silent City)과 지킴이(background.js) 사이에서 말을 전해 주는 다리예요.
// 앱 → 지킴이: 집중 시작(공부 사이트 목록), 집중 끝
// 지킴이 → 앱: 딴 곳에 10초 넘게 있었어요(stray), 공부 사이트로 돌아왔어요(back)
// 사파리는 browser, 크롬은 chrome이라는 이름을 써요.
const api = globalThis.browser || globalThis.chrome;
const VERSION = api.runtime.getManifest().version;
const hello = () => window.postMessage({ source: 'silent-city-guard', type: 'hello', version: VERSION }, location.origin);

window.addEventListener('message', event => {
  if (event.source !== window || !event.data || event.data.source !== 'silent-city') return;
  const { type, allow, monster } = event.data;
  if (type === 'ping') return hello();
  if (type === 'session-start' || type === 'session-end') {
    try { Promise.resolve(api.runtime.sendMessage({ type, allow: Array.isArray(allow) ? allow.slice(0, 5) : [], monster: typeof monster === 'string' ? monster : '' })).catch(() => {}); } catch { /* 지킴이가 꺼져 있어요. */ }
  }
});

api.runtime.onMessage.addListener(message => {
  if (message && (message.type === 'stray' || message.type === 'back')) {
    window.postMessage({ source: 'silent-city-guard', type: message.type, host: message.host || '' }, location.origin);
  }
});

hello();
window.addEventListener('DOMContentLoaded', hello);
