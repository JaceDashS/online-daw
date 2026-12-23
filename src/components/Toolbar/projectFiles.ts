import type { ElectronAPI } from '../../types/electron';

export interface ProjectFile {
  generation: number;
  name: string;
  midiFileName: string;
  jsonHandle?: string;
  midiHandle?: string;
  companionFileName?: string;
  requestMidiDestination?: boolean;
}

export function boundFile(file: ProjectFile | null, generation: number): ProjectFile | null {
  return file?.generation === generation ? file : null;
}

type NativeSaveAPI = Pick<ElectronAPI, 'saveFile' | 'saveFileHandle'>;

function nativePathParts(value: string): { directory: string; name: string; windows: boolean } {
  const windows = /^[a-z]:[\\/]|^\\\\/i.test(value);
  const normalized = windows ? value.replace(/\\/g, '/') : value;
  const index = normalized.lastIndexOf('/');
  return { directory: index < 0 ? '' : normalized.slice(0, index + 1), name: normalized.slice(index + 1), windows };
}

function nativeJson(json: string, companionFileName?: string): string {
  const project = JSON.parse(json);
  delete project.midiFileName;
  if (companionFileName) project.midiFileName = companionFileName;
  return JSON.stringify(project, null, 2);
}

async function chooseNativeMidi(
  api: NativeSaveAPI, file: ProjectFile, json: string, midi: Uint8Array,
  bind: (file: ProjectFile) => void, isCurrent: () => boolean,
  suggestedName?: string,
): Promise<void> {
  if (!isCurrent()) return;
  const jsonPath = nativePathParts(file.jsonHandle!);
  const defaultName = suggestedName && /^[^/\\:]+\.midi?$/i.test(suggestedName)
    ? suggestedName : jsonPath.name.replace(/\.json$/i, '') + '.mid';
  const suggestedPath = jsonPath.directory + defaultName;
  const defaultPath = jsonPath.windows ? suggestedPath.replace(/\//g, '\\') : suggestedPath;
  const companion = await api.saveFile({ fileName: defaultPath, content: midi.buffer as ArrayBuffer, isBinary: true });
  if (!isCurrent() || companion.canceled || !companion.filePath) return;
  const midiPath = nativePathParts(companion.filePath);
  const sameDirectory = jsonPath.windows
    ? jsonPath.directory.toLowerCase() === midiPath.directory.toLowerCase()
    : jsonPath.directory === midiPath.directory;
  const confirmed = {
    ...file, midiHandle: companion.filePath, midiFileName: midiPath.name,
    companionFileName: sameDirectory ? midiPath.name : undefined,
  };
  bind(confirmed);
  if (!confirmed.companionFileName || !isCurrent()) return;
  await api.saveFileHandle({ filePath: file.jsonHandle!, content: nativeJson(json, confirmed.companionFileName) });
}

export async function saveNativeProjectAs(
  api: NativeSaveAPI, name: string, json: string, midi: Uint8Array,
  generation: number, bind: (file: ProjectFile) => void,
  isCurrent: () => boolean = () => true,
  onSaved: (name: string) => void = () => {},
): Promise<void> {
  const saved = await api.saveFile({ fileName: name + '.json', content: nativeJson(json) });
  if (saved.canceled || !saved.filePath) return;
  onSaved(nativePathParts(saved.filePath).name.replace(/\.json$/i, ''));
  if (!isCurrent()) return;
  const savedName = nativePathParts(saved.filePath).name.replace(/\.json$/i, '');
  const file = { generation, name: savedName, midiFileName: savedName + '.mid', jsonHandle: saved.filePath };
  bind(file);
  await chooseNativeMidi(api, file, json, midi, bind, isCurrent);
}

export async function quickSaveNativeProject(
  api: NativeSaveAPI, file: ProjectFile, json: string, midi: Uint8Array,
  bind: (file: ProjectFile) => void, isCurrent: () => boolean,
  onSaved: () => void = () => {},
): Promise<void> {
  if (!isCurrent() || !file.jsonHandle) return;
  await api.saveFileHandle({ filePath: file.jsonHandle, content: nativeJson(json, file.companionFileName) });
  onSaved();
  if (!isCurrent()) return;
  if (file.midiHandle) {
    await api.saveFileHandle({ filePath: file.midiHandle, content: midi.buffer as ArrayBuffer, isBinary: true });
  } else if (file.requestMidiDestination) {
    const jsonOnly = { ...file, requestMidiDestination: false };
    bind(jsonOnly);
    await chooseNativeMidi(api, jsonOnly, json, midi, bind, isCurrent, file.midiFileName);
  }
}
