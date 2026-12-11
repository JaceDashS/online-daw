import type { ElectronAPI } from '../../types/electron';

export interface ProjectFile {
  generation: number;
  name: string;
  midiFileName: string;
  jsonHandle?: string;
  midiHandle?: string;
}

export function boundFile(file: ProjectFile | null, generation: number): ProjectFile | null {
  return file?.generation === generation ? file : null;
}

export async function saveNativeProjectAs(
  api: Pick<ElectronAPI, 'saveFile'>, name: string, json: string, midi: Uint8Array,
  generation: number, bind: (file: ProjectFile) => void,
): Promise<void> {
  const saved = await api.saveFile({ fileName: name + '.json', content: json });
  if (saved.canceled || !saved.filePath) return;
  const file = { generation, name, midiFileName: name + '.mid', jsonHandle: saved.filePath };
  bind(file);
  const companion = await api.saveFile({ fileName: file.midiFileName, content: midi.buffer as ArrayBuffer, isBinary: true });
  if (!companion.canceled && companion.filePath) bind({ ...file, midiHandle: companion.filePath });
}
