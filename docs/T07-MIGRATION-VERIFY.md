# 6번 → 7번 자료 옮기기 검증 (T07-C100)

- 실행: 2026-12-17T03:53:37.529Z · 스크립트 `scripts/verify-migration.js`
- 대상: 같은 Render DB의 `pds_test` 스키마 (search_path=pds_test, PostgreSQL 180007)
- 6번 스키마: 커밋 `49b75a6`의 `schema.sql` · 지정 아이디(OWNER_LOGIN_ID) = `vfy_owner`

| 확인 | 결과 | 비고 |
|---|---|---|
| PostgreSQL 15 이상 (NULLS NOT DISTINCT) | PASS | 180007 |
| 검증 연결은 테스트 스키마만 봄 | PASS | pds_test |

6번 형태 자료: spaces 4, plans 1, plan_revisions 1, tasks 2, task_completions 1, execution_logs 1, retrospectives 1, improvements 1, daily_moods 1, memos 1 · settings(id=1) 다이어리 이름 변경

| 확인 | 결과 | 비고 |
|---|---|---|
| v3 적용 직후: 모든 자료 표에 user_id (아직 NULL 허용) | PASS | {"daily_moods":"YES","execution_logs":"YES","improvements":"YES","memos":"YES","plan_revisions":"YES","plans":"YES","retrospectives":"YES","spaces":"YES","task_completions":"YES","tasks":"YES"} |
| 6번 자료는 주인 없음 상태로 그대로 | PASS | {"spaces":4,"plans":1,"plan_revisions":1,"tasks":2,"task_completions":1,"execution_logs":1,"retrospectives":1,"improvements":1,"daily_moods":1,"memos":1} |
| v2 settings는 settings_v2로 보관 | PASS |  |
| 먼저 가입한 다른 사람은 6번 자료를 못 봄 | PASS | 계획 0개 |
| 다른 사람 가입 뒤에도 6번 자료는 주인 없음 | PASS |  |
| 지정 아이디 가입 → 6번 자료 전부 그 계정으로 | PASS | {"spaces":4,"plans":1,"plan_revisions":1,"tasks":2,"task_completions":1,"execution_logs":1,"retrospectives":1,"improvements":1,"daily_moods":1,"memos":1} |
| 주인 없는 행 0 | PASS |  |
| 첫 계정 화면에 6번 계획·설정이 보임 | PASS | 계획 1개, 다이어리 이름 "나의 6번 다이어리" |
| 다른 사람은 여전히 0개 | PASS |  |
| 옮긴 뒤 user_id NOT NULL | PASS | {"daily_moods":"NO","execution_logs":"NO","improvements":"NO","memos":"NO","plan_revisions":"NO","plans":"NO","retrospectives":"NO","spaces":"NO","task_completions":"NO","tasks":"NO"} |
| daily_moods 기본 키 (user_id, mood_date) | PASS | PRIMARY KEY (user_id, mood_date) |
| 서버 다시 시작: 같은 세션·같은 자료 | PASS |  |
| 실제 다이어리(public 스키마)는 전후 그대로 | PASS | daily_moods 1행 4548cb2a41, execution_logs 3행 8b1f9412c4, improvements 1행 b6818aee89, memos 0행 4f53cda18c, plan_revisions 3행 0c968802b1, plans 2행 af27f619d5, retrospectives 1행 7ce30c6bbf, settings 1행 4ae6255425, spaces 4행 91cff9cfe2, task_completions 4행 28a10215ae, tasks 11행 f3d7f6f640 |

**통과 15 / 실패 0**
