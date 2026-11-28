# 블로그 스튜디오 · Blog Studio

블로그 원고와 사진을 한 화면에서 만드는 **정적 웹 도구**입니다.
서버가 없고, 사용자가 자기 **Google Gemini API 키**를 넣으면 브라우저에서 Google API로 바로 요청합니다.

- 라이브: <https://ekfkddj1235-hub.github.io/blog-studio/>
- 빌드 도구 없음. `index.html`을 열면 그대로 동작합니다.

## 기능

### ✍️ 탭 1 — 블로그 원고봇
- 스타일: `핫딜·지원금` / `육아 정보` / `방송·예능` / `자유 주제`
- 키워드·메모(최대 600자) + 분량(짧게 / 보통 / 길게)
- `gemini-2.5-flash` + `responseSchema` 구조화 출력으로 **제목(37자 이내) · 본문([사진1]~[사진4] 자리) · 해시태그 · 장면별 이미지 프롬프트 4개**를 한 번에 생성
- 제목 / 본문 / 해시태그 복사 버튼, 모바일 화면 미리보기(휴대폰 프레임)
- 사진 프롬프트마다 **이 장면 이미지** 버튼 → 사진 생성기 탭으로 프롬프트와 4:3 비율을 넘김

### 🎨 탭 2 — AI 사진 생성기
- 프롬프트 입력(한국어 가능) + `한국어 → 영어 자동 보정` 토글(원할 때만 Gemini로 다듬음)
- 비율: `1:1 정사각`(1080×1080) / `4:3 블로그`(1200×900) / `9:16 릴스`(1080×1920)
- `gemini-2.5-flash-image` 등 `generateContent` + `responseModalities: ["IMAGE"]` 모델로 생성
  (모델이 없으면 `gemini-2.5-flash-image-preview` → `gemini-2.0-flash-preview-image-generation` 순으로 시도)
- 결과를 선택한 비율로 정확히 잘라(cover) 미리보기 + **JPEG 저장**
- 무료 키에서 이미지 생성이 막히면(429·403 등) 안내와 함께 **Pollinations.ai 공개 엔드포인트 대체 생성기**를 켤 수 있음. 기본은 항상 Gemini 우선.

## 개인정보 · 보안

- API 키는 **`localStorage`에만** 저장되고 이 저장소나 다른 서버로 전송되지 않습니다.
- 생성 요청은 `generativelanguage.googleapis.com`(그리고 대체 생성기를 켠 경우 `image.pollinations.ai`)으로만 나갑니다.
- 결과·입력은 어디에도 저장하지 않습니다. 새로고침하면 사라집니다.
- 공용 기기에서는 키를 저장하지 말고, 쓰고 나면 **키 삭제**를 눌러 주세요.

## 파일

```
index.html   화면 구조 (탭 2개 + API 키 모달)
style.css    화이트 카드 UI, 390px 모바일 우선
app.js       Gemini REST 호출, JSON 파싱, 이미지 비율 자르기, 복사/저장
.nojekyll    GitHub Pages 그대로 서빙
```

## 실행

정적 서버 아무거나:

```
python3 -m http.server 8000
# http://localhost:8000
```

`file://`로 열어도 동작하지만, 복사·클립보드는 브라우저 정책상 https 또는 localhost에서 가장 잘 됩니다.

## 배포

GitHub Pages가 **`gh-pages` 브랜치(루트)** 를 배포 소스로 씁니다. `main`과 내용을 같게 유지하세요.

```
git push origin main && git push origin main:gh-pages
```

## 참고

- 이미지 모델의 무료 제공 여부·쿼터는 Google 정책에 따라 바뀝니다. 막히면 화면 안내에 따라 대체 생성기를 쓰세요.
- 원고는 AI가 쓰므로 사실 확인(날짜·금액·신청 방법)은 사람이 한 번 봐야 합니다.
