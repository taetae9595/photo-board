/* ==========================================================================
   우리 사진 보드 — app.js
   · 참여자: 링크로 들어와 보드를 고르고 이름(+한 줄 메모, 유튜브 링크)을 적어 사진을 올린다.
   · 본인 글: 올릴 때 만든 편집 열쇠(edit_token)를 이 기기에만 저장해, 이 기기에서 올린 글은
            이름·메모·유튜브 링크·사진을 고치거나 지울 수 있다.
   · 보드: 탭으로 여러 개의 사진 보드를 나눠 쓴다. 보드 만들기·이름 바꾸기·지우기는 관리자만.
   · 관리자: 비밀번호로 들어가 사진을 골라(모두 선택 포함) A4 1·2·4·6장 모아찍기로 인쇄/삭재한다.
   · 사진은 올릴 때 브라우저에서 줄여(최대 1400px, JPEG) Supabase 테이블에 담는다.
   · 유튜브 링크가 있으면 크게 보기에서 영상 화면은 숨기고 소리만 재생한다(YouTube IFrame API).
   · 관리자 비밀번호는 코드에 없다. 서버 RPC 가 기존 가족 비밀번호 해시와 비교한다.
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ 설정 */
  var CONFIG = {
    SUPABASE_URL: 'https://tuejokazctxejnpjmwwt.supabase.co',
    SUPABASE_ANON_KEY: 'sb_publishable_bjAGvM3zPJvP1xX1dU2QnA_k5HhXIVy',
    TABLE: 'photo_board_posts',
    BOARDS_TABLE: 'photo_board_boards',
    DEFAULT_BOARD: 'default',
    FAMILY_ID: 'family',          // private.family_secrets 의 family_id — 서버가 확인
    PAGE_SIZE: 12,
    MAX_SIDE: 1400,
    JPEG_QUALITY: 0.82,
    MAX_FILE_MB: 25,
    POLL_MS: 25000,
    AUTO_SLIDE_MS: 5000,          // 전체 재생: 음악이 없는 사진을 보여 주는 시간
    AUTO_ERROR_MS: 3000,          // 전체 재생: 유튜브 재생 오류 뒤 다음 사진으로 넘어가기까지
    MAX_TITLE: 30
  };

  var KEYS = {
    author: 'pb.v1.author',
    per: 'pb.v1.per',
    showName: 'pb.v1.showname',
    cover: 'pb.v1.cover',
    demoPosts: 'pb.v1.demo.posts',
    demoBoards: 'pb.v1.demo.boards',
    edits: 'pb.v1.edits',          // { postId: editToken } — 이 기기에서 올린 글
    pass: 'pb.v1.pass'             // 이 탭(sessionStorage)에서만 유지
  };

  var AVATAR_COLORS = [
    ['#3F6B5B', '#2F5347'], ['#8C5A3C', '#6E4229'], ['#4E668C', '#394C6B'],
    ['#8A5B77', '#6A425A'], ['#7B7A3F', '#5C5B2B'], ['#4F7C7A', '#386160'],
    ['#A0584A', '#7C3F34'], ['#6A5D8C', '#4E4469']
  ];

  var SELECT_FULL = 'id,board_id,author,memo,image_data,youtube_url,created_at';
  var SELECT_BASIC = 'id,author,memo,image_data,created_at';

  /* ------------------------------------------------------------- 작은 도구들 */
  function $(id) { return document.getElementById(id); }
  function el(tag, cls) { var e = document.createElement(tag); if (cls) e.className = cls; return e; }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function ymdToday() {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(new Date());
    } catch (e) {
      var d = new Date();
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }
  }

  function hashOf(text) {
    var h = 0, s = String(text || '');
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 100003;
    return h;
  }

  function avatarFor(name) {
    var p = AVATAR_COLORS[hashOf(name) % AVATAR_COLORS.length];
    return { bg: p[0], initial: String(name || '?').trim().charAt(0) || '?' };
  }

  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    var b = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(b);
    else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = [];
    for (var j = 0; j < 16; j++) h.push((b[j] + 0x100).toString(16).slice(1));
    return h.slice(0, 4).join('') + '-' + h.slice(4, 6).join('') + '-' + h.slice(6, 8).join('') +
      '-' + h.slice(8, 10).join('') + '-' + h.slice(10, 16).join('');
  }

  function readJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }

  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }

  function lsGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function lsSet(key, value) { try { localStorage.setItem(key, value); return true; } catch (e) { return false; } }
  function ssGet(key) { try { return sessionStorage.getItem(key); } catch (e) { return null; } }
  function ssSet(key, value) { try { sessionStorage.setItem(key, value); return true; } catch (e) { return false; } }
  function ssDel(key) { try { sessionStorage.removeItem(key); } catch (e) {} }

  function fmtDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var now = new Date();
    var diff = (now - d) / 1000;
    if (diff < 60) return '방금 전';
    if (diff < 3600) return Math.floor(diff / 60) + '분 전';
    if (diff < 86400 && d.getDate() === now.getDate()) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    var opts = { month: 'numeric', day: 'numeric' };
    if (d.getFullYear() !== now.getFullYear()) opts.year = '2-digit';
    try {
      return new Intl.DateTimeFormat('ko-KR', opts).format(d);
    } catch (e) {
      return (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
    }
  }

  function fmtFull(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('ko-KR', {
        year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit'
      }).format(d);
    } catch (e) { return iso; }
  }

  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2800);
  }

  /* ------------------------------------------------- 유튜브 링크 읽기 */
  /* youtube.com/watch?v=ID, youtu.be/ID, shorts/ID, live/ID, embed/ID,
     music.youtube.com/watch?v=ID, m.youtube.com/... , ID 11자리까지 모두 받는다. */
  function parseYouTube(input) {
    var raw = String(input == null ? '' : input).trim();
    if (!raw) return null;
    var id = '';
    if (/^[A-Za-z0-9_-]{11}$/.test(raw)) {
      id = raw;
    } else {
      var m = raw.match(/(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i);
      if (m) id = m[1];
    }
    if (!id) return null;
    return { id: id, url: 'https://www.youtube.com/watch?v=' + id };
  }

  function updateVideoHint(inputId, hintId, emptyText) {
    var input = $(inputId), hint = $(hintId);
    if (!input || !hint) return;
    var raw = (input.value || '').trim();
    hint.classList.remove('ok', 'bad');
    if (!raw) { hint.textContent = emptyText; return; }
    var v = parseYouTube(raw);
    if (v) {
      hint.textContent = '🎵 이 링크로 재생합니다 · ' + v.id;
      hint.classList.add('ok');
    } else {
      hint.textContent = '유튜브 주소를 확인해 주세요. (youtu.be/… , youtube.com/watch?v=… , shorts/… , music.youtube.com/…)';
      hint.classList.add('bad');
    }
  }

  /* ------------------------------------------------------------------ 상태 */
  var state = {
    posts: [],
    boards: [],
    boardId: CONFIG.DEFAULT_BOARD,
    features: { boards: false, youtube: false, edit: false },
    schemaFull: null,        // null = 아직 모름, true/false = 새 컬럼 사용 가능 여부
    mode: 'server',          // 'server' | 'demo'
    loaded: false,
    admin: false,
    pass: '',
    selected: new Set(),
    per: parseInt(lsGet(KEYS.per) || '4', 10) || 4,
    showName: lsGet(KEYS.showName) !== '0',
    cover: lsGet(KEYS.cover) === '1',
    picked: [],             // 올릴 사진들
    lightboxIndex: -1,
    uploading: false,
    downloading: false,
    autoPlay: false,        // 전체 재생 모드 켜짐 여부 (auto.active 와 같은 값)
    polling: null,
    serverCount: null,      // 마지막으로 화면에 반영한 서버 전체 글 수 (모르면 null)
    serverTopId: null,      // 마지막으로 화면에 반영한 최상단 글 id
    pollBusy: false
  };

  /* ------------------------------------------------- 내 글 열쇠(edit_token) */
  function editTokens() { return readJSON(KEYS.edits, {}) || {}; }

  function saveEditToken(postId, token) {
    if (!postId || !token) return;
    var map = editTokens();
    map[postId] = token;
    var keys = Object.keys(map);
    if (keys.length > 300) {           // 오래된 것부터 정리
      keys.slice(0, keys.length - 300).forEach(function (k) { delete map[k]; });
    }
    writeJSON(KEYS.edits, map);
  }

  function dropEditToken(postId) {
    var map = editTokens();
    if (!map[postId]) return;
    delete map[postId];
    writeJSON(KEYS.edits, map);
  }

  function ownToken(postOrId) {
    var id = typeof postOrId === 'string' ? postOrId : (postOrId && postOrId.id);
    if (!id) return '';
    return editTokens()[id] || '';
  }

  function isMine(post) { return !!ownToken(post); }
  function canEdit() { return state.mode === 'demo' || state.features.edit; }
  function canUseYouTube() { return state.mode === 'demo' || state.features.youtube; }

  /* --------------------------------------------------------------- Supabase */
  function apiHeaders(extra) {
    var h = {
      'apikey': CONFIG.SUPABASE_ANON_KEY,
      'Authorization': 'Bearer ' + CONFIG.SUPABASE_ANON_KEY,
      'Content-Type': 'application/json'
    };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) h[k] = extra[k];
    return h;
  }

  function rest(path) { return CONFIG.SUPABASE_URL + '/rest/v1/' + path; }

  function PostError(message, kind) {
    var e = new Error(message);
    e.kind = kind || 'unknown';
    return e;
  }

  function looksLikeMissingColumn(text) {
    return /42703|column .{0,80}does not exist/i.test(String(text || ''));
  }

  function markLegacySchema() {
    if (state.mode === 'demo') return;
    state.schemaFull = false;
    state.features = { boards: false, youtube: false, edit: false };
  }

  function fetchPostList(cols, withBoard, limit, offset, withCount) {
    var q = CONFIG.TABLE + '?select=' + cols;
    if (withBoard) q += '&board_id=eq.' + encodeURIComponent(state.boardId);
    q += '&order=created_at.desc&limit=' + limit + '&offset=' + (offset || 0);
    return fetch(rest(q), { headers: apiHeaders(withCount ? { 'Prefer': 'count=exact' } : null) });
  }

  // content-range: '0-11/15' 또는 '*/15' → 15. 개수를 못 받으면 null.
  function countFromRange(res) {
    if (!res || !res.headers) return null;
    var cr = res.headers.get('content-range') || '';
    var m = cr.match(/\/(\d+)/);
    return m ? parseInt(m[1], 10) : null;
  }

  // 화면에 반영한 시점의 서버 상태를 기억한다. 새 글 확인은 이 값과 비교한다.
  function rememberServerState(count) {
    state.serverCount = (count == null ? null : count);
    state.serverTopId = state.posts.length ? state.posts[0].id : null;
  }

  // 이 기기에서 지운 만큼 기준값을 낮춰 둔다(곧바로 다시 불러오지 않도록).
  function noteRemoved(removed) {
    if (state.mode === 'demo') return;
    if (state.serverCount == null || !removed) return;
    rememberServerState(Math.max(0, state.serverCount - removed));
  }

  // 돌려주는 값: { rows: 글 배열, count: 서버 전체 글 수(요청했을 때만, 모르면 null) }
  function listPosts(limit, offset, withCount) {
    function attempt(full) {
      return fetchPostList(full ? SELECT_FULL : SELECT_BASIC, full, limit, offset, withCount).then(function (res) {
        if (res.ok) {
          var total = withCount ? countFromRange(res) : null;
          return res.json().then(function (rows) {
            if (!full) markLegacySchema();
            return { rows: (rows || []), count: total };
          });
        }
        return res.text().then(function (t) {
          if (full && looksLikeMissingColumn(t)) {
            state.schemaFull = false;
            markLegacySchema();
            return attempt(false);
          }
          throw PostError('목록을 불러오지 못했습니다. (' + res.status + ') ' + t.slice(0, 160),
            (res.status === 404 || res.status === 400 || res.status === 401 || res.status === 403) ? 'setup' : 'network');
        });
      }, function () {
        throw PostError('서버에 연결하지 못했습니다.', 'offline');
      });
    }
    return attempt(state.schemaFull !== false);
  }

  function insertPost(row) {
    function attempt(full) {
      var body = full ? row : { author: row.author, memo: row.memo, image_data: row.image_data };
      return fetch(rest(CONFIG.TABLE + '?select=id'), {
        method: 'POST',
        headers: apiHeaders({ 'Prefer': 'return=representation' }),
        body: JSON.stringify(body)
      }).then(function (res) {
        if (res.ok) {
          return res.text().then(function (t) {
            var rows = null;
            try { rows = t ? JSON.parse(t) : null; } catch (e) { rows = null; }
            var r = Array.isArray(rows) ? rows[0] : rows;
            return { id: (r && r.id) || '', pruned: !full };
          });
        }
        return res.text().then(function (t) {
          if (full && looksLikeMissingColumn(t)) {
            state.schemaFull = false;
            markLegacySchema();
            return attempt(false);
          }
          throw PostError('사진을 올리지 못했습니다. (' + res.status + ') ' + t.slice(0, 160), 'insert');
        });
      }, function () { throw PostError('서버에 연결하지 못했습니다.', 'offline'); });
    }
    return attempt(state.schemaFull !== false);
  }

  function rpc(name, body) {
    return fetch(rest('rpc/' + name), {
      method: 'POST',
      headers: apiHeaders({ 'Prefer': 'return=representation' }),
      body: JSON.stringify(body || {})
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (t) {
          var e = PostError('요청을 처리하지 못했습니다. (' + res.status + ')', 'rpc');
          e.status = res.status;
          e.detail = t.slice(0, 300);
          throw e;
        });
      }
      return res.text().then(function (t) {
        if (!t) return null;
        try { return JSON.parse(t); } catch (e) { return t; }
      });
    }, function () { throw PostError('서버에 연결하지 못했습니다.', 'offline'); });
  }

  function countPosts() {
    var q = CONFIG.TABLE + '?select=id' +
      (state.schemaFull ? '&board_id=eq.' + encodeURIComponent(state.boardId) : '') + '&limit=1';
    return fetch(rest(q), {
      method: 'HEAD',
      headers: apiHeaders({ 'Prefer': 'count=exact' })
    }).then(function (res) {
      var cr = res.headers.get('content-range') || '';
      var m = cr.match(/\/(\d+)/);
      return m ? parseInt(m[1], 10) : null;
    }).catch(function () { return null; });
  }

  /* ------------------------------------------------------------- 보드(탭) */
  function boardById(id) {
    for (var i = 0; i < state.boards.length; i++) if (state.boards[i].id === id) return state.boards[i];
    return null;
  }

  function boardTitle(id) {
    var b = boardById(id);
    return b ? b.title : '우리 사진 보드';
  }

  function isDefaultBoard(id) { return (id || state.boardId) === CONFIG.DEFAULT_BOARD; }

  function demoBoards() {
    var list = readJSON(KEYS.demoBoards, null);
    if (!Array.isArray(list)) list = [];
    list = list.filter(function (b) { return b && b.id && b.title; });
    if (!list.some(function (b) { return b.id === CONFIG.DEFAULT_BOARD; })) {
      list.unshift({ id: CONFIG.DEFAULT_BOARD, title: '우리 사진 보드', sort_order: 0 });
    }
    writeJSON(KEYS.demoBoards, list);
    return list.slice().sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });
  }

  function loadBoards() {
    if (state.mode === 'demo' || !state.features.boards) {
      state.boards = state.mode === 'demo'
        ? demoBoards()
        : [{ id: CONFIG.DEFAULT_BOARD, title: '우리 사진 보드', sort_order: 0 }];
      return Promise.resolve(state.boards);
    }
    var q = CONFIG.BOARDS_TABLE + '?select=id,title,sort_order&order=sort_order.asc,created_at.asc';
    return fetch(rest(q), { headers: apiHeaders() }).then(function (res) {
      if (!res.ok) throw PostError('보드 목록을 불러오지 못했습니다. (' + res.status + ')', 'boards');
      return res.json();
    }).then(function (rows) {
      var list = Array.isArray(rows) ? rows : [];
      if (!list.some(function (b) { return b.id === CONFIG.DEFAULT_BOARD; })) {
        list.unshift({ id: CONFIG.DEFAULT_BOARD, title: '우리 사진 보드', sort_order: -1 });
      }
      state.boards = list;
      return list;
    }).catch(function (err) {
      state.boards = [{ id: CONFIG.DEFAULT_BOARD, title: '우리 사진 보드', sort_order: 0 }];
      if (err.kind === 'offline') enterDemo();
      return state.boards;
    });
  }

  /* 상단 큰 제목·브라우저 탭 제목을 지금 보고 있는 보드 이름으로 바꾼다. */
  function applyBoardChrome() {
    var title = boardTitle(state.boardId);
    var isDefault = state.boardId === CONFIG.DEFAULT_BOARD;
    var h1 = $('pageTitle');
    if (h1) h1.textContent = title;
    document.title = isDefault ? '우리 사진 보드' : title + ' · 우리 사진 보드';
    var sub = $('subtitle');
    if (sub) {
      sub.textContent = isDefault
        ? '링크만 있으면 누구나 사진을 올릴 수 있어요'
        : '‘' + title + '’ 보드에 사진을 모음니다';
    }
  }

  function renderBoards() {
    var bar = $('boardBar');
    var tabs = $('boardTabs');
    if (!bar || !tabs) return;

    var show = (state.mode === 'demo' || state.features.boards) && (state.boards.length > 1 || state.admin);
    bar.hidden = !show;
    var tools = $('boardTools');
    if (tools) tools.hidden = !(state.admin && (state.mode === 'demo' || state.features.boards));

    var delBtn = $('btnDeleteBoard');
    if (delBtn) {
      var def = isDefaultBoard();
      delBtn.disabled = def;
      delBtn.title = def ? '기본 보드는 지울 수 없어요' : '이 보드 지우기';
    }

    tabs.innerHTML = state.boards.map(function (b) {
      var active = b.id === state.boardId;
      return '<button class="board-tab' + (active ? ' active' : '') + '" type="button" role="tab"' +
        ' aria-selected="' + (active ? 'true' : 'false') + '" data-board="' + esc(b.id) + '">' +
        '<span>' + esc(b.title) + '</span></button>';
    }).join('');

    var activeTab = tabs.querySelector('.board-tab.active');
    if (activeTab && show && activeTab.scrollIntoView) {
      try { activeTab.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) {}
    }
    applyBoardChrome();
  }

  function boardFromUrl() {
    try { return new URL(location.href).searchParams.get('board') || ''; } catch (e) { return ''; }
  }

  function syncUrl() {
    try {
      var url = new URL(location.href);
      if (state.boardId === CONFIG.DEFAULT_BOARD) url.searchParams.delete('board');
      else url.searchParams.set('board', state.boardId);
      history.replaceState(null, '', url.pathname + (url.search || '') + (url.hash || ''));
    } catch (e) {}
  }

  function switchBoard(id) {
    if (!id || id === state.boardId) return Promise.resolve();
    if (!boardById(id)) return Promise.resolve();
    stopAutoPlay(false);
    clearSelection();
    state.boardId = id;
    state.posts = [];
    state.loaded = false;
    state.lightboxIndex = -1;
    renderBoards();
    render();
    syncUrl();
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    return loadFirst();
  }

  /* ------------------------------------------------------------- 데모 모드 */
  function demoLoad() {
    var list = readJSON(KEYS.demoPosts, []);
    if (!Array.isArray(list)) list = [];
    list.forEach(function (p) { if (!p.board_id) p.board_id = CONFIG.DEFAULT_BOARD; });
    return list;
  }
  function demoSave(list) { writeJSON(KEYS.demoPosts, list); }

  function enterDemo(reason) {
    state.mode = 'demo';
    state.schemaFull = false;
    state.features = { boards: true, youtube: true, edit: true };
    var banner = $('serverBanner');
    banner.hidden = false;
    $('bannerTitle').textContent = '체험 모드로 보는 중';
    $('bannerText').textContent =
      '사진 저장 서버에 연결하지 못해 이 브라우저에만 사진이 남습니다. 서버(Supabase)에 사진 표를 만들면 실제 공유됩니다.' +
      (reason ? ' — ' + reason : '');
    $('btnSeed').hidden = false;
    state.boards = demoBoards();
    if (!boardById(state.boardId)) state.boardId = CONFIG.DEFAULT_BOARD;
    renderBoards();
  }

  function exitDemo() {
    state.mode = 'server';
    $('serverBanner').hidden = true;
    $('btnSeed').hidden = true;
  }

  /* ------------------------------------------------------------ 사진 줄이기 */
  function loadBitmap(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' })
        .catch(function () { return createImageBitmap(file).catch(function () { return null; }); })
        .then(function (bmp) { return bmp; });
    }
    return Promise.resolve(null);
  }

  function loadViaImg(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { resolve({ img: img, url: url }); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('이미지를 읽을 수 없습니다.')); };
      img.src = url;
    });
  }

  function compressImage(file) {
    return loadBitmap(file).then(function (bmp) {
      if (bmp) return { source: bmp, w: bmp.width, h: bmp.height, release: function () { try { bmp.close(); } catch (e) {} } };
      return loadViaImg(file).then(function (r) {
        return { source: r.img, w: r.img.naturalWidth, h: r.img.naturalHeight, release: function () { URL.revokeObjectURL(r.url); } };
      });
    }).then(function (src) {
      if (!src.w || !src.h) throw new Error('이미지 크기를 알 수 없습니다.');
      var scale = Math.min(1, CONFIG.MAX_SIDE / Math.max(src.w, src.h));
      var w = Math.max(1, Math.round(src.w * scale));
      var h = Math.max(1, Math.round(src.h * scale));

      var canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src.source, 0, 0, w, h);
      src.release();

      var q = CONFIG.JPEG_QUALITY;
      var data = canvas.toDataURL('image/jpeg', q);
      // 너무 크면 화질을 조금씩 낮춰 700KB(base64) 아래로 맞춘다.
      while (data.length > 700 * 1024 && q > 0.5) {
        q -= 0.08;
        data = canvas.toDataURL('image/jpeg', q);
      }
      return { dataUrl: data, w: w, h: h };
    });
  }

  /* ------------------------------------------------------------------ 렌더 */
  function postById(id) {
    for (var i = 0; i < state.posts.length; i++) if (state.posts[i].id === id) return state.posts[i];
    return null;
  }

  function cardHTML(post, index) {
    var name = (post.author || '').trim() || '익명';
    var av = avatarFor(name);
    var memo = (post.memo || '').trim();
    var mine = isMine(post);
    var video = parseYouTube(post.youtube_url);
    var showTools = state.admin || mine;

    return '' +
      '<article class="card' + (state.selected.has(post.id) ? ' selected' : '') + (mine ? ' mine' : '') +
        '" data-id="' + esc(post.id) + '" data-index="' + index + '">' +
        '<div class="photo">' +
          '<img src="' + esc(post.image_data) + '" alt="' + esc(name) + ' 님이 올린 사진" loading="lazy" data-loading="1" />' +
          (video ? '<span class="music-badge" title="배경 음악이 있는 사진" aria-label="배경 음악이 있는 사진">🎵</span>' : '') +
        '</div>' +
        '<div class="check" aria-hidden="true">' +
          '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>' +
        '</div>' +
        (showTools ?
        '<div class="card-tools">' +
          '<button class="tool-btn view" type="button" data-act="view" title="크게 보기" aria-label="크게 보기">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/></svg>' +
          '</button>' +
          (mine && canEdit() ?
          '<button class="tool-btn edit" type="button" data-act="edit" title="내 글 수정" aria-label="내 글 수정">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L20 8l-4-4L4 16z"/></svg>' +
          '</button>' : '') +
          (mine || state.admin ?
          '<button class="tool-btn del" type="button" data-act="delete" title="이 사진 삭제" aria-label="이 사진 삭제">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg>' +
          '</button>' : '') +
        '</div>' : '') +
        '<div class="body">' +
          '<div class="author-row">' +
            '<span class="avatar" style="background:' + av.bg + '">' + esc(av.initial) + '</span>' +
            '<span class="author">' + esc(name) + '</span>' +
            (mine ? '<span class="mine-chip">내 글</span>' : '') +
            '<span class="date">' + esc(fmtDate(post.created_at)) + '</span>' +
          '</div>' +
          (memo ? '<p class="memo">' + esc(memo) + '</p>' : '') +
        '</div>' +
      '</article>';
  }

  function render() {
    var grid = $('grid');
    grid.innerHTML = state.posts.map(cardHTML).join('');
    applyColumns();
    $('emptyState').hidden = state.posts.length > 0 || !state.loaded;
    var playBar = $('playBar');
    if (playBar) playBar.hidden = !(state.loaded && state.posts.length > 0);
    $('btnMore').hidden = state.mode === 'demo' ? true : state.posts.length < CONFIG.PAGE_SIZE || state.posts.length % CONFIG.PAGE_SIZE !== 0;
    grid.querySelectorAll('img[data-loading="1"]').forEach(function (img) {
      function done() { img.removeAttribute('data-loading'); scheduleMasonry(); }
      if (img.complete) done(); else { img.addEventListener('load', done); img.addEventListener('error', done); }
    });
    updateAdminBar();
    renderSelBar();
  }

  /* 카드 높이를 실제로 재서 행 스팬을 정한다(메이슨리).
     브라우저의 열 높이 균형 계산에 맡기면 사진이 적을 때 빈 열이 크게 남는다. */
  function applyColumns() {
    var grid = $('grid');
    var board = document.querySelector('.board');
    var w = (board ? board.clientWidth : window.innerWidth - 28);
    var maxCols = w > 1120 ? 4 : (w > 780 ? 3 : 2);
    var n = Math.max(1, state.posts.length);
    var cols = Math.min(maxCols, n);
    var gap = w <= 780 ? 11 : 16;
    state.gap = gap;
    grid.style.gridTemplateColumns = 'repeat(' + cols + ', minmax(0, 1fr))';
    grid.style.columnGap = gap + 'px';
    grid.style.maxWidth = Math.min(w, cols * 340 + (cols - 1) * gap) + 'px';
    grid.style.margin = '0 auto';
    layoutMasonry();
  }

  var masonryTimer = null;
  function scheduleMasonry() {
    if (masonryTimer) clearTimeout(masonryTimer);
    masonryTimer = setTimeout(layoutMasonry, 90);
  }

  function layoutMasonry() {
    var grid = $('grid');
    var row = 4;
    var gap = state.gap || 16;
    Array.prototype.forEach.call(grid.children, function (card) {
      if (!card.classList || !card.classList.contains('card')) return;
      var h = card.offsetHeight;
      if (!h) return;
      card.style.gridRowEnd = 'span ' + Math.ceil((h + gap) / row);
    });
  }

  function renderSelBar() {
    var bar = $('selBar');
    var n = state.selected.size;
    if (!state.admin || n === 0) {
      bar.hidden = true;
      document.body.classList.remove('has-selbar');
      return;
    }
    bar.hidden = false;
    document.body.classList.add('has-selbar');
    $('selCount').textContent = n;
  }

  /* 관리자용 줄: ‘모두 선택 / 모두 해제’ */
  function updateAdminBar() {
    var bar = $('adminBar');
    if (!bar) return;
    bar.hidden = !state.admin;
    if (!state.admin) return;
    var total = state.posts.length;
    var sel = state.selected.size;
    var all = total > 0 && sel >= total;
    var btn = $('btnSelectAll');
    if (btn) {
      btn.textContent = all ? '모두 해제' : '모두 선택' + (total ? ' (' + total + '장)' : '');
      btn.disabled = total === 0;
      btn.setAttribute('aria-pressed', all ? 'true' : 'false');
    }
    var text = $('adminBarText');
    if (text) {
      text.textContent = sel > 0
        ? sel + '장 선택됨'
        : (total ? '사진을 눌러 고르거나 모두 선택하세요' : '올라온 사진이 없습니다');
    }
  }

  function setAdmin(on) {
    state.admin = on;
    document.body.classList.toggle('admin', on);
    $('adminBadge').hidden = !on;
    $('btnAdminLabel').textContent = on ? '나가기' : '관리자';
    if (!on) { state.selected.clear(); state.pass = ''; ssDel(KEYS.pass); }
    renderBoards();
    render();
  }

  /* ------------------------------------------------------------------ 불러오기 */
  function loadFirst() {
    var limit = Math.max(CONFIG.PAGE_SIZE, Math.min(state.posts.length, 60));
    if (state.mode === 'demo') {
      var all = demoLoad();
      state.posts = all.filter(function (p) { return (p.board_id || CONFIG.DEFAULT_BOARD) === state.boardId; });
      state.loaded = true;
      pruneSelection();
      render();
      return Promise.resolve();
    }
    return listPosts(limit, 0, true).then(function (res) {
      exitDemo();
      state.posts = (res.rows || []).map(normalizePost);
      state.loaded = true;
      rememberServerState(res.count);
      pruneSelection();
      render();
    }).catch(function (err) {
      if (err.kind === 'offline' || err.kind === 'setup' || err.kind === 'network') {
        enterDemo(err.kind === 'setup' ? '사진 표가 아직 없습니다' : null);
        var demoAll = demoLoad();
        state.posts = demoAll.filter(function (p) { return (p.board_id || CONFIG.DEFAULT_BOARD) === state.boardId; });
        state.loaded = true;
        rememberServerState(null);
        render();
      } else {
        toast(err.message);
      }
    });
  }

  function pruneSelection() {
    if (!state.selected.size) return;
    var alive = {};
    state.posts.forEach(function (p) { alive[p.id] = true; });
    Array.from(state.selected).forEach(function (id) { if (!alive[id]) state.selected.delete(id); });
  }

  function normalizePost(r) {
    return {
      id: r.id,
      board_id: r.board_id || CONFIG.DEFAULT_BOARD,
      author: r.author || '',
      memo: r.memo || '',
      youtube_url: r.youtube_url || '',
      image_data: r.image_data || '',
      created_at: r.created_at || new Date().toISOString()
    };
  }

  function loadMore() {
    if (state.mode === 'demo') return;
    var btn = $('btnMore');
    btn.disabled = true;
    btn.textContent = '불러오는 중…';
    listPosts(CONFIG.PAGE_SIZE, state.posts.length).then(function (res) {
      var seen = {};
      state.posts.forEach(function (p) { seen[p.id] = true; });
      (res.rows || []).forEach(function (r) {
        if (!seen[r.id]) { state.posts.push(normalizePost(r)); seen[r.id] = true; }
      });
      render();
    }).catch(function (err) {
      toast(err.message);
    }).then(function () {
      btn.disabled = false;
      btn.textContent = '더 보기';
      render();
    });
  }

  /* -------------------------------------------------------------------- 선택 */
  function toggleSelect(id) {
    if (!state.admin) return;
    if (state.selected.has(id)) state.selected.delete(id);
    else state.selected.add(id);
    var card = document.querySelector('.card[data-id="' + id + '"]');
    if (card) card.classList.toggle('selected', state.selected.has(id));
    updateAdminBar();
    renderSelBar();
  }

  function toggleSelectAll() {
    if (!state.admin) return;
    var total = state.posts.length;
    if (!total) { toast('선택할 사진이 없습니다.'); return; }
    var all = state.selected.size >= total;
    if (all) state.selected.clear();
    else state.posts.forEach(function (p) { state.selected.add(p.id); });
    document.querySelectorAll('.card').forEach(function (c) {
      c.classList.toggle('selected', state.selected.has(c.dataset.id));
    });
    updateAdminBar();
    renderSelBar();
    if (!all) toast(total + '장을 모두 골랐습니다.');
  }

  function clearSelection() {
    state.selected.clear();
    document.querySelectorAll('.card.selected').forEach(function (c) { c.classList.remove('selected'); });
    updateAdminBar();
    renderSelBar();
  }

  function selectedPosts() {
    return state.posts.filter(function (p) { return state.selected.has(p.id); });
  }

  /* ---------------------------------------------------------------- 다운로드 */
  /* 관리자가 고른 사진을 파일로 내려받는다.
     · 1장: 그 사진을 ‘작성자_날짜.확장자’ 로 바로 저장
     · 2장 이상: 브라우저 안에서 무압축(ZIP) 묶음을 직접 만들어 ‘보드이름_날짜.zip’ 하나로 저장
       (여러 파일을 한 번에 내려받으면 브라우저가 ‘여러 파일 다운로드’ 를 막는 경우가 있어
        한 파일로 묶는다. 외부 라이브러리는 쓰지 않는다.) */
  var MIME_EXT = {
    'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/pjpeg': 'jpg', 'image/png': 'png',
    'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp',
    'image/heic': 'heic', 'image/heif': 'heif', 'image/avif': 'avif', 'image/tiff': 'tiff'
  };

  /* 파일 이름에 쓸 수 없는 글자(/ \ : * ? " < > | 와 제어문자)를 지우고, 앞뒤 점·공백을 턴다. */
  function safeName(text, max) {
    var s = String(text == null ? '' : text)
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+/, '')
      .replace(/[. ]+$/, '');
    if (max && s.length > max) s = s.slice(0, max).replace(/[. ]+$/, '').trim();
    return s;
  }

  function padNum(n, width) {
    var s = String(n);
    while (s.length < width) s = '0' + s;
    return s;
  }

  /* 사진 날짜(없으면 오늘)를 YYYYMMDD 로. */
  function stampCompact(iso) {
    if (iso) {
      var d = new Date(iso);
      if (!isNaN(d.getTime())) return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
    }
    return ymdToday().replace(/-/g, '');
  }

  function dataUrlParts(dataUrl) {
    var m = /^data:([^;,]*)((?:;[^,]*)*),([\s\S]*)$/.exec(String(dataUrl == null ? '' : dataUrl));
    if (!m) return null;
    return { mime: (m[1] || '').toLowerCase(), params: m[2] || '', data: m[3] };
  }

  function mimeOf(dataUrl) {
    var p = dataUrlParts(dataUrl);
    return (p && p.mime) || 'image/jpeg';
  }

  function extOf(dataUrl) {
    var mime = mimeOf(dataUrl);
    if (MIME_EXT[mime]) return MIME_EXT[mime];
    if (/^image\//.test(mime)) {
      var guess = mime.slice(6).replace(/[^a-z0-9]/g, '');
      if (guess) return guess === 'jpeg' ? 'jpg' : guess;
    }
    return 'jpg';
  }

  /* data:image/... → 실제 파일 바이트 */
  function bytesOf(dataUrl) {
    var p = dataUrlParts(dataUrl);
    if (!p) return null;
    if (/;base64/i.test(p.params)) {
      var bin;
      try { bin = atob(p.data.replace(/\s+/g, '')); } catch (e) { return null; }
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    try { return new TextEncoder().encode(decodeURIComponent(p.data)); } catch (e2) { return null; }
  }

  var CRC_TABLE = null;
  function crc32(buf) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_TABLE[n] = c >>> 0;
      }
    }
    var crc = 0xFFFFFFFF;
    for (var j = 0; j < buf.length; j++) crc = CRC_TABLE[(crc ^ buf[j]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function dosStamp(date) {
    var d = (date instanceof Date && !isNaN(date.getTime())) ? date : new Date();
    var year = Math.max(1980, d.getFullYear());
    return {
      time: ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() >> 1) & 31),
      date: (((year - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31)
    };
  }

  /* 무압축(STORE) ZIP 만들기. 파일 이름은 UTF-8 이라고 표시(일반 비트 11 = 0x0800)한다. */
  function makeZip(files) {
    var enc = new TextEncoder();
    var chunks = [];
    var central = [];
    var offset = 0;

    files.forEach(function (f) {
      var name = enc.encode(f.name);
      var data = f.bytes;
      var crc = crc32(data);
      var t = dosStamp(f.date);

      var local = new Uint8Array(30 + name.length);
      var lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);   // local file header
      lv.setUint16(4, 20, true);           // version needed
      lv.setUint16(6, 0x0800, true);       // UTF-8 파일 이름
      lv.setUint16(8, 0, true);            // 0 = STORE(무압축)
      lv.setUint16(10, t.time, true);
      lv.setUint16(12, t.date, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true); // 압축 크기
      lv.setUint32(22, data.length, true); // 원래 크기
      lv.setUint16(26, name.length, true);
      lv.setUint16(28, 0, true);           // extra 없음
      local.set(name, 30);

      var cdh = new Uint8Array(46 + name.length);
      var cv = new DataView(cdh.buffer);
      cv.setUint32(0, 0x02014b50, true);   // central directory header
      cv.setUint16(4, 20, true);           // version made by
      cv.setUint16(6, 20, true);           // version needed
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, t.time, true);
      cv.setUint16(14, t.date, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint16(30, 0, true);           // extra
      cv.setUint16(32, 0, true);           // comment
      cv.setUint16(34, 0, true);           // disk 번호
      cv.setUint16(36, 0, true);           // 내부 속성
      cv.setUint32(38, 0, true);           // 외부 속성
      cv.setUint32(42, offset, true);      // 이 파일의 local header 위치
      cdh.set(name, 46);

      chunks.push(local, data);
      central.push(cdh);
      offset += local.length + data.length;
    });

    var centralSize = central.reduce(function (n, c) { return n + c.length; }, 0);
    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);     // end of central directory
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);

    return new Blob(chunks.concat(central, [eocd]), { type: 'application/zip' });
  }

  function saveBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      try { URL.revokeObjectURL(url); } catch (e) {}
    }, 4000);
  }

  function downloadSelected() {
    var posts = selectedPosts();
    if (!posts.length) { toast('내려받을 사진을 먼저 골라 주세요.'); return; }
    if (state.downloading) return;

    var btn = $('btnSelDownload');
    state.downloading = true;
    if (btn) { btn.disabled = true; btn.textContent = '준비 중…'; }

    function finish(msg) {
      state.downloading = false;
      if (btn) { btn.disabled = false; btn.textContent = '다운로드'; }
      if (msg) toast(msg);
    }
    function fail() { finish('사진 파일을 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요.'); }

    /* ‘준비 중…’ 이 먼저 화면에 보이도록 한 박자 쉰 뒤에 만든다. */
    setTimeout(function () {
      try {
        if (posts.length === 1) {
          var one = posts[0];
          var bytes = bytesOf(one.image_data);
          if (!bytes || !bytes.length) { fail(); return; }
          var who = safeName(one.author, 24) || '익명';
          var fname = who + '_' + stampCompact(one.created_at) + '.' + extOf(one.image_data);
          saveBlob(new Blob([bytes], { type: mimeOf(one.image_data) }), fname);
          finish('1장을 내려받았습니다.');
          return;
        }

        var width = Math.max(2, String(posts.length).length);
        var used = {};
        var files = [];
        var skipped = 0;
        posts.forEach(function (p, i) {
          var bytes = bytesOf(p.image_data);
          if (!bytes || !bytes.length) { skipped++; return; }
          var ext = extOf(p.image_data);
          var base = padNum(i + 1, width) + '_' + (safeName(p.author, 24) || '익명');
          var memo = safeName(p.memo, 24);
          if (memo) base += '_' + memo;
          var entry = base + '.' + ext;
          var n = 2;
          while (used[entry.toLowerCase()]) { entry = base + '_' + n + '.' + ext; n++; }
          used[entry.toLowerCase()] = true;
          files.push({ name: entry, bytes: bytes, date: new Date(p.created_at) });
        });
        if (!files.length) { fail(); return; }

        var zipName = (safeName(boardTitle(state.boardId), 40) || '사진 보드') + '_' + stampCompact() + '.zip';
        saveBlob(makeZip(files), zipName);
        finish(files.length + '장을 내려받았습니다.' +
          (skipped ? ' ' + skipped + '장은 사진을 읽지 못해 빠졌습니다.' : ''));
      } catch (err) {
        logWarn(err);
        fail();
      }
    }, 30);
  }

  /* -------------------------------------------------------------------- 삭제 */
  /* 확인은 브라우저 confirm() 대신 인앱 시트로 받는다.
     (인앱 브라우저·일부 모바일 웹뷰는 confirm() 을 막아 false 만 돌려주기 때문에
      확인창이 뜨지도 않고 삭제가 실행되지 않는 문제가 있었다.) */
  function deleteOne(id) {
    if (!ensurePass()) return;
    var post = postById(id);
    var label = post && post.author ? '‘' + post.author + '’ 님이 올린 사진' : '이 사진';
    askConfirm({
      title: '사진을 지울까요?',
      text: label + '을(를) 지웁니다. 되돌릴 수 없어요.',
      ok: '삭제'
    }).then(function (ok) { if (ok) performDelete([id]); });
  }

  function deleteSelected() {
    var ids = Array.from(state.selected);
    if (!ids.length) return;
    if (!ensurePass()) return;
    askConfirm({
      title: '고른 사진을 지울까요?',
      text: '고른 ' + ids.length + '장을 한꺼번에 지웁니다. 되돌릴 수 없어요.',
      ok: ids.length + '장 삭제'
    }).then(function (ok) { if (ok) performDelete(ids); });
  }

  /* 관리자 모드인데 비밀번호가 비어 있으면(새로고침·저장 실패 등) 다시 받는다. */
  function ensurePass() {
    if (state.mode === 'demo') return true;
    if (state.pass) return true;
    toast('관리자 비밀번호를 다시 넣어 주세요.');
    openAdminSheet();
    return false;
  }

  function scalarBool(res) {
    var v = Array.isArray(res) ? res[0] : res;
    return v === true || v === 'true';
  }

  function scalarNum(res) {
    var v = Array.isArray(res) ? res[0] : res;
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && v !== '') return parseInt(v, 10) || 0;
    if (v === true) return 1;
    return 0;
  }

  function deleteFailMessage(err) {
    if (!err) return '삭제하지 못했습니다.';
    if (err.status === 404) return '서버에 삭제 기능이 없습니다. supabase-setup.sql 을 한 번 실행해 주세요.';
    if (err.kind === 'offline') return '서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.';
    return (err.message || '삭제하지 못했습니다.') + (err.detail ? ' — ' + err.detail.slice(0, 120) : '');
  }

  function performDelete(ids) {
    var btn = $('btnSelDelete');
    if (btn) btn.disabled = true;

    function done(okCount) {
      if (btn) btn.disabled = false;
      if (okCount > 0) {
        state.posts = state.posts.filter(function (p) { return ids.indexOf(p.id) === -1; });
        ids.forEach(function (id) { state.selected.delete(id); dropEditToken(id); });
        noteRemoved(okCount);
        render();
        toast(okCount + '장을 삭제했습니다.');
      }
      if (okCount < ids.length) {
        toast((ids.length - okCount) + '장은 삭제하지 못했습니다. 관리자 비밀번호를 확인해 주세요.');
      }
    }

    if (state.mode === 'demo') {
      var demo = demoLoad().filter(function (p) { return ids.indexOf(p.id) === -1; });
      demoSave(demo);
      done(ids.length);
      return;
    }

    if (ids.length === 1) {
      rpc('photo_board_delete_post', { pass: state.pass, post_id: ids[0] })
        .then(function (res) {
          if (scalarBool(res)) { done(1); return; }
          if (btn) btn.disabled = false;
          toast('삭제하지 못했습니다. 관리자 비밀번호가 맞는지 확인해 주세요.');
          reloginHint();
        })
        .catch(function (err) {
          if (btn) btn.disabled = false;
          toast(deleteFailMessage(err));
        });
      return;
    }

    rpc('photo_board_delete_posts', { pass: state.pass, post_ids: ids })
      .then(function (res) {
        var n = scalarNum(res);
        done(n);
        if (n === 0) reloginHint();
      })
      .catch(function (err) {
        if (btn) btn.disabled = false;
        toast(deleteFailMessage(err));
      });
  }

  /* 비밀번호가 거부됐을 때: 관리자 모드를 한 번 정리하고 다시 넣게 한다. */
  function reloginHint() {
    state.pass = '';
    ssDel(KEYS.pass);
  }

  /* 내가 올린 글 지우기 (편집 열쇠로) */
  function deleteOwn(id, fromSheet) {
    var post = postById(id);
    var label = post && post.author ? '‘' + post.author + '’ 님으로 올린 내 글' : '내가 올린 사진';
    askConfirm({
      title: '내 글을 지울까요?',
      text: label + '을(를) 지웁니다. 되돌릴 수 없어요.',
      ok: '삭제'
    }).then(function (ok) { if (ok) runDeleteOwn(id, fromSheet); });
  }

  function runDeleteOwn(id, fromSheet) {
    var token = ownToken(id);
    if (!token) { toast('이 기기에서 올린 글만 지울 수 있어요.'); return; }

    function done() {
      dropEditToken(id);
      state.posts = state.posts.filter(function (p) { return p.id !== id; });
      state.selected.delete(id);
      noteRemoved(1);
      if (fromSheet) closeOverlay('editSheet');
      if (!$('lightbox').hidden) closeOverlay('lightbox');
      render();
      toast('삭제했습니다.');
    }

    if (state.mode === 'demo') {
      demoSave(demoLoad().filter(function (p) { return p.id !== id; }));
      done();
      return;
    }

    rpc('photo_board_delete_own_post', { p_post_id: id, p_edit_token: token })
      .then(function (res) {
        if (scalarBool(res)) done();
        else toast('삭제하지 못했습니다. 이 기기에서 올린 글인지 확인해 주세요.');
      })
      .catch(function (err) { toast(deleteFailMessage(err)); });
  }

  /* -------------------------------------------------------------------- 올리기 */
  function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    var added = 0;
    files.forEach(function (file) {
      if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(file.name)) return;
      if (file.size > CONFIG.MAX_FILE_MB * 1024 * 1024) {
        toast(file.name + ' — 파일이 너무 큽니다(최대 ' + CONFIG.MAX_FILE_MB + 'MB).');
        return;
      }
      state.picked.push({ file: file, url: URL.createObjectURL(file), err: '' });
      added++;
    });
    if (added) renderPicked();
  }

  function renderPicked() {
    var wrap = $('pickedWrap');
    var list = $('pickedList');
    if (!state.picked.length) {
      wrap.hidden = true;
      list.innerHTML = '';
      updateUploadBtn();
      return;
    }
    wrap.hidden = false;
    $('pickedCount').textContent = state.picked.length;
    list.innerHTML = state.picked.map(function (p, i) {
      return '<div class="picked-item" data-i="' + i + '">' +
        '<img src="' + p.url + '" alt="" />' +
        '<button type="button" aria-label="빼기">✕</button>' +
        '</div>';
    }).join('');
    updateUploadBtn();
  }

  function updateUploadBtn() {
    var ok = state.picked.length > 0 && $('authorInput').value.trim().length > 0 && !state.uploading;
    $('btnDoUpload').disabled = !ok;
    $('btnDoUpload').textContent = state.picked.length
      ? '올리기 (' + state.picked.length + '장)'
      : '올리기';
  }

  function openUpload() {
    if (state.uploading) return;
    $('authorInput').value = lsGet(KEYS.author) || '';
    $('memoInput').value = '';
    $('videoInput').value = '';
    updateVideoHint('videoInput', 'videoHint', '유튜브 주소를 넣으면 크게 보기에서 영상 화면 없이 노래만 나옵니다.');
    var note = $('uploadBoardNote');
    if (note) note.innerHTML = '<strong>' + esc(boardTitle(state.boardId)) + '</strong>에 올립니다';
    var videoField = $('videoField');
    var setupNote = $('uploadSetupNote');
    var ytOn = canUseYouTube();
    if (videoField) videoField.hidden = !ytOn;
    if (setupNote) setupNote.hidden = ytOn;
    state.picked = [];
    renderPicked();
    updateUploadBtn();
    openOverlay('uploadSheet');
    setTimeout(function () { if (!$('authorInput').value) $('authorInput').focus(); }, 120);
  }

  function doUpload() {
    if (state.uploading) return;
    var author = $('authorInput').value.trim();
    var memo = $('memoInput').value.trim();
    var videoRaw = ($('videoInput').value || '').trim();
    var video = parseYouTube(videoRaw);
    if (!author) { toast('작성자 이름을 적어 주세요.'); $('authorInput').focus(); return; }
    if (!state.picked.length) { toast('올릴 사진을 골라 주세요.'); return; }
    if (videoRaw && !video) { toast('유튜브 주소를 확인해 주세요.'); $('videoInput').focus(); return; }

    state.uploading = true;
    lsSet(KEYS.author, author);
    $('btnDoUpload').disabled = true;
    var progress = $('uploadProgress');
    progress.hidden = false;
    var total = state.picked.length;
    var okCount = 0;
    var failed = 0;
    var prunedWarned = false;
    var queue = state.picked.slice();

    function setProgress(doneCount, text) {
      var pct = Math.round((doneCount / total) * 100);
      $('progressFill').style.width = pct + '%';
      $('progressText').textContent = text || ('올리는 중… ' + doneCount + ' / ' + total);
    }

    function step(i) {
      if (i >= queue.length) {
        state.uploading = false;
        progress.hidden = true;
        setProgress(total, '');
        state.picked = [];
        renderPicked();
        if (okCount > 0) {
          closeOverlay('uploadSheet');
          toast(okCount + '장을 올렸습니다.' + (failed ? ' (' + failed + '장 실패)' : ''));
          loadFirst();
        } else {
          toast('올리지 못했습니다. 다시 시도해 주세요.');
        }
        if (prunedWarned) {
          setTimeout(function () {
            toast('유튜브 링크·본인 수정은 서버 설정(SQL)을 한 번 실행하면 쓸 수 있어요.');
          }, 2900);
        }
        return;
      }
      var item = queue[i];
      setProgress(i, '사진을 줄이는 중… ' + (i + 1) + ' / ' + total);

      compressImage(item.file).then(function (res) {
        var token = uuid();
        var row = {
          author: author,
          memo: memo,
          image_data: res.dataUrl,
          edit_token: token
        };
        if (state.features.boards || state.mode === 'demo') row.board_id = state.boardId;
        if (video) row.youtube_url = video.url;

        if (state.mode === 'demo') {
          var demoRow = {
            id: token + '-demo',
            board_id: state.boardId,
            author: author,
            memo: memo,
            youtube_url: video ? video.url : '',
            image_data: res.dataUrl,
            created_at: new Date().toISOString()
          };
          demoRow.id = uuid();
          var demo = demoLoad();
          demo.unshift(demoRow);
          demoSave(demo);
          saveEditToken(demoRow.id, token);
          okCount++;
          step(i + 1);
          return;
        }
        setProgress(i, '서버에 올리는 중… ' + (i + 1) + ' / ' + total);
        insertPost(row).then(function (info) {
          if (info.id) saveEditToken(info.id, token);
          if (info.pruned) prunedWarned = true;
          okCount++;
          step(i + 1);
        }).catch(function (err) {
          if (err.kind === 'offline') { enterDemo(); }
          failed++;
          step(i + 1);
        });
      }).catch(function () {
        failed++;
        step(i + 1);
      });
    }

    step(0);
  }

  /* ------------------------------------------------------------------ 라이트박스 */
  function currentLightboxPost() {
    if (state.lightboxIndex < 0) return null;
    return state.posts[state.lightboxIndex] || null;
  }

  /* ----------------------------------------------- 확대·축소 + 끌어서 이동 */
  var ZOOM_STEPS = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5];
  var ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1];
  var ZOOM_DBL = 2.5;
  var zoom = {
    scale: 1, tx: 0, ty: 0,
    dragging: false, moved: false, pointerId: null,
    startX: 0, startY: 0, startTx: 0, startTy: 0
  };

  // 사진을 화면(사진 영역)에 꽉 차게 맞춘다 — 작은 사진도 늘려 보여 준다(최대 2.5배).
  function fitImage() {
    var img = $('lbImg'), stage = $('lbStage');
    if (!img || !stage || !img.naturalWidth || !img.naturalHeight) return;
    var pad = stage.clientWidth <= 480 ? 4 : 14;
    var W = Math.max(40, stage.clientWidth - pad);
    var H = Math.max(40, stage.clientHeight - 2);
    var ar = img.naturalWidth / img.naturalHeight;
    var w = Math.min(W, H * ar, img.naturalWidth * 2.5);
    var h = w / ar;
    img.style.width = Math.round(w) + 'px';
    img.style.height = Math.round(h) + 'px';
  }

  function paintZoom(animate) {
    var img = $('lbImg'), stage = $('lbStage');
    if (!img || !stage) return;
    img.style.transition = animate ? 'transform .16s ease-out' : 'none';
    img.style.transform = 'translate(' + zoom.tx.toFixed(2) + 'px, ' + zoom.ty.toFixed(2) + 'px) scale(' + zoom.scale.toFixed(3) + ')';

    var val = $('lbZoomValue');
    if (val) {
      val.textContent = Math.round(zoom.scale * 100) + '%';
      val.setAttribute('aria-label', '현재 배율 ' + Math.round(zoom.scale * 100) + '%, 눌러서 맞춤');
    }
    if ($('lbZoomIn')) $('lbZoomIn').disabled = zoom.scale >= ZOOM_MAX - 0.001;
    if ($('lbZoomOut')) $('lbZoomOut').disabled = zoom.scale <= 1.001;

    stage.classList.toggle('zoomed', zoom.scale > 1.001);
    stage.classList.toggle('dragging', zoom.dragging);
  }

  // 확대한 사진이 화면 밖으로 완전히 사라지지 않도록 이동 범위를 제한한다.
  function clampZoomPan() {
    var img = $('lbImg'), stage = $('lbStage');
    if (!img || !stage) return;
    var maxX = Math.max(0, (img.clientWidth * zoom.scale - stage.clientWidth) / 2);
    var maxY = Math.max(0, (img.clientHeight * zoom.scale - stage.clientHeight) / 2);
    zoom.tx = Math.min(maxX, Math.max(-maxX, zoom.tx));
    zoom.ty = Math.min(maxY, Math.max(-maxY, zoom.ty));
  }

  function setZoom(next, animate) {
    next = Math.min(ZOOM_MAX, Math.max(1, next));
    zoom.scale = Math.round(next * 100) / 100;
    if (zoom.scale <= 1.001) { zoom.scale = 1; zoom.tx = 0; zoom.ty = 0; }
    clampZoomPan();
    paintZoom(animate !== false);
  }

  function stepZoom(dir) {
    var cur = zoom.scale;
    var next = cur;
    if (dir > 0) {
      for (var i = 0; i < ZOOM_STEPS.length; i++) if (ZOOM_STEPS[i] > cur + 0.001) { next = ZOOM_STEPS[i]; break; }
    } else {
      for (var j = ZOOM_STEPS.length - 1; j >= 0; j--) if (ZOOM_STEPS[j] < cur - 0.001) { next = ZOOM_STEPS[j]; break; }
    }
    setZoom(next, true);
  }

  function resetZoom(animate) {
    zoom.scale = 1;
    zoom.tx = 0;
    zoom.ty = 0;
    zoom.dragging = false;
    zoom.moved = false;
    zoom.pointerId = null;
    paintZoom(animate === true);
  }

  function toggleZoom() {
    if (zoom.scale > 1.001) resetZoom(true);
    else setZoom(ZOOM_DBL, true);
  }

  function openLightbox(index) {
    if (index < 0 || index >= state.posts.length) return;
    stopMusic();
    state.lightboxIndex = index;
    var p = state.posts[index];
    var img = $('lbImg');
    img.src = p.image_data;
    img.alt = (p.author || '익명') + ' 님이 올린 사진';
    $('lbAuthor').textContent = (p.author || '').trim() || '익명';
    $('lbMemo').textContent = (p.memo || '').trim();
    $('lbDate').textContent = fmtFull(p.created_at);
    $('lbPrev').hidden = index <= 0;
    $('lbNext').hidden = index >= state.posts.length - 1;

    // 사진을 바꿀 때마다 배율 100% · 가운데로 초기화
    resetZoom(false);

    var video = parseYouTube(p.youtube_url);
    $('lbMusic').hidden = !video;
    if (video) {
      setMusicUI('idle', '영상 화면 없이 소리만 나옵니다');
    } else {
      $('lbPlay').textContent = '▶ 음악 재생';
      $('lbMusicStatus').textContent = '';
    }

    var editBtn = $('lbEdit');
    editBtn.hidden = !(isMine(p) && canEdit());

    openOverlay('lightbox');
    fitImage();
    if (auto.active) autoBeginCurrent();
    else updateAutoUI();
  }

  function moveLightbox(delta) {
    var next = state.lightboxIndex + delta;
    if (next < 0 || next >= state.posts.length) return;
    openLightbox(next);
  }

  /* ------------------------------------------------------- 유튜브 소리만 재생 */
  var yt = {
    ready: false, loading: false, queue: [], player: null,
    videoId: '', ui: 'idle', hintTimer: null, watchdog: null, gen: 0
  };

  function ytResetDock() {
    yt.gen++;                          // 예전 플레이어에서 늦게 오는 이벤트는 무시한다
    if (yt.player) { try { yt.player.destroy(); } catch (e) {} yt.player = null; }
    var dock = $('ytDock');
    if (dock) dock.innerHTML = '<div id="ytPlayer"></div>';
  }

  function ytFlushQueue() {
    var q = yt.queue;
    yt.queue = [];
    q.forEach(function (fn) { try { fn(); } catch (e) { logWarn(e); } });
  }

  function logWarn(e) {
    if (window.console && console.warn) console.warn(e);
  }

  function ensureYT(ok, fail) {
    if (window.YT && window.YT.Player) { yt.ready = true; ok(); return; }
    yt.queue.push(ok);
    if (yt.onFail) yt.onFail = fail;
    if (yt.loading) return;
    yt.loading = true;
    yt.onFail = fail;

    var prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = function () {
      if (typeof prev === 'function') { try { prev(); } catch (e) {} }
      yt.ready = true; yt.loading = false;
      ytFlushQueue();
    };

    var script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = function () {
      yt.loading = false;
      var f = yt.onFail; yt.onFail = null; yt.queue = [];
      if (f) f();
    };
    document.head.appendChild(script);

    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      if (window.YT && window.YT.Player) {
        clearInterval(iv);
        if (!yt.ready) { yt.ready = true; yt.loading = false; ytFlushQueue(); }
      } else if (tries > 100) {           // 10초
        clearInterval(iv);
        if (!yt.ready) {
          yt.loading = false;
          var f2 = yt.onFail; yt.onFail = null; yt.queue = [];
          if (f2) f2();
        }
      }
    }, 100);
  }

  function setMusicUI(kind, message) {
    yt.ui = kind;
    var btn = $('lbPlay');
    var status = $('lbMusicStatus');
    if (!btn || !status) return;
    btn.disabled = (kind === 'loading');
    if (kind === 'playing') btn.textContent = '⏸ 일시정지';
    else if (kind === 'paused') btn.textContent = '▶ 다시 재생';
    else if (kind === 'ended') btn.textContent = '▶ 처음부터';
    else if (kind === 'error') btn.textContent = '▶ 다시 시도';
    else if (kind === 'loading') btn.textContent = '불러오는 중…';
    else btn.textContent = '▶ 음악 재생';
    status.textContent = message || '';
    status.classList.toggle('bad', kind === 'error');
  }

  function stopMusic() {
    clearTimeout(yt.hintTimer);
    clearTimeout(yt.watchdog);
    yt.videoId = '';
    yt.ui = 'idle';
    ytResetDock();
    var btn = $('lbPlay');
    var status = $('lbMusicStatus');
    if (btn) { btn.textContent = '▶ 음악 재생'; btn.disabled = false; }
    if (status) { status.textContent = ''; status.classList.remove('bad'); }
  }

  function startMusic(post) {
    var v = parseYouTube(post.youtube_url);
    if (!v) { musicError('유튜브 주소를 읽을 수 없어요.'); return; }
    stopMusic();
    yt.videoId = v.id;
    setMusicUI('loading', '유튜브를 불러오는 중…');
    ensureYT(function () {
      if (yt.videoId !== v.id) return;
      buildYTPlayer(v.id);
    }, function () {
      if (yt.videoId !== v.id) return;
      musicError('유튜브를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.');
    });
  }

  // 전체 재생 중에는 오류 안내를 짧게 보여 주고 약 3초 뒤 다음 사진으로 넘어간다.
  function musicError(msg) {
    if (auto.active) {
      setMusicUI('error', msg + ' · ' + Math.round(CONFIG.AUTO_ERROR_MS / 1000) + '초 뒤 다음 사진으로 넘어가요');
      autoSchedule(CONFIG.AUTO_ERROR_MS, auto.token);
    } else {
      setMusicUI('error', msg);
    }
  }

  function buildYTPlayer(videoId) {
    ytResetDock();
    var gen = yt.gen;
    var host = $('ytPlayer');
    if (!host || !window.YT || !window.YT.Player) { musicError('유튜브를 불러오지 못했어요.'); return; }
    try {
      yt.player = new window.YT.Player(host, {
        width: 320, height: 180, videoId: videoId,
        playerVars: {
          autoplay: 1, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3,
          modestbranding: 1, playsinline: 1, rel: 0, origin: location.origin
        },
        events: {
          onReady: function (e) {
            if (gen !== yt.gen) return;
            try { e.target.setVolume(85); } catch (err) {}
            try { e.target.playVideo(); } catch (err) {}
          },
          onStateChange: function (e) { if (gen !== yt.gen) return; onYTState(e.data); },
          onError: function (e) { if (gen !== yt.gen) return; onYTError(e.data); }
        }
      });
    } catch (e) {
      musicError('유튜브를 불러오지 못했어요.');
      return;
    }
    clearTimeout(yt.watchdog);
    yt.watchdog = setTimeout(function () {
      if (yt.ui !== 'loading' || gen !== yt.gen) return;
      if (auto.active) {
        musicError('음악을 시작하지 못했어요.');
      } else {
        setMusicUI('paused', '재생 버튼을 한 번 더 눌러 주세요');
      }
    }, auto.active ? 10000 : 6000);
  }

  function onYTState(code) {
    if (code === 1) {
      clearTimeout(yt.hintTimer);
      clearTimeout(yt.watchdog);
      setMusicUI('playing', '음악이 나오는 중');
      if (auto.active) autoClearTimer();      // 재생이 시작됐으면 오류 대기 타이머는 푼다
    } else if (code === 2) {
      setMusicUI('paused', '음악을 잠시 멈췄어요');
    } else if (code === 0) {
      setMusicUI('ended', '음악이 끝났어요');
      if (auto.active) autoAdvance();          // 곡이 끝나야 다음 사진으로 넘어간다
    } else if (code === 3) {
      if (yt.ui !== 'playing') setMusicUI('loading', '음악을 준비하는 중…');
    } else if (code === 5 || code === -1) {
      clearTimeout(yt.hintTimer);
      yt.hintTimer = setTimeout(function () {
        if (yt.ui === 'playing') return;
        if (auto.active) musicError('음악이 자동으로 재생되지 않았어요.');
        else setMusicUI('paused', '재생 버튼을 한 번 더 눌러 주세요');
      }, 3200);
    }
  }

  function onYTError(code) {
    clearTimeout(yt.watchdog);
    var msg;
    if (code === 101 || code === 150) msg = '이 영상은 다른 사이트에서 재생할 수 없게 막혀 있어요.';
    else if (code === 100) msg = '영상을 찾을 수 없어요(삭제되었거나 비공개).';
    else if (code === 2 || code === 5) msg = '유튜브에서 이 영상을 재생하지 못했어요.';
    else if (code === 153 || code === 152) msg = '유튜브가 재생을 잠시 막았어요. 다시 시도해 주세요.';
    else msg = '유튜브에서 재생하지 못했어요. (' + code + ')';
    musicError(msg);
  }

  function toggleMusic() {
    var post = currentLightboxPost();
    if (!post) return;
    var v = parseYouTube(post.youtube_url);
    if (!v) { setMusicUI('error', '유튜브 주소를 읽을 수 없어요.'); return; }

    if (yt.ui === 'playing') {
      try { yt.player.pauseVideo(); } catch (e) {}
      return;
    }
    if (yt.player && yt.videoId === v.id) {
      if (yt.ui === 'ended') { try { yt.player.seekTo(0, true); } catch (e) {} }
      setMusicUI('loading', '음악을 준비하는 중…');
      try { yt.player.playVideo(); } catch (e) {}
      return;
    }
    startMusic(post);
  }

  /* ------------------------------------------------------------ 전체 재생 */
  /* 사진과 음악을 차례로 자동 재생한다.
     · 음악이 있는 사진: 곡이 끝날 때(ENDED = 0)까지 그 사진을 띄워 두고 다음 사진으로 넘어간다.
       유튜브 오류면 짧은 안내 뒤 약 3초 만에 다음 사진으로 넘어간다.
     · 음악이 없는 사진: 5초 동안 보여 주고 다음 사진으로 넘어간다.
     · 마지막 사진이 끝나면 모드를 종료하고 “전체 재생을 마쳤어요” 를 알린다.
     · 라이트박스 닫기·보드 전환·중지 버튼·직접 이동 때마다 타이머와 음악을 정리하고
       (직접 이동은 새 사진 기준으로) 이어 간다. */
  var auto = { active: false, timer: null, token: 0 };

  function autoClearTimer() {
    if (auto.timer) { clearTimeout(auto.timer); auto.timer = null; }
  }

  function autoSchedule(ms, token) {
    autoClearTimer();
    auto.timer = setTimeout(function () {
      auto.timer = null;
      if (!auto.active || token !== auto.token) return;
      autoAdvance();
    }, ms);
  }

  function autoStatusText() {
    if (!auto.active) return '';
    var total = state.posts.length;
    var idx = state.lightboxIndex + 1;
    if (idx < 1) return '';
    var p = currentLightboxPost();
    var v = parseYouTube(p && p.youtube_url);
    var sec = Math.round(CONFIG.AUTO_SLIDE_MS / 1000);
    var last = idx >= total;
    var how;
    if (v) how = last ? '마지막 사진 · 음악이 끝나면 종료' : '음악이 끝나면 다음 사진';
    else how = last ? '마지막 사진 · ' + sec + '초 뒤 종료' : sec + '초 뒤 다음 사진';
    return '전체 재생 ' + idx + ' / ' + total + ' · ' + how;
  }

  function updateAutoUI() {
    state.autoPlay = auto.active;
    var btn = $('lbPlayAll');
    if (btn) {
      btn.textContent = auto.active ? '⏹ 전체 재생 중지' : '▶ 전체 재생';
      btn.setAttribute('aria-pressed', auto.active ? 'true' : 'false');
      btn.classList.toggle('on', auto.active);
    }
    var status = $('lbAutoStatus');
    if (status) {
      var text = autoStatusText();
      status.textContent = text;
      status.hidden = !text;
    }
    var top = $('btnPlayAll');
    if (top) top.setAttribute('aria-pressed', auto.active ? 'true' : 'false');
  }

  // 지금 라이트박스에 떠 있는 사진 기준으로 음악을 시작하거나(음악 있음) 5초 타이머를 건다(음악 없음).
  function autoBeginCurrent() {
    autoClearTimer();
    auto.token++;
    var token = auto.token;
    var post = currentLightboxPost();
    if (!auto.active || !post) { updateAutoUI(); return; }
    updateAutoUI();
    var v = parseYouTube(post.youtube_url);
    if (v) startMusic(post);                   // 끝(ENDED)은 onYTState 에서 받는다
    else autoSchedule(CONFIG.AUTO_SLIDE_MS, token);
  }

  function autoAdvance() {
    if (!auto.active) return;
    var next = state.lightboxIndex + 1;
    if (next >= state.posts.length) { autoFinish(); return; }
    openLightbox(next);                        // auto.active 이므로 autoBeginCurrent 가 이어서 돈다
  }

  function autoFinish() {
    autoClearTimer();
    auto.token++;
    auto.active = false;
    stopMusic();
    updateAutoUI();
    toast('전체 재생을 마쳤어요');
  }

  function stopAutoPlay(showToast) {
    var was = auto.active;
    autoClearTimer();
    auto.token++;
    auto.active = false;
    stopMusic();
    updateAutoUI();
    if (was && showToast) toast('전체 재생을 멈췄어요.');
  }

  // 보드의 ‘▶ 전체 재생’ 은 첫 번째 사진(인덱스 0)부터, 라이트박스 안의 버튼은 지금 사진부터 시작한다.
  function startAutoPlay(fromIndex) {
    if (!state.posts.length) { toast('재생할 사진이 없어요.'); return; }
    var idx = (typeof fromIndex === 'number' && fromIndex >= 0 && fromIndex < state.posts.length) ? fromIndex : 0;
    auto.active = true;
    autoClearTimer();
    auto.token++;
    openLightbox(idx);
  }

  function toggleAutoPlay() {
    if (auto.active) { stopAutoPlay(true); return; }
    startAutoPlay(state.lightboxIndex >= 0 ? state.lightboxIndex : 0);
  }

  /* -------------------------------------------------------------------- 내 글 수정 */
  var edit = { post: null, picked: null, url: '' };

  function openEdit(post) {
    if (!post) return;
    if (!isMine(post)) { toast('이 기기에서 올린 글만 고칠 수 있어요.'); return; }
    if (!canEdit()) { toast('본인 글 수정은 서버 설정(SQL) 후에 쓸 수 있어요.'); return; }
    edit.post = post;
    edit.picked = null;
    if (edit.url) { try { URL.revokeObjectURL(edit.url); } catch (e) {} }
    edit.url = '';
    $('editAuthor').value = post.author || '';
    $('editMemo').value = post.memo || '';
    $('editVideo').value = post.youtube_url || '';
    var videoField = $('editVideoField');
    if (videoField) videoField.hidden = !canUseYouTube();
    updateVideoHint('editVideo', 'editVideoHint', '유튜브 주소를 넣으면 크게 보기에서 영상 화면 없이 노래만 나옵니다.');
    $('editPhotoInput').value = '';
    renderEditPhoto();
    $('editError').hidden = true;
    if (auto.active) stopAutoPlay(false);        // 수정하는 동안 다음 사진으로 넘어가지 않게
    openOverlay('editSheet');
    setTimeout(function () { $('editAuthor').focus(); $('editAuthor').select(); }, 120);
  }

  function renderEditPhoto() {
    var host = $('editPhotoPreview');
    var post = edit.post;
    if (!post) { host.innerHTML = ''; return; }
    var src = edit.picked ? edit.url : post.image_data;
    var label = edit.picked ? '새 사진으로 바꿉니다' : '사진 바꾸기 (선택)';
    host.innerHTML = '<div class="edit-photo">' +
      '<img src="' + src + '" alt="현재 사진" />' +
      '<div class="edit-photo-side">' +
        '<p>' + esc(label) + '</p>' +
        '<button id="btnEditPickPhoto" class="ghost-btn small" type="button">사진 고르기</button>' +
        (edit.picked ? ' <button id="btnEditUndoPhoto" class="link-btn" type="button">되돌리기</button>' : '') +
      '</div></div>';
    var pick = $('btnEditPickPhoto');
    if (pick) pick.addEventListener('click', function () { $('editPhotoInput').click(); });
    var undo = $('btnEditUndoPhoto');
    if (undo) undo.addEventListener('click', function () {
      edit.picked = null;
      if (edit.url) { try { URL.revokeObjectURL(edit.url); } catch (e) {} }
      edit.url = '';
      $('editPhotoInput').value = '';
      renderEditPhoto();
    });
  }

  function saveEdit() {
    var post = edit.post;
    if (!post) return;
    var author = $('editAuthor').value.trim();
    var memo = $('editMemo').value.trim();
    var videoRaw = ($('editVideo').value || '').trim();
    var video = parseYouTube(videoRaw);
    if (!author) { showEditError('작성자 이름을 적어 주세요.'); $('editAuthor').focus(); return; }
    if (videoRaw && !video) { showEditError('유튜브 주소를 확인해 주세요.'); $('editVideo').focus(); return; }

    var token = ownToken(post);
    if (!token) { showEditError('이 기기에서 올린 글만 고칠 수 있어요.'); return; }

    var btn = $('btnSaveEdit');
    btn.disabled = true;
    btn.textContent = '저장 중…';
    $('editError').hidden = true;

    function finish(fields) {
      btn.disabled = false;
      btn.textContent = '저장';
      post.author = fields.author;
      post.memo = fields.memo;
      post.youtube_url = fields.youtube_url;
      if (fields.image_data) post.image_data = fields.image_data;
      var inLightbox = !$('lightbox').hidden;
      var lbIndex = state.lightboxIndex;
      closeOverlay('editSheet');
      render();
      if (inLightbox && lbIndex >= 0 && lbIndex < state.posts.length) openLightbox(lbIndex);
      toast('고쳤습니다.');
    }

    function fail(err) {
      btn.disabled = false;
      btn.textContent = '저장';
      showEditError((err && err.message) || '고치지 못했습니다.');
    }

    function applyLocal(imageData) {
      var fields = {
        author: author, memo: memo,
        youtube_url: video ? video.url : '',
        image_data: imageData || null
      };
      if (state.mode === 'demo') {
        var list = demoLoad();
        list.forEach(function (p) {
          if (p.id !== post.id) return;
          p.author = author; p.memo = memo; p.youtube_url = fields.youtube_url;
          if (imageData) p.image_data = imageData;
        });
        demoSave(list);
        finish(fields);
        return;
      }
      rpc('photo_board_update_own_post', {
        p_post_id: post.id,
        p_edit_token: token,
        p_author: author,
        p_memo: memo,
        p_youtube_url: fields.youtube_url || null,
        p_image_data: imageData || null
      }).then(function (res) {
        if (scalarBool(res)) finish(fields);
        else fail(new Error('고치지 못했습니다. 이 기기에서 올린 글인지 확인해 주세요.'));
      }).catch(fail);
    }

    if (edit.picked) {
      btn.textContent = '사진 줄이는 중…';
      compressImage(edit.picked).then(function (res) {
        btn.textContent = '저장 중…';
        applyLocal(res.dataUrl);
      }).catch(function () { fail(new Error('사진을 읽지 못했습니다.')); });
    } else {
      applyLocal(null);
    }
  }

  function showEditError(msg) {
    var box = $('editError');
    box.hidden = false;
    box.textContent = msg;
  }

  /* -------------------------------------------------------------------- 인쇄 */
  function chunk(list, n) {
    var out = [];
    for (var i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
    return out;
  }

  function buildSheet(posts, per, opts) {
    var sheet = el('section', 'sheet p' + per);
    sheet.classList.add(opts.cover ? 'fit-cover' : 'fit-contain');
    if (!opts.showName) sheet.classList.add('hide-name');
    posts.forEach(function (p) {
      var fig = el('figure', 'cell');
      var ph = el('div', 'ph');
      var img = document.createElement('img');
      img.src = p.image_data;
      img.alt = (p.author || '').trim() || '사진';
      ph.appendChild(img);
      fig.appendChild(ph);
      if (opts.showName) {
        var cap = document.createElement('figcaption');
        cap.textContent = (p.author || '').trim() || '익명';
        fig.appendChild(cap);
      }
      sheet.appendChild(fig);
    });
    return sheet;
  }

  function pagesFor(posts, per) {
    var n = Array.isArray(posts) ? posts.length : parseInt(posts, 10) || 0;
    return Math.max(1, Math.ceil(n / per));
  }

  /* 사진 상자(.ph)를 사진의 실제 비율에 맞춰 줄여, 이름표가 사진 바로 아래에 붙게 한다.
     (꽉 채우기 모드에서는 상자를 그대로 채우므로 건드리지 않는다) */
  function layoutSheets(scope) {
    if (!scope) return;
    Array.prototype.slice.call(scope.querySelectorAll('.sheet')).forEach(function (sheet) {
      if (sheet.classList.contains('fit-cover')) return;
      Array.prototype.slice.call(sheet.querySelectorAll('.cell')).forEach(function (cell) {
        var ph = cell.querySelector('.ph');
        var img = ph && ph.querySelector('img');
        if (!img || !img.naturalWidth || !img.naturalHeight) return;
        var availW = ph.clientWidth;
        var availH = ph.clientHeight;
        if (!availW || !availH) return;
        var s = Math.min(availW / img.naturalWidth, availH / img.naturalHeight);
        var w = Math.max(1, Math.floor(img.naturalWidth * s));
        var h = Math.max(1, Math.floor(img.naturalHeight * s));
        img.style.width = w + 'px';
        img.style.height = h + 'px';
        img.style.maxWidth = 'none';
        img.style.maxHeight = 'none';
        ph.style.flex = '0 0 auto';
        ph.style.width = '100%';
        ph.style.height = h + 'px';
      });
    });
  }

  function renderPreview() {
    var host = $('previewHost');
    var posts = selectedPosts();
    host.innerHTML = '';
    if (!posts.length) return;

    var pages = pagesFor(posts, state.per);
    $('previewNote').textContent = '총 ' + pages + '장 · ' + state.per + '장씩';
    var first = buildSheet(posts.slice(0, state.per), state.per, { showName: state.showName, cover: state.cover });

    var scaler = el('div', 'preview-scaler');
    scaler.appendChild(first);
    host.appendChild(scaler);

    var scaleImgs = Array.prototype.slice.call(first.querySelectorAll('img'));
    Promise.all(scaleImgs.map(function (img) {
      if (img.decode) return img.decode().catch(function () {});
      return Promise.resolve();
    })).then(function () {
      layoutSheets(first);
      fitPreview(first, scaler, host);
    });

    fitPreview(first, scaler, host);
  }

  function fitPreview(first, scaler, host) {
    var mm = 96 / 25.4;
    var sheetW = 210 * mm;
    var sheetH = 296.8 * mm;
    var availW = Math.max(160, host.clientWidth - 24);
    var maxH = window.innerWidth <= 720 ? 210 : 240;
    var scale = Math.min(1, availW / sheetW, maxH / sheetH);
    first.style.transform = 'scale(' + scale + ')';
    scaler.style.width = (sheetW * scale) + 'px';
    scaler.style.height = (sheetH * scale) + 'px';
  }

  function openPrint() {
    if (!selectedPosts().length) { toast('인쇄할 사진을 먼저 골라 주세요.'); return; }
    document.querySelectorAll('.layout-opt').forEach(function (b) {
      b.setAttribute('aria-checked', String(parseInt(b.dataset.per, 10) === state.per));
    });
    $('optName').checked = state.showName;
    $('optCover').checked = state.cover;
    $('printCount').textContent = selectedPosts().length;
    $('printPages').textContent = pagesFor(selectedPosts(), state.per);
    openOverlay('printSheet');
    requestAnimationFrame(renderPreview);
  }

  function updatePrintSummary() {
    var n = selectedPosts().length;
    $('printCount').textContent = n;
    $('printPages').textContent = pagesFor(n, state.per);
    renderPreview();
  }

  function doPrint() {
    var posts = selectedPosts();
    if (!posts.length) { toast('인쇄할 사진을 골라 주세요.'); return; }

    var root = $('printRoot');
    root.innerHTML = '';
    var pages = chunk(posts, state.per);
    var opts = { showName: state.showName, cover: state.cover };
    pages.forEach(function (group) { root.appendChild(buildSheet(group, state.per, opts)); });

    var imgs = Array.prototype.slice.call(root.querySelectorAll('img'));
    var ready = Promise.all(imgs.map(function (img) {
      if (img.decode) return img.decode().catch(function () {});
      return Promise.resolve();
    }));

    var prevTitle = document.title;
    document.title = '사진보드_' + ymdToday() + '_' + posts.length + '장_' + state.per + '장씩';

    ready.then(function () {
      layoutSheets(root);
      setTimeout(function () {
        window.print();
        setTimeout(function () { document.title = prevTitle; }, 1500);
      }, 150);
    });
  }

  /* ------------------------------------------------------------------ 오버레이 */
  function openOverlay(id) {
    $(id).hidden = false;
    document.body.classList.add('modal-open');
  }

  function closeOverlay(id) {
    if (id === 'uploadSheet' && state.uploading) return;
    $(id).hidden = true;
    if (!document.querySelector('.overlay:not([hidden])')) document.body.classList.remove('modal-open');
    if (id === 'lightbox') {
      autoClearTimer();
      auto.token++;
      auto.active = false;
      state.lightboxIndex = -1;
      $('lbImg').src = '';
      resetZoom(false);
      stopMusic();
      updateAutoUI();
      // 크게 보기 동안에는 새 글 확인을 멈춰 두었으니, 닫은 뒤 한 번만 확인한다.
      if (state.loaded) setTimeout(function () { if ($('lightbox').hidden) pollOnce(); }, 0);
    }
    if (id === 'printSheet') $('previewHost').innerHTML = '';
    if (id === 'adminSheet') { $('adminPass').value = ''; $('adminError').hidden = true; }
    if (id === 'editSheet') {
      edit.post = null; edit.picked = null;
      if (edit.url) { try { URL.revokeObjectURL(edit.url); } catch (e) {} }
      edit.url = '';
    }
    if (id === 'confirmSheet' && confirmResolver) { var r = confirmResolver; confirmResolver = null; r(false); }
  }

  function closeAllOverlays() {
    Array.prototype.slice.call(document.querySelectorAll('.overlay:not([hidden]), .lightbox:not([hidden])'))
      .forEach(function (o) { closeOverlay(o.id); });
  }

  /* ---------------------------------------------------------- 인앱 확인 창 */
  var confirmResolver = null;

  function askConfirm(opts) {
    $('confirmTitle').textContent = opts.title || '확인';
    $('confirmText').textContent = opts.text || '';
    $('confirmOk').textContent = opts.ok || '삭제';
    $('confirmOk').className = 'primary-btn' + (opts.danger === false ? '' : ' danger-btn');
    openOverlay('confirmSheet');
    return new Promise(function (resolve) { confirmResolver = resolve; });
  }

  function answerConfirm(ok) {
    var r = confirmResolver;
    confirmResolver = null;
    closeOverlay('confirmSheet');
    if (r) r(!!ok);
  }

  /* -------------------------------------------------------------------- 보드 관리 */
  function createBoard(title) {
    if (state.mode === 'demo') {
      var list = demoBoards();
      var id = 'b-' + uuid().replace(/-/g, '').slice(0, 10);
      var sort = list.reduce(function (m, b) { return Math.max(m, b.sort_order || 0); }, 0) + 1;
      list.push({ id: id, title: title, sort_order: sort });
      writeJSON(KEYS.demoBoards, list);
      state.boards = demoBoards();
      return Promise.resolve({ id: id, title: title });
    }
    return rpc('photo_board_create_board', { pass: state.pass, p_title: title }).then(function (res) {
      if (!res || !res.id) throw PostError('보드를 만들지 못했습니다. 관리자 비밀번호나 이름을 확인해 주세요.', 'board');
      return res;
    });
  }

  function renameBoard(id, title) {
    if (state.mode === 'demo') {
      var list = demoBoards();
      list.forEach(function (b) { if (b.id === id) b.title = title; });
      writeJSON(KEYS.demoBoards, list);
      state.boards = demoBoards();
      return Promise.resolve(true);
    }
    return rpc('photo_board_rename_board', { pass: state.pass, p_board_id: id, p_title: title });
  }

  function deleteBoard(id) {
    if (id === CONFIG.DEFAULT_BOARD) return Promise.resolve(false);
    if (state.mode === 'demo') {
      writeJSON(KEYS.demoBoards, demoBoards().filter(function (b) { return b.id !== id; }));
      demoSave(demoLoad().filter(function (p) { return (p.board_id || CONFIG.DEFAULT_BOARD) !== id; }));
      state.boards = demoBoards();
      return Promise.resolve(true);
    }
    return rpc('photo_board_delete_board', { pass: state.pass, p_board_id: id });
  }

  var boardEdit = { mode: 'create', id: null };

  function openBoardSheet(mode, id) {
    boardEdit.mode = mode;
    boardEdit.id = id || null;
    var b = id ? boardById(id) : null;
    $('boardSheetTitle').textContent = mode === 'create' ? '새 보드 만들기' : '보드 이름 바꾸기';
    $('boardSheetLead').textContent = mode === 'create'
      ? '보드를 하나 더 만들면 사진을 주제별로 나눠 담을 수 있어요. (예: 1반, 2반, 운동회)'
      : '이 보드의 이름을 바꿉니다. 안에 있는 사진은 그대로 남아요.';
    $('boardTitleInput').value = b ? b.title : '';
    $('boardError').hidden = true;
    $('btnSaveBoard').textContent = mode === 'create' ? '만들기' : '저장';
    $('btnSaveBoard').disabled = false;
    openOverlay('boardSheet');
    setTimeout(function () { $('boardTitleInput').focus(); $('boardTitleInput').select(); }, 120);
  }

  function submitBoardSheet(ev) {
    if (ev) ev.preventDefault();
    if (!ensurePass()) return;
    var title = $('boardTitleInput').value.trim();
    if (!title) { showBoardError('보드 이름을 적어 주세요.'); $('boardTitleInput').focus(); return; }
    if (title.length > CONFIG.MAX_TITLE) { showBoardError('이름은 ' + CONFIG.MAX_TITLE + '자까지 쓸 수 있어요.'); return; }

    var btn = $('btnSaveBoard');
    btn.disabled = true;
    var mode = boardEdit.mode;
    var targetId = boardEdit.id;
    var work = mode === 'create' ? createBoard(title) : renameBoard(targetId, title);

    work.then(function (res) {
      btn.disabled = false;
      if (mode === 'rename' && !scalarBool(res)) {
        showBoardError('이름을 바꾸지 못했습니다. 관리자 비밀번호를 확인해 주세요.');
        return;
      }
      closeOverlay('boardSheet');
      return loadBoards().then(function () {
        if (mode === 'create' && res && res.id) {
          state.boardId = res.id;
          state.posts = [];
          state.loaded = false;
          renderBoards();
          syncUrl();
          render();
          return loadFirst().then(function () {
            toast('‘' + title + '’ 보드를 만들었습니다.');
          });
        }
        renderBoards();
        toast('보드 이름을 바꿨습니다.');
      });
    }).catch(function (err) {
      btn.disabled = false;
      showBoardError(err.message + (err.detail ? ' — ' + err.detail.slice(0, 100) : ''));
    });
  }

  function showBoardError(msg) {
    var box = $('boardError');
    box.hidden = false;
    box.textContent = msg;
  }

  function askDeleteBoard() {
    var id = state.boardId;
    if (id === CONFIG.DEFAULT_BOARD) { toast('기본 보드는 지울 수 없어요.'); return; }
    if (!ensurePass()) return;
    var b = boardById(id);
    var count = state.posts.length;
    askConfirm({
      title: '보드를 지울까요?',
      text: '‘' + (b ? b.title : '이 보드') + '’ 보드' +
        (count ? '와 그 안의 사진 ' + count + '장이' : '가') + ' 함께 지워집니다. 되돌릴 수 없어요.',
      ok: '보드 삭제'
    }).then(function (ok) {
      if (!ok) return;
      deleteBoard(id).then(function (res) {
        if (!scalarBool(res)) { toast('보드를 지우지 못했습니다. 관리자 비밀번호를 확인해 주세요.'); return; }
        state.boardId = CONFIG.DEFAULT_BOARD;
        state.posts = [];
        state.loaded = false;
        state.selected.clear();
        return loadBoards().then(function () {
          renderBoards();
          syncUrl();
          render();
          loadFirst();
          toast('보드를 지웠습니다.');
        });
      }).catch(function (err) { toast(err.message); });
    });
  }

  /* -------------------------------------------------------------------- 관리자 */
  function openAdmin() {
    if (state.admin) { setAdmin(false); toast('관리자 모드에서 나왔습니다.'); return; }
    openAdminSheet();
  }

  /* 비밀번호를 다시 받아야 할 때(관리자 모드 유지한 채) 쓰는 입구 */
  function openAdminSheet() {
    var sheet = $('adminSheet');
    var demoNote = sheet.querySelector('.demo-note');
    if (state.mode === 'demo') {
      if (!demoNote) {
        demoNote = el('div', 'field-hint demo-note');
        sheet.querySelector('.sheet-lead').after(demoNote);
      }
      demoNote.innerHTML = '<strong>체험 모드</strong>에서는 비밀번호 없이 관리자 화면을 볼 수 있습니다. ' +
        '(이 브라우저에만 저장된 사진이라 실제 공유 사진은 지워지지 않습니다.)';
      $('adminPass').closest('.field').hidden = true;
      $('btnUnlock').textContent = '체험 모드로 열기';
    } else {
      if (demoNote) demoNote.remove();
      $('adminPass').closest('.field').hidden = false;
      $('btnUnlock').textContent = '들어가기';
    }
    $('adminPass').value = '';
    $('adminError').hidden = true;
    openOverlay('adminSheet');
    if (state.mode !== 'demo') setTimeout(function () { $('adminPass').focus(); }, 120);
  }

  function tryUnlock(ev) {
    if (ev) ev.preventDefault();
    if (state.mode === 'demo') {
      setAdmin(true);
      closeOverlay('adminSheet');
      toast('관리자 모드입니다. 사진을 눌러 고르세요.');
      return;
    }
    var pass = $('adminPass').value;
    if (!pass) { $('adminPass').focus(); return; }
    var btn = $('btnUnlock');
    btn.disabled = true;
    btn.textContent = '확인 중…';
    $('adminError').hidden = true;

    rpc('photo_board_unlock', { pass: pass }).then(function (res) {
      btn.disabled = false;
      btn.textContent = '들어가기';
      if (res === true) {
        state.pass = pass;
        ssSet(KEYS.pass, pass);
        setAdmin(true);
        closeOverlay('adminSheet');
        toast('관리자 모드입니다. 사진을 눌러 고르세요.');
      } else {
        $('adminError').hidden = false;
        $('adminError').textContent = '비밀번호가 맞지 않습니다.';
        $('adminPass').select();
      }
    }).catch(function (err) {
      btn.disabled = false;
      btn.textContent = '들어가기';
      if (err.kind === 'offline') {
        enterDemo();
        toast('서버에 연결하지 못했습니다. 체험 모드로 바꿨습니다.');
        closeOverlay('adminSheet');
      } else {
        $('adminError').hidden = false;
        $('adminError').textContent = err.message + (err.detail ? ' — ' + err.detail.slice(0, 120) : '');
      }
    });
  }

  /* -------------------------------------------------------------------- 샘플 */
  function seedDemoPhotos() {
    var samples = [
      { t: '운동회 단체 사진', a: '홍길동', w: 1600, h: 1200, c1: '#7FA8C9', c2: '#3F6B5B' },
      { t: '가을 소풍', a: '김철수', w: 1200, h: 1600, c1: '#E0B183', c2: '#A0584A' },
      { t: '현장학습', a: '3학년 2반', w: 1400, h: 1400, c1: '#C8B6D9', c2: '#6A5D8C' },
      { t: '체험 학습 발표', a: '이영희', w: 1600, h: 900, c1: '#B7D3B0', c2: '#4F7C7A' }
    ];
    var demo = demoLoad();
    samples.forEach(function (s, i) {
      var c = document.createElement('canvas');
      c.width = s.w; c.height = s.h;
      var ctx = c.getContext('2d');
      var g = ctx.createLinearGradient(0, 0, s.w, s.h);
      g.addColorStop(0, s.c1); g.addColorStop(1, s.c2);
      ctx.fillStyle = g; ctx.fillRect(0, 0, s.w, s.h);
      ctx.fillStyle = 'rgba(255,255,255,.82)';
      ctx.beginPath();
      ctx.arc(s.w * 0.7, s.h * 0.32, Math.min(s.w, s.h) * 0.16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.95)';
      ctx.textAlign = 'center';
      ctx.font = '700 ' + Math.round(Math.min(s.w, s.h) * 0.1) + 'px sans-serif';
      ctx.fillText(String(i + 1), s.w / 2, s.h * 0.6);
      demo.unshift({
        id: uuid(),
        board_id: state.boardId,
        author: s.a,
        memo: s.t,
        youtube_url: '',
        image_data: c.toDataURL('image/jpeg', 0.8),
        created_at: new Date(Date.now() - i * 3600 * 1000).toISOString()
      });
    });
    demoSave(demo);
    loadFirst();
    toast('샘플 사진 4장을 넣었습니다. 관리자 모드에서 인쇄를 눌러 보세요.');
  }

  /* -------------------------------------------------------------------- 이벤트 */
  function bind() {
    $('btnUpload').addEventListener('click', openUpload);
    $('btnUploadEmpty').addEventListener('click', openUpload);
    $('fab').addEventListener('click', openUpload);
    $('btnAdmin').addEventListener('click', openAdmin);
    $('btnRefresh').addEventListener('click', function () {
      loadFirst().then(function () { toast('새로고침했습니다.'); });
    });
    $('btnMore').addEventListener('click', loadMore);
    $('btnSeed').addEventListener('click', seedDemoPhotos);
    $('btnPlayAll').addEventListener('click', function () { startAutoPlay(0); });

    // 관리자: 모두 선택 / 모두 해제
    $('btnSelectAll').addEventListener('click', toggleSelectAll);

    // 보드 탭
    $('boardTabs').addEventListener('click', function (e) {
      var tab = e.target.closest('.board-tab');
      if (!tab) return;
      var id = tab.dataset.board;
      if (id && id !== state.boardId) switchBoard(id);
    });
    $('btnNewBoard').addEventListener('click', function () { openBoardSheet('create'); });
    $('btnRenameBoard').addEventListener('click', function () { openBoardSheet('rename', state.boardId); });
    $('btnDeleteBoard').addEventListener('click', askDeleteBoard);
    $('boardForm').addEventListener('submit', submitBoardSheet);

    // 확인 창
    $('confirmOk').addEventListener('click', function () { answerConfirm(true); });
    $('confirmCancel').addEventListener('click', function () { answerConfirm(false); });

    // 오버레이 닫기
    document.querySelectorAll('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () { closeOverlay(b.dataset.close); });
    });
    document.querySelectorAll('.overlay').forEach(function (o) {
      o.addEventListener('mousedown', function (e) { if (e.target === o) closeOverlay(o.id); });
    });

    // 파일 고르기
    var dz = $('dropZone');
    var input = $('fileInput');
    dz.addEventListener('click', function () { input.click(); });
    dz.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('drag'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('drag'); });
    });
    dz.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
    });
    input.addEventListener('change', function () { addFiles(input.files); input.value = ''; });
    $('btnPickMore').addEventListener('click', function () { input.click(); });

    $('pickedList').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var item = btn.closest('.picked-item');
      var i = parseInt(item.dataset.i, 10);
      try { URL.revokeObjectURL(state.picked[i].url); } catch (err) {}
      state.picked.splice(i, 1);
      renderPicked();
    });

    $('authorInput').addEventListener('input', updateUploadBtn);
    $('authorInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('memoInput').focus(); });
    $('memoInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('videoInput').focus(); });
    $('videoInput').addEventListener('input', function () {
      updateVideoHint('videoInput', 'videoHint', '유튜브 주소를 넣으면 크게 보기에서 영상 화면 없이 노래만 나옵니다.');
    });
    $('btnDoUpload').addEventListener('click', doUpload);

    // 내 글 수정 시트
    $('editVideo').addEventListener('input', function () {
      updateVideoHint('editVideo', 'editVideoHint', '유튜브 주소를 넣으면 크게 보기에서 영상 화면 없이 노래만 나옵니다.');
    });
    $('editPhotoInput').addEventListener('change', function () {
      var f = this.files && this.files[0];
      if (!f) return;
      if (!/^image\//.test(f.type) && !/\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(f.name)) {
        toast('사진 파일을 골라 주세요.'); return;
      }
      if (f.size > CONFIG.MAX_FILE_MB * 1024 * 1024) {
        toast('파일이 너무 큽니다(최대 ' + CONFIG.MAX_FILE_MB + 'MB).'); return;
      }
      if (edit.url) { try { URL.revokeObjectURL(edit.url); } catch (e) {} }
      edit.picked = f;
      edit.url = URL.createObjectURL(f);
      renderEditPhoto();
    });
    $('btnSaveEdit').addEventListener('click', saveEdit);
    $('btnDeleteOwn').addEventListener('click', function () {
      if (edit.post) deleteOwn(edit.post.id, true);
    });

    // 관리자
    $('adminForm').addEventListener('submit', tryUnlock);

    // 카드
    $('grid').addEventListener('click', function (e) {
      var card = e.target.closest('.card');
      if (!card) return;
      var id = card.dataset.id;
      var tool = e.target.closest('.tool-btn');
      if (tool) {
        e.stopPropagation();
        var act = tool.dataset.act;
        if (act === 'view') openLightbox(parseInt(card.dataset.index, 10));
        else if (act === 'edit') openEdit(postById(id));
        else if (act === 'delete') {
          if (state.admin) deleteOne(id);
          else deleteOwn(id, false);
        }
        return;
      }
      if (state.admin) toggleSelect(id);
      else openLightbox(parseInt(card.dataset.index, 10));
    });

    // 선택 바
    $('btnSelClear').addEventListener('click', clearSelection);
    $('btnSelDownload').addEventListener('click', downloadSelected);
    $('btnSelDelete').addEventListener('click', deleteSelected);
    $('btnSelPrint').addEventListener('click', openPrint);

    // 인쇄 설정
    $('layoutGrid').addEventListener('click', function (e) {
      var b = e.target.closest('.layout-opt');
      if (!b) return;
      state.per = parseInt(b.dataset.per, 10);
      lsSet(KEYS.per, String(state.per));
      document.querySelectorAll('.layout-opt').forEach(function (o) {
        o.setAttribute('aria-checked', String(o === b));
      });
      updatePrintSummary();
    });
    $('optName').addEventListener('change', function () {
      state.showName = this.checked;
      lsSet(KEYS.showName, this.checked ? '1' : '0');
      renderPreview();
    });
    $('optCover').addEventListener('change', function () {
      state.cover = this.checked;
      lsSet(KEYS.cover, this.checked ? '1' : '0');
      renderPreview();
    });
    $('btnDoPrint').addEventListener('click', doPrint);

    // 라이트박스
    $('lbPrev').addEventListener('click', function () { moveLightbox(-1); });
    $('lbNext').addEventListener('click', function () { moveLightbox(1); });
    $('lbPlay').addEventListener('click', toggleMusic);
    $('lbPlayAll').addEventListener('click', toggleAutoPlay);
    $('lbEdit').addEventListener('click', function () {
      var p = currentLightboxPost();
      if (p) openEdit(p);
    });

    // 라이트박스: 확대 버튼·휠·더블클릭·끌어서 이동
    var stage = $('lbStage');
    $('lbZoomIn').addEventListener('click', function () { stepZoom(1); });
    $('lbZoomOut').addEventListener('click', function () { stepZoom(-1); });
    $('lbZoomValue').addEventListener('click', function () { resetZoom(true); });

    stage.addEventListener('wheel', function (e) {
      if ($('lightbox').hidden) return;
      e.preventDefault();
      stepZoom((e.deltaY || 0) < 0 ? 1 : -1);
    }, { passive: false });

    stage.addEventListener('dblclick', function (e) {
      e.preventDefault();
      if (e.target.closest('.lb-nav')) return;
      toggleZoom();
    });

    stage.addEventListener('pointerdown', function (e) {
      if (zoom.scale <= 1.001) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      zoom.dragging = true;
      zoom.moved = false;
      zoom.pointerId = e.pointerId;
      zoom.startX = e.clientX;
      zoom.startY = e.clientY;
      zoom.startTx = zoom.tx;
      zoom.startTy = zoom.ty;
      try { stage.setPointerCapture(e.pointerId); } catch (err) {}
      paintZoom(false);
      e.preventDefault();
    });

    stage.addEventListener('pointermove', function (e) {
      if (!zoom.dragging || e.pointerId !== zoom.pointerId) return;
      var dx = e.clientX - zoom.startX;
      var dy = e.clientY - zoom.startY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) zoom.moved = true;
      zoom.tx = zoom.startTx + dx;
      zoom.ty = zoom.startTy + dy;
      clampZoomPan();
      paintZoom(false);
      e.preventDefault();
    });

    function endPan(e) {
      if (!zoom.dragging) return;
      zoom.dragging = false;
      if (e && e.pointerId != null) {
        try { stage.releasePointerCapture(e.pointerId); } catch (err) {}
      }
      paintZoom(false);
    }
    stage.addEventListener('pointerup', endPan);
    stage.addEventListener('pointercancel', endPan);
    stage.addEventListener('lostpointercapture', function () {
      if (!zoom.dragging) return;
      zoom.dragging = false;
      paintZoom(false);
    });
    $('lbImg').addEventListener('dragstart', function (e) { e.preventDefault(); });
    $('lbImg').addEventListener('load', function () {
      if ($('lightbox').hidden) return;
      fitImage();
      clampZoomPan();
      paintZoom(false);
    });

    // 키보드
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        var lb = $('lightbox');
        if (!lb.hidden) { closeOverlay('lightbox'); return; }
        closeAllOverlays();
        return;
      }
      if (!$('lightbox').hidden) {
        if (e.key === 'ArrowLeft') moveLightbox(-1);
        if (e.key === 'ArrowRight') moveLightbox(1);
        if (e.key === '+' || e.key === '=') { e.preventDefault(); stepZoom(1); }
        if (e.key === '-' || e.key === '_') { e.preventDefault(); stepZoom(-1); }
        if (e.key === '0') { e.preventDefault(); resetZoom(true); }
      }
    });

    // 화면 크기 변경 시 미리보기 다시
    var rt = null;
    window.addEventListener('resize', function () {
      applyColumns();
      if (!$('lightbox').hidden) { fitImage(); clampZoomPan(); paintZoom(false); }
      if ($('printSheet').hidden) return;
      if (rt) clearTimeout(rt);
      rt = setTimeout(renderPreview, 150);
    });
    // 새 사진 자동 확인 (크게 보기·시트가 열려 있는 동안에는 하지 않는다)
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && state.loaded && $('lightbox').hidden) pollOnce();
    });
    state.polling = setInterval(function () {
      if (document.visibilityState !== 'visible') return;
      if (document.querySelector('.overlay:not([hidden]), .lightbox:not([hidden])')) return;
      pollOnce();
    }, CONFIG.POLL_MS);
  }

  // 새 글 확인: 화면에 불러온 장수(state.posts.length)가 아니라,
  // 마지막으로 반영한 서버 전체 개수(serverCount)와 최상단 글 id 를 기준으로
  // 실제 변동(추가·삭제)이 있을 때만 다시 불러온다.
  // (12장씩 불러오므로 13장 이상 보드에서 장수와 전체 개수가 늘 달라 깜빡이던 문제)
  function pollOnce() {
    if (state.mode === 'demo') return;
    if (auto.active) return;                          // 전체 재생 중에는 목록을 건드리지 않는다
    if (!$('lightbox').hidden) return;                // 크게 보기 중에도 목록을 다시 그리지 않는다
    if (state.pollBusy) return;
    state.pollBusy = true;
    var q = CONFIG.TABLE + '?select=id' +
      (state.schemaFull ? '&board_id=eq.' + encodeURIComponent(state.boardId) : '') +
      '&order=created_at.desc&limit=1';
    fetch(rest(q), { headers: apiHeaders({ 'Prefer': 'count=exact' }) }).then(function (res) {
      if (!res.ok) return null;
      var n = countFromRange(res);
      return res.json().then(function (rows) {
        return { count: n, topId: (rows && rows.length && rows[0].id) || '' };
      });
    }).catch(function () { return null; }).then(function (probe) {
      state.pollBusy = false;
      if (!probe) return;
      if (state.mode === 'demo') return;

      var topId = state.posts.length ? state.posts[0].id : '';
      var countChanged = probe.count != null && state.serverCount != null && probe.count !== state.serverCount;
      // 개수를 못 받는 서버 설정이면 최상단 글 id 로 판단한다.
      var topChanged = !!probe.topId && probe.topId !== topId;
      if (countChanged || topChanged) { loadFirst(); return; }

      // 첫 기준값이 없던 경우(카운트를 못 받는 서버)에는 지금 값을 기준으로만 삼는다.
      if (state.serverCount == null && probe.count != null) state.serverCount = probe.count;
      if (!state.serverTopId && probe.topId) state.serverTopId = probe.topId;
    });
  }

  /* ------------------------------------------------------- 서버에 새 기능 있는지 */
  function probeFeatures() {
    if (state.mode === 'demo') {
      state.features = { boards: true, youtube: true, edit: true };
      state.schemaFull = false;
      return Promise.resolve(state.features);
    }
    return rpc('photo_board_features', {}).then(function (res) {
      var ok = res && typeof res === 'object' && (res.schema || res.boards || res.edit || res.youtube);
      if (ok) {
        state.features = { boards: !!res.boards, youtube: !!res.youtube, edit: !!res.edit };
        state.schemaFull = true;
      } else {
        state.features = { boards: false, youtube: false, edit: false };
        state.schemaFull = false;
      }
      return state.features;
    }).catch(function (err) {
      if (err.kind === 'offline') {
        enterDemo();
        state.features = { boards: true, youtube: true, edit: true };
        state.schemaFull = false;
        return state.features;
      }
      // 함수가 아직 없음(= SQL 미적용)
      state.features = { boards: false, youtube: false, edit: false };
      state.schemaFull = false;
      return state.features;
    });
  }

  /* -------------------------------------------------------------------- 시작 */
  function boot() {
    var savedPass = ssGet(KEYS.pass) || '';
    if (savedPass) { state.pass = savedPass; state.admin = true; }

    bind();
    if (state.admin) {
      document.body.classList.add('admin');
      $('adminBadge').hidden = false;
      $('btnAdminLabel').textContent = '나가기';
    }

    probeFeatures()
      .then(function () { return loadBoards(); })
      .then(function () {
        var wanted = boardFromUrl();
        state.boardId = wanted && boardById(wanted) ? wanted : CONFIG.DEFAULT_BOARD;
        if (wanted && state.boardId !== wanted) {
          // 링크의 보드가 없으면 기본 보드로 (URL 도 정리)
          syncUrl();
        }
        renderBoards();
        updateAdminBar();
        return loadFirst();
      })
      .then(function () {
        window.__pbReady = true;
        window.__pbMode = state.mode;
      });
  }

  // 바깥에서 검사할 수 있게 최소한만 노출
  window.__pb = {
    state: state,
    loadFirst: loadFirst,
    pagesFor: pagesFor,
    switchBoard: switchBoard,
    parseYouTube: parseYouTube,
    openLightbox: openLightbox,
    openEdit: openEdit,
    toggleSelectAll: toggleSelectAll,
    pollOnce: pollOnce,
    startAutoPlay: startAutoPlay,
    stopAutoPlay: stopAutoPlay,
    autoInfo: function () { return { active: auto.active, timer: !!auto.timer, token: auto.token }; },
    zoomInfo: function () { return { scale: zoom.scale, tx: zoom.tx, ty: zoom.ty, dragging: zoom.dragging }; },
    boards: function () { return state.boards; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
