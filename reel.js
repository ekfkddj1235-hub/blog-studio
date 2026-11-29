/* ============================================================
   블로그 스튜디오 — 탭 3: 블로그 → 릴스 (9:16 · 1080×1920)

   · 블로그 글 주소 → 제목·본문·사진 읽기
     - 네이버는 브라우저 밖에서만 CORS 를 허용하므로 공개 무료
       리더(r.jina.ai)로 글을 읽고, 사진은 무료 이미지 프록시
       (wsrv.nl)를 거쳐 캔버스에 그립니다. 둘 다 키가 필요 없어요.
     - 둘 다 막히면 화면의 "직접 넣기"에 본문을 붙여넣고
       내 사진을 올려서 그대로 만들 수 있습니다.
   · 컷 자막은 키가 없으면 규칙 기반, Gemini 키가 있으면 AI 로.
   · 영상은 Canvas + MediaRecorder 로 브라우저에서 바로 렌더.
   ============================================================ */
(function () {
  'use strict';

  var BS = window.BS;
  if (!BS) return;

  var $ = BS.$, $$ = BS.$$, esc = BS.esc, toast = BS.toast, store = BS.store;

  /* ---------------- 상수 ---------------- */
  var W = 1080, H = 1920;
  var FONT_FALLBACK = '"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",system-ui,sans-serif';
  var FONT = '"Pretendard",' + FONT_FALLBACK;
  /* 상업적 이용 가능한 무료 한글 글꼴.
     CSS(@font-face / Google Fonts)로 불러온 웹폰트는 canvas ctx.font 에서 그대로 쓸 수 있어서,
     document.fonts.load 로 실제 로드가 끝났는지 확인한 뒤 그리면 미리보기와 MP4가 같은 글꼴로 나옵니다. */
  var FONTS = {
    pretendard: { name: '프리텐다드', css: '"Pretendard"', w: 800, kind: '고딕' },
    notosans: { name: '노토 산스', css: '"Noto Sans KR"', w: 800, kind: '고딕' },
    gmarket: { name: '지마켓 산스', css: '"Gmarket Sans"', w: 700, kind: '고딕' },
    blackhan: { name: '검은고딕', css: '"Black Han Sans"', w: 400, kind: '제목' },
    dohyeon: { name: '도현', css: '"Do Hyeon"', w: 400, kind: '제목' },
    jua: { name: '주아', css: '"Jua"', w: 400, kind: '둥근' },
    gowundodum: { name: '고운돋움', css: '"Gowun Dodum"', w: 400, kind: '고딕' },
    sunflower: { name: '해바라기', css: '"Sunflower"', w: 500, kind: '고딕' },
    notoserif: { name: '노토 세리프', css: '"Noto Serif KR"', w: 900, kind: '명조' },
    nanummyeongjo: { name: '나눔명조', css: '"Nanum Myeongjo"', w: 800, kind: '명조' },
    nanumpen: { name: '나눔손글씨', css: '"Nanum Pen Script"', w: 400, kind: '손글씨' }
  };
  var FONT_ORDER = ['pretendard', 'notosans', 'gmarket', 'blackhan', 'dohyeon', 'jua',
    'gowundodum', 'sunflower', 'notoserif', 'nanummyeongjo', 'nanumpen'];
  var JINA = 'https://r.jina.ai/';
  var IMG_PROXY = ['https://images.weserv.nl/?url=', 'https://wsrv.nl/?url='];
  var KEYS = {
    capx: 'bs.reel.capx', capy: 'bs.reel.capy', size: 'bs.reel.size', box: 'bs.reel.box',
    zoom: 'bs.reel.zoom', sec: 'bs.reel.sec', fit: 'bs.reel.fit', font: 'bs.reel.font',
    olw: 'bs.reel.olw', olc: 'bs.reel.olc', tcolor: 'bs.reel.tcolor'
  };
  var SIZE_PX = { S: 54, M: 64, L: 76 };
  var SEC_MIN = 1, SEC_MAX = 5, SEC_STEP = 0.5;
  var FADE = 0.3;
  var MAX_CUTS = 8;
  var BOX_MODES = ['none', 'soft', 'strong'];

  function num(v, d) {
    var n = Number(v);
    return isFinite(n) && String(v).length ? n : d;
  }

  function posToY(pos) {
    if (pos === 'top') return 0.17;
    if (pos === 'center') return 0.5;
    return 0.8;
  }

  var R = {
    url: '', title: '', body: '',
    photos: [],          // { id, src, kind, label, img, thumb, ready, failed }
    cuts: [],            // { text, sec, photoId, hook, fit, focus }
    capX: Math.max(0, Math.min(1, num(store.get(KEYS.capx, ''), 0.5))),
    capY: Math.max(0, Math.min(1, num(store.get(KEYS.capy, ''), posToY(store.get('bs.reel.pos', 'bottom'))))),
    size: store.get(KEYS.size, 'M'),
    boxMode: (function () {
      var m = store.get(KEYS.box, 'soft');
      if (BOX_MODES.indexOf(m) !== -1) return m;
      return m === '0' ? 'none' : 'soft';
    })(),
    zoom: store.get(KEYS.zoom, '1') !== '0',
    fit: store.get(KEYS.fit, 'blur'),
    sec: Number(store.get(KEYS.sec, '2.5')) || 2.5,
    font: FONTS[store.get(KEYS.font, 'pretendard')] ? store.get(KEYS.font, 'pretendard') : 'pretendard',
    textColor: store.get(KEYS.tcolor, '#ffffff') || '#ffffff',
    olWidth: Math.max(0, Math.min(16, num(store.get(KEYS.olw, ''), 5))),
    olColor: store.get(KEYS.olc, '#000000') || '#000000',
    t: 0, playing: false, raf: 0, t0: 0,
    dragging: false, scale: 1,
    busy: false, result: null, pid: 0
  };

  var canvas = null, ctx = null;

  /* ---------------- 작은 도구 ---------------- */
  function totalDur() {
    var t = 0;
    for (var i = 0; i < R.cuts.length; i++) t += Number(R.cuts[i].sec) || 0;
    return t;
  }

  function startOf(i) {
    var t = 0;
    for (var k = 0; k < i; k++) t += Number(R.cuts[k].sec) || 0;
    return t;
  }

  function photoById(id) {
    if (!id) return null;
    for (var i = 0; i < R.photos.length; i++) if (R.photos[i].id === id) return R.photos[i];
    return null;
  }

  function setWarn(html) {
    var el = $('#rWarn');
    if (!el) return;
    if (!html) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = html;
  }

  /* ---------------- 글꼴 ---------------- */
  function fontOf(key) { return FONTS[key] || FONTS.pretendard; }

  function fontFamily(key) { return fontOf(key).css + ',' + FONT_FALLBACK; }

  function fontSpec(key, size) {
    var f = fontOf(key);
    return f.w + ' ' + Math.round(size) + 'px ' + fontFamily(key);
  }

  var fontState = {};   // key → 'loading' | 'ok' | 'fallback'
  var fontWait = {};

  function fontLoadOnce(key) {
    var f = fontOf(key);
    try {
      return document.fonts.load(f.w + ' 64px ' + f.css, '가나다라마바사 ABC 0123').then(function (list) {
        return !!(list && list.length);
      }, function () { return false; });
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  /* Google Fonts CSS가 큰 편이라, 처음엔 @font-face가 아직 해석되기 전일 수 있다.
     한 번 비면 document.fonts.ready 뒤에 다시 한 번 시도한다. */
  function ensureFont(key) {
    key = FONTS[key] ? key : 'pretendard';
    if (fontState[key] === 'ok') return Promise.resolve(true);
    if (fontState[key] === 'loading') return fontWait[key];
    if (fontState[key] === 'fallback') return Promise.resolve(false);
    if (!document.fonts || !document.fonts.load) { fontState[key] = 'fallback'; return Promise.resolve(false); }

    fontState[key] = 'loading';
    fontWait[key] = fontLoadOnce(key).then(function (ok) {
      if (ok) { fontState[key] = 'ok'; return true; }
      var ready = (document.fonts.ready || Promise.resolve());
      return ready.then(function () { return fontLoadOnce(key); }, function () { return false; })
        .then(function (ok2) {
          fontState[key] = ok2 ? 'ok' : 'fallback';
          return ok2;
        });
    }).catch(function () {
      fontState[key] = 'fallback';
      return false;
    });
    return fontWait[key];
  }

  /* ---------------- 내려받기 ---------------- */
  function stamp() {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  function saveBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 120000);
  }

  /* ============================================================
     1) 블로그 글 읽기
     ============================================================ */
  function parseNaver(raw) {
    var s = String(raw || '').trim();
    if (!s) return null;
    var u = /https?:\/\/[^\s"'<>]+/i.exec(s);
    if (u) s = u[0];
    else s = s.replace(/^[^\w]+/, '');

    if (/PostView\.naver/i.test(s) || /[?&]logNo=/i.test(s)) {
      var idq = /[?&]blogId=([A-Za-z0-9_\-]+)/i.exec(s);
      var noq = /[?&]logNo=(\d+)/i.exec(s);
      if (idq && noq) return { id: idq[1], no: noq[1] };
    }
    var m = /(?:m\.|www\.)?blog\.naver\.com\/([A-Za-z0-9_\-]+)\/(\d{6,})/i.exec(s);
    if (m) return { id: m[1], no: m[2] };
    m = /(?:m\.|www\.)?blog\.naver\.com\/([A-Za-z0-9_\-]+)/i.exec(s);
    if (m) return { id: m[1], no: null };
    return null;
  }

  function jinaTargets(info) {
    var id = encodeURIComponent(info.id);
    var no = encodeURIComponent(info.no);
    return [
      JINA + 'https://m.blog.naver.com/PostView.naver?blogId=' + id + '&logNo=' + no + '&proxyReferer=&noTrackingCode=true',
      JINA + 'https://m.blog.naver.com/' + id + '/' + no
    ];
  }

  function isPostImage(u) {
    if (!/^https?:/i.test(u)) return false;
    if (/blogpfthumb|ssl\.pstatic\.net|static\.blog|profile|favicon/i.test(u)) return false;
    if (/\.(gif|svg)(\?|$)/i.test(u)) return false;
    return /(mblogthumb|postfiles|blogfiles|pstatic)/i.test(u);
  }

  function stripMd(s) {
    var t = String(s == null ? '' : s);
    t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
    t = t.replace(/\[\s*\]\([^)]*\)/g, ' ');
    t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    t = t.replace(/<\/?[a-zA-Z][^>]*>/g, ' ');
    t = t.replace(/\*\*|__|`{1,3}/g, '');
    t = t.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");
    t = t.replace(/[\u200b\u200c\u200d\ufeff]/g, '');
    t = t.replace(/[ \t]+/g, ' ');
    return t.trim();
  }

  var JUNK_RE = /^(공감|댓글|스크랩|신고|이웃추가|이웃 신청|구독|알림|TOP|맨위로|맨 위로|목록|이전|다음|블로그 홈|블로그 검색|카테고리|전체보기|검색|이 블로그에서 검색|URL 복사|공유하기|프로필|프리셋\s*\d*|각주\s*\d*|본문|더보기|접기|펼치기|로그인|글쓰기|관리|통계)$/i;

  function isJunk(line, title) {
    if (!line) return true;
    if (JUNK_RE.test(line)) return true;
    if (/^https?:\/\//i.test(line)) return true;
    if (/^\d{4}\.\s*\d{1,2}\.\s*\d{1,2}\.?$/.test(line)) return true;
    if (/^[-–—\s·•|<>]+$/.test(line)) return true;
    if (line.length < 2) return true;
    if (title && line === title) return true;
    return false;
  }

  function parseJina(text) {
    var raw = String(text || '');
    var titleM = /^Title:\s*(.*)$/m.exec(raw);
    var title = titleM ? titleM[1].trim() : '';
    title = title.replace(/\s*[:|]\s*네이버\s*블로그\s*$/, '').replace(/네이버\s*블로그$/, '').trim();

    var at = raw.indexOf('Markdown Content:');
    var md = at >= 0 ? raw.slice(at + 'Markdown Content:'.length) : raw;

    var images = [];
    var re = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g, m;
    while ((m = re.exec(md))) {
      if (!isPostImage(m[1])) continue;
      if (images.indexOf(m[1]) === -1) images.push(m[1]);
    }

    var lines = [];
    var parts = md.split(/\n+/);
    for (var i = 0; i < parts.length; i++) {
      var line = stripMd(parts[i]);
      if (isJunk(line, title)) continue;
      lines.push(line);
    }
    if (!title && lines.length) title = lines.shift();
    // 제목이 본문 첫 줄로 한 번 더 나오면 제거
    while (lines.length && (lines[0] === title ||
      (title.length > 8 && lines[0].indexOf(title.slice(0, 8)) === 0 && lines[0].length < title.length + 12))) {
      lines.shift();
    }
    return { title: title || '블로그 글', body: lines.join('\n\n'), images: images.slice(0, 8) };
  }

  function fetchPost(info) {
    var list = jinaTargets(info);
    function attempt(i) {
      if (i >= list.length) {
        throw new Error('글을 읽지 못했어요. 아래 “직접 넣기”에 본문을 붙여넣으면 바로 만들 수 있어요.');
      }
      return BS.fetchWithTimeout(list[i], { method: 'GET', cache: 'no-store' }, 45000)
        .then(function (res) {
          if (!res.ok) { var e = new Error('리더 응답 ' + res.status); e.status = res.status; throw e; }
          return res.text();
        })
        .then(function (txt) {
          var post = parseJina(txt);
          if (!post || !post.body || post.body.length < 20) throw new Error('빈 본문');
          return post;
        })
        .catch(function () { return attempt(i + 1); });
    }
    return Promise.resolve().then(function () { return attempt(0); });
  }

  /* ---------------- 사진 불러오기 ---------------- */
  function loadImg(src, cors) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      if (cors) img.crossOrigin = 'anonymous';
      img.onload = function () {
        if (!img.naturalWidth) { reject(new Error('empty')); return; }
        resolve(img);
      };
      img.onerror = function () { reject(new Error('load')); };
      img.src = src;
    });
  }

  function proxyUrl(raw, i) {
    var base = IMG_PROXY[i];
    if (!base) return '';
    var bare = String(raw).replace(/^https?:\/\//i, '');
    return base + encodeURIComponent(bare) + '&w=1080&output=jpg&q=88';
  }

  function makeThumb(img, tw, th) {
    var c = document.createElement('canvas');
    c.width = tw; c.height = th;
    var x = c.getContext('2d');
    x.fillStyle = '#0b0f16';
    x.fillRect(0, 0, tw, th);
    var s = Math.max(tw / img.naturalWidth, th / img.naturalHeight);
    var dw = img.naturalWidth * s, dh = img.naturalHeight * s;
    x.drawImage(img, (tw - dw) / 2, (th - dh) / 2, dw, dh);
    try { return c.toDataURL('image/jpeg', 0.72); } catch (e) { return ''; }
  }

  function loadBlogPhoto(p) {
    var src = proxyUrl(p.src, 0);
    return loadImg(src, true).then(function (img) {
      p.img = img; p.ready = true; p.thumb = makeThumb(img, 180, 240);
      return p;
    }).catch(function () {
      var alt = proxyUrl(p.src, 1);
      if (!alt) throw new Error('nophoto');
      return loadImg(alt, true).then(function (img) {
        p.img = img; p.ready = true; p.thumb = makeThumb(img, 180, 240);
        return p;
      });
    });
  }

  function addBlogPhotos(urls) {
    if (urls && urls.length) {
      R.photos = [];
      for (var i = 0; i < urls.length; i++) {
        R.photos.push({
          id: 'p' + (++R.pid), src: urls[i], kind: 'blog',
          label: '사진 ' + (i + 1), img: null, thumb: '', ready: false, failed: false
        });
      }
      renderPhotos();
    }
    var chain = Promise.resolve();
    R.photos.forEach(function (p) {
      if (p.ready || p.kind !== 'blog') return;
      chain = chain.then(function () {
        return loadBlogPhoto(p).then(function () { renderPhotos(); }, function () {
          p.failed = true; renderPhotos();
        });
      });
    });
    return chain.then(function () {
      var ok = R.photos.filter(function (p) { return p.ready; }).length;
      if (R.photos.length && !ok) {
        setWarn('<b>사진을 불러오지 못했어요.</b>글은 그대로 쓸 수 있어요. 사진은 아래 <b>사진 올리기</b>로 내 사진을 넣어 주세요.');
        var fold = $('#rFold');
        if (fold) fold.open = true;
      }
    });
  }

  function addFiles(files) {
    var list = Array.prototype.slice.call(files || []).filter(function (f) { return /^image\//.test(f.type || ''); });
    var added = [];
    var chain = Promise.resolve();
    list.slice(0, 10).forEach(function (f) {
      chain = chain.then(function () {
        var url = URL.createObjectURL(f);
        return loadImg(url, false).then(function (img) {
          var p = {
            id: 'p' + (++R.pid), src: url, kind: 'file',
            label: f.name || '내 사진', img: img, thumb: makeThumb(img, 180, 240), ready: true
          };
          R.photos.push(p);
          added.push(p);
          renderPhotos();
        }, function () {});
      });
    });
    return chain.then(function () { return added; });
  }

  /* ============================================================
     2) 컷 자막 뽑기 (규칙 기반)
     ============================================================ */
  function cleanLine(p) {
    return String(p || '')
      .replace(/^[①-⑳]\s*/, '').replace(/^[▶■※★☆►]\s*/, '')
      .replace(/^\d[).]\s*/, '').replace(/^[·•\-*]\s*/, '').trim();
  }

  function splitUnits(body) {
    var paras = String(body || '').split(/\n{2,}/).map(function (s) { return s.trim(); }).filter(Boolean);
    var units = [], buf = '';

    function close() { if (buf) { units.push(buf); buf = ''; } }

    for (var i = 0; i < paras.length; i++) {
      var p = paras[i];
      var isHead = /^[①-⑳]/.test(p) || /^[▶■※★☆►]/.test(p) || /^\d[).]\s/.test(p);
      var isBullet = /^[·•\-*]\s/.test(p);
      var clean = cleanLine(p);
      if (!clean) continue;
      if (isHead || isBullet) {
        // 소제목·목록은 새 묶음으로 시작하고, 이어지는 줄은 아래 규칙대로 붙인다
        close();
        buf = clean;
      } else {
        // 네이버 글은 한 줄이 짧은 구절이라, 문장이 끝나거나 34자가 될 때까지 이어 붙인다.
        buf = buf ? buf + ' ' + clean : clean;
      }
      var ended = /(\.|!|\?|요|다|까|죠|네|함|임|세요)$/.test(buf);
      if (buf.length >= 34 || (ended && buf.length >= 14)) close();
    }
    close();

    var merged = [];
    for (var k = 0; k < units.length; k++) {
      var u = units[k];
      if (u.length < 8 && merged.length && !/^(·|•)/.test(u)) merged[merged.length - 1] += ' ' + u;
      else merged.push(u);
    }
    return merged.filter(function (x) { return x.length >= 6; });
  }

  var KEY_RE = /(무료|할인|마감|기간|신청|방법|대상|혜택|지원|금액|원|%|까지|오늘|내일|모레|주의|확인|준비물|조건|신용|포인트|이벤트|응모|쿠폰|한도|금리|개월|명|곳|시간|분|시)/g;

  function scoreUnit(u) {
    var s = 0;
    s += Math.min(3, (u.match(/\d/g) || []).length);
    s += Math.min(3, (u.match(KEY_RE) || []).length);
    if (u.length >= 10 && u.length <= 30) s += 2;
    else if (u.length <= 40) s += 1;
    if (/[?!]$/.test(u)) s += 1;
    if (/^·/.test(u)) s += 1;
    return s;
  }

  function hookFromTitle(title) {
    var t = String(title || '').replace(/\s+/g, ' ').trim();
    if (!t) return '오늘의 이야기';
    if (t.length <= 30) return t;
    var comma = t.indexOf(',');
    if (comma >= 8 && comma <= 30) return t.slice(0, comma).trim();
    var cut = 30;
    for (var i = 30; i >= 18; i--) { if (t.charAt(i) === ' ') { cut = i; break; } }
    return t.slice(0, cut).trim().replace(/[,·]$/, '');
  }

  function fitCaption(s) {
    var t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    t = t.replace(/^[·•\-*]\s*/, '').replace(/[,·]$/, '').trim();
    t = t.replace(/^["'“”‘’「」『』]+/, '').replace(/["'“”‘’「」『』]+$/, '').trim();
    if (t.length > 44) {
      var cut = 44;
      for (var i = 44; i >= 28; i--) { if (t.charAt(i) === ' ') { cut = i; break; } }
      t = t.slice(0, cut).trim().replace(/[,·]$/, '');
    }
    return t;
  }

  function autoCaptions(title, body, n) {
    var units = splitUnits(body);
    var out = [hookFromTitle(title)];
    var need = Math.max(1, n - 1);
    if (!units.length) return out;
    var per = Math.ceil(units.length / need);
    for (var z = 0; z < need; z++) {
      var slice = units.slice(z * per, (z + 1) * per);
      var best = '', bestS = -1;
      for (var i = 0; i < slice.length; i++) {
        var s = scoreUnit(slice[i]);
        if (s > bestS && out.indexOf(slice[i]) === -1) { bestS = s; best = slice[i]; }
      }
      if (best) out.push(best);
    }
    var k = 0;
    while (out.length < n && units.length) {
      var cand = units[k++ % units.length];
      if (out.indexOf(cand) !== -1 && k > units.length * 2) break;
      if (out.indexOf(cand) === -1) out.push(cand);
    }
    return out.slice(0, n);
  }

  /* ============================================================
     3) 컷 만들기 / 편집
     ============================================================ */
  function assignPhotos(cuts) {
    var ready = R.photos.filter(function (p) { return p.ready; });
    for (var i = 0; i < cuts.length; i++) {
      cuts[i].photoId = ready.length ? ready[i % ready.length].id : null;
    }
  }

  function buildCuts(n) {
    var count = Math.max(2, Math.min(MAX_CUTS, n || 5));
    var caps = autoCaptions(R.title, R.body, count);
    var cuts = caps.map(function (c, i) {
      return { text: fitCaption(c), sec: R.sec, photoId: null, hook: i === 0 };
    });
    while (cuts.length < 2) cuts.push({ text: '', sec: R.sec, photoId: null, hook: false });
    assignPhotos(cuts);
    R.cuts = cuts;
    R.t = 0;
    showCards();
    renderCuts();
    renderPhotos();
    drawPreview(0);
  }

  function showCards() {
    var on = R.cuts.length > 0;
    ['#rCutsCard', '#rPrevCard', '#rExpCard'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.hidden = !on;
    });
  }

  function cutLabel(i) {
    return i === 0 ? '① 후킹' : (i + 1) + '번째 컷';
  }

  function cutFit(cut) {
    if (cut && ['blur', 'cover', 'contain'].indexOf(cut.fit) !== -1) return cut.fit;
    return R.fit;
  }

  function cutFocus(cut) {
    return (cut && (cut.focus === 'top' || cut.focus === 'bottom')) ? cut.focus : 'center';
  }

  function activeCutIndex() {
    if (!R.cuts.length) return -1;
    return cutAt(Math.max(0, Math.min(totalDur() - 0.001, R.t))).i;
  }

  function renderCuts() {
    var box = $('#rCutList');
    if (!box) return;
    var badge = $('#rDurBadge');
    if (badge) badge.textContent = R.cuts.length ? ('총 ' + totalDur().toFixed(1) + '초 · ' + R.cuts.length + '컷') : '0컷';

    box.innerHTML = R.cuts.map(function (c, i) {
      var p = photoById(c.photoId);
      var thumb = p && p.thumb ? '<img src="' + p.thumb + '" alt="">' : '<span aria-hidden="true">＋</span>';
      var sec = Number(c.sec) || R.sec;
      var fit = cutFit(c), focus = cutFocus(c);
      function fitBtn(v, label) {
        return '<button type="button" class="fitbtn' + (fit === v ? ' active' : '') + '" data-fit="' + v + '">' + label + '</button>';
      }
      function focusBtn(v, label) {
        return '<button type="button" class="fitbtn' + (focus === v ? ' active' : '') + '" data-focus="' + v + '">' + label + '</button>';
      }
      return '<div class="cut" data-i="' + i + '">' +
        '<div class="cut-head">' +
          '<span class="cut-no">' + esc(cutLabel(i)) + '</span>' +
          '<span class="cut-dur">' + sec.toFixed(1) + '초</span>' +
          '<span class="cut-tools">' +
            '<button type="button" class="ctool" data-act="up" aria-label="이 컷 위로"' + (i === 0 ? ' disabled' : '') + '>▲</button>' +
            '<button type="button" class="ctool" data-act="down" aria-label="이 컷 아래로"' + (i === R.cuts.length - 1 ? ' disabled' : '') + '>▼</button>' +
            '<button type="button" class="ctool" data-act="dup" aria-label="이 컷 복제">⧉</button>' +
            (R.cuts.length > 2 ? '<button type="button" class="ctool del" data-act="del" aria-label="이 컷 삭제">✕</button>' : '') +
          '</span>' +
        '</div>' +
        '<div class="cut-main">' +
          '<button type="button" class="cut-thumb" data-act="photo" aria-label="이 컷 사진 바꾸기">' + thumb + '</button>' +
          '<textarea class="cut-text" data-act="text" rows="2" maxlength="70" placeholder="이 컷에 나올 자막">' + esc(c.text) + '</textarea>' +
        '</div>' +
        '<div class="cut-sec">' +
          '<span class="cut-sec-lab">재생</span>' +
          '<input type="range" min="' + SEC_MIN + '" max="' + SEC_MAX + '" step="' + SEC_STEP + '" value="' + sec + '" data-act="sec" aria-label="이 컷 재생시간">' +
          '<b class="cut-sec-val">' + sec.toFixed(1) + '초</b>' +
        '</div>' +
        '<div class="cut-fit">' +
          '<span class="cut-fit-lab">사진</span>' +
          fitBtn('blur', '여백') + fitBtn('cover', '꽉') + fitBtn('contain', '전체') +
          '<span class="cut-fit-gap"></span>' +
          focusBtn('top', '상') + focusBtn('center', '중') + focusBtn('bottom', '하') +
        '</div>' +
      '</div>';
    }).join('');
    markActiveCut();
  }

  function markActiveCut() {
    var list = $('#rCutList');
    if (!list) return;
    var i = activeCutIndex();
    var els = list.children;
    for (var k = 0; k < els.length; k++) {
      if (els[k].classList) els[k].classList.toggle('active', k === i);
    }
  }

  function moveCut(i, dir) {
    var j = i + dir;
    if (j < 0 || j >= R.cuts.length) return;
    var moved = R.cuts.splice(i, 1)[0];
    R.cuts.splice(j, 0, moved);
    R.cuts.forEach(function (c, k) { c.hook = k === 0; });
    renderCuts();
    seekCut(j);
  }

  function dupCut(i) {
    if (R.cuts.length >= MAX_CUTS) { toast('컷은 ' + MAX_CUTS + '개까지예요'); return; }
    var c = R.cuts[i];
    R.cuts.splice(i + 1, 0, {
      text: c.text, sec: c.sec, photoId: c.photoId, hook: false,
      fit: c.fit || null, focus: c.focus || null
    });
    R.cuts.forEach(function (x, k) { x.hook = k === 0; });
    renderCuts();
    seekCut(i + 1);
    toast('컷을 복제했어요');
  }

  function renderPhotos() {
    var box = $('#rPhotos');
    if (!box) return;
    if (!R.photos.length) { box.innerHTML = ''; return; }
    box.innerHTML = R.photos.map(function (p, i) {
      return '<figure class="rphoto" title="' + esc(p.label || '') + '">' +
        (p.thumb ? '<img src="' + p.thumb + '" alt="' + esc(p.label || '') + '">'
          : '<span class="rphoto-wait">' + (p.failed ? '✕' : '⏳') + '</span>') +
        '<figcaption>' + (p.kind === 'file' ? '내 사진' : '사진 ' + (i + 1)) + '</figcaption>' +
        '</figure>';
    }).join('');
  }

  /* ============================================================
     4) 캔버스 렌더 (미리보기 = 영상 프레임)
     ============================================================ */
  function roundRect(c, x, y, w, h, r) {
    var rr = Math.max(0, Math.min(r, w / 2, h / 2));
    c.beginPath();
    c.moveTo(x + rr, y);
    c.arcTo(x + w, y, x + w, y + h, rr);
    c.arcTo(x + w, y + h, x, y + h, rr);
    c.arcTo(x, y + h, x, y, rr);
    c.arcTo(x, y, x + w, y, rr);
    c.closePath();
  }

  function wrapLines(c, text, maxW) {
    var out = [];
    var paras = String(text || '').split('\n');
    for (var pi = 0; pi < paras.length; pi++) {
      var par = paras[pi];
      if (!par.trim()) { out.push(''); continue; }
      var line = '';
      var chars = Array.from(par);
      for (var i = 0; i < chars.length; i++) {
        var ch = chars[i];
        var test = line + ch;
        if (line && c.measureText(test).width > maxW) {
          var sp = line.lastIndexOf(' ');
          if (sp > 0 && ch !== ' ') {
            out.push(line.slice(0, sp));
            line = line.slice(sp + 1) + ch;
          } else {
            out.push(line);
            line = ch;
          }
        } else {
          line = test;
        }
      }
      if (line) out.push(line);
    }
    return out.length ? out : [''];
  }

  /* 자막 한 블록의 줄·크기를 미리 계산 (위치 클램프에도 필요) */
  function capLayout(c, text, isHook) {
    var base = SIZE_PX[R.size] || SIZE_PX.M;
    var size = Math.round(isHook ? base * 1.18 : base);
    var maxW = W - 160;
    var lines = [''];
    for (var k = 0; k < 8; k++) {
      c.font = fontSpec(R.font, size);
      lines = wrapLines(c, text, maxW);
      if (lines.length <= 3 || size <= 34) break;
      size -= 7;
    }
    var lh = Math.round(size * 1.36);
    var maxLineW = 0;
    for (var i = 0; i < lines.length; i++) {
      maxLineW = Math.max(maxLineW, c.measureText(lines[i]).width);
    }
    return { lines: lines, size: size, lh: lh, blockH: lh * lines.length, maxLineW: maxLineW };
  }

  /* 자유 위치(X·Y 0~1)로 자막을 그린다. 외곽선·글자색·배경 박스 포함. */
  function drawCaption(c, text, isHook, alpha) {
    var t = String(text || '').trim();
    if (!t || alpha <= 0.02) return;

    var lay = capLayout(c, t, isHook);
    var lines = lay.lines, lh = lay.lh, blockH = lay.blockH;
    var padX = 36, padY = 26;
    var boxOn = R.boxMode && R.boxMode !== 'none';

    // 블록이 캔버스 밖으로 나가지 않게 X·Y 클램프
    var halfBlock = Math.max(lay.maxLineW / 2 + (boxOn ? padX : 6), 12);
    var cxMin = Math.min(W / 2, halfBlock + 26);
    var cxMax = Math.max(W / 2, W - halfBlock - 26);
    var cx = Math.round(Math.max(cxMin, Math.min(cxMax, R.capX * W)));
    var padTop = 46 + (boxOn ? padY : 0) + (isHook ? 26 : 0);
    var cyMin = blockH / 2 + padTop;
    var cyMax = H - blockH / 2 - 56;
    var cy = Math.round(Math.max(cyMin, Math.min(cyMax, R.capY * H)));
    var top = cy - blockH / 2;

    if (boxOn) {
      var bw = Math.min(W - 76, lay.maxLineW + padX * 2);
      var bh = blockH + padY * 2;
      var bx = cx - bw / 2;
      var by = top - padY;
      c.save();
      c.globalAlpha = alpha * (R.boxMode === 'strong' ? 0.96 : 0.88);
      if (R.boxMode === 'strong') {
        var bg = c.createLinearGradient(bx, by, bx + bw, by + bh);
        bg.addColorStop(0, '#5b52f0');
        bg.addColorStop(1, '#8b5cf6');
        c.fillStyle = bg;
        roundRect(c, bx, by, bw, bh, Math.min(bh / 2, 46));
      } else {
        c.fillStyle = 'rgba(10,14,22,.74)';
        roundRect(c, bx, by, bw, bh, 30);
      }
      c.fill();
      c.restore();
    }

    var ol = Math.max(0, Number(R.olWidth) || 0);
    c.save();
    c.globalAlpha = alpha;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (var j = 0; j < lines.length; j++) {
      var line = lines[j];
      if (!line) continue;
      var ly = Math.round(top + lh * j + lh / 2);
      if (ol > 0) {
        // 외곽선을 먼저 그린 뒤 글자를 채우면 뾰족한 삐침이 안 생긴다
        c.lineJoin = 'round';
        c.miterLimit = 2;
        c.lineWidth = ol * 2;
        c.strokeStyle = R.olColor || '#000000';
        c.strokeText(line, cx, ly);
      } else {
        c.fillStyle = 'rgba(0,0,0,.55)';
        c.fillText(line, cx + 3, ly + 4);
      }
      c.fillStyle = R.textColor || '#ffffff';
      c.fillText(line, cx, ly);
    }
    if (isHook) {
      c.fillStyle = '#8b81ff';
      roundRect(c, cx - 60, Math.max(52, top - padY - 34), 120, 9, 5);
      c.fill();
    }
    c.restore();
  }

  /* 드래그 중 보이는 가이드선 (중앙선·안전 여백) */
  function drawGuides(c) {
    c.save();
    c.strokeStyle = 'rgba(255,255,255,.5)';
    c.lineWidth = 3;
    c.setLineDash([16, 16]);
    c.beginPath(); c.moveTo(W / 2, 0); c.lineTo(W / 2, H); c.stroke();
    c.beginPath(); c.moveTo(0, H / 2); c.lineTo(W, H / 2); c.stroke();
    c.strokeStyle = 'rgba(139,129,255,.62)';
    roundRect(c, 54, 96, W - 108, H - 192, 34);
    c.stroke();
    c.setLineDash([]);
    c.restore();
  }

  function blurBg(img) {
    var bw = 68, bh = 120;
    var cv = document.createElement('canvas');
    cv.width = bw; cv.height = bh;
    var x = cv.getContext('2d');
    var s = Math.max(bw / img.naturalWidth, bh / img.naturalHeight) * 1.1;
    var dw = img.naturalWidth * s, dh = img.naturalHeight * s;
    x.fillStyle = '#0b0f16';
    x.fillRect(0, 0, bw, bh);
    x.drawImage(img, (bw - dw) / 2, (bh - dh) / 2, dw, dh);
    return cv;
  }

  function drawPhotoLayer(c, photo, progress, alpha, cut) {
    if (alpha <= 0.01) return;
    c.save();
    c.globalAlpha = alpha;
    if (alpha < 0.999) {
      c.fillStyle = '#0b0f16';
      c.fillRect(0, 0, W, H);
    }

    var fit = cutFit(cut), focus = cutFocus(cut);
    var img = photo && photo.img;
    if (img && img.naturalWidth) {
      var iw = img.naturalWidth, ih = img.naturalHeight;
      var z = 1 + (R.zoom ? 0.07 * Math.max(0, Math.min(1, progress)) : 0);
      if (fit === 'contain') {
        c.fillStyle = '#07090f';
        c.fillRect(0, 0, W, H);
        var cs = Math.min(W / iw, H / ih);
        var cw0 = iw * cs, ch0 = ih * cs;
        var dy0 = focus === 'top' ? H * 0.06 : (focus === 'bottom' ? H - ch0 - H * 0.06 : (H - ch0) / 2);
        c.drawImage(img, (W - cw0) / 2, dy0, cw0, ch0);
      } else {
        var cover = Math.max(W / iw, H / ih) * (fit === 'blur' ? z * 1.12 : z);
        var cw = iw * cover, chh = ih * cover;
        if (fit === 'blur') {
          // 작은 캔버스에 그려 확대 → 싸게 흐린 배경
          var bg = photo._bg;
          if (!bg) { bg = photo._bg = blurBg(img); }
          c.drawImage(bg, 0, 0, W, H);
          var fs = Math.min(W / iw, (H * 0.82) / ih) * (1 + (z - 1) * 0.55);
          var fw = iw * fs, fh = ih * fs;
          var fy = focus === 'top' ? H * 0.03 : (focus === 'bottom' ? H - fh - H * 0.03 : (H - fh) / 2);
          c.drawImage(img, (W - fw) / 2, fy, fw, fh);
        } else {
          var ox = (W - cw) / 2;
          var oy = focus === 'top' ? 0 : (focus === 'bottom' ? H - chh : (H - chh) / 2);
          c.drawImage(img, ox, oy, cw, chh);
        }
      }
    } else {
      var g = c.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, '#232a4d');
      g.addColorStop(0.5, '#141a30');
      g.addColorStop(1, '#0b0f16');
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    }

    var og = c.createLinearGradient(0, H * 0.32, 0, H);
    og.addColorStop(0, 'rgba(4,6,12,0)');
    og.addColorStop(1, 'rgba(4,6,12,' + (img ? '0.58' : '0.34') + ')');
    c.fillStyle = og;
    c.fillRect(0, H * 0.32, W, H * 0.68);
    c.restore();
  }

  function cutAt(t) {
    var acc = 0;
    for (var i = 0; i < R.cuts.length; i++) {
      var c = R.cuts[i];
      var sec = Number(c.sec) || 0;
      if (t < acc + sec || i === R.cuts.length - 1) return { i: i, local: Math.max(0, t - acc), cut: c };
      acc += sec;
    }
    return { i: 0, local: 0, cut: R.cuts[0] };
  }

  function drawFrame(t) {
    if (!ctx) return;
    var sc = R.scale || 1;
    ctx.setTransform(sc, 0, 0, sc, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);

    if (!R.cuts.length) { drawEmptyFrame(); return; }

    var total = totalDur();
    var info = cutAt(Math.max(0, Math.min(total - 0.001, t)));
    var cur = info.cut;
    var sec = Number(cur.sec) || 0.001;
    var p = Math.min(1, info.local / sec);
    var fade = Math.min(FADE, sec * 0.4);

    if (info.i > 0 && info.local < fade) {
      var a = info.local / fade;
      var prev = R.cuts[info.i - 1];
      drawPhotoLayer(ctx, photoById(prev.photoId), 1, 1, prev);
      drawPhotoLayer(ctx, photoById(cur.photoId), 0, a, cur);
      drawCaption(ctx, prev.text, false, Math.max(0, 1 - a * 1.7));
      drawCaption(ctx, cur.text, false, Math.max(0, (a - 0.25) / 0.75));
    } else {
      drawPhotoLayer(ctx, photoById(cur.photoId), p, 1, cur);
      if (cur.hook && cur.text && R.boxMode === 'none') {
        // 후킹 컷: 사진 위에 글자가 많아도 읽히도록 한 겹 더 덮는다
        ctx.save();
        ctx.fillStyle = 'rgba(4,6,12,.28)';
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }
      drawCaption(ctx, cur.text, !!cur.hook, 1);
    }
    if (R.dragging) drawGuides(ctx);
  }

  function drawEmptyFrame() {
    if (!ctx) return;
    var g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#232a4d');
    g.addColorStop(0.55, '#141a30');
    g.addColorStop(1, '#0b0f16');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,.26)';
    ctx.font = '700 150px ' + FONT;
    ctx.fillText('🎬', W / 2, H / 2 - 90);
    ctx.fillStyle = 'rgba(255,255,255,.72)';
    ctx.font = '700 40px ' + FONT;
    var lines = wrapLines(ctx, '블로그 글을 넣으면 여기에 9:16 미리보기가 나와요', W - 220);
    for (var i = 0; i < lines.length; i++) ctx.fillText(lines[i], W / 2, H / 2 + 60 + i * 56);
    ctx.fillStyle = 'rgba(255,255,255,.4)';
    ctx.font = '700 30px ' + FONT;
    ctx.fillText('1080 × 1920', W / 2, H / 2 + 200);
  }

  /* ---------------- 미리보기 재생 ---------------- */
  function updateTime() {
    var el = $('#rTime');
    if (el) el.textContent = R.t.toFixed(1) + 's / ' + totalDur().toFixed(1) + 's';
  }

  function setPlayUI(on) {
    var b = $('#rPlay');
    if (!b) return;
    b.textContent = on ? '❚❚' : '▶';
    b.setAttribute('aria-label', on ? '미리보기 멈춤' : '미리보기 재생');
  }

  function drawPreview(t) {
    R.t = t;
    drawFrame(t);
    updateTime();
    markActiveCut();
  }

  function stopPreview() {
    R.playing = false;
    if (R.raf) cancelAnimationFrame(R.raf);
    R.raf = 0;
    setPlayUI(false);
  }

  function loop(now) {
    if (!R.playing) return;
    var total = totalDur();
    var t = (now - R.t0) / 1000;
    if (t >= total) {
      R.t = total;
      drawFrame(Math.max(0, total - 0.001));
      updateTime();
      stopPreview();
      return;
    }
    R.t = t;
    drawFrame(t);
    updateTime();
    R.raf = requestAnimationFrame(loop);
  }

  function playPreview() {
    if (!R.cuts.length) { toast('먼저 컷을 만들어 주세요'); return; }
    if (R.playing) { stopPreview(); drawPreview(R.t); return; }
    var total = totalDur();
    if (R.t >= total - 0.05) R.t = 0;
    R.playing = true;
    R.t0 = performance.now() - R.t * 1000;
    setPlayUI(true);
    R.raf = requestAnimationFrame(loop);
  }

  function cutPreviewTime(i) {
    // 컷 시작 직후는 앞 장면과 겹쳐 보이므로, 겹침이 끝난 지점을 보여 준다
    var mid = startOf(i) + Math.min(0.4, (Number(R.cuts[i] && R.cuts[i].sec) || 2.5) / 3);
    return Math.min(Math.max(0, totalDur() - 0.001), mid);
  }

  function seekCut(i) {
    stopPreview();
    drawPreview(cutPreviewTime(i));
  }

  /* ============================================================
     5) 영상 내보내기 (Canvas + MediaRecorder)
     ============================================================ */
  function mimeChoices() {
    return [
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4;codecs=avc1',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];
  }

  function pickMime() {
    if (typeof MediaRecorder === 'undefined') return '';
    var list = mimeChoices();
    for (var i = 0; i < list.length; i++) {
      try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) {}
    }
    return '';
  }

  function extOf(type) { return /mp4/i.test(type || '') ? 'mp4' : 'webm'; }

  function updateFormat() {
    var el = $('#rFmt');
    if (!el) return;
    if (typeof MediaRecorder === 'undefined') {
      el.textContent = '지원 안 됨';
      var btn = $('#rExport');
      if (btn) { btn.disabled = true; btn.textContent = '이 브라우저는 영상 저장 미지원'; }
      return;
    }
    var m = pickMime();
    el.textContent = m ? (extOf(m).toUpperCase() + ' · 무음') : '형식 확인 중';
  }

  function setProgress(p) {
    var wrap = $('#rProgWrap'), bar = $('#rProgBar'), txt = $('#rProgTxt');
    if (!wrap) return;
    wrap.hidden = p <= 0;
    var pct = Math.max(0, Math.min(100, Math.round(p * 100)));
    if (bar) bar.style.width = pct + '%';
    if (txt) txt.textContent = pct + '%';
  }

  function setBusyExport(on) {
    R.busy = on;
    var btn = $('#rExport');
    if (btn) {
      btn.disabled = on;
      btn.innerHTML = on ? '<span class="spin"></span>만드는 중…' : '9:16 영상 만들기 🎬';
    }
    if (on) BS.setFoot('릴스 만드는 중');
    else BS.setFoot('준비됨');
  }

  function makeStream(cv) {
    // 자동 캡처를 쓰되, 30fps는 1080×1920 인코더가 따라가지 못해 프레임이 빠지고
    // 영상 길이까지 짧아지는 경우가 있어 12fps로 낮춘다. 사진 위주 릴스에는 충분하다.
    var stream = cv.captureStream(12);
    return { stream: stream, track: null, manual: false };
  }

  function exportVideo() {
    if (R.busy) return;
    if (!R.cuts.length) { toast('먼저 컷을 만들어 주세요'); return; }
    if (typeof MediaRecorder === 'undefined') {
      toast('이 브라우저는 영상 저장을 지원하지 않아요. 크롬에서 열어 주세요.');
      return;
    }
    stopPreview();
    var dur = totalDur();
    if (dur < 1) { toast('컷 길이가 너무 짧아요'); return; }

    setBusyExport(true);
    setProgress(0.001);
    var old = $('#rResult');
    if (old) old.hidden = true;

    // 선택한 웹폰트가 실제로 로드된 뒤에 녹화를 시작해야 MP4에 같은 글꼴이 들어간다
    ensureFont(R.font).then(function () {
      drawFrame(Math.min(dur - 0.001, R.t));
      startRec(dur);
    });
  }

  function startRec(dur) {
    // 인코더가 1080×1920을 실시간으로 따라가지 못하는 기기에서는 프레임이 빠져
    // 영상이 중간에 끊기므로, 720×1280 캔버스에 바로 그려 담는다(그리기·인코딩 부담 모두 감소).
    var enc = document.createElement('canvas');
    enc.width = 720;
    enc.height = 1280;
    enc.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0.01;pointer-events:none;z-index:-1';
    document.body.appendChild(enc);
    var ectx = enc.getContext('2d');
    var prevCtx = ctx;
    ctx = ectx;
    R.scale = enc.width / W;

    function restoreCtx() {
      if (ctx === ectx) { ctx = prevCtx; R.scale = 1; }
      try { enc.remove(); } catch (e) {}
    }

    var cap = makeStream(enc);
    var stream = cap.stream, track = cap.track, manual = cap.manual;
    var mime = pickMime();
    var rec = null;
    var bitrate = 5000000;
    try {
      rec = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate })
        : new MediaRecorder(stream, { videoBitsPerSecond: bitrate });
    } catch (e) {
      try { rec = new MediaRecorder(stream); } catch (e2) {
        restoreCtx();
        setBusyExport(false); setProgress(0);
        toast('녹화를 시작할 수 없어요. 크롬에서 다시 시도해 주세요.');
        return;
      }
    }

    var chunks = [];
    rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) chunks.push(ev.data); };

    var stopP = new Promise(function (resolve, reject) {
      rec.onstop = function () { resolve(); };
      rec.onerror = function (ev) { reject((ev && ev.error) || new Error('rec')); };
    });

    try { rec.start(); } catch (e) {
      restoreCtx();
      setBusyExport(false); setProgress(0);
      toast('녹화를 시작할 수 없어요. 잠시 뒤 다시 시도해 주세요.');
      return;
    }

    var t0 = performance.now();
    var lastPush = 0;
    var finished = false;

    function finish() {
      setTimeout(function () {
        try { if (rec.state !== 'inactive') rec.stop(); } catch (e) {}
      }, 180);
      stopP.then(function () {
        try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
        restoreCtx();
        var type = rec.mimeType || mime || 'video/webm';
        var blob = new Blob(chunks, { type: type });
        setBusyExport(false);
        setProgress(1);
        if (!blob || blob.size < 2048) {
          toast('빈 파일이 만들어졌어요. 다시 시도해 주세요.');
          return;
        }
        R.result = { blob: blob, type: type, dur: dur, w: enc.width, h: enc.height, url: URL.createObjectURL(blob) };
        showResult();
        toast('영상이 완성됐어요 — 기기에 저장해 주세요');
      }, function () {
        restoreCtx();
        setBusyExport(false);
        setProgress(0);
        toast('녹화에 실패했어요. 화면을 켜 둔 채 다시 시도해 주세요.');
      });
    }

    function step() {
      var t = Math.min(dur, (performance.now() - t0) / 1000);
      drawFrame(Math.min(t, dur - 0.001));
      setProgress(t / dur);
      if (manual && track) {
        var nw = performance.now();
        if (nw - lastPush >= 50) {
          lastPush = nw;
          try { track.requestFrame(); } catch (e) {}
        }
      }
      if (finished) return;
      if (t >= dur) { finished = true; finish(); return; }
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function showResult() {
    var res = R.result;
    if (!res) return;
    var v = $('#rVideo');
    if (v) {
      v.src = res.url;
      try { v.load(); } catch (e) {}
    }
    $('#rResult').hidden = false;
    $('#rResultMeta').textContent = res.dur.toFixed(1) + '초 · ' + (res.w || W) + '×' + (res.h || H) + ' · ' +
      extOf(res.type).toUpperCase() + ' · ' + (res.blob.size / 1048576).toFixed(1) + ' MB';
    drawPreview(Math.min(R.t, totalDur() - 0.001));
    $('#rResult').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function downloadResult() {
    var res = R.result;
    if (!res) return;
    saveBlob(res.blob, 'blog-reel-' + stamp() + '.' + extOf(res.type));
    toast('저장했어요');
  }

  function shareResult() {
    var res = R.result;
    if (!res || !navigator.canShare) { toast('이 브라우저는 공유를 지원하지 않아요. 저장해서 올려 주세요.'); return; }
    var name = 'blog-reel-' + stamp() + '.' + extOf(res.type);
    try {
      var file = new File([res.blob], name, { type: res.blob.type || 'video/mp4' });
      if (!navigator.canShare({ files: [file] })) { toast('공유가 안 돼요. 저장해서 올려 주세요.'); return; }
      navigator.share({ files: [file], title: '릴스' }).catch(function () {});
    } catch (e) {
      toast('공유를 시작하지 못했어요. 저장해서 올려 주세요.');
    }
  }

  function saveFirstPng() {
    if (!R.cuts.length) return;
    var keep = R.t;
    ensureFont(R.font).then(function () {
      drawFrame(0);
      try {
        canvas.toBlob(function (blob) {
          if (blob) {
            saveBlob(blob, 'blog-reel-cover-' + stamp() + '.png');
            toast('첫 컷을 PNG로 저장했어요');
          }
          drawPreview(keep);
        }, 'image/png');
      } catch (e) {
        toast('이미지를 저장하지 못했어요');
        drawPreview(keep);
      }
    });
  }

  /* ============================================================
     6) AI 자막 (Gemini 키가 있을 때만)
     ============================================================ */
  function aiPrompt(n) {
    return [
      '너는 인스타그램 릴스 편집자다. 아래 블로그 글을 9:16 세로 영상 ' + n + '컷의 자막으로 바꾼다.',
      '',
      '[제목]',
      R.title || '(없음)',
      '',
      '[본문]',
      String(R.body || '').slice(0, 3000),
      '',
      '[규칙]',
      '- captions 배열은 정확히 ' + n + '개.',
      '- 첫 컷은 후킹: 제목을 살려 12~24자, 숫자나 기간이 있으면 넣어 궁금하게.',
      '- 나머지 컷은 본문 핵심을 글 순서대로. 각 12~30자, 두 줄로 자연스럽게 읽히게.',
      '- 숫자·기간·대상·기관명은 글에 있는 그대로. 글에 없는 사실·수치·링크를 지어내지 마라.',
      '- 말투는 짧은 문장 "~요"체. 이모지·따옴표·해시태그 금지. 문장 끝 마침표는 생략.',
      '- 각 자막은 그 자체로 이해돼야 한다. "이것", "저것" 같은 지시어 금지.',
      '',
      '[출력] JSON만: {"captions":["...","..."]}'
    ].join('\n');
  }

  var AI_SCHEMA = {
    type: 'OBJECT',
    properties: { captions: { type: 'ARRAY', items: { type: 'STRING' } } },
    required: ['captions']
  };

  function aiCaptions() {
    if (!R.cuts.length) { toast('먼저 컷을 만들어 주세요'); return; }
    if (!BS.requireKey('AI로 자막을 다듬으려면 Gemini API 키가 필요해요. 무료 키를 1분이면 만들 수 있어요.')) return;
    var btn = $('#rAiBtn');
    if (btn) { btn.disabled = true; btn.textContent = '다듬는 중…'; }
    BS.setFoot('AI 자막 만드는 중');

    var n = R.cuts.length;
    var payload = {
      contents: [{ role: 'user', parts: [{ text: aiPrompt(n) }] }],
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 1200,
        responseMimeType: 'application/json',
        responseSchema: AI_SCHEMA,
        thinkingConfig: { thinkingBudget: 0 }
      }
    };

    BS.callGemini(BS.TEXT_MODEL, payload, 45000)
      .then(function (json) {
        var text = BS.extractText(json);
        var parsed = null;
        try { parsed = JSON.parse(text); } catch (e) {
          var a = text.indexOf('{'), b = text.lastIndexOf('}');
          if (a !== -1 && b > a) parsed = JSON.parse(text.slice(a, b + 1));
        }
        var caps = (parsed && parsed.captions) || [];
        if (!caps.length) throw new Error('자막이 비어 있어요');
        applyCaptions(caps);
        toast('AI 자막으로 바꿨어요');
      })
      .catch(function (err) {
        toast(BS.friendly(err, 'text'));
      })
      .then(function () {
        if (btn) { btn.disabled = false; btn.textContent = 'AI로 다듬기 ✨'; }
        BS.setFoot('준비됨');
      });
  }

  function applyCaptions(caps) {
    var prev = R.cuts;
    var list = [];
    for (var i = 0; i < Math.min(MAX_CUTS, caps.length); i++) {
      var text = fitCaption(String(caps[i] || '').replace(/^["'“”‘’]|["'“”‘’]$/g, ''));
      if (!text) continue;
      list.push({
        text: text,
        sec: (prev[i] && Number(prev[i].sec)) || R.sec,
        photoId: (prev[i] && prev[i].photoId) || null,
        hook: list.length === 0
      });
    }
    if (list.length < 2) { toast('자막을 2개 이상 받지 못했어요'); return; }
    var ready = R.photos.filter(function (p) { return p.ready; });
    for (var k = 0; k < list.length; k++) {
      if (!list[k].photoId && ready.length) list[k].photoId = ready[k % ready.length].id;
    }
    R.cuts = list;
    R.t = 0;
    showCards();
    renderCuts();
    drawPreview(0);
  }

  /* ============================================================
     7) 사진 고르기 모달
     ============================================================ */
  var pickIndex = -1;

  function openPicker(i) {
    pickIndex = i;
    var grid = $('#pickGrid');
    var cur = R.cuts[i] ? R.cuts[i].photoId : null;
    grid.innerHTML = R.photos.length
      ? R.photos.map(function (p) {
        return '<button type="button" class="pick" data-id="' + p.id + '">' +
          (p.thumb ? '<img src="' + p.thumb + '" alt="">' : '<span class="pick-wait">⏳</span>') +
          (p.id === cur ? '<i class="pick-on">✓</i>' : '') +
          '</button>';
      }).join('')
      : '<p class="hint">아직 사진이 없어요. 아래 <b>내 사진 올리기</b>로 넣어 주세요.</p>';
    $('#modalPhoto').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closePicker() {
    $('#modalPhoto').hidden = true;
    document.body.style.overflow = '';
  }

  function setCutPhoto(photoId) {
    if (pickIndex < 0 || !R.cuts[pickIndex]) { closePicker(); return; }
    R.cuts[pickIndex].photoId = photoId;
    var i = pickIndex;
    closePicker();
    renderCuts();
    seekCut(i);
  }

  /* ============================================================
     8) 화면 연결
     ============================================================ */
  function setCap(x, y, silent) {
    R.capX = Math.max(0, Math.min(1, x));
    R.capY = Math.max(0, Math.min(1, y));
    store.set(KEYS.capx, R.capX.toFixed(4));
    store.set(KEYS.capy, R.capY.toFixed(4));
    syncPosUI();
    if (!silent) drawPreview(R.t);
  }

  function syncPosUI() {
    var xr = $('#rCapX'), yr = $('#rCapY');
    var xv = Math.round(R.capX * 100), yv = Math.round(R.capY * 100);
    if (xr) xr.value = String(xv);
    if (yr) yr.value = String(yv);
    var xt = $('#rCapXV'), yt = $('#rCapYV');
    if (xt) xt.textContent = String(xv);
    if (yt) yt.textContent = String(yv);
  }

  function alignCap(kind) {
    if (kind === 'top') setCap(R.capX, posToY('top'));
    else if (kind === 'center') setCap(R.capX, posToY('center'));
    else if (kind === 'bottom') setCap(R.capX, posToY('bottom'));
    else if (kind === 'middle') setCap(0.5, R.capY);
    else setCap(0.5, posToY('bottom'));
  }

  function setSize(name, silent) {
    if (!SIZE_PX[name]) name = 'M';
    R.size = name;
    store.set(KEYS.size, name);
    $$('#rSizeSeg button').forEach(function (b) {
      var on = b.dataset.size === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    if (!silent) drawPreview(R.t);
  }

  function setFit(name, silent) {
    if (['blur', 'cover', 'contain'].indexOf(name) === -1) name = 'blur';
    R.fit = name;
    store.set(KEYS.fit, name);
    $$('#rFitSeg button').forEach(function (b) {
      var on = b.dataset.fit === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    if (!silent) { renderCuts(); drawPreview(R.t); }
  }

  function setFont(key) {
    if (!FONTS[key]) key = 'pretendard';
    R.font = key;
    store.set(KEYS.font, key);
    syncStyleUI();
    ensureFont(key).then(function (ok) {
      if (!ok) toast('이 글꼴을 불러오지 못해 기본 글꼴로 보여요');
      drawPreview(R.t);
    });
    drawPreview(R.t);  }

  function setOutline(px) {
    R.olWidth = Math.max(0, Math.min(16, Math.round(Number(px) || 0)));
    store.set(KEYS.olw, String(R.olWidth));
    syncStyleUI();
    drawPreview(R.t);
  }

  function setTextColor(hex) {
    if (!/^#[0-9a-f]{6}$/i.test(String(hex || ''))) return;
    R.textColor = hex;
    store.set(KEYS.tcolor, hex);
    syncStyleUI();
    drawPreview(R.t);
  }

  function setOlColor(hex) {
    if (!/^#[0-9a-f]{6}$/i.test(String(hex || ''))) return;
    R.olColor = hex;
    store.set(KEYS.olc, hex);
    syncStyleUI();
    drawPreview(R.t);
  }

  function setBoxMode(mode) {
    if (BOX_MODES.indexOf(mode) === -1) mode = 'soft';
    R.boxMode = mode;
    store.set(KEYS.box, mode);
    syncStyleUI();
    drawPreview(R.t);
  }

  function paintSwatches(boxSel, hex) {
    $$(boxSel + ' .swatch').forEach(function (b) {
      b.classList.toggle('active', String(b.dataset.color).toLowerCase() === String(hex).toLowerCase());
    });
    var picker = $(boxSel + ' .cpick');
    if (picker) picker.value = hex;
  }

  function syncStyleUI() {
    $$('#rFontGrid button').forEach(function (b) {
      var on = b.dataset.font === R.font;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    var sample = $('#rFontSample');
    if (sample) sample.style.fontFamily = fontFamily(R.font);

    paintSwatches('#rColorRow', R.textColor);
    paintSwatches('#rOlColorRow', R.olColor);

    $$('#rOutlineSeg button').forEach(function (b) {
      var on = Number(b.dataset.ol) === R.olWidth;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    var olr = $('#rOlRange');
    if (olr) olr.value = String(R.olWidth);
    var olv = $('#rOlV');
    if (olv) olv.textContent = R.olWidth ? String(R.olWidth) : '없음';

    $$('#rBoxSeg button').forEach(function (b) {
      var on = b.dataset.box === R.boxMode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  function buildFontGrid() {
    var box = $('#rFontGrid');
    if (!box) return;
    box.innerHTML = FONT_ORDER.map(function (key) {
      var f = FONTS[key];
      return '<button type="button" class="fontbtn" data-font="' + key + '" role="radio">' +
        '<span>' + esc(f.name) + '</span><i>' + esc(f.kind) + '</i></button>';
    }).join('');
  }

  function onFetch() {
    if (R.busy) return;
    var raw = $('#rUrl').value.trim();
    if (!raw) { toast('블로그 글 주소를 넣어 주세요'); $('#rUrl').focus(); return; }
    var info = parseNaver(raw);
    if (!info || !info.no) {
      setWarn('<b>글 주소를 확인해 주세요.</b>글 하나의 주소가 필요해요. 예) <code>https://blog.naver.com/아이디/223123456789</code><br>블로그 첫 화면 주소로는 글을 고를 수 없어요.');
      return;
    }
    setWarn('');
    var btn = $('#rFetch');
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span>글 읽는 중…';
    BS.setFoot('블로그 읽는 중');

    fetchPost(info).then(function (post) {
      R.url = 'https://blog.naver.com/' + info.id + '/' + info.no;
      R.title = post.title;
      R.body = post.body;
      $('#rTitle').value = post.title;
      $('#rBody').value = post.body;
      $('#rBodyCount').textContent = post.body.length + '/6000';
      showSource(post);
      toast('글을 가져왔어요 · 사진 ' + post.images.length + '장');
      return addBlogPhotos(post.images);
    }).then(function () {
      buildCuts(5);
      toast('5컷을 만들었어요 — 자막과 사진을 다듬어 보세요');
    }).catch(function (err) {
      setWarn('<b>' + esc((err && err.message) || '글을 가져오지 못했어요.') + '</b>' +
        '아래 <b>직접 넣기</b>를 열어 본문을 붙여넣으면 바로 컷을 만들 수 있어요.');
      var fold = $('#rFold');
      if (fold) fold.open = true;
    }).then(function () {
      btn.disabled = false;
      btn.innerHTML = '글·사진 가져오기 ⬇️';
      BS.setFoot('준비됨');
    });
  }

  function showSource(post) {
    var box = $('#rSrc');
    if (!box) return;
    box.hidden = false;
    $('#rSrcTitle').textContent = R.title;
    $('#rSrcMeta').textContent = '본문 ' + String(R.body).length + '자 · 사진 ' + (post ? post.images.length : 0) + '장';
  }

  function makeCutsFromManual() {
    var title = $('#rTitle').value.trim();
    var body = $('#rBody').value.trim();
    if (!body) { toast('본문을 붙여넣어 주세요'); $('#rBody').focus(); return; }
    R.title = title || '블로그 글';
    R.body = body;
    showSource({ images: R.photos });
    buildCuts(5);
    toast('5컷을 만들었어요');
    var cuts = $('#rCutsCard');
    if (cuts && cuts.scrollIntoView) cuts.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function bind() {
    var urlEl = $('#rUrl');
    if (!urlEl) return;

    $('#rFetch').addEventListener('click', onFetch);
    urlEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onFetch(); }
    });

    $('#rBody').addEventListener('input', function () {
      $('#rBodyCount').textContent = this.value.length + '/6000';
    });

    $('#rMakeCuts').addEventListener('click', makeCutsFromManual);

    $('#rFiles').addEventListener('change', function () {
      addFiles(this.files).then(function () {
        this.value = '';
        var ready = R.photos.filter(function (p) { return p.ready; });
        if (R.cuts.length) {
          for (var i = 0; i < R.cuts.length; i++) {
            if (!R.cuts[i].photoId && ready.length) R.cuts[i].photoId = ready[i % ready.length].id;
          }
          renderCuts();
          drawPreview(R.t);
        }
        if (ready.length) toast('사진 ' + ready.length + '장을 넣었어요');
      }.bind(this));
    });

    $('#rAutoBtn').addEventListener('click', function () {
      if (!R.title && !R.body) { toast('먼저 글을 넣어 주세요'); return; }
      var n = R.cuts.length || 5;
      var caps = autoCaptions(R.title, R.body, n);
      applyCaptions(caps);
      toast('자막을 다시 뽑았어요');
    });

    $('#rAiBtn').addEventListener('click', aiCaptions);

    $('#rAddCut').addEventListener('click', function () {
      if (R.cuts.length >= MAX_CUTS) { toast('컷은 ' + MAX_CUTS + '개까지예요'); return; }
      var ready = R.photos.filter(function (p) { return p.ready; });
      var p = ready.length ? ready[R.cuts.length % ready.length] : null;
      R.cuts.push({ text: '', sec: R.sec, photoId: p ? p.id : null, hook: false, fit: null, focus: null });
      R.cuts.forEach(function (c, k) { c.hook = k === 0; });
      renderCuts();
      seekCut(R.cuts.length - 1);
      var last = $('#rCutList').lastElementChild;
      if (last && last.querySelector) {
        var ta = last.querySelector('.cut-text');
        if (ta) ta.focus();
      }
    });

    $('#rCutList').addEventListener('click', function (e) {
      var cutEl = e.target.closest ? e.target.closest('.cut') : null;
      if (!cutEl) return;
      var i = Number(cutEl.dataset.i);
      if (!R.cuts[i]) return;

      var fb = e.target.closest('.fitbtn');
      if (fb) {
        if (fb.dataset.fit) R.cuts[i].fit = fb.dataset.fit;
        else if (fb.dataset.focus) R.cuts[i].focus = fb.dataset.focus;
        renderCuts();
        seekCut(i);
        return;
      }

      var act = e.target.closest('[data-act]');
      if (act && act.tagName === 'BUTTON') {
        var kind = act.dataset.act;
        if (kind === 'photo') { openPicker(i); return; }
        if (kind === 'del') {
          if (R.cuts.length <= 2) { toast('컷은 2개 이상 필요해요'); return; }
          R.cuts.splice(i, 1);
          R.cuts.forEach(function (c, k) { c.hook = k === 0; });
          renderCuts();
          seekCut(Math.min(i, R.cuts.length - 1));
          return;
        }
        if (kind === 'up') { moveCut(i, -1); return; }
        if (kind === 'down') { moveCut(i, 1); return; }
        if (kind === 'dup') { dupCut(i); return; }
      }

      // 카드를 누르면 그 컷으로 미리보기 이동 (자막·외곽선·글꼴 결과를 바로 확인)
      if (act && act.dataset.act === 'text' && e.target.tagName === 'TEXTAREA') {
        seekCut(i);
        return;
      }
      if (e.target.tagName === 'INPUT') { seekCut(i); return; }
      seekCut(i);
    });

    $('#rCutList').addEventListener('input', function (e) {
      var cutEl = e.target.closest ? e.target.closest('.cut') : null;
      if (!cutEl) return;
      var i = Number(cutEl.dataset.i);
      if (!R.cuts[i]) return;

      if (e.target.classList && e.target.classList.contains('cut-text')) {
        R.cuts[i].text = e.target.value;
        drawPreview(cutPreviewTime(i));
        return;
      }

      if (e.target.dataset.act === 'sec') {
        var sec = Math.max(SEC_MIN, Math.min(SEC_MAX, Number(e.target.value) || R.sec));
        R.cuts[i].sec = sec;
        R.sec = sec;
        store.set(KEYS.sec, String(sec));
        var val = cutEl.querySelector('.cut-sec-val');
        if (val) val.textContent = sec.toFixed(1) + '초';
        var durEl = cutEl.querySelector('.cut-dur');
        if (durEl) durEl.textContent = sec.toFixed(1) + '초';
        var badge = $('#rDurBadge');
        if (badge) badge.textContent = '총 ' + totalDur().toFixed(1) + '초 · ' + R.cuts.length + '컷';
        var keep = Math.min(R.t, Math.max(0, totalDur() - 0.001));
        drawPreview(keep);
      }
    });

    $('#rPlay').addEventListener('click', playPreview);

    /* --- 자막 드래그 (마우스·터치) --- */
    function stagePt(e) {
      var r = canvas.getBoundingClientRect();
      return { x: (e.clientX - r.left) / Math.max(1, r.width), y: (e.clientY - r.top) / Math.max(1, r.height) };
    }

    var drag = { on: false, moved: false, x0: 0, y0: 0, cx0: 0, cy0: 0 };
    var swallow = false;

    function capClamp(x, y) {
      x = Math.max(0.06, Math.min(0.94, x));
      y = Math.max(0.08, Math.min(0.95, y));
      if (Math.abs(x - 0.5) < 0.018) x = 0.5;
      if (Math.abs(y - 0.5) < 0.018) y = 0.5;
      return [x, y];
    }

    canvas.addEventListener('pointerdown', function (e) {
      if (!R.cuts.length) return;
      if (e.button != null && e.button !== 0) return;
      stopPreview();
      var p = stagePt(e);
      drag.on = true; drag.moved = false;
      drag.x0 = p.x; drag.y0 = p.y;
      drag.cx0 = R.capX; drag.cy0 = R.capY;
      R.dragging = true;
      canvas.classList.add('dragging');
      try { canvas.setPointerCapture(e.pointerId); } catch (er) {}
    });

    canvas.addEventListener('pointermove', function (e) {
      if (!drag.on) return;
      var rect = canvas.getBoundingClientRect();
      var p = stagePt(e);
      if (!drag.moved) {
        var dpx = Math.abs((p.x - drag.x0) * rect.width) + Math.abs((p.y - drag.y0) * rect.height);
        if (dpx < 6) return;   // 이 정도면 아직 탭으로 본다
        drag.moved = true;
      }
      var v = capClamp(drag.cx0 + (p.x - drag.x0), drag.cy0 + (p.y - drag.y0));
      R.capX = v[0]; R.capY = v[1];
      syncPosUI();
      drawPreview(R.t);
    });

    function endDrag(e) {
      if (!drag.on) return;
      drag.on = false;
      R.dragging = false;
      canvas.classList.remove('dragging');
      store.set(KEYS.capx, R.capX.toFixed(4));
      store.set(KEYS.capy, R.capY.toFixed(4));
      swallow = drag.moved;
      drawPreview(R.t);
      if (e && e.pointerId != null) { try { canvas.releasePointerCapture(e.pointerId); } catch (er) {} }
    }
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    canvas.addEventListener('click', function () {
      if (swallow) { swallow = false; return; }
      playPreview();
    });

    var capX = $('#rCapX'), capY = $('#rCapY');
    if (capX) capX.addEventListener('input', function () { setCap(Number(this.value) / 100, R.capY); });
    if (capY) capY.addEventListener('input', function () { setCap(R.capX, Number(this.value) / 100); });
    var alignRow = $('.alignrow');
    if (alignRow) {
      alignRow.addEventListener('click', function (e) {
        var b = e.target.closest('button');
        if (b) alignCap(b.dataset.align);
      });
    }
    var capReset = $('#rCapReset');
    if (capReset) capReset.addEventListener('click', function () { alignCap('reset'); toast('자막 위치를 초기화했어요'); });

    $('#rSizeSeg').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (b) setSize(b.dataset.size);
    });

    var fontGrid = $('#rFontGrid');
    if (fontGrid) {
      fontGrid.addEventListener('click', function (e) {
        var b = e.target.closest('button');
        if (b && b.dataset.font) setFont(b.dataset.font);
      });
    }

    var colorRow = $('#rColorRow');
    if (colorRow) {
      colorRow.addEventListener('click', function (e) {
        var b = e.target.closest('.swatch');
        if (b) setTextColor(b.dataset.color);
      });
    }
    var textColor = $('#rTextColor');
    if (textColor) textColor.addEventListener('input', function () { setTextColor(this.value); });

    var olSeg = $('#rOutlineSeg');
    if (olSeg) {
      olSeg.addEventListener('click', function (e) {
        var b = e.target.closest('button');
        if (b) setOutline(Number(b.dataset.ol));
      });
    }
    var olRange = $('#rOlRange');
    if (olRange) olRange.addEventListener('input', function () { setOutline(Number(this.value)); });

    var olColorRow = $('#rOlColorRow');
    if (olColorRow) {
      olColorRow.addEventListener('click', function (e) {
        var b = e.target.closest('.swatch');
        if (b) setOlColor(b.dataset.color);
      });
    }
    var olColor = $('#rOlColor');
    if (olColor) olColor.addEventListener('input', function () { setOlColor(this.value); });

    var boxSeg = $('#rBoxSeg');
    if (boxSeg) {
      boxSeg.addEventListener('click', function (e) {
        var b = e.target.closest('button');
        if (b) setBoxMode(b.dataset.box);
      });
    }

    var fitSeg = $('#rFitSeg');
    if (fitSeg) {
      fitSeg.addEventListener('click', function (e) {
        var b = e.target.closest('button');
        if (b) setFit(b.dataset.fit);
      });
    }

    $('#rZoom').addEventListener('change', function () {
      R.zoom = this.checked;
      store.set(KEYS.zoom, this.checked ? '1' : '0');
      drawPreview(R.t);
    });

    $('#rExport').addEventListener('click', exportVideo);
    $('#rDownload').addEventListener('click', downloadResult);
    $('#rShare').addEventListener('click', shareResult);
    $('#rPng').addEventListener('click', saveFirstPng);

    // 사진 고르기 모달
    $('#pickClose').addEventListener('click', closePicker);
    $('#modalPhoto').addEventListener('click', function (e) {
      if (e.target === $('#modalPhoto')) closePicker();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !$('#modalPhoto').hidden) closePicker();
    });
    $('#pickGrid').addEventListener('click', function (e) {
      var b = e.target.closest('.pick');
      if (b) setCutPhoto(b.dataset.id);
    });
    $('#pickNone').addEventListener('click', function () { setCutPhoto(null); });
    $('#pickFileBtn').addEventListener('click', function () { $('#pickFile').click(); });
    $('#pickFile').addEventListener('change', function () {
      var self = this;
      addFiles(this.files).then(function (added) {
        self.value = '';
        if (added.length && pickIndex >= 0 && R.cuts[pickIndex]) {
          setCutPhoto(added[0].id);
        } else {
          closePicker();
        }
      });
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden && R.busy) toast('화면을 벗어나면 녹화가 멈출 수 있어요');
    });
  }

  function init() {
    var panel = $('#panel-reel');
    if (!panel) return;
    canvas = $('#rCanvas');
    if (!canvas) return;
    canvas.width = W;
    canvas.height = H;
    ctx = canvas.getContext('2d');

    buildFontGrid();
    setSize(R.size, true);
    setFit(R.fit, true);
    $('#rZoom').checked = R.zoom;
    syncPosUI();
    syncStyleUI();

    bind();
    updateTime();
    drawPreview(0);
    updateFormat();
    showCards();

    // 기본 글꼴을 미리 받아 두면 첫 미리보기부터 선택한 글꼴로 보인다
    ensureFont(R.font).then(function () { drawPreview(R.t); });
    ensureFont('notosans');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
