# 과제 6 · Plan-Do-See 다이어리 시작 키트

## 들어 있는 것

| 파일 | 내용 |
|---|---|
| `docs/DESIGN.md` | 화면 구성, 테마 색표, 글씨, 스크롤 규칙, 문구 톤 |
| `contracts/pds-schema-v2.json` | DB 테이블, 관계, 날짜·시간 규칙, 회고 집계 정의 (과제 필수 파일) |
| `design-reference/` | 디자인 시안 원본 (PC, 모바일). 구현할 때 참고용으로만 쓴다 |

## 시작 순서

1. GitHub에 **public** 저장소를 새로 만들고, 내 컴퓨터에 받아요.
2. 이 폴더의 파일을 저장소 안에 그대로 복사해요.
3. 그 폴더에서 Claude Code를 열고, 아래 **시작 프롬프트**를 붙여 넣어요.
4. Render에서 PostgreSQL과 Web Service를 만들어요.
   - DB 주소는 Render 환경 변수 `DATABASE_URL`에만 넣어요.
   - Claude Code가 물어보면 그때 같이 연결해요.

## 시작 프롬프트 (Claude Code에 붙여 넣기)

```
과제 6 Plan-Do-See 다이어리를 만들 거야. 이 저장소에 있는 docs/DESIGN.md(디자인)와 contracts/pds-schema-v2.json(DB 스키마)을 먼저 읽고, 그대로 구현해 줘. design-reference/ 폴더의 시안은 색·크기·배치를 맞추는 참고용이야.

기술 스택: Node.js + Express + PostgreSQL(pg), 프런트는 Express가 서빙하는 HTML/CSS/바닐라 JS. 빌드 도구 없이.
배포: GitHub → Render Web Service + Render Postgres. 로그인 없음.

반드시 지킬 것:
- .gitignore에 .env와 node_modules를 먼저 넣고 시작해. 비밀값은 환경 변수로만 써.
- 사용자 입력은 textContent로만 렌더링해 (innerHTML 금지). 서버는 파라미터 바인딩 쿼리만 써.
- 완료 처리: 클라이언트가 Idempotency-Key 헤더를 보내고, task_completions의 유니크 제약으로 중복을 막아. 버튼 비활성화만으로 막지 마.
- 시간은 UTC로 저장하고, '오늘'과 지연 판정은 Asia/Seoul 기준으로 해.
- 계획을 수정하면 plan_revisions에 새 행을 쌓아. 처음 계획(revision 1)은 절대 덮어쓰지 마.
- 회고 집계는 스키마의 aggregations 정의 그대로 계산하고, 각 값의 근거 기록 목록도 같이 돌려줘.
- 첫 화면 맨 위에 "지금은 로그인이 없어 링크를 아는 사람은 누구나 볼 수 있습니다. 남이 봐도 괜찮은 내용만 넣으세요."를 표시해.
- 전체 데이터를 JSON 파일 하나로 내보내는 기능을 넣어.
- DB 마이그레이션은 schema.sql 하나로 만들고, 서버 시작 시 자동으로 적용되게 해.

작업 순서: 과제 카드 1 → 5 순서로 구현해. 카드마다 통과 기준(T06-Cxx)을 직접 확인하고 커밋해.
설계 결정이 필요하면 바로 정하지 말고 나한테 먼저 물어봐.
```

## 직접 해야 하는 것

- 본인의 실제 계획 1개, 할 일 5개, 실행 기록 3개를 사이트에서 입력하기 (예시 데이터 금지)
- 제출문의 "AI와 내 판단 3줄" 쓰기. Claude Code가 물어볼 때 내가 고른 것을 메모해 두면 쉬워요.
- 제출 전에 확인하기
  - 결과물 주소와 소스 주소가 시크릿 창에서 열리는지
  - 소스 주소가 `.../commit/40자리해시` 형식인지
