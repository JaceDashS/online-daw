import { importMidiFileToProject } from '../midi/MidiParser';
import { createInitialProject } from '../../store/projectState';
import type { Project } from '../../types/project';

// 데모 곡 MIDI 파일 목록
const DEMO_MIDI_FILES = [
  'Jace - Glassy Snow.mid',
  // 여기에 추가 MIDI 파일을 나열할 수 있습니다
];

/**
 * 데모 곡 하나를 읽어 바로 불러올 수 있는 프로젝트로 만듭니다.
 * 첫 템포는 정수 BPM으로 맞추고, 첫 트랙에는 곡 이름을 붙이며, 새 프로젝트의 마스터 이펙트를 씁니다.
 */
export async function loadDemoProject(): Promise<Project> {
  const selectedFile = DEMO_MIDI_FILES[Math.floor(Math.random() * DEMO_MIDI_FILES.length)];
  // Electron 패키징(file://)에서는 절대경로가 파일시스템 루트로 해석되므로 index.html 기준 상대경로로 읽는다.
  const filePath = `./samples/midi-files/${selectedFile}`;
  const response = await fetch(filePath);
  if (!response.ok) throw new Error(`Failed to load MIDI file: ${filePath} ${response.statusText}`);

  const project = importMidiFileToProject(new Uint8Array(await response.arrayBuffer()));
  const firstTempo = project.timing?.tempoMap[0];
  // MPQN을 BPM으로 변환: BPM = 60,000,000 / MPQN
  if (firstTempo) firstTempo.mpqn = 60000000 / Math.round(60000000 / firstTempo.mpqn);
  if (project.tracks[0]) project.tracks[0].name = selectedFile.replace(/\.(mid|midi)$/i, '');
  project.masterEffects = createInitialProject().masterEffects;
  return project;
}
