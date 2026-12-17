# 과제 7 · 1단계 인증·접근 제어 검증 결과

- 실행: 2026-12-17T03:31:34.014Z · 대상: `http://localhost:3001` (테스트 DB)
- 스크립트: `scripts/verify-auth.js` · 계정 A=`vfy_a_ef7cc5`, B=`vfy_b_ef7cc5` (끝나면 삭제)
- 가림 규칙: 세션 쿠키는 `pds.sid=s%3A…생략`, 비밀번호는 `********`, UUID는 앞 8자리만, 해시는 앞 7자(알고리즘·cost)만

## 요약

**통과 30 / 실패 0**

| 확인 | 결과 | 비고 |
|---|---|---|
| 로그인 없이 API → 401 | PASS |  |
| 로그인 없이 다이어리 화면 → /login으로 이동 | PASS |  |
| 로그인 없이 내보내기 → 401 | PASS |  |
| 로그인 화면은 열림, 사용자 정보 없음 | PASS |  |
| A 가입 201 | PASS |  |
| 세션 쿠키 HttpOnly · SameSite=Lax · 7일 | PASS | pds.sid=s%3A…생략; Path=/; Expires=Thu, 24 Dec 2026 03:31:42 GMT; HttpOnly; SameSite=Lax (Secure는 배포 환경에서만 붙음: src/auth.js:40) |
| B 가입 201 | PASS |  |
| 같은 아이디(대문자) 두 번 가입 → 409 | PASS |  |
| 로그인 실패 문구 동일 | PASS |  |
| 같은 비밀번호, 다른 해시 | PASS |  |
| B → A 자료 12가지 요청 모두 404 | PASS |  |
| A → B 자료 12가지 요청 모두 404 | PASS |  |
| 거절 전후 A·B 건수 그대로 | PASS |  |
| 거절 전후 A·B 내용 그대로 | PASS |  |
| 주소·헤더의 user_id 무시 → B 계획만 | PASS |  |
| 본문의 user_id 무시 → 새 계획 주인은 B | PASS | DB plans.user_id = B |
| 메모 목록도 B 것만 | PASS |  |
| A 내보내기에 B 자료 없음 | PASS |  |
| 내보내기에 해시·세션 없음 | PASS | 키: exportedAt, schemaVersion, user, settings, spaces, plans, plan_revisions, tasks, task_completions, execution_logs, retrospectives, improvements, daily_moods, memos |
| 로그인 상태 200 | PASS |  |
| 로그아웃 204, 서버 세션 행 삭제 | PASS | A의 남은 세션 행 0개 |
| 로그아웃한 쿠키로 다시 요청 → 401 | PASS |  |
| 로그아웃한 쿠키로 자료 API → 401 | PASS |  |
| 비밀번호 변경 200, 다른 세션 1개 이상 삭제 | PASS |  |
| 다른 기기 세션 → 401 | PASS |  |
| 바꾼 기기 세션은 유지 → 200 | PASS |  |
| 확인 아이디가 틀리면 삭제 안 됨 | PASS |  |
| B 계정·자료 모두 삭제 | PASS |  |
| 지운 계정의 쿠키 → 401 | PASS |  |
| B 삭제 뒤 A 자료는 그대로 | PASS |  |

## 1. 로그인 없이 요청하면 거절

```http
GET /api/plans

HTTP 401

{"error":"로그인이 필요해요."}
```
> 거절 위치: server.js:45 → src/auth.js:62

```http
GET /

HTTP 302
Location: /login

Found. Redirecting to /login
```
> 거절 위치: server.js:55 → src/auth.js:70

## 2. 가입 · 로그인 · 쿠키 속성

```http
POST /auth/signup
Content-Type: application/json

{"login_id":"vfy_a_ef7cc5","password":"********","password_confirm":"********"}

HTTP 201
Set-Cookie: pds.sid=s%3A…생략; Path=/; Expires=Thu, 24 Dec 2026 03:31:42 GMT; HttpOnly; SameSite=Lax

{"login_id":"vfy_a_ef7cc5"}
```
```http
POST /auth/signup
Content-Type: application/json

{"login_id":"VFY_A_EF7CC5","password":"********","password_confirm":"********"}

HTTP 409

{"error":"이미 있는 아이디예요. 다른 아이디를 골라 주세요."}
```
> 대소문자만 다른 같은 아이디 → 409. 위치: src/auth.js:78 , src/auth.js:121

