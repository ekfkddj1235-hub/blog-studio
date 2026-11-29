/* ============================================================
   블로그 스튜디오 — 원고봇 + AI 사진 생성기
   모든 요청은 브라우저에서 사용자의 Gemini API 키로 직접 나갑니다.
   (서버 없음 · API 키는 localStorage 에만 저장)
   ============================================================ */
(function () {
  'use strict';

  /* ---------------- 기본 상수 ---------------- */
  var API_BASE = 'https://generativelanguage.googleapis.com';
  var TEXT_MODEL = 'gemini-2.5-flash';
  var IMAGE_MODELS = [
    'gemini-2.5-flash-image',
    'gemini-2.5-flash-image-preview',
    'gemini-2.0-flash-preview-image-generation'
  ];

  var STORE = {
    key: 'bs.apiKey',
    style: 'bs.style',
    len: 'bs.len',
    ratio: 'bs.ratio',
    refine: 'bs.refine',
    fallback: 'bs.fallback'
  };

  var STYLES = {
    deal: {
      name: '핫딜·지원금',
      guide: [
        '정보형 안내 글. 누가 받을 수 있는지(대상), 얼마인지(혜택), 언제까지인지(기간), 어떻게 신청하는지(방법·준비물)를 빠짐없이 정리해.',
        '첫 문단에서 핵심 혜택을 한 줄로 요약하고, 중간에 확인 순서를 번호로 정리해.',
        '확인되지 않은 금액·마감일은 절대 지어내지 말고 "공식 안내에서 확인"이라고 써. 과장·낚시 표현 금지.'
      ].join(' ')
    },
    parent: {
      name: '육아 정보',
      guide: [
        '아이를 키우는 사람이 읽는 따뜻하고 실용적인 글. 같은 처지의 사람에게 말하듯 편하게.',
        '실제로 해볼 수 있는 팁을 3개 이상, 준비물·시간대·주의점 같은 구체적인 디테일과 함께.',
        '아이마다 다르다는 점을 존중하고, 훈육·건강 관련 단정은 피하고 필요하면 전문가 상담을 안내해.'
      ].join(' ')
    },
    broadcast: {
      name: '방송·예능',
      guide: [
        '방송을 본 사람이 함께 이야기하는 리뷰·요약 글. 출연자와 장면을 짚되 사적인 평가는 삼가.',
        '스포일러가 될 만한 결말은 "결말 포함" 표시를 하고, 재미있었던 포인트 위주로.',
        '방송일에 대한 확실한 정보가 없으면 추측해서 쓰지 말고 방송사 안내를 확인하라고 해.'
      ].join(' ')
    },
    free: {
      name: '자유 주제',
      guide: [
        '일상 에세이 톤. 경험과 생각을 자연스럽게 풀어내고, 읽는 사람이 공감할 장면을 하나 이상.',
        '문장은 짧게, 감정은 구체적인 장면으로 보여줘. 교훈을 억지로 붙이지 말 것.'
      ].join(' ')
    }
  };

  var LENGTHS = {
    short: { label: '짧게', range: '700~900자', words: '짧게' },
    normal: { label: '보통', range: '1,200~1,600자', words: '보통' },
    long: { label: '길게', range: '2,000~2,600자', words: '길게' }
  };

  var RATIOS = {
    '1:1': { w: 1080, h: 1080, api: '1:1', label: '1:1 정사각', prompt: 'Square 1:1 composition, centered subject.' },
    '4:3': { w: 1200, h: 900, api: '4:3', label: '4:3 블로그', prompt: 'Horizontal 4:3 composition, wide blog header framing.' },
    '9:16': { w: 1080, h: 1920, api: '9:16', label: '9:16 릴스', prompt: 'Vertical 9:16 composition, tall framing with space at top and bottom.' }
  };

  var MARKER_RE = /\[사진\s*([1-4])\]/g;

  /* ---------------- 작은 도구들 ---------------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var store = {
    get: function (k, d) {
      try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; }
    },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2200);
  }

  function setFoot(text) {
    var el = $('#footState');
    if (el) el.textContent = text;
  }

  /* ---------------- 상태 ---------------- */
  var state = {
    style: store.get(STORE.style, 'deal'),
    len: store.get(STORE.len, 'normal'),
    ratio: store.get(STORE.ratio, '4:3'),
    post: null,          // { title, body, hashtags, imagePrompts }
    image: null,         // { url, blob, remote, model, ratio, prompt, width, height }
    busyWriter: false,
    busyImage: false
  };

  /* ---------------- API 키 ---------------- */
  function getKey() { return (store.get(STORE.key, '') || '').trim(); }

  function refreshKeyUI() {
    var has = !!getKey();
    $('#keyDot').className = 'dot ' + (has ? 'on' : 'off');
    $('#keyBtnText').textContent = has ? '키 연결됨' : 'API 키';
    $('#keyBtn').setAttribute('aria-label', has ? 'Gemini API 키가 연결되어 있어요. 눌러서 관리' : 'Gemini API 키 설정');
  }

  function openKeyModal(lead) {
    $('#keyLead').textContent = lead || '무료 키를 1분이면 만들 수 있어요.';
    var input = $('#keyInput');
    input.value = getKey();
    input.type = 'password';
    $('#keyShow').textContent = '보기';
    $('#keyShow').setAttribute('aria-pressed', 'false');
    $('#modalKey').hidden = false;
    document.body.style.overflow = 'hidden';
    setTimeout(function () { input.focus(); }, 30);
  }

  function closeKeyModal() {
    $('#modalKey').hidden = true;
    document.body.style.overflow = '';
  }

  function saveKey() {
    var v = $('#keyInput').value.replace(/\s+/g, '');
    if (!v) { toast('키를 붙여넣어 주세요'); return; }
    if (v.length < 20) { toast('키가 짧아요. AIza… 전체를 붙여넣어 주세요'); return; }
    store.set(STORE.key, v);
    refreshKeyUI();
    $('#keyInput').value = v;
    closeKeyModal();
    resetEmpty();
    toast('키를 이 브라우저에 저장했어요');
  }

  var EMPTY_HTML = '<p>아직 원고가 없어요.<br>스타일을 고르고 메모를 적은 뒤 <b>원고 만들기</b>를 눌러보세요.</p>';

  function resetEmpty() {
    var el = $('#writerEmpty');
    if (!el) return;
    if (getKey()) { el.innerHTML = EMPTY_HTML; return; }
    el.innerHTML = '<p><b>먼저 내 Gemini API 키를 연결해 주세요.</b><br>무료 키 하나면 원고와 사진을 모두 만들 수 있어요.<br>키는 이 브라우저에만 저장됩니다.</p>' +
      '<button class="btn primary block" type="button" id="emptyKeyBtn">무료 키 연결하기</button>';
    var b = $('#emptyKeyBtn');
    if (b) b.addEventListener('click', function () { openKeyModal(); });
  }

  function requireKey(lead) {
    if (getKey()) return true;
    openKeyModal(lead);
    return false;
  }

  /* ---------------- 네트워크 ---------------- */
  function fetchWithTimeout(url, opts, ms) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = null;
    var o = Object.assign({}, opts || {});
    if (ctrl) {
      o.signal = ctrl.signal;
      timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms || 60000);
    }
    return fetch(url, o).then(function (res) {
      if (timer) clearTimeout(timer);
      return res;
    }, function (err) {
      if (timer) clearTimeout(timer);
      var e = new Error(err && err.name === 'AbortError' ? '응답이 너무 늦어요. 잠시 뒤 다시 시도해 주세요.' : '네트워크에 연결하지 못했어요. 연결을 확인해 주세요.');
      e.network = true;
      throw e;
    });
  }

  function apiError(status, json, raw) {
    var msg = (json && json.error && json.error.message) || raw || '';
    var e = new Error(msg || ('요청이 실패했어요 (' + status + ')'));
    e.status = status;
    e.detail = msg;
    return e;
  }

  function callGemini(model, payload, timeout) {
    var key = getKey();
    var url = API_BASE + '/v1beta/models/' + model + ':generateContent?key=' + encodeURIComponent(key);
    return fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }, timeout || 60000).then(function (res) {
      return res.text().then(function (txt) {
        var json = null;
        try { json = txt ? JSON.parse(txt) : null; } catch (e) { json = null; }
        if (!res.ok) throw apiError(res.status, json, txt);
        if (!json) throw new Error('응답을 이해하지 못했어요. 다시 시도해 주세요.');
        return json;
      });
    });
  }

  function friendly(err, kind) {
    if (!err) return '알 수 없는 오류가 났어요.';
    if (err.network) return err.message;
    var m = String(err.detail || err.message || '');
    if (err.status === 400 && /API key not valid|API_KEY_INVALID|invalid api key/i.test(m)) {
      return 'API 키가 올바르지 않아요. 키를 다시 확인해 주세요.';
    }
    if (err.status === 401) return 'API 키 인증에 실패했어요. 키를 다시 확인해 주세요.';
    if (err.status === 403) {
      return kind === 'image'
        ? '이 키로는 이미지 생성 모델을 쓸 수 없어요(무료 제공 제한). 아래 대체 생성기를 켜 보세요.'
        : '이 키로는 이 모델을 쓸 수 없어요(권한·지역 제한).';
    }
    if (err.status === 429) {
      return kind === 'image'
        ? '무료 이미지 생성 한도를 넘었어요. 잠시 뒤 다시 시도하거나 아래 대체 생성기를 켜 보세요.'
        : '무료 사용량 한도를 넘었어요. 1~2분 뒤 다시 시도해 주세요.';
    }
    if (err.status === 404) return '이 모델을 지금 쓸 수 없어요. 잠시 뒤 다시 시도해 주세요.';
    if (err.status === 500 || err.status === 503) return 'Google 쪽이 잠시 불안정해요. 조금 뒤 다시 시도해 주세요.';
    if (m && m.length < 160) return m;
    return '요청이 실패했어요. 잠시 뒤 다시 시도해 주세요.';
  }

  /* ---------------- 원고 프롬프트 ---------------- */
  var WRITER_SCHEMA = {
    type: 'OBJECT',
    properties: {
      title: { type: 'STRING' },
      body: { type: 'STRING' },
      hashtags: { type: 'ARRAY', items: { type: 'STRING' } },
      imagePrompts: { type: 'ARRAY', items: { type: 'STRING' } }
    },
    required: ['title', 'body', 'hashtags', 'imagePrompts']
  };

  function writerPrompt(style, keyword, len) {
    var s = STYLES[style] || STYLES.free;
    var L = LENGTHS[len] || LENGTHS.normal;
    return [
      '너는 한국 블로그 편집자다. 아래 조건에 맞는 네이버 블로그 원고를 JSON 하나로만 출력해라.',
      '',
      '[주제 / 메모]',
      keyword,
      '',
      '[스타일: ' + s.name + ']',
      s.guide,
      '',
      '[분량] 본문 ' + L.range + ' (공백 포함). ' + (len === 'short' ? '짧고 핵심만.' : len === 'long' ? '충분히 자세하게.' : '읽기 편한 호흡으로.'),
      '',
      '[제목 규칙]',
      '- 37자 이내(공백 포함). 36자를 넘기지 마라. 이모지 1개까지 허용.',
      '- 기간·대상·숫자 같은 구체 정보나 궁금증을 자극하는 표현으로 클릭하고 싶게.',
      '- "충격", "경악", "무조건" 같은 자극·과장 표현과 확인되지 않은 사실 금지.',
      '',
      '[본문 규칙]',
      '- 모바일 가독성: 한 문단 2~3줄, 문단 사이는 빈 줄 하나로 구분.',
      '- 소제목은 "#", "##" 같은 마크다운 기호 대신 "▶ " 또는 "1) " 형태로 쓴다.',
      '- 이모지는 문단당 최대 1개.',
      '- 확인되지 않은 수치·날짜·연락처·링크를 지어내지 마라. 모르면 "자세한 내용은 공식 안내를 확인하세요"로 안내.',
      '- 사진이 들어갈 자리에 [사진1], [사진2], [사진3], [사진4]를 글 흐름에 맞게 순서대로, 각각 한 번씩만, 독립된 줄에 넣는다.',
      '- 마지막은 짧은 마무리 한두 문장.',
      '',
      '[해시태그]',
      '- "#"을 붙여 8~10개. 실제로 검색할 만한 단어 위주.',
      '',
      '[imagePrompts]',
      '- 정확히 4개. imagePrompts[0]은 [사진1] 자리, [1]은 [사진2], [2]는 [사진3], [3]은 [사진4] 자리.',
      '- 각 항목은 영어 이미지 생성 프롬프트 한 문장(35단어 이내). 사실적인 사진 스타일, 인물 얼굴이 크게 나오지 않게, 이미지 안에 글자·로고·워터마크 없음(no text, no letters, no watermark).',
      '- 그 자리 문단의 장면을 구체적으로 묘사(장소·사물·빛·분위기).',
      '',
      '[출력] JSON만. 코드블록·설명·인사말 금지. 형식:',
      '{"title":"...","body":"...","hashtags":["#..."],"imagePrompts":["...","...","...","..."]}'
    ].join('\n');
  }

  function extractText(json) {
    var cands = (json && json.candidates) || [];
    if (!cands.length) return '';
    var parts = (cands[0].content && cands[0].content.parts) || [];
    return parts.map(function (p) { return p.text || ''; }).join('').trim();
  }

  function parseJsonLoose(text) {
    if (!text) throw new Error('빈 응답이 왔어요. 다시 시도해 주세요.');
    var t = text.trim();
    t = t.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    try { return JSON.parse(t); } catch (e) {}
    var a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a !== -1 && b > a) {
      try { return JSON.parse(t.slice(a, b + 1)); } catch (e2) {}
    }
    throw new Error('응답 형식이 예상과 달랐어요. 다시 시도해 주세요.');
  }

  function clipChars(str, max) {
    var arr = Array.from(String(str || ''));
    if (arr.length <= max) return { text: arr.join(''), clipped: false };
    return { text: arr.slice(0, max - 1).join('') + '…', clipped: true };
  }

  function normalizeMarkers(body) {
    var out = String(body || '').replace(/\r\n/g, '\n').trim();
    for (var i = 1; i <= 4; i++) {
      var tag = '[사진' + i + ']';
      var parts = out.split(tag);
      if (parts.length > 2) out = parts[0] + tag + parts.slice(1).join('');
      if (parts.length === 1) {
        var paras = out.split(/\n{2,}/);
        var idx = Math.min(paras.length, Math.max(1, Math.round(paras.length * i / 5)));
        paras.splice(idx, 0, tag);
        out = paras.join('\n\n');
      }
    }
    return out.replace(/\n{3,}/g, '\n\n');
  }

  function normalizePost(raw) {
    var title = String(raw && raw.title || '').replace(/\s+/g, ' ').trim();
    if (!title) title = '제목을 만들지 못했어요';
    var t = clipChars(title, 37);
    var body = normalizeMarkers(raw && raw.body || '');
    var tags = (raw && raw.hashtags) || [];
    if (!Array.isArray(tags)) tags = String(tags).split(/[\s,]+/);
    tags = tags.map(function (x) { return String(x).trim(); })
      .filter(Boolean)
      .map(function (x) { return x.charAt(0) === '#' ? x : '#' + x; })
      .slice(0, 12);
    var prompts = (raw && raw.imagePrompts) || [];
    if (!Array.isArray(prompts)) prompts = [];
    prompts = prompts.map(function (p) { return String(p || '').trim(); });
    while (prompts.length < 4) {
      prompts.push('A clean, bright lifestyle photo that fits this blog paragraph. No text, no letters, no watermark.');
    }
    return { title: t.text, titleClipped: t.clipped, body: body, hashtags: tags, imagePrompts: prompts.slice(0, 4) };
  }

  /* ---------------- 원고 생성 ---------------- */
  function generatePost() {
    if (state.busyWriter) return;
    if (!requireKey('원고를 만들려면 Gemini API 키가 필요해요. 아래 3단계로 1분이면 무료로 만들 수 있어요.')) return;

    var kw = $('#kw').value.trim();
    if (!kw) { toast('키워드나 메모를 먼저 적어 주세요'); $('#kw').focus(); return; }

    var btn = $('#genBtn');
    state.busyWriter = true;
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span>원고 쓰는 중…';
    setFoot('원고 생성 중');

    var payload = {
      contents: [{ role: 'user', parts: [{ text: writerPrompt(state.style, kw, state.len) }] }],
      generationConfig: {
        temperature: 0.85,
        maxOutputTokens: 4096,
        responseMimeType: 'application/json',
        responseSchema: WRITER_SCHEMA,
        thinkingConfig: { thinkingBudget: 0 }
      }
    };

    callGemini(TEXT_MODEL, payload, 60000)
      .catch(function (err) {
        // thinking 설정을 모르는 모델·버전이면 한 번만 빼고 재시도
        if (err.status === 400 && /thinking/i.test(String(err.detail || err.message || ''))) {
          delete payload.generationConfig.thinkingConfig;
          return callGemini(TEXT_MODEL, payload, 60000);
        }
        throw err;
      })
      .then(function (json) {
        var text = extractText(json);
        if (!text) {
          var fr = json && json.candidates && json.candidates[0] && json.candidates[0].finishReason;
          throw new Error(fr === 'MAX_TOKENS' ? '원고가 너무 길어 잘렸어요. 분량을 줄여 다시 시도해 주세요.' : '원고가 비어 있어요. 다시 시도해 주세요.');
        }
        return normalizePost(parseJsonLoose(text));
      })
      .then(function (post) {
        state.post = post;
        renderPost(post);
        setFoot('원고 완성');
        toast('원고를 만들었어요');
      })
      .catch(function (err) {
        setFoot('오류');
        toast(friendly(err, 'text'));
      })
      .then(function () {
        state.busyWriter = false;
        btn.disabled = false;
        btn.innerHTML = '원고 만들기 ✨';
      });
  }

  /* ---------------- 원고 렌더 ---------------- */
  function bodyWithMarkers(text) {
    return esc(text).replace(/\[사진\s*([1-4])\]/g, function (m, n) {
      return '<span class="marker">📷 사진 ' + n + '</span>';
    });
  }

  function renderPost(post) {
    $('#resultCard').hidden = false;
    $('#writerEmpty').hidden = true;

    $('#outMeta').textContent = (STYLES[state.style] ? STYLES[state.style].name : '') + ' · ' + LENGTHS[state.len].label;
    $('#outTitle').textContent = post.title;
    $('#outTitleLen').textContent = Array.from(post.title).length + '자' + (post.titleClipped ? ' (37자에 맞춰 줄였어요)' : '');

    var body = $('#outBody');
    body.innerHTML = bodyWithMarkers(post.body);

    // 해시태그
    var tags = $('#outTags');
    tags.innerHTML = post.hashtags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('')
      || '<span class="hint">해시태그가 없어요</span>';

    // 사진 프롬프트
    var list = $('#shotList');
    list.innerHTML = post.imagePrompts.map(function (p, i) {
      return '<li class="shot">' +
        '<span class="shot-badge">사진 ' + (i + 1) + '</span>' +
        '<span class="shot-text" title="' + esc(p) + '">' + esc(p) + '</span>' +
        '<button class="shot-go" type="button" data-idx="' + i + '">이 장면 이미지</button>' +
        '</li>';
    }).join('');

    // 폰 미리보기 다시 그리기
    renderPhone(post);
    $('#resultCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderPhone(post) {
    var screen = $('#phoneScreen');
    var html = '<h4>' + esc(post.title) + '</h4>';
    var chunks = post.body.split(/\[사진\s*([1-4])\]/);
    chunks.forEach(function (chunk, idx) {
      if (idx % 2 === 1) {
        html += '<div class="pv-photo">사진 ' + esc(chunk) + ' 자리</div>';
        return;
      }
      var paras = chunk.split(/\n{2,}/).map(function (p) { return p.trim(); }).filter(Boolean);
      paras.forEach(function (p) {
        if (/^(▶|1\)|2\)|3\)|4\)|5\))/.test(p)) html += '<p class="pv-sec">' + esc(p) + '</p>';
        else html += '<p>' + esc(p) + '</p>';
      });
    });
    screen.innerHTML = html;
    screen.scrollTop = 0;
  }

  /* ---------------- 사진 탭 연동 ---------------- */
  function openPhotoWith(index) {
    if (!state.post) return;
    var prompt = state.post.imagePrompts[index] || '';
    switchTab('photo');
    $('#pPrompt').value = prompt;
    $('#pCount').textContent = prompt.length + '/800';
    var chip = $('#pFrom');
    chip.hidden = false;
    chip.textContent = '사진 ' + (index + 1) + ' 프롬프트를 가져왔어요 · 비율 4:3';
    setRatio('4:3', true);
    $('#imgResult').hidden = true;
    $('#imgWarn').hidden = true;
    setTimeout(function () {
      $('#pPrompt').scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('#pPrompt').focus({ preventScroll: true });
    }, 120);
    toast('사진 ' + (index + 1) + ' 프롬프트를 옮겼어요');
  }

  /* ---------------- 사진 생성 ---------------- */
  function ratioSpec(ratio) { return RATIOS[ratio] || RATIOS['4:3']; }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('이미지를 읽지 못했어요.')); };
      img.src = src;
    });
  }

  function cropToRatio(src, ratio) {
    var spec = ratioSpec(ratio);
    return loadImage(src).then(function (img) {
      var w = spec.w, h = spec.h;
      var canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      var scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
      var dw = img.naturalWidth * scale, dh = img.naturalHeight * scale;
      ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      return new Promise(function (resolve) {
        canvas.toBlob(function (blob) { resolve({ blob: blob, url: canvas.toDataURL('image/jpeg', 0.92), w: w, h: h }); }, 'image/jpeg', 0.92);
      });
    });
  }

  function findInlineImage(json) {
    var cand = json && json.candidates && json.candidates[0];
    var parts = (cand && cand.content && cand.content.parts) || [];
    for (var i = 0; i < parts.length; i++) {
      var inline = parts[i].inlineData || parts[i].inline_data;
      if (inline && inline.data) {
        var mime = inline.mimeType || inline.mime_type || 'image/png';
        return 'data:' + mime + ';base64,' + inline.data;
      }
    }
    return '';
  }

  function geminiImage(prompt, ratio) {
    var spec = ratioSpec(ratio);
    var full = prompt + '\n\n' + spec.prompt + ' Photorealistic, natural light, no text, no letters, no watermark, no logo.';
    var idx = 0;

    function attempt() {
      if (idx >= IMAGE_MODELS.length) {
        var e = new Error('이미지 생성 모델을 쓸 수 없어요.');
        e.status = 404;
        throw e;
      }
      var model = IMAGE_MODELS[idx++];
      var cfg = { responseModalities: ['IMAGE'] };
      if (/gemini-2\.5/.test(model)) cfg.imageConfig = { aspectRatio: ratioSpec(ratio).api };
      var payload = {
        contents: [{ role: 'user', parts: [{ text: full }] }],
        generationConfig: cfg
      };
      return callGemini(model, payload, 90000).then(function (json) {
        var dataUrl = findInlineImage(json);
        if (!dataUrl) {
          var cand = json && json.candidates && json.candidates[0];
          var fr = cand && cand.finishReason;
          var e = new Error(fr === 'SAFETY' || (cand && cand.finishReason === 'IMAGE_SAFETY')
            ? '이 프롬프트는 이미지로 만들 수 없다고 판단됐어요. 표현을 바꿔 보세요.'
            : '이미지가 응답에 없어요. 다시 시도해 주세요.');
          if (fr === 'SAFETY' || fr === 'IMAGE_SAFETY') { e.status = 400; e.safety = true; }
          throw e;
        }
        return { dataUrl: dataUrl, model: model };
      }, function (err) {
        if (err && err.status === 404 && idx < IMAGE_MODELS.length) return attempt();
        if (err && err.status === 400 && /imageConfig|aspect/i.test(String(err.detail || '')) && idx < IMAGE_MODELS.length) return attempt();
        throw err;
      });
    }
    return attempt();
  }

  function pollinationsUrl(prompt, ratio) {
    var spec = ratioSpec(ratio);
    var seed = Math.floor(Math.random() * 1000000);
    return 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) +
      '?width=' + spec.w + '&height=' + spec.h + '&seed=' + seed + '&nologo=true&model=flux';
  }

  function freeImage(prompt, ratio) {
    var url = pollinationsUrl(prompt, ratio);
    return fetchWithTimeout(url, { method: 'GET', cache: 'no-store', mode: 'cors' }, 90000)
      .then(function (res) {
        if (!res.ok) {
          var e = new Error('대체 생성기가 응답하지 않았어요 (' + res.status + ')');
          e.status = res.status;
          throw e;
        }
        return res.blob();
      })
      .then(function (blob) {
        if (!blob || !/^image\//.test(blob.type || '')) throw new Error('이미지가 아니라 다른 응답이 왔어요.');
        return URL.createObjectURL(blob);
      })
      .catch(function (err) {
        if (err && err.network) err.network = false; // 아래에서 이미지 직접 로드로 한 번 더 시도
        if (err && (err.status === 404 || err.status === 500)) throw err;
        // CORS·타임아웃 등: <img> 로 직접 받아 보여주기 (저장은 새 창/길게 누르기)
        return url;
      });
  }

  function setWarn(html) {
    var warn = $('#imgWarn');
    if (!html) { warn.hidden = true; warn.innerHTML = ''; return; }
    warn.hidden = false;
    warn.innerHTML = html;
  }

  function setBusyImage(busy, label) {
    var btn = $('#imgBtn');
    state.busyImage = busy;
    btn.disabled = busy;
    btn.innerHTML = busy ? '<span class="spin"></span>' + (label || '만드는 중…') : '사진 만들기 🎨';
    setFoot(busy ? '사진 생성 중' : '준비됨');
  }

  function generateImage(useFreeFirst) {
    if (state.busyImage) return;
    var prompt = $('#pPrompt').value.trim();
    if (!prompt) { toast('프롬프트를 적어 주세요'); $('#pPrompt').focus(); return; }

    var forceFree = useFreeFirst === true || $('#pFallback').checked;
    if (!forceFree && !requireKey('사진을 만들려면 Gemini API 키가 필요해요. 아래 3단계로 1분이면 무료로 만들 수 있어요.')) return;

    var ratio = state.ratio;
    setWarn('');
    $('#imgResult').hidden = true;
    setBusyImage(true, forceFree ? '무료 생성 중…' : '그리는 중…');

    var finalPrompt = prompt;

    // 1) 한국어 → 영어 프롬프트 보정 (키가 있을 때만)
    var refine = $('#pRefine').checked && getKey() && /[가-힣]/.test(prompt);
    var prep = refine ? refinePrompt(prompt).catch(function () { return prompt; }) : Promise.resolve(prompt);

    prep.then(function (p) {
      finalPrompt = p || prompt;
      if (forceFree) {
        return freeImage(finalPrompt, ratio).then(function (url) { return { url: url, model: 'pollinations', remote: !/^blob:/.test(url) }; });
      }
      return geminiImage(finalPrompt, ratio).then(function (r) {
        return { dataUrl: r.dataUrl, model: r.model };
      });
    })
      .then(function (res) {
        if (res.url) {
          // 대체 생성기 결과
          if (res.remote) {
            state.image = { url: res.url, blob: null, remote: true, model: res.model, ratio: ratio, prompt: finalPrompt };
            showImage(state.image);
            return;
          }
          return cropToRatio(res.url, ratio).then(function (c) {
            state.image = { url: c.url, blob: c.blob, remote: false, model: res.model, ratio: ratio, prompt: finalPrompt, w: c.w, h: c.h };
            showImage(state.image);
          });
        }
        return cropToRatio(res.dataUrl, ratio).then(function (c) {
          state.image = { url: c.url, blob: c.blob, remote: false, model: res.model, ratio: ratio, prompt: finalPrompt, w: c.w, h: c.h };
          showImage(state.image);
        });
      })
      .catch(function (err) {
        var msg = friendly(err, 'image');
        var canFallback = !forceFree && !err.safety &&
          (err.status === 429 || err.status === 403 || err.status === 400 || err.status === 404 || err.status === 500 || err.status === 503);
        setWarn('<b>' + esc(msg) + '</b>' + (canFallback
          ? '무료 공개 생성기(Pollinations.ai)로 바로 만들어 볼 수 있어요. 프롬프트가 그 서비스로 전송됩니다.'
          : '표현을 조금 바꾸거나 잠시 뒤 다시 시도해 주세요.') +
          (canFallback ? '<button type="button" id="tryFree">무료 생성기로 만들기</button>' : ''));
        var tb = $('#tryFree');
        if (tb) tb.addEventListener('click', function () {
          $('#pFallback').checked = true;
          store.set(STORE.fallback, '1');
          setWarn('');
          generateImage(true);
        });
        setFoot('오류');
      })
      .then(function () { setBusyImage(false); });
  }

  function refinePrompt(ko) {
    var p = 'Rewrite the following Korean image request as ONE vivid English prompt for a photorealistic AI image generator. ' +
      'Keep the concrete subject, place, light and mood. No text, letters, logos or watermarks in the image. Max 45 words. ' +
      'Return only the English prompt, without quotes.\n\n' + ko;
    return callGemini(TEXT_MODEL, {
      contents: [{ role: 'user', parts: [{ text: p }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 200, thinkingConfig: { thinkingBudget: 0 } }
    }, 30000).then(function (json) {
      var t = extractText(json).replace(/^["'`\s]+|["'`\s]+$/g, '');
      return t || ko;
    });
  }

  function showImage(img) {
    var el = $('#imgOut');
    el.src = img.url;
    el.alt = '생성된 이미지 · ' + ratioSpec(img.ratio).label;
    $('#imgResult').hidden = false;
    $('#imgMeta').textContent = ratioSpec(img.ratio).label + ' · ' + (img.model === 'pollinations' ? '무료 공개 생성기' : img.model) +
      (img.w ? ' · ' + img.w + '×' + img.h : '');
    var open = $('#imgOpen');
    if (img.remote) {
      open.hidden = false;
      open.href = img.url;
      open.textContent = '이미지 새 창에서 열기 (길게 눌러 저장)';
      $('#saveImg').textContent = '새 창에서 저장';
    } else {
      open.hidden = true;
      $('#saveImg').textContent = '저장';
    }
    $('#imgResult').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function stamp() {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  function saveImage() {
    var img = state.image;
    if (!img) return;
    if (img.remote || !img.blob) {
      if (img.url) window.open(img.url, '_blank', 'noopener');
      toast('새 창에서 이미지를 길게 눌러 저장해 주세요');
      return;
    }
    var name = 'blog-photo-' + stamp() + '-' + img.ratio.replace(':', 'x') + '.jpg';
    var a = document.createElement('a');
    a.href = URL.createObjectURL(img.blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    toast('이미지를 저장했어요');
  }

  /* ---------------- 복사 ---------------- */
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    if (!ok) { openKeyModal('자동 복사가 막혀 있어요. 아래 칸에서 직접 복사해 주세요.'); $('#keyInput').value = text; $('#keyLead').textContent = '복사할 내용이에요. 길게 눌러 복사해 주세요.'; }
    return ok;
  }

  function copyText(text, label) {
    if (!text) { toast('복사할 내용이 없어요'); return; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast(label + ' 복사했어요');
      }, function () {
        if (fallbackCopy(text)) toast(label + ' 복사했어요');
      });
    } else if (fallbackCopy(text)) {
      toast(label + ' 복사했어요');
    }
  }

  /* ---------------- 탭 / 선택 UI ---------------- */
  function switchTab(name) {
    $$('.tab').forEach(function (t) {
      var on = t.dataset.tab === name;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $$('.panel').forEach(function (p) {
      var on = p.id === 'panel-' + name;
      p.classList.toggle('show', on);
      p.hidden = !on;
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setStyle(name, silent) {
    if (!STYLES[name]) name = 'deal';
    state.style = name;
    store.set(STORE.style, name);
    $$('#styleChips .chip').forEach(function (c) {
      var on = c.dataset.style === name;
      c.classList.toggle('active', on);
      c.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    if (!silent && state.post) $('#outMeta').textContent = STYLES[name].name + ' · ' + LENGTHS[state.len].label;
  }

  function setLen(name, silent) {
    if (!LENGTHS[name]) name = 'normal';
    state.len = name;
    store.set(STORE.len, name);
    $$('#lenSeg button').forEach(function (b) {
      var on = b.dataset.len === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    if (!silent) $('#genHint').textContent = LENGTHS[name].label + ' 분량 · 본문 약 ' + LENGTHS[name].range + ' · 사진 자리 4곳';
  }

  function setRatio(name, silent) {
    if (!RATIOS[name]) name = '4:3';
    state.ratio = name;
    store.set(STORE.ratio, name);
    $$('#ratioSeg button').forEach(function (b) {
      var on = b.dataset.ratio === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    if (!silent) setFoot('비율 ' + RATIOS[name].label);
  }

  /* ---------------- 이벤트 연결 ---------------- */
  function bind() {
    // 탭
    $$('.tab').forEach(function (t) {
      t.addEventListener('click', function () { switchTab(t.dataset.tab); });
    });

    // 키 모달
    $('#keyBtn').addEventListener('click', function () { openKeyModal(); });
    $('#keyClose').addEventListener('click', closeKeyModal);
    $('#modalKey').addEventListener('click', function (e) {
      if (e.target === $('#modalKey')) closeKeyModal();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !$('#modalKey').hidden) closeKeyModal();
    });
    $('#keyShow').addEventListener('click', function () {
      var input = $('#keyInput');
      var showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      $('#keyShow').textContent = showing ? '보기' : '숨기기';
      $('#keyShow').setAttribute('aria-pressed', showing ? 'false' : 'true');
    });
    $('#keySave').addEventListener('click', saveKey);
    $('#keyClear').addEventListener('click', function () {
      store.del(STORE.key);
      $('#keyInput').value = '';
      refreshKeyUI();
      toast('키를 지웠어요');
    });
    $('#keyInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); saveKey(); }
    });

    // 스타일 / 분량 / 비율
    $('#styleChips').addEventListener('click', function (e) {
      var b = e.target.closest('.chip');
      if (b) setStyle(b.dataset.style);
    });
    $('#lenSeg').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (b) setLen(b.dataset.len);
    });
    $('#ratioSeg').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (b) setRatio(b.dataset.ratio);
    });

    // 글자 수
    $('#kw').addEventListener('input', function () {
      $('#kwCount').textContent = this.value.length + '/600';
    });
    $('#pPrompt').addEventListener('input', function () {
      $('#pCount').textContent = this.value.length + '/800';
      if (this.value.trim()) $('#pFrom').hidden = true;
    });

    // 생성
    $('#genBtn').addEventListener('click', generatePost);
    $('#imgBtn').addEventListener('click', function () { generateImage(false); });
    $('#reGen').addEventListener('click', function () { generateImage(false); });
    $('#saveImg').addEventListener('click', saveImage);

    // 복사
    document.addEventListener('click', function (e) {
      var b = e.target.closest('[data-copy]');
      if (b && state.post) {
        var kind = b.dataset.copy;
        if (kind === 'title') copyText(state.post.title, '제목');
        if (kind === 'body') copyText(state.post.body, '본문');
        if (kind === 'tags') copyText(state.post.hashtags.join(' '), '해시태그');
      }
      var go = e.target.closest('.shot-go');
      if (go) openPhotoWith(Number(go.dataset.idx) || 0);
    });

    // 미리보기 토글
    $('#previewBtn').addEventListener('click', function () {
      var on = this.getAttribute('aria-pressed') === 'true';
      this.setAttribute('aria-pressed', on ? 'false' : 'true');
      this.textContent = on ? '미리보기' : '미리보기 닫기';
      $('#phoneWrap').hidden = on;
    });

    // 대체 생성기 기억
    $('#pFallback').addEventListener('change', function () {
      store.set(STORE.fallback, this.checked ? '1' : '0');
      if (this.checked) {
        setWarn('<b>무료 공개 생성기로 만듭니다.</b>프롬프트가 Pollinations.ai로 전송되고, 결과는 저장 전에 비율에 맞춰 잘라요.');
      } else {
        setWarn('');
      }
    });
    $('#pRefine').addEventListener('change', function () {
      store.set(STORE.refine, this.checked ? '1' : '0');
    });
  }

  /* ---------------- 시작 ---------------- */
  function init() {
    setStyle(state.style, true);
    setLen(state.len, true);
    setRatio(state.ratio, true);
    $('#pRefine').checked = store.get(STORE.refine, '1') !== '0';
    $('#pFallback').checked = store.get(STORE.fallback, '0') === '1';
    refreshKeyUI();
    bind();

    resetEmpty();
    setFoot('준비됨');
  }

  /* ---------------- 다른 탭 모듈(reel.js)과 공유 ---------------- */
  window.BS = {
    $: $, $$: $$, esc: esc, toast: toast, store: store, setFoot: setFoot,
    getKey: getKey, requireKey: requireKey, openKeyModal: openKeyModal,
    callGemini: callGemini, extractText: extractText, friendly: friendly,
    fetchWithTimeout: fetchWithTimeout, switchTab: switchTab, TEXT_MODEL: TEXT_MODEL
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
