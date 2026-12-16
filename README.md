# Plan-Do-See 다이어리 (과제 6)

계획(Plan) → 실행(Do) → 돌아보기(See)를 서버 DB에 이어서 저장하고, 내 계획이 어느 쪽으로 반복해서 빗나가는지 숫자와 근거 기록으로 보는 다이어리입니다.

> 지금은 로그인이 없어 링크를 아는 사람은 누구나 볼 수 있습니다. 남이 봐도 괜찮은 내용만 넣으세요. (접근 제어는 과제 7에서)

## 기술 스택

- Node.js + Express 5, PostgreSQL (`pg`, 파라미터 바인딩 쿼리만 사용)
- 프런트: Express가 서빙하는 HTML/CSS/바닐라 JS (빌드 도구 없음). 사용자 입력은 `textContent`로만 렌더링
- 배포: GitHub → Render Web Service + Render PostgreSQL

## 폴더

| 경로 | 내용 |
|---|---|
| `server.js` | Express 서버. 보안 헤더(CSP), 시작 시 `schema.sql` 자동 적용 |
| `schema.sql` | DB 마이그레이션 한 파일 (여러 번 실행해도 안전) |
| `src/api.js` | API (계획·수정 이력, 할 일, 완료 멱등 처리, 실행 기록, 돌아보기 집계·근거, 내보내기) |
| `public/` | 화면 (오늘 / 계획·할 일 / 돌아보기 / 설정) |
| `contracts/pds-schema-v2.json` | DB 테이블·관계·날짜 규칙·집계 정의 |
| `scripts/verify.js` | 통과 기준(T06-Cxx) 자동 확인 스크립트 |
| `docs/` | 디자인 명세, 과제 카드, 시작 키트 안내 |

## 로컬에서 실행

```bash
npm install
cp .env.example .env      # DATABASE_URL에 Render PostgreSQL External URL을 넣는다
npm start                 # http://localhost:3000
```

통과 기준 자동 확인 (서버를 켠 상태에서, `[검증]` 테스트 데이터를 만들었다가 모두 지운다):

```bash
node scripts/verify.js http://localhost:3000
```

## Render 배포

1. Render PostgreSQL을 만든다.
2. Web Service를 이 저장소로 만든다. Build `npm install`, Start `npm start`.
3. 환경 변수 `DATABASE_URL`에 PostgreSQL의 **Internal Database URL**을 넣는다. 비밀값은 저장소에 넣지 않는다.

## 시간·단위 규칙

- 시각은 UTC(`timestamptz`)로 저장하고, 화면 표시와 '오늘'·지연 판정은 Asia/Seoul 기준.
- 시간 길이는 모두 정수 분으로 저장하고, 화면에서만 "1시간 30분"으로 바꾼다.
- 계획을 고치면 `plan_revisions`에 새 행이 쌓이고, 처음 계획(revision 1)은 바뀌지 않는다.
- 완료는 `Idempotency-Key` 헤더 + DB 유니크 제약으로 한 건만 남는다.
- 돌아보기 집계 대상은 고른 계획의 삭제되지 않은 할 일 전체 (기간은 일기·그래프 범위).
