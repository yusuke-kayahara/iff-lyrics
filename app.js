'use strict';
// iff. の歌詞を、スマホで読んで直すページ。GitHub の曲の控え（<曲>/lyric.md）を API で直に読み書きする。入口は README.md。
// - 一覧: 曲のフォルダ（project.tracktionedit か lyric.md のあるフォルダ）。歌詞のある曲を直した日の新しい順、ない曲はその下に名前順
// - 歌詞: 打つのが 2 秒止まったら送る。元にした版（sha）を添えて書き、先に進んでいたら取り直して行ごとに 3-way マージ（merge.js）して書き直す
//   画面に戻ったとき・10 秒ごとにも取りに行き、ほかで直した分（iff で書いている途中のものなど）を、打っている所を保って入れる
// - 書きかけは曲ごとに localStorage に残し、送れたら消す（電波が切れても、ページが落ちても残る）

const $ = (id) => document.getElementById(id);
const POLL_MS = 10000, SETTLE_MS = 2000;

// ---- 手元に残すもの ------------------------------------------------------------
const store = {
  get(key, fallback = null) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { localStorage.setItem(key, JSON.stringify(value)); },
  del(key) { localStorage.removeItem(key); },
};
// config: { token, repo, branch, api }。api はテスト用（既定は GitHub）
const config = () => store.get('config');

// ---- GitHub -------------------------------------------------------------------
class AuthError extends Error {}