```http
POST /auth/login
Content-Type: application/json

{"login_id":"vfy_nobody_ef7cc5","password":"********"}

HTTP 401

{"error":"아이디 또는 비밀번호가 올바르지 않습니다."}
```
```http
POST /auth/login
Content-Type: application/json

{"login_id":"vfy_a_ef7cc5","password":"********"}

HTTP 401

{"error":"아이디 또는 비밀번호가 올바르지 않습니다."}
```
> 없는 아이디와 틀린 비밀번호의 응답이 같다. 위치: src/auth.js:154

## 3. 같은 비밀번호로 만든 두 계정의 해시

| 계정 | 해시 앞 7자 (알고리즘·cost) | 해시 지문 (sha256 앞 12자) |
|---|---|---|
| vfy_a_ef7cc5 | `$2b$12$` | `f78556a10cdd` |
| vfy_b_ef7cc5 | `$2b$12$` | `58c7637420f9` |

> bcrypt cost 12, 솔트는 해시마다 새로 만든다. 위치: src/auth.js:12

## 4-B. B가 A의 자료를 읽기·수정·삭제 시도

| 요청 | 응답 | 거절을 만드는 소스 |
|---|---|---|
| `GET /api/plans/3438f4bb-…` | 404 계획을 찾을 수 없어요. | src/api.js:187 |
| `GET /api/plans/3438f4bb-…/tasks` | 404 계획을 찾을 수 없어요. | src/api.js:253 |
| `PATCH /api/plans/3438f4bb-…` | 404 계획을 찾을 수 없어요. | src/api.js:217 |
| `POST /api/plans/3438f4bb-…/tasks` | 404 계획을 찾을 수 없어요. | src/api.js:110 |
| `PATCH /api/tasks/4de73f58-…` | 404 할 일을 찾을 수 없어요. | src/api.js:308 |
| `DELETE /api/tasks/4de73f58-…` | 404 할 일을 찾을 수 없어요. | src/api.js:317 |
| `POST /api/tasks/4de73f58-…/complete` | 404 할 일을 찾을 수 없어요. | src/api.js:331 |
| `GET /api/tasks/4de73f58-…/logs` | 404 할 일을 찾을 수 없어요. | src/api.js:372 |
| `PATCH /api/logs/1dd9f844-…` | 404 실행 기록을 찾을 수 없어요. | src/api.js:424 |
| `DELETE /api/memos/4b76fe18-…` | 404 메모를 찾을 수 없어요. | src/api.js:815 |
| `POST /api/retro/4d0bc9b9-…/improvements` | 404 돌아보기를 찾을 수 없어요. | src/api.js:590 |
| `POST /api/improvements/124f3f00-…/apply` | 404 개선점을 찾을 수 없어요. | src/api.js:606 |

## 4-A. A가 B의 자료를 읽기·수정·삭제 시도

| 요청 | 응답 | 거절을 만드는 소스 |
|---|---|---|
| `GET /api/plans/fdc2e231-…` | 404 계획을 찾을 수 없어요. | src/api.js:187 |
| `GET /api/plans/fdc2e231-…/tasks` | 404 계획을 찾을 수 없어요. | src/api.js:253 |
| `PATCH /api/plans/fdc2e231-…` | 404 계획을 찾을 수 없어요. | src/api.js:217 |
| `POST /api/plans/fdc2e231-…/tasks` | 404 계획을 찾을 수 없어요. | src/api.js:110 |
| `PATCH /api/tasks/0fda9c3f-…` | 404 할 일을 찾을 수 없어요. | src/api.js:308 |
| `DELETE /api/tasks/0fda9c3f-…` | 404 할 일을 찾을 수 없어요. | src/api.js:317 |
| `POST /api/tasks/0fda9c3f-…/complete` | 404 할 일을 찾을 수 없어요. | src/api.js:331 |
| `GET /api/tasks/0fda9c3f-…/logs` | 404 할 일을 찾을 수 없어요. | src/api.js:372 |
| `PATCH /api/logs/7cc5279e-…` | 404 실행 기록을 찾을 수 없어요. | src/api.js:424 |
| `DELETE /api/memos/0ef7b24a-…` | 404 메모를 찾을 수 없어요. | src/api.js:815 |
| `POST /api/retro/b1073040-…/improvements` | 404 돌아보기를 찾을 수 없어요. | src/api.js:590 |
| `POST /api/improvements/4ab11242-…/apply` | 404 개선점을 찾을 수 없어요. | src/api.js:606 |

대표 요청 (B가 A의 계획 읽기):

