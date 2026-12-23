# Project Replacement

[Design](../../../design/app/30-project-save-load-specification.md) · [Specification](../../../specs/app/30-project-save-load-specification.md#project-replacement)

## Failed Replacement

- Input: 편집 이력이 남은 곡 A와 미지원 버전, 빈 타이밍 객체, 유효하지 않은 템포, 중복 ID, 없는 트랙 참조, 잘못된 음표·컨트롤·이펙트 중 하나가 들어 있는 후보 프로젝트
- Steps: 각 후보를 로드하고 현재 프로젝트와 인덱스, 변경 알림, 문서 세대를 검사한 뒤 실행 취소한다.
- Result: 교체는 실패하고 알림은 발생하지 않는다. A의 객체와 인덱스, 문서 세대가 유지되고 A의 편집을 취소할 수 있다.
- Test: [scripts/store-tests/index.ts](../../../../scripts/store-tests/index.ts) — projectState: malformed loads preserve document, indexes, histories and notifications

## Legacy And Trimmed Parts

- Input: 구형 마디 기반 파트, 960 PPQN 프로젝트, 음수 상대 위치의 음표와 컨트롤, 길이 0인 컨트롤 전용 파트
- Steps: 각 프로젝트를 로드해 파트와 음표의 틱을 확인한다.
- Result: 구형 파트와 음표는 같은 해상도로 변환된다. 잘라낸 영역의 원본 값과 선택 필드가 없는 음표도 보존된다.
- Test: [store-tests](../../../../scripts/store-tests/index.ts) — actual measure-based legacy parts and notes migrate before validation · legacy conversion preserves an existing nondefault PPQN · signed offsets, trimmed notes, optional channels and zero-length CC parts load

## Track Fields

- Input: 이름이나 악기명이 없는 트랙, 잘못된 음소거 값, 정상 QA 프로젝트와 유한한 1 초과 트랙 게인
- Steps: 각각 불러와 현재 프로젝트를 확인한다.
- Result: 잘못된 필드로 인한 교체를 막고 QA 프로젝트와 1 초과 게인은 그대로 허용한다.
- Test: [store-tests](../../../../scripts/store-tests/index.ts) — malformed loads preserve document, indexes, histories and notifications · generated QA fixture and finite track gains above unity still load

## Valid Replacement

- Input: 기존 형식의 BPM과 박자 정보가 있는 프로젝트 및 정상적인 버전 2 프로젝트
- Steps: 각 프로젝트를 스토어에 로드한다.
- Result: 기존 형식은 마이그레이션되며 새 문서를 열 때마다 문서 세대가 한 번씩 증가한다.
- Test: [scripts/store-tests/index.ts](../../../../scripts/store-tests/index.ts) — projectState: valid empty timing maps and legacy timing defaults still load