async function gh(method, path, body) {
  const c = config();
  const res = await fetch((c.api || 'https://api.github.com') + path, {
    method,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${c.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) throw new AuthError('token');
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/');
const contentsUrl = (path) => `/repos/${config().repo}/contents/${encodePath(path)}`;

function toBase64(text) {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}
const fromBase64 = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

// ---- 画面の切り替え（#/ = 一覧、#/s/<曲のフォルダ> = 歌詞、#/setup = 鍵） ----------------------
const views = ['list', 'song', 'setup'];
let current = null;

function route() {
  const hash = location.hash.slice(1) || '/';
  leaveSong();
  if (!config() || hash === '/setup') return showSetup();
  if (hash.startsWith('/s/')) return openSong(decodeURIComponent(hash.slice(3)));
  return showList();
}

// 頭: 左上にラベル、右上にキー（一覧は SETTING、ほかは BACK）、その下に大きな見出し
function showView(name, title, back, where) {
  current = name;
  for (const v of views) $(v).hidden = v !== name;
  $('where').textContent = where;
  $('back').hidden = !back;
  $('settings').hidden = name !== 'list';
  setStatus('');
  const h = $('title');
  h.classList.toggle('song', name === 'song');
  h.firstChild.textContent = title;
  fitTitle();
  setTimeout(fitTitle, 300);
}

// 曲名は 1 行に収まるまで字を小さくする（見出しの箱の高さは変えない。いちばん小さくしても入らなければ … で切る）
function fitTitle() {
  const h = $('title'), span = h.firstChild;
  h.style.fontSize = '';
  if (!h.classList.contains('song')) return;
  let size = parseFloat(getComputedStyle(h).fontSize);
  while (span.scrollWidth > span.clientWidth && size > 30) {
    size -= 2;
    h.style.fontSize = `${size}px`;
  }
}
window.addEventListener('resize', fitTitle);
document.fonts.ready.then(fitTitle);      // 日本語の字が後から読み込まれると幅が変わるので、そろってから合わせ直す

const setStatus = (text) => { $('status').textContent = text ? `(${text})` : ''; };

function failed(error) {
  if (error instanceof AuthError) { location.hash = '#/setup'; return; }
  setStatus('offline');
}

// ---- 鍵 ----------------------------------------------------------------------
function showSetup() {
  showView('setup', 'lyric', !!config(), '(setting)');
  const c = config() || {};
  $('token').value = c.token || '';
  $('repo').value = c.repo || '';
  $('setupStatus').textContent = '';
}

$('setupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const old = config() || {};
  const next = { ...old, token: $('token').value.trim(), repo: $('repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '') };
  store.set('config', next);
  $('setupStatus').textContent = '(…)';
  try {
    const { status, json } = await gh('GET', `/repos/${next.repo}`);
    if (status !== 200) throw new Error(String(status));
    store.set('config', { ...next, branch: json.default_branch });
    store.del('list');
    location.hash = '#/';
  } catch (error) {
    store.set('config', old.token ? old : null);
    $('setupStatus').textContent = `(${error instanceof AuthError ? 'token' : error.message || 'error'})`;
  }
});

// ---- 一覧 --------------------------------------------------------------------
function paintList(songs) {
  const list = $('list');
  list.textContent = '';
  $('where').textContent = `(songs) ${songs.length}`;
  let group = null;
  for (const song of songs) {
    // 歌詞のある曲 / ない曲の見出し
    const kind = song.lyric ? '(written)' : '(no lyric)';
    if (kind !== group) {
      group = kind;
      const g = document.createElement('span');
      g.className = 'group label';
      g.textContent = kind;
      list.append(g);
    }
    const a = document.createElement('a');
    a.href = `#/s/${encodeURIComponent(song.dir)}`;
    if (!song.lyric) a.className = 'empty';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = song.dir.split('/').pop();
    const date = document.createElement('span');
    date.className = 'date';
    if (song.date) { const d = new Date(song.date); date.textContent = `${d.getMonth() + 1}.${d.getDate()}`; }
    a.append(name, date);
    list.append(a);
  }
}

async function showList() {
  showView('list', 'lyric', false, '(songs)');
  paintList(store.get('list', []));
  try {
    const songs = await fetchSongs();
    store.set('list', songs);
    if (current === 'list') paintList(songs);
  } catch (error) { failed(error); }
}

async function fetchSongs() {
  const { repo, branch } = config();
  const tree = await gh('GET', `/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  if (tree.status !== 200) throw new Error(String(tree.status));
  const songs = new Map();
  for (const entry of tree.json.tree) {
    const slash = entry.path.lastIndexOf('/');
    if (slash < 0 || entry.type !== 'blob') continue;
    const dir = entry.path.slice(0, slash), file = entry.path.slice(slash + 1);
    if (file !== 'project.tracktionedit' && file !== 'lyric.md') continue;
    const song = songs.get(dir) || { dir, lyric: false, date: null };
    if (file === 'lyric.md' && entry.size > 0) song.lyric = true;
    songs.set(dir, song);
  }
  const withLyric = [...songs.values()].filter((s) => s.lyric);
  // 歌詞を最後に直した日（GraphQL で、まとめて 1 回ずつ）
  const [owner, name] = repo.split('/');
  for (let i = 0; i < withLyric.length; i += 50) {
    const part = withLyric.slice(i, i + 50);
    const fields = part.map((s, k) => `f${k}: history(first: 1, path: ${JSON.stringify(`${s.dir}/lyric.md`)}) { nodes { committedDate } }`).join('\n');
    const query = `{ repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { object(expression: ${JSON.stringify(branch)}) { ... on Commit { ${fields} } } } }`;
    const { json } = await gh('POST', '/graphql', { query });
    const commit = json && json.data && json.data.repository && json.data.repository.object;
    part.forEach((s, k) => { s.date = commit && commit[`f${k}`] && commit[`f${k}`].nodes[0] ? commit[`f${k}`].nodes[0].committedDate : null; });
  }
  const byName = (a, b) => a.dir.localeCompare(b.dir, 'ja');
  withLyric.sort((a, b) => (b.date || '').localeCompare(a.date || '') || byName(a, b));
  return [...withLyric, ...[...songs.values()].filter((s) => !s.lyric).sort(byName)];
}

// ---- 歌詞 --------------------------------------------------------------------
// 曲ごとに手元に持つもの: song:<path> = { base, sha, stale }（最後にそろえた本文と版、前に正本だった版）、draft:<path> = 書きかけ
let song = null;      // { path, name, base, sha, stale, syncing, again, timer, poll }
const text = $('text');

function openSong(dir) {
  const path = `${dir}/lyric.md`;
  const kept = store.get(`song:${path}`, { base: '', sha: '', stale: [] });
  song = { path, name: dir.split('/').pop(), ...kept, syncing: false, again: false, timer: null, poll: null };
  showView('song', song.name, true, '(lyric)');
  text.value = store.get(`draft:${path}`, kept.base);
  song.poll = setInterval(() => { if (!document.hidden) sync(); }, POLL_MS);
  sync();
}

function leaveSong() {
  if (!song) return;
  clearInterval(song.poll);
  clearTimeout(song.timer);
  if (lyrics.canonical(text.value) !== song.base) sync();     // 書きかけがあれば送っておく（届かなくても下書きに残っている）
  song = null;
}

// 入力欄の中身を差し替える。打っている所より前が変わったら、増えた分だけずらす
function replace(value) {
  const old = text.value;
  if (old === value) return;
  const focused = document.activeElement === text;
  const start = text.selectionStart, end = text.selectionEnd;
  let same = 0;
  while (same < old.length && same < value.length && old[same] === value[same]) same++;
  const shift = (at) => (at <= same ? at : Math.max(same, at + value.length - old.length));
  text.value = value;
  if (focused) text.setSelectionRange(shift(start), shift(end));
}

function keepDraft(s) {
  if (lyrics.canonical(text.value) === s.base) store.del(`draft:${s.path}`);
  else store.set(`draft:${s.path}`, text.value);
}

// GitHub とそろえる（同時に 1 つだけ。走っている間に頼まれたら、終わってからもう 1 回）
async function sync() {
  const s = song;
  if (!s) return;
  if (s.syncing) { s.again = true; return; }
  s.syncing = true;
  clearTimeout(s.timer);
  s.timer = null;
  setStatus(lyrics.canonical(text.value) === s.base ? '' : 'saving');
  try {
    for (let attempt = 0; ; attempt++) {
      if (attempt === 4) throw new Error('busy');
      const local = lyrics.canonical(text.value);
      const got = await gh('GET', contentsUrl(s.path));
      let remoteSha = '', remoteText = '';
      if (got.status === 200) { remoteSha = got.json.sha; remoteText = lyrics.canonical(fromBase64(got.json.content)); }
      else if (got.status !== 404) throw new Error(String(got.status));
      // 書いた直後に前の版を読まされた。この回は何もしない
      if (remoteSha && remoteSha !== s.sha && s.stale.includes(remoteSha)) break;
      let content;
      if (!remoteSha) {
        // まだ無い（消されたものとは扱わない）
        if (!local) { settle(s, local, '', local); break; }
        content = local;
      } else if (remoteSha === s.sha) {
        if (local === s.base) { settle(s, local, remoteSha, local); break; }
        content = local;
      } else {
        content = lyrics.merge(s.base, local, remoteText);
        if (content === remoteText) { settle(s, remoteText, remoteSha, local); break; }
      }
      const put = await gh('PUT', contentsUrl(s.path), {
        message: `歌詞 ${s.name}（スマホ）`,
        content: toBase64(lyrics.toFile(content)),
        branch: config().branch,
        ...(remoteSha ? { sha: remoteSha } : {}),
      });
      if (put.status === 200 || put.status === 201) { settle(s, content, put.json.content.sha, local); break; }
      if (put.status !== 409 && put.status !== 422) throw new Error(String(put.status));
      // その間にほかで書かれた。取り直してマージし直す
    }
    if (song === s) setStatus(lyrics.canonical(text.value) === s.base ? '' : 'saving');
  } catch (error) {
    if (song === s) failed(error);
  }
  s.syncing = false;
  if (s.again && song === s) { s.again = false; sync(); }
}

// そろった。GitHub から来た分（text ≠ 送ったときの手元 local）は、その間に打った分とマージして入れる
function settle(s, value, sha, local) {
  if (song === s && value !== local) {
    const now = lyrics.canonical(text.value);
    const merged = now === local ? value : lyrics.merge(local, now, value);
    if (merged !== now) replace(merged + lyrics.tail(text.value));
  }
  if (s.sha && s.sha !== sha && !s.stale.includes(s.sha)) s.stale = [...s.stale, s.sha].slice(-20);
  s.base = value;
  s.sha = sha;
  store.set(`song:${s.path}`, { base: s.base, sha: s.sha, stale: s.stale });
  if (song === s) keepDraft(s);
}

text.addEventListener('input', () => {
  if (!song) return;
  keepDraft(song);
  setStatus('saving');
  clearTimeout(song.timer);
  song.timer = setTimeout(sync, SETTLE_MS);
});

// ---- 起動 --------------------------------------------------------------------
$('back').addEventListener('click', () => { location.hash = '#/'; });
$('settings').addEventListener('click', () => { location.hash = '#/setup'; });
window.addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (song) sync(); else if (current === 'list') showList(); } });
window.addEventListener('online', () => { if (song) sync(); });
window.addEventListener('pagehide', () => { if (song && lyrics.canonical(text.value) !== song.base) sync(); });

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
route();