```http
GET /api/plans/3438f4bb-c4b7-46c5-b2b4-ea8ec8299458
Cookie: pds.sid=s%3A…생략

HTTP 404

{"error":"계획을 찾을 수 없어요."}
```
### 거절 전후 건수

| 표 | A 전 | A 후 | B 전 | B 후 |
|---|---|---|---|---|
| spaces | 4 | 4 | 4 | 4 |
| plans | 1 | 1 | 1 | 1 |
| plan_revisions | 1 | 1 | 1 | 1 |
| tasks | 1 | 1 | 1 | 1 |
| task_completions | 0 | 0 | 0 | 0 |
| execution_logs | 1 | 1 | 1 | 1 |
| retrospectives | 1 | 1 | 1 | 1 |
| improvements | 1 | 1 | 1 | 1 |
| daily_moods | 0 | 0 | 0 | 0 |
| memos | 1 | 1 | 1 | 1 |

- A 자료 지문: 전 `9f438cab0d969568` / 후 `9f438cab0d969568`
- B 자료 지문: 전 `b70ef0e9cc65c626` / 후 `b70ef0e9cc65c626`

## 5. 헤더·본문·주소에 다른 user_id를 넣어 보내기 (B 로그인, A의 id를 넣음)

> 서버는 요청의 user_id를 읽지 않고 세션의 사용자만 쓴다. 위치: src/api.js:84 , src/auth.js:63

```http
GET /api/plans?user_id=4e9e1871-da06-4db0-8264-d9cca9e4a65c
X-User-Id: 4e9e1871-da06-4db0-8264-d9cca9e4a65c
Cookie: pds.sid=s%3A…생략

HTTP 200

[{"id":"fdc2e231-…","space_id":null,"title":"[검증 B] 계획","start_date":"2026-12-17","end_date":"2026-12-17","priority":"high","success_criteria":"검증","estimated_minutes":60,"created_at":"2026-12-17T03:32:00.883Z","updated_at":"2026-12-17T03:32:00.883Z","task_count":1,"done_count":0,"actual_minutes":30,"revision_count":1}]
```
```http
POST /api/plans
X-User-Id: 4e9e1871-da06-4db0-8264-d9cca9e4a65c
Cookie: pds.sid=s%3A…생략
Content-Type: application/json

{"user_id":"4e9e1871-…","title":"[검증 B] user_id 끼워넣기","start_date":"2020-01-06","end_date":"2020-01-12","priority":"low","success_criteria":"x","estimated_minutes":0}

HTTP 201

{"id":"ccb8b0bb-…","title":"[검증 B] user_id 끼워넣기","start_date":"2020-01-06","end_date":"2020-01-12","priority":"low","success_criteria":"x","estimated_minutes":0}
```
## 6. 내보내기는 내 자료만 (비밀번호 해시·세션 제외)

## 7. 로그인 상태의 성공 응답 → 로그아웃 → 같은 쿠키로 다시 요청

```http
GET /auth/me
Cookie: pds.sid=s%3A…생략

HTTP 200

{"login_id":"vfy_a_ef7cc5"}
```
```http
POST /auth/logout
Cookie: pds.sid=s%3A…생략

HTTP 204
Set-Cookie: pds.sid=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT

null
```
> 서버에서 세션 행을 지운다. 위치: src/auth.js:165

```http
GET /auth/me
Cookie: pds.sid=s%3A…생략

HTTP 401

{"error":"로그인이 필요해요."}
```
> 같은 쿠키라도 세션 행이 없으니 거절. 위치: src/auth.js:62

## 8. 비밀번호를 바꾸면 그 사용자의 다른 세션이 모두 지워진다

```http
POST /auth/password
Cookie: pds.sid=s%3A…생략
Content-Type: application/json

{"current_password":"********","new_password":"********","new_password_confirm":"********"}

HTTP 200
Set-Cookie: pds.sid=s%3A…생략; Path=/; Expires=Thu, 24 Dec 2026 03:33:18 GMT; HttpOnly; SameSite=Lax

{"ok":true,"other_sessions_signed_out":1}
```
> 위치: src/auth.js:185

```http
GET /auth/me
Cookie: pds.sid=s%3A…생략

HTTP 401

{"error":"로그인이 필요해요."}
```
## 9. 계정 삭제 → 자료가 함께 지워짐

```http
DELETE /auth/account
Cookie: pds.sid=s%3A…생략
Content-Type: application/json

{"confirm_login_id":"vfy_b_ef7cc5"}

HTTP 204
Set-Cookie: pds.sid=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT

null
```
> 위치: src/auth.js:199 (모든 자료 표 user_id ON DELETE CASCADE)

