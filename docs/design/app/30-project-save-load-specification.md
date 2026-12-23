# Project Replacement

[SaveLoadButtons.tsx](../../../src/components/Toolbar/SaveLoadButtons.tsx)는 웹과 Electron에서 JSON의 외부 구조를 검사한다. 파일 정보는 로드에 성공한 후 연결한다. [projectState.ts](../../../src/store/projectState.ts)의 `setProject`는 입력 프로젝트에 기존 마이그레이션과 기본 타이밍 처리를 적용한 뒤 PPQN, 템포와 박자 이벤트, 트랙과 파트의 ID를 확인한다. 빈 이벤트 배열에는 기존 기본값을 사용한다.

[projectMigration.ts](../../../src/store/projectMigration.ts)의 `migrateProjectAtLoad`는 구형 마디 기반 파트와 음표에 기존 PPQN을 적용해 틱으로 변환한다. `validateProjectForLoad`는 트랙과 파트 ID 집합으로 중복과 누락된 참조를 검사하고 음표, 컨트롤 변경, 이펙트 값을 확인한다. 잘린 음표와 컨트롤 변경의 음수 상대 위치 및 길이 0인 컨트롤 전용 파트는 허용한다.

검증에 실패하면 현재 프로젝트를 교체하거나 인덱스와 편집 기록을 변경하기 전에 예외를 던진다. 성공하면 기존 교체 절차에 따라 스토어를 갱신하고 변경을 알린다.

```mermaid
flowchart LR
  A[Prepare candidate] --> B{Valid timing and IDs}
  B -->|No| C[Keep current project]
  B -->|Yes| D[Apply project and notify]
```

## Invalid Timing

- Input: 편집 기록이 있는 프로젝트와 템포 맵이 없는 타이밍 객체
- Steps: 새 프로젝트를 `setProject`에 전달한다.
- Result: 오류가 발생하며 기존 프로젝트와 문서 세대가 그대로 유지된다.

[Specification](../../specs/app/30-project-save-load-specification.md#project-replacement) · [Architecture](../../architecture/20-data-flow.md) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md)

