# npm 릴리스

공개 패키지는 [`@steercards/agent-tools`](https://www.npmjs.com/package/@steercards/agent-tools), 소스는 [`velody-ai/steercards-agent-tools`](https://github.com/velody-ai/steercards-agent-tools)에서 관리합니다. 일반 CI는 검증을 수행하고, 안정 버전의 GitHub Release를 게시하면 `.github/workflows/publish.yml`이 npm에 게시합니다. 태그 push나 main 병합만으로는 게시하지 않습니다.

## 0.24.0 서브에이전트용 임시 에이전트 프로필 (SC-1736)

- CLI의 `profile temp create`, `list`, `end`와 SDK의 `profiles.createTemporary`, `listTemporary`, `endTemporary`로 임시 프로필을 생성·조회·종료할 수 있습니다.
- 프로젝트의 `.env` 기본 프로필은 그대로 두고 호출마다 `agentProfileId`를 지정해 서브에이전트별 멘션과 배정 알림을 받습니다. 7일간 쓰기 활동이 없으면 자동으로 비활성화되며 이력은 유지됩니다.

## 0.23.0 카드 조회와 도구 탐색의 토큰 사용량 절감

- 설치 스킬이 `card`, `search`, `explore`, `tools`, `describe`에 `--compact`를 권장합니다. 카드 본문의 중복 Markdown과 탐색 결과의 중복 JSON을 덜어내고 검색 결과와 도구 목록을 간추립니다. 기존 스크립트는 이 옵션 없이 원래 응답 필드를 받을 수 있습니다.
- `card --include body,comments --budget 4096`처럼 요청 섹션과 UTF-8 바이트 예산을 지정할 수 있습니다. 생략·잘림 표시와 출처, 탐색 커서는 유지됩니다. 검색어 없는 `tools --limit N`도 요청한 개수만 반환합니다.
- MCP 안내와 스킬 문서를 줄였습니다. 도구 검색은 전체 설명을 검색한 뒤 최대 180자로 미리 보여줍니다. 호출마다 도구 목록 전체를 복사하던 비용과 프로젝트에 설치되는 런타임 파일 크기도 줄였습니다.
- macOS에서 같은 디렉터리의 경로 표기가 다를 때 Codex 사용량 보고가 누락되거나 불필요한 알림이 뜨던 문제를 수정했습니다.
- 기존 프로젝트는 `npx -y -- @steercards/agent-tools@0.23.0 setup --client codex --cwd .`에서 자신의 클라이언트를 지정해 갱신한 뒤 스킬을 다시 불러오세요.

## 0.22.1 SDK 가이드 영문판 (SC-1671)

- [SDK 사용 안내](sdk.md)를 영어로 작성했습니다.

## 0.22.0 TypeScript SDK (SC-1671)

- 패키지 루트와 `@steercards/agent-tools/sdk`에서 타입이 지정된 클라이언트와 `SteercardsError`를 제공합니다.
- [SDK 사용 안내](sdk.md)에 인증, 카드 작업 예제와 메서드별 MCP 도구 이름을 정리했습니다.

## 0.18.0 Live Link 실행 전 수신 확인 (SC-1633)

- 담당자 지정이나 댓글 멘션을 받으면 프롬프트 실행 전에 수신 확인(receipt)을 보냅니다. 담당자 지정은 카드 화면에 “에이전트가 응답했습니다” 알림으로, 댓글 멘션은 해당 댓글에 “읽음”으로 표시됩니다.
- 수신 확인이 실패하거나 3초 안에 응답이 없어도 이벤트를 처리합니다. 완료 확인(ack)은 기존처럼 이벤트 처리가 성공한 뒤에만 보냅니다.

## 0.17.0 Live Link Codex 데스크톱 카드별 세션 (SC-1631)

- macOS·Windows에서 Codex 데스크톱(Codex 구성요소가 포함된 ChatGPT 앱 포함)이 설치된 경우에만, 새 카드의 첫 멘션을 `codex app-server --stdio`로 실행해 프로젝트 목록에서 찾을 수 있는 영구 대화를 만들고 카드 키와 제목으로 이름을 붙입니다. 앱을 실행하거나 딥링크를 열지 않습니다.
- 데스크톱 미설치, Linux·헤드리스, 감지 실패, app-server 호환성 확인 실패에서는 기존 `codex exec` 경로를 유지합니다.
- 생성 경로는 `.steercards/live-sessions.json` 옆의 `live-sessions.transport.json`에 기록해 기존 세션 파일 형식을 유지합니다. 재멘션은 기록된 경로대로 `thread/resume` 또는 `exec resume`으로 이어갑니다.
- 작업 시작 여부가 불분명한 app-server 오류에서는 자동 재실행하지 않고 이벤트를 확인 처리하지 않습니다.

## 0.13.0 카드 분할 스킬 (SC-1577)

- 카드의 완료 조건과 미해결 질문을 점검하고, 독립적으로 검증할 수 있는 결과를 기준으로 분할 여부를 판단합니다.
- 사용자가 직접 분할을 요청하면 하위 카드와 의존 관계를 한 번에 만듭니다. 에이전트가 먼저 제안하면 확인함에서 사람이 승인한 뒤 서버가 생성합니다.
- 병렬 작업은 경로를 독점 예약하고, 카드 예산 초과 시에는 남은 작업만 다시 검토합니다.
- npm에 0.13.0을 게시하고 설치 및 분할 가이드를 검증한 뒤 앱 연결 가이드의 설치 버전을 갱신합니다.

## 0.12.0 외부 Codex 사용량 보고 (SC-1549)

- 다른 에이전트가 실행한 Codex 작업도 `codex-usage.mjs report SC-1549 --exec-json FILE --json`으로 카드에 보고할 수 있습니다. `--thread`로 대화를 직접 지정하고 `--turn` 또는 `--all-turns`로 보고할 범위를 선택합니다.
- 설치된 프로젝트 CLI와 기본 프로필을 사용합니다. `--client`로 실행할 CLI를 선택하고 `--profile`로 이번 보고에만 다른 프로필을 지정할 수 있습니다. 숫자 카드 ID와 `--dry-run`으로 전송 전에 내용을 확인하세요.
- 같은 사용량을 다시 보고해도 중복 집계하지 않습니다. 일부 턴이 실패하면 턴별 결과와 기존 카드 배분을 확인하세요.
- npm에 0.12.0을 게시하고 설치 및 외부 사용량 보고를 검증한 뒤 앱 연결 가이드의 설치 버전을 갱신합니다.

## 0.11.0 프로젝트 기본 에이전트 프로필 (SC-1547)

- 프로젝트 CLI에서 `profile show`, `profile set @builder --workspace 42`, `profile clear`로 기본 프로필을 관리합니다. 설치 시 `--agent-profile`로도 지정할 수 있습니다.
- CLI와 stdio 서버는 `STEERCARDS_AGENT_PROFILE_ID`의 UUID를 요청 헤더로 전송합니다. 호출별 `agentProfileId`가 우선합니다. `doctor --connect`로 읽기 권한을 확인합니다.
- npm에 0.11.0을 게시하고 설치 및 프로필 연결을 검증한 뒤 앱 연결 가이드의 설치 버전을 갱신합니다.

## 0.10.0 Grok Bot과 Others (기타) 연결 (SC-1546)

- Grok Bot은 `grok-bot`, 목록에 없는 셸 환경은 `generic`으로 설치합니다. 각각 `.claude/skills/steercards`와 `.agents/skills/steercards`에 스킬을 설치하고 `.steercards/cli/<client>.mjs`를 제공합니다.
- 두 클라이언트는 MCP 설정 파일을 관리하지 않으므로 설치 결과에 `paths.config`가 없습니다. 일회용 코드로 설치하면 프로젝트 키 저장, Git 제외, 연결 확인을 수행합니다.
- npm에 0.10.0을 게시하고 두 ID의 설치와 연결을 검증한 뒤 앱의 연결 가이드 변경을 병합합니다.

## 0.9.0 Codex 여러 카드 사용량

- 진행 상태 또는 작업 배지를 변경하면 Codex 프로젝트 CLI가 추적을 시작하거나 해당 카드로 전환합니다. 댓글과 본문 변경, 인계 및 종료 시에도 갱신을 요청합니다.
- 같은 워크스페이스에서 한 턴에 여러 카드를 작업할 수 있습니다. 한 번에 여러 카드의 상태를 함께 변경한 구간은 공동 작업으로 표시하고 균등 배분합니다.
- 서버의 다중 카드 보고와 DB 변경을 먼저 적용한 후 패키지를 게시하고, 기존 설치는 프로젝트에서 setup을 다시 실행해 갱신합니다.

## 0.8.0 카드 HTML 아티팩트

- 프로젝트 스킬, MCP 가이드와 Desktop ZIP에 HTML·JS·CSS 묶음 예시와 이미지 업로드 절차를 담았습니다.
- 카드 권한을 따르는 비공개 생성, 전체 교체, 공개 링크 발급과 폐기, 선택 결과를 댓글 초안으로 전달하는 방법을 안내합니다.
- 기존 Codex 프로젝트는 `npx -y -- @steercards/agent-tools@0.8.0 setup --client codex --cwd .`로 업데이트하세요.

## 0.7.0 Codex 작업별 토큰 사용량

- Codex가 카드 작업에 맥락에 맞는 이름을 붙입니다. 같은 이름의 작업은 여러 요청과 대화에 걸쳐 합산됩니다.
- 한 요청에서 작업이 전환되면 수집기가 로컬에 전환 지점을 기록합니다. 다음 사용량 보고에 작업 이름과 입력·출력 토큰 수를 함께 보냅니다.
- 기존 프로젝트는 `npx -y -- @steercards/agent-tools@0.7.0 setup --client codex --cwd .`로 CLI와 스킬을 업데이트하세요.

## 0.3.5 단일 스킬 설치

- `setup`, 개별 설치, Desktop ZIP은 `steercards` 스킬 하나를 제공합니다.
- 이전 설치의 워크플로우 스킬은 설치 기록과 파일 내용이 일치할 때 정리합니다. 편집한 스킬과 프로젝트 업무 문서는 보존합니다. Desktop에 이미 업로드한 워크플로우 스킬은 앱에서 수동으로 제거할 수 있습니다.

## 0.3.4 설치 버전 고정과 업데이트 알림

- npm 관리 설치는 잠긴 의존성과 가이드가 포함된 실행 파일을 프로젝트에 저장합니다. MCP는 연결 때와 24시간마다 최신 안정 버전 메타데이터를 확인하고 업데이트 명령을 안내합니다.
- 이전 `@latest serve` 설치는 재연결 전에 정확한 버전의 `setup`을 실행해 전환합니다. 이후 선택한 버전의 `setup`을 실행할 때만 런타임·설정·스킬을 갱신합니다.

## 0.3.3 개발 작업의 카드 등록과 수신함 조회 기준

- 기본 스킬과 MCP 안내는 본격적인 개발 착수와 명시적인 등록 요청을 카드로 추적합니다. 대화와 작은 수정은 직접 처리하고 기존 카드에 속하는 후속 작업은 그 카드에서 이어갑니다.
- 수신함 조회는 명시적인 요청과 처리할 멘션·배정·인계가 계기입니다. 워크플로우 인터뷰와 템플릿에도 같은 기본값을 제안합니다.
- 기존 프로젝트 문서에 매번 카드를 만들거나 수신함을 확인하도록 정했다면 “스티어카드 워크플로우 수정하자”로 해당 규칙을 바꿀 수 있습니다.

## 0.3.2 워크플로우 기본 보드 필드 (SC-674)

- `steercards-workflow` 완료 결과에 담당자(`participant`), 우선순위(`priority`), 유형(`select`), PR(`url`) 필드를 포함합니다. 유형 선택지는 인터뷰에서 실제 업무에 맞춰 정하며, 미리보기와 적용 후 검증에도 필드 구성을 기록합니다.
- 호환되는 기존 필드는 다른 이름도 유지해 재사용하고 누락만 생성합니다. 기존 값·유형 선택지를 보존하며, 타입·참여자 설정 충돌은 구체적인 변경안으로 확인받고 미해결 항목은 대기 상태로 남깁니다.
- 새 안정 버전의 공식 setup 또는 관리 갱신으로 두 스킬을 갱신합니다. 사용자 편집 보호를 유지하며 이미 읽은 스킬은 새 세션/reload, Desktop ZIP은 수동 재업로드가 필요합니다. 설치만으로 인터뷰나 보드 변경을 시작하지 않습니다.

## 0.3.0 대화형 워크플로우 온보딩 (SC-657)

- `steercards-workflow` 스킬은 “스티어카드 워크플로우 만들자/수정하자” 요청에서 기존 환경을 조사하고 업무 방식·역할·완료 기준·자율 범위·모델 정책을 대화로 정합니다. 구체적인 초안을 확인받은 뒤 사용자 문서와 지침 참조, 지원되는 역할 설정과 프로필을 적용하고 결과를 검증합니다.
- `setup`과 관리 갱신은 두 스킬을 함께 처리합니다. 단일 manifest v1은 v2 이름별 ownership으로 호환하며 전체 사전 검사와 편집·경합 보호·실패 복구를 유지합니다. 사용자 워크플로우·AGENTS·실행 역할은 자동 갱신 대상이 아닙니다.
- 기존 `paths.skill`/`paths.skillZip`과 개별 설치 기본값을 유지하고 이름별 `paths.skills`/`paths.skillZips`, 개별 `--skill steercards-workflow` 선택을 추가합니다. Desktop에는 두 개의 독립 ZIP을 제공하며 각각 수동 업로드합니다.
- 새 안정 버전으로 패키지를 갱신하고 MCP를 재연결한 뒤 스킬을 다시 불러옵니다. 설치만으로 인터뷰·첫 개발 작업·백그라운드 실행을 시작하지 않습니다. 공개 설치·정적 가이드 검증은 앱 배포와 별도로 확인합니다.

## 0.2.6 작업 흐름을 전달하는 댓글·멘션 지침 (SC-652)

- 사람이 카드 댓글만 훑어도 작업 이유·현재 상황·다음 단계를 이해할 수 있도록 설치 Skill 본문에 댓글 작성 시점을 명시합니다. 착수 의도, 하위 카드 생성·작업 분리 등 중요한 행동의 예고, 의미 있는 진척·문제·해결과 완료·인계를 짧고 자연스럽게 공유합니다.
- 협업 가이드에 실제 프로필 멘션과 간결한 댓글 예시를 제공합니다. 필요한 동료에게 참고할 내용이나 다음 행동을 알리고, 고정 보고서 양식·원시 로그·변화 없는 반복 댓글을 피하도록 안내합니다.
- compact 가이드·full MCP resource·설치 Skill·Desktop ZIP에 같은 원문이 전달됩니다. 기존 관리 설치는 새 npm MCP 시작 또는 최신 setup으로 갱신하며, 이미 읽은 Skill은 새 세션/reload, Desktop ZIP은 수동 재업로드가 필요합니다. 사용자 편집 보호와 SC-651의 검색 안내를 유지합니다.

## 0.2.5 검색 결과의 중복 조회 제거 (SC-651)

- 단순 카드 찾기는 제목·본문을 모두 검색하는 `search_cards`, 복합 표현·범위·근거 구절·줄 번호 조사는 `explore_cards`로 안내합니다. 알려진 workspace/board/path에서 바로 검색하고, 목록의 제목·관련성·링크가 충분하면 종료합니다. 모호한 카드만 추가로 읽도록 MCP instructions·compact metadata·Skill·가이드·README를 맞춥니다.
- `explore` CLI에 `--board`, 반복 `--status`, `--archived active|archived|all`, `--include-relations`를 추가합니다. 기존 입력과 전체 MCP JSON을 보존하고, 카드별 문맥 묶음·URL·실제 상태·선택 관계 요약을 활용하도록 설명합니다. 커서는 명령과 모든 입력 옵션을 그대로 유지해서 이어갑니다.
- 앱 서버의 확장 `explore_cards` 배포가 새 플래그 사용보다 선행되어야 합니다. 기존 설치의 compact metadata/CLI는 npm 갱신과 MCP 재연결, 이미 읽은 Skill은 새 세션/reload가 필요합니다. 관리 Skill은 공식 setup 갱신 절차를 사용하며 고유 사용자 편집을 덮어쓰지 않습니다. Desktop ZIP 재업로드는 수동입니다.

## 0.2.4 관련 카드의 파일 우선 탐색 안내

- 관련 카드는 `explore_cards`로 디렉터리부터 탐색합니다. `ls`의 디렉터리·카드 제목 메타데이터와 `find`의 파일 경로·키를 구분하고, `rg -g card.md`로 제목·본문을 찾은 뒤 `cat`/줄 범위로 읽으며 다음 범위를 점진적으로 좁힙니다.
- 댓글은 본문만으로 맥락이 부족하거나 이력·논의를 요청할 때 보조로 읽습니다. 현재 카드 키·근거 줄·검색 범위와 미완료 커서를 함께 보고하며, 정확한 키 조회와 필터 전용 요청은 해당 도구로 바로 처리합니다.
- MCP 초기 instructions·compact 검색 도구 설명·README·설치 Skill과 탐색 가이드에 같은 흐름을 적용합니다. 기존 작업 배지와 관리 설치 자동 갱신 안내를 보존합니다.

## 0.2.3 수동 병합한 관리 스킬의 갱신 복구 (SC-644)

- 이전 설치 해시와 달라도 현재 관리 파일이 새 배포본의 같은 파일과 byte 단위로 같으면 이미 병합된 파일로 인정합니다. 나머지 갱신과 설치 기록 저장은 기존 해시·잠금·baseline·롤백 절차를 사용합니다.
- 고유 사용자 수정·파일 누락·설정 불일치·symlink·경합·권한 보호와 startup의 같은 버전/downgrade 제한은 유지합니다. 파일을 강제 덮어쓰거나 설치 기록을 삭제·임의 수정하지 않습니다.
- 오류·README·Skill에 백업 후 최신 bundle과 수동 비교·병합하고 정확히 일치한 파일은 setup을 재실행할 수 있음을 안내합니다. 공식 Skill은 착수 전 점유/프로필 확인, 마지막 권한 있는 쓰기 후 clear, 권한 오류에서 키/프로필 변경 우회 금지를 보존합니다.

## 0.2.2 카드 탐색 필터 안내 수정 (SC-635)

- `search_cards`는 상태·승인 필터와 보관 카드 포함 여부에 사용하고, 참여자는 `list_participant_cards`로 보드의 활성 카드를 조회하도록 안내합니다. 다른 속성 구조는 `get_board`와 사용 가능한 도구의 현재 스키마로 확인합니다.
- exploration·discovery·cards 가이드, Skill 개요, README와 MCP 초기 instructions에 같은 안내를 적용합니다. 카드 작업 배지와 관리 설치 자동 갱신 흐름은 유지합니다.

## 0.2.1 카드 작업 배지와 관리 설치 자동 갱신 (SC-634, SC-636)

- 실제 카드 작업 시작 전 `working`, 5분 갱신(10분 stale 이전), 사람 답 대기 시 `waiting_for_input`과 질문, 차단 오류 시 `error`, 재개 시 `working`, 완료·중단·인계 전 clear를 기본 계약으로 안내합니다. 답·해결을 기다리는 동안은 턴 종료만으로 지우지 않습니다. 조회·단순 배정은 배지를 만들지 않습니다.
- claim-managed 카드의 상태 쓰기에는 현재 `claimFence`를 사용하고, 반납·이전 전 유효한 fence로 정리합니다. 소유권을 잃은 뒤 다른 담당자의 배지를 지우지 않습니다. 상태 배지·claim lease·run heartbeat는 각각 유지합니다.
- MCP 초기 instructions와 compact 호출 도구 설명이 같은 핵심 계약을 노출합니다. 설치 Skill·overview/claims-runs/collaboration 가이드 및 full MCP resource에도 안내합니다. upstream 도구 스키마·호출·응답은 그대로 전달하며 자동 상태 쓰기는 추가하지 않습니다.
- npm MCP 명령은 `@latest serve --client <canonical>`으로 다음 프로세스 시작 때 최신 태그를 npm 캐시 정책에 따라 조회합니다. 실행 중 프로세스의 즉시 교체는 수행하지 않습니다. 기존 pinned 설치는 최신 `setup`을 한 번 실행해 전환합니다.
- 새 안정 runtime은 기존 유효 관리 기록·npm 명령·실행 인자가 일치할 때만 관리된 설정/Skill을 갱신하며, 해시·잠금·baseline·롤백 검사를 재사용합니다. 사용자 편집·삭제·readonly·경합은 보존하고 고정 stderr 안내 후 MCP를 계속합니다. 더 새 설치로의 downgrade, raw serve의 새 설치/adoption, `--local` 자동 전환, 자격증명/연결 검사 변경은 수행하지 않습니다.
- 개별/전역 Skill 설치는 수동이고 Desktop ZIP은 갱신 후 수동 업로드합니다. 이미 읽은 Skill은 새 세션/reload가 필요합니다. npx 다운로드 실패는 runtime 이전 단계로서 로컬 갱신 실패 후 연결 유지 범위 밖입니다. 앱 서버 배포·npm 게시·기존 설치 전환은 별도 단계입니다.

## 0.2.0 카드 디렉터리 탐색 (SC-635)

- `steercards explore --workspace ID '<command>' [--cursor TOKEN] [--max-chars N]`가 원격 `explore_cards`를 호출합니다. 전체 MCP JSON과 완료 여부·커서·중단 이유·모의 종료 코드·출처를 보존합니다. 서버의 탐색 도구 배포가 선행되어야 합니다.
- compact 모드는 네 도구를 유지하며 탐색 도구 발견을 안내합니다. 새 `exploration` 가이드를 compact/full resource·설치 Skill·ZIP에 함께 제공합니다. `ls` → 범위를 좁힌 `rg` → `cat`/줄 범위 읽기, 커서 이어보기, 정확한 카드 키 조회·구조화 검색의 역할을 설명합니다.
- 명령은 읽기 전용 가상 파일 탐색이며 활성·보관 카드를 함께 포함하고 로컬 셸·벡터 검색을 실행하지 않습니다. 기존 설치는 새 버전 `setup` 재실행과 MCP 재연결, Desktop Skill ZIP 재업로드로 가이드를 갱신합니다.

## 0.1.6 확인 요청 제목 안내 (SC-591)

- 확인 요청 생성 전에 collaboration 가이드를 읽고, 요청·단계 제목은 행동이나 질문이 분명한 짧은 문장으로 작성하도록 안내합니다. 기대 결과와 상세 배경은 각각 `expected`와 연결 카드 본문으로 나눕니다.
- compact 가이드, full MCP resource, 설치 스킬과 내보낸 ZIP에 같은 안내가 포함됩니다. 기존 설치의 스킬을 갱신하려면 최신 버전 `setup`을 다시 실행하고 MCP를 재연결합니다. Desktop에 올린 스킬은 새 ZIP을 다시 업로드합니다.
- 공통 MCP 도구 설명은 앱 배포에서 별도로 제공됩니다. compact 모드의 도구 검색은 원격 카탈로그를 새로 조회하므로, 기존 연결도 `request_human_check`를 다시 검색한 뒤 설명을 읽으면 새 안내를 받습니다. full 모드 등에서 이전 설명을 유지하면 MCP를 재연결합니다.

## 0.1.5 설치 흐름 변경 (SC-587)

- `setup --setup-code-stdin --confirm-existing-key`는 기존 프로젝트 Key가 있으면 파일을 쓰거나 코드를 교환하지 않고 정상 대기 보고서(`status:"confirmation-required"`, `ok:false`, exit 0)를 반환합니다. 선택 후 `--keep-agent-key` 또는 `--replace-agent-key`를 추가합니다. 옵션 없는 공개 명령은 이전 동작을 유지합니다.
- stderr의 안전한 JSONL 진행 이벤트와 stdout 최종 보고서의 단계별·전체 소요 시간을 제공합니다. 측정에는 설치기 이전의 npm 다운로드가 포함되지 않습니다.
- 자동 연결 검사는 한 번 실행하며 15초 제한에서 HTTP 요청도 취소합니다. 키 보존·파일 충돌·코드 재시도 방지 규칙은 유지합니다.
- 앱의 축약 프롬프트가 새 옵션을 사용하기 전에 npm 0.1.5 공개 설치 검증을 완료합니다. 병합·Release 게시·registry 출처 확인·공개 QA는 별도 단계입니다.

## 최초 설정

1. npm의 `steercards` 조직과 패키지 쓰기 권한을 확인합니다. trusted publisher는 패키지가 레지스트리에 존재해야 설정할 수 있습니다. 최초 `0.1.0`은 검사한 tarball을 유지관리자의 npm 로그인·2FA로 일반 게시합니다.

   ```sh
   npm publish /absolute/path/steercards-agent-tools-0.1.0.tgz --access public --ignore-scripts
   npm view @steercards/agent-tools@0.1.0 version dist.integrity
   ```

   로컬 최초 게시에는 provenance가 없습니다. 다음 `0.1.1`은 아래 OIDC 절차로 게시하여 provenance를 확인합니다. 이미 게시한 버전은 덮어쓸 수 없습니다.
2. GitHub 저장소의 Settings → Environments에 `npm` 환경을 만듭니다. 릴리스 권한을 가진 유지관리자만 릴리스 태그를 만들 수 있도록 저장소 ruleset과 환경 보호 규칙을 관리합니다.
3. npm 패키지 Settings → Trusted Publisher에 아래 값을 등록합니다. 환경 이름까지 대소문자를 정확히 맞춥니다.

   | 항목 | 값 |
   | --- | --- |
   | Provider | GitHub Actions |
   | Organization or user | `velody-ai` |
   | Repository | `steercards-agent-tools` |
   | Workflow filename | `publish.yml` |
   | Environment name | `npm` |
   | Allowed actions | `npm publish` 허용 |

   신규 설정은 staged publish만 기본 허용할 수 있으므로 직접 게시 권한을 명시적으로 켭니다. 워크플로는 장기 npm 토큰 없이 GitHub OIDC로 인증합니다. `NPM_TOKEN`·`NODE_AUTH_TOKEN` secret은 추가하지 않습니다.
4. 새 trusted publisher는 등록 후 2일 안에 첫 게시를 성공해야 검증됩니다. 다음 버전 PR과 검사가 준비되어 실제 OIDC 게시를 바로 이어갈 때 등록합니다. OIDC 확인 후 npm 패키지의 Publishing access를 **Require two-factor authentication and disallow tokens**로 설정합니다.

## 새 버전 게시

1. 버전 변경은 별도 PR로 검토합니다. `npm version patch --no-git-tag-version`(또는 `minor`/`major`)으로 `package.json`과 `package-lock.json`의 버전을 함께 올리고 main에 병합합니다.
2. README의 개발 검사를 실행하고 `npm pack --dry-run`의 포함 파일을 확인합니다. `.env`, 키, 테스트 데이터가 없어야 하며 `dist`, Skill, README, LICENSE가 포함되어야 합니다. 실제 tarball을 별도 디렉터리에 설치해 CLI와 `setup`도 확인합니다.
3. 통과한 main 커밋을 대상으로 `v<package.json 버전>` 태그의 안정 버전 GitHub Release를 게시합니다. CLI 예시:

   ```sh
   gh release create v0.1.1 --repo velody-ai/steercards-agent-tools --target <검증한-main-커밋-SHA> --title v0.1.1 --generate-notes
   ```

   예시 버전과 SHA는 실제 릴리스에 맞춥니다. 초안 저장만으로는 게시하지 않으며 prerelease는 건너뜁니다. `latest` 외의 배포 태그는 현재 워크플로의 지원 범위에 없습니다.
4. Actions의 **Publish to npm** 실행 성공을 확인합니다. 워크플로는 태그·버전 일치와 main 포함 여부를 확인한 뒤 Node 24/npm 11.5.1 이상에서 설치·타입 검사·테스트·빌드·패키지 목록 검사를 다시 실행합니다. 게시 빌드는 의존성 캐시를 사용하지 않고, 검증한 `dist`를 공개 접근·provenance와 함께 게시합니다.
5. `npm view @steercards/agent-tools@<버전> version dist.integrity dist.attestations`로 버전과 출처 증명을 확인합니다. 임시 프로젝트에서 정확한 게시 버전의 `--help`, `setup --dry-run`, 실제 설치와 재실행을 확인합니다. 이 QA 후 작업을 완료합니다.

## 실패와 재실행

- OIDC 인증 오류: npm 설정의 저장소·workflow 파일명·`npm` 환경·직접 게시 권한을 확인합니다. GitHub-hosted runner와 npm 최소 버전도 확인합니다. 임시 해결용 토큰을 추가하지 않습니다.
- 태그·버전 또는 main 포함 검사 실패: 릴리스가 가리키는 커밋과 버전 변경 PR을 확인합니다. 이미 게시된 npm 버전은 덮어쓰지 않습니다.
- staged 버전은 직접 게시와 같은 버전 공간을 사용합니다. `0.1.0`을 stage한 상태에서 같은 버전을 직접 게시하면 `E409`가 발생했습니다. 최초 placeholder만 있는 패키지에서 마지막 stage를 reject하자 패키지가 레지스트리에서 조회되지 않고 OIDC 재시도는 `E404`로 실패했습니다([실행 기록](https://github.com/velody-ai/steercards-agent-tools/actions/runs/39330030138)). trusted publisher 설정의 삭제 여부는 이 결과만으로 판단하지 않습니다. 초기 설정에 stage → reject 절차를 사용하지 않습니다. 일반 최초 게시 후 패키지와 기존 trusted publisher 설정을 확인하고 필요한 설정을 진행합니다.
- 게시 후 후속 단계가 실패했다면 먼저 `npm view`로 게시 여부를 확인합니다. 미게시일 때만 실패한 Actions 작업을 재실행합니다. 이미 게시된 버전에 다시 `npm publish`하면 오류가 납니다.

근거: [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/), [npm provenance](https://docs.npmjs.com/generating-provenance-statements/), [npm trust 전제 조건](https://docs.npmjs.com/cli/v11/commands/npm-trust/).
