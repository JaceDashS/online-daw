/**
 * 노래 폴더와 그 안의 파일 이름 규칙입니다. 렌더러도 같은 규칙을 씁니다.
 * 메인 프로세스 빌드는 electron/ 밖을 가져오면 출력 경로가 바뀌므로 여기에 둡니다.
 */

export const PROJECT_JSON = 'project.json';
export const SONG_MIDI = 'song.mid';

/** 노래 폴더 안에서 읽고 쓸 수 있는 경로는 이 셋뿐입니다. */
const SONG_PATH = /^(project\.json|song\.mid|audio\/[A-Za-z0-9_-]{1,64}\.[a-z0-9]{1,8})$/;
export const isSongPath = (path: unknown): path is string => typeof path === 'string' && SONG_PATH.test(path);

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[<>:"/\\|?*\x00-\x1f]/g;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** 사용자가 적은 이름을 폴더와 파일 이름으로 쓸 수 있게 바꿉니다. */
export function songFolderName(input: string): string {
  const name = input.replace(FORBIDDEN, '').trim().slice(0, 100).replace(/[. ]+$/, '');
  if (!name) return 'project';
  return RESERVED.test(name) ? `_${name}` : name;
}

/** 이미 있는 폴더를 피할 때 차례로 시도할 이름 */
export const candidateName = (name: string, index: number) => index === 0 ? name : `${name} (${index + 1})`;
export const MAX_NAME_ATTEMPTS = 100;
