import { getDocumentGeneration } from '../../store/projectState';
import { boundFile, quickSaveNativeProject, saveLocationLabel, type ProjectFile } from './projectFiles';
import SoundLossDialog from './SoundLossDialog';
import AudioImportDialog from '../AudioImportDialog';
import { chooseAndImportAudio } from '../audioImport';
import { pickNewSongFolder, pickSongFolder, supportsSongFolders } from '../../core/songStorage/platformFolders';
import { readSong, SongFolderError, writeSong, type LoadedSong, type SongFolder } from '../../core/songStorage/songFolder';
import { SONG_MIDI, songFolderName } from '../../core/songStorage/names';
import { adoptSong, songContent } from '../../core/songStorage/songProject';
import { openSongZip, zipSong } from '../../core/songStorage/songZip';
import { hasUnsavedSounds, holdSounds, listSounds, markSoundsSaved, markSoundsUnsaved, missingSounds, startSoundStore } from '../../core/sounds/soundStore';
import { confirmSoundLoss } from '../../core/sounds/soundLoss';
import { showSuccess } from '../../utils/toastStore';
import { MAX_TRACKS, planMidiMerge, selectImportTracks } from '../../core/midi/importPlan';
import ImportTracksDialog from './ImportTracksDialog';
import { createBandProject, createEmptyProject } from '../../store/newProject';
import { loadDemoProject } from '../../core/demo/demoProject';
import { generateUUID } from '../../core/sync/utils/uuid';
import { isCollaborationSessionActive } from '../../core/sync/collaborationSession';
import { showWarning } from '../../utils/toastStore';
import { beginRecoverySave, nameRecoveryDocument } from '../../core/recovery/projectRecovery';
import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import styles from './SaveLoadButtons.module.css';
import { setAudioSettingsOpen } from '../../utils/audioSettingsWindow';
import { getProject, setProject, subscribeToProjectChanges } from '../../store/projectStore';
import type { Project } from '../../types/project';
import { exportProjectToMidiFile } from '../../core/midi/MidiExporter';
import { importMidiFileToProject } from '../../core/midi/MidiParser';
import { useWindowWidth } from '../../hooks/useWindowWidth';
import { useHoverMenu } from '../../hooks/useHoverMenu';
import { BREAKPOINTS } from '../../constants/ui';
import { useSongRange } from '../../hooks/useSongRange';
import { summarizeMidiExport } from './midiExportSummary';
import { addTracksByUser } from '../../store/actions/userEdits';

/**
 * 플랫폼 타입
 * 웹과 React Native를 구분하기 위한 타입
 */
type Platform = 'web' | 'native';

/**
 * 플랫폼 감지 함수
 * Electron, React Native, 웹 환경을 자동으로 감지
 */
const detectPlatform = (): Platform => {
  // Electron 환경 감지
  if (typeof window !== 'undefined' && window.electronAPI) {
    return 'native';
  }
  // React Native 환경 감지 (나중에 확장 시 사용)
  // if (typeof navigator !== 'undefined' && navigator.product === 'ReactNative') {
  //   return 'native';
  // }
  return 'web';
};

/** 저장 창이 하는 일. json은 예전 .json 파일을 다시 받는 웹 저장입니다. */
type SaveMode = 'json' | 'folder' | 'zip' | 'midi';

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const NEW_PROJECT_ENTRIES = [
  { kind: 'empty', label: 'Empty', title: 'One empty piano track' },
  { kind: 'band', label: 'Drums + Bass + Lead', title: 'Three tracks with an empty 8 bar part each' },
  { kind: 'demo', label: 'Demo song', title: 'Open the demo song' },
] as const;
type NewProjectKind = typeof NEW_PROJECT_ENTRIES[number]['kind'];

/**
 * 저장/불러오기 버튼 컴포넌트 Props
 */
interface SaveLoadButtonsProps {
  /** 프로젝트 저장 콜백 함수 (선택, 제공되지 않으면 기본 저장 로직 사용) */
  onSave?: (project: Project) => void;
  /** 프로젝트 불러오기 콜백 함수 (선택, 제공되지 않으면 기본 불러오기 로직 사용) */
  onLoad?: (project: Project) => void;
  /** 플랫폼 타입 (선택, 자동 감지) */
  platform?: Platform;
}

const SaveLoadButtons: React.FC<SaveLoadButtonsProps> = ({ 
  onSave,
  onLoad,
  platform,
}) => {
  const songRange = useSongRange();
  const currentPlatform = platform || detectPlatform();
  const isWeb = currentPlatform === 'web';
  const fileInputRef = useRef<HTMLInputElement>(null);
  const midiFileInputRef = useRef<HTMLInputElement>(null);
  const fileMenu = useHoverMenu();
  const closeFileMenu = fileMenu.close;
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showSaveNameModal, setShowSaveNameModal] = useState(false);
  const [saveMode, setSaveMode] = useState<SaveMode>('folder');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  /** 폴더 저장은 요청한 순서대로 씁니다. */
  const folderSaves = useRef<Promise<unknown>>(Promise.resolve());
  const choosingPlace = useRef(false);
  const [projectName, setProjectName] = useState('project');
  const [exportRangeOnly, setExportRangeOnly] = useState(false);
  const [projectRevision, setProjectRevision] = useState(0);
  const [loadedProjectFile, setLoadedProjectFile] = useState<ProjectFile | null>(null);
  const saveAttempt = useRef(0);
  // 뒤에 시작한 불러오기가 있으면 늦게 끝난 파일 읽기는 버린다.
  const loadAttempt = useRef(0);
  const currentFile = useCallback(() =>
    boundFile(loadedProjectFile, getDocumentGeneration()),
  [loadedProjectFile]);
  const [pendingProject, setPendingProject] = useState<Project | null>(null);
  const [pendingFileInput, setPendingFileInput] = useState<HTMLInputElement | null>(null);
  const [startAsNewProject, setStartAsNewProject] = useState(true);
  const [importToSingleTrack, setImportToSingleTrack] = useState(false);
  const [startFromTrack, setStartFromTrack] = useState(1);
  const [pendingNew, setPendingNew] = useState<NewProjectKind | null>(null);
  const [trackChoice, setTrackChoice] = useState<{ project: Project; input: HTMLInputElement | null } | null>(null);
  const windowWidth = useWindowWidth();
  const projectNameInputRef = useRef<HTMLInputElement>(null);
  
  const isNarrowScreen = windowWidth <= BREAKPOINTS.ICON_ONLY;
  const collaborationActive = isCollaborationSessionActive();
  const replaceProjectOnImport = startAsNewProject && !collaborationActive;

  const preventCollaborativeReplacement = () => {
    if (!isCollaborationSessionActive()) return false;
    showWarning('Leave the collaboration session before opening a project or starting a new project. You can still import MIDI into the current project.');
    return true;
  };

  const handleQuickSave = useCallback(async () => {
    const destination = currentFile();
    if (!destination) return;
    
    const project = getProject();
    const recoverySave = beginRecoverySave();
    const baseFileName = destination.name;
    const midiFileName = destination.midiFileName;
    
    // 저장할 프로젝트 데이터 생성 (JSON용)
    const savedProject = {
      ...project,
      midiFileName: midiFileName,
    };
    
    const json = JSON.stringify(savedProject, null, 2);
    
    // Electron 환경: 파일 핸들로 덮어쓰기
    if (!isWeb && window.electronAPI && destination.jsonHandle) {
      try {
        const generation = getDocumentGeneration();
        const attempt = ++saveAttempt.current;
        const isCurrent = () => attempt === saveAttempt.current && generation === getDocumentGeneration();
        const midi = destination.midiHandle || destination.requestMidiDestination
          ? exportProjectToMidiFile(project) : new Uint8Array();
        await quickSaveNativeProject(window.electronAPI, destination, json, midi, file => {
          if (isCurrent()) setLoadedProjectFile(file);
        }, isCurrent, () => recoverySave.done(baseFileName));
      } catch (error) {
        console.error('Failed to save file:', error);
        alert('Failed to save file');
      }
      return;
    }
    
    // 웹 환경: 다운로드 (덮어쓰기 불가능)
    const jsonBlob = new Blob([json], { type: 'application/json' });
    const jsonUrl = URL.createObjectURL(jsonBlob);
    const jsonLink = document.createElement('a');
    jsonLink.href = jsonUrl;
    jsonLink.download = `${baseFileName}.json`;
    document.body.appendChild(jsonLink);
    jsonLink.click();
    document.body.removeChild(jsonLink);
    URL.revokeObjectURL(jsonUrl);
    recoverySave.done(baseFileName);
    
    // MIDI 파일 다운로드
    try {
      const midiData = exportProjectToMidiFile(project);
      const midiBlob = new Blob([midiData.buffer as ArrayBuffer], { type: 'audio/midi' });
      const midiUrl = URL.createObjectURL(midiBlob);
      const midiLink = document.createElement('a');
      midiLink.href = midiUrl;
      midiLink.download = midiFileName;
      document.body.appendChild(midiLink);
      setTimeout(() => {
        midiLink.click();
        document.body.removeChild(midiLink);
        URL.revokeObjectURL(midiUrl);
      }, 100);
    } catch (error) {
      console.error('Failed to export MIDI file:', error);
      alert('Failed to export MIDI file');
    }
  }, [currentFile, isWeb]);

  const openSaveDialog = useCallback((mode: SaveMode, name: string, notice: string | null = null) => {
    setSaveMode(mode);
    setSaveNotice(notice);
    setProjectName(name);
    if (mode === 'midi') setExportRangeOnly(false);
    setShowSaveNameModal(true);
    // 모달이 열릴 때 입력 필드에 포커스
    setTimeout(() => {
      projectNameInputRef.current?.focus();
      projectNameInputRef.current?.select();
    }, 0);
    closeFileMenu();
  }, [closeFileMenu]);

  /** 새 자리에 저장할 때의 창. 폴더를 쓸 수 없는 브라우저는 zip을 받습니다. */
  const openNewPlaceDialog = useCallback((notice: string | null = null) => {
    const file = currentFile();
    const reason = file && !file.kind && listSounds().length > 0
      ? `${file.name}.json cannot hold sound, so this project needs a folder.` : null;
    openSaveDialog(supportsSongFolders() ? 'folder' : 'zip', file?.name || 'project', notice ?? reason);
  }, [currentFile, openSaveDialog]);

  /** 지금 내용을 폴더에 씁니다. existing은 이미 이 곡을 담은 폴더입니다. */
  const saveToFolder = useCallback((folder: SongFolder, existing: boolean, generation: number) => {
    const release = holdSounds();
    const run = async () => {
      if (generation !== getDocumentGeneration()) return;
      const recoverySave = beginRecoverySave();
      try {
        const content = await songContent(getProject());
        const { written } = await writeSong(folder, content, existing);
        recoverySave.done(folder.name);
        if (generation !== getDocumentGeneration()) return;
        markSoundsSaved(written);
        setLoadedProjectFile({ generation, kind: 'folder', folder, name: folder.name, midiFileName: SONG_MIDI });
        const missing = content.sounds.length - written.length;
        if (missing > 0) showWarning(`Saved to folder “${folder.name}” without ${missing} missing ${missing === 1 ? 'sound' : 'sounds'}.`, 10000);
        else showSuccess(`Saved to folder “${folder.name}”.`, 3000);
      } catch (error) {
        console.error('Failed to save the project folder:', error);
        if (error instanceof SongFolderError && error.problem === 'gone') {
          if (generation !== getDocumentGeneration()) return;
          markSoundsUnsaved();
          setLoadedProjectFile(null);
          openSaveDialog(supportsSongFolders() ? 'folder' : 'zip', folder.name,
            `The folder “${folder.name}” was moved, renamed or deleted. Nothing was written. Choose a place to save the project again.`);
        } else if (error instanceof SongFolderError) {
          alert('The project was not saved because writing to the folder was not allowed. Press Save again to allow it, or use Save As.');
        } else {
          alert(`Failed to save the project. ${errorText(error)}`);
        }
      }
    };
    const queued = folderSaves.current.then(run).finally(release);
    folderSaves.current = queued.catch(() => {});
    return queued;
  }, [openSaveDialog]);

  const saveToNewFolder = async (name: string) => {
    if (choosingPlace.current) return;
    choosingPlace.current = true;
    const generation = getDocumentGeneration();
    try {
      const folder = await pickNewSongFolder(songFolderName(name));
      if (folder) await saveToFolder(folder, false, generation);
    } catch (error) {
      console.error('Failed to create the project folder:', error);
      alert(error instanceof SongFolderError
        ? 'The project was not saved because writing to that place was not allowed.'
        : `Failed to save the project. ${errorText(error)}`);
    } finally {
      choosingPlace.current = false;
    }
  };

  const saveAsZip = async (name: string) => {
    const generation = getDocumentGeneration();
    const release = holdSounds();
    const recoverySave = beginRecoverySave();
    try {
      const content = await songContent(getProject());
      downloadBlob(await zipSong(name, content), `${name}.zip`);
      recoverySave.done(name);
      if (generation !== getDocumentGeneration()) return;
      markSoundsSaved(content.sounds.filter(sound => sound.data).map(sound => sound.info.id));
      setLoadedProjectFile({ generation, kind: 'zip', name, midiFileName: SONG_MIDI });
    } catch (error) {
      console.error('Failed to save the zip file:', error);
      alert(`Failed to save the project. ${errorText(error)}`);
    } finally {
      release();
    }
  };

  const handleSaveProject = useCallback(() => {
    const file = currentFile();
    if (file?.folder) {
      closeFileMenu();
      void saveToFolder(file.folder, true, file.generation);
      return;
    }
    // 소리가 없는 예전 .json 파일은 그 파일에 계속 저장합니다.
    if (file && !file.kind && listSounds().length === 0) {
      if (isWeb) openSaveDialog('json', file.name);
      else {
        void handleQuickSave();
        closeFileMenu();
      }
      return;
    }
    openNewPlaceDialog();
  }, [isWeb, currentFile, saveToFolder, handleQuickSave, openSaveDialog, openNewPlaceDialog, closeFileMenu]);

  const handleConfirmSave = async () => {
    const project = getProject();
    
    // 파일명 검증 (빈 문자열, 특수문자 제거)
    let baseFileName = projectName.trim() || 'project';
    // 파일명에 사용할 수 없는 문자 제거
    baseFileName = baseFileName.replace(/[<>:"/\\|?*]/g, '');
    if (baseFileName === '') {
      baseFileName = 'project';
    }
    
    if (saveMode === 'midi') {
      // MIDI만 저장
      handleExportMidiWithName(baseFileName);
      setShowSaveNameModal(false);
      return;
    }
    
    if (onSave) {
      onSave(project);
      setShowSaveNameModal(false);
      return;
    }
    
    if (saveMode !== 'json') {
      setShowSaveNameModal(false);
      // 폴더 선택은 사용자 동작 안에서 바로 불러야 합니다.
      await (saveMode === 'folder' ? saveToNewFolder(baseFileName) : saveAsZip(baseFileName));
      return;
    }
    
    // 예전 .json 파일: JSON + MIDI 파일 모두 받기
    const midiFileName = `${baseFileName}.mid`;
    const recoverySave = beginRecoverySave();
    // 저장할 프로젝트 데이터 생성 (JSON용)
    const savedProject = {
      ...project,
      midiFileName: midiFileName,
    };
    
    const json = JSON.stringify(savedProject, null, 2);
    
    // 웹 환경: 다운로드
    const jsonBlob = new Blob([json], { type: 'application/json' });
    const jsonUrl = URL.createObjectURL(jsonBlob);
    const jsonLink = document.createElement('a');
    jsonLink.href = jsonUrl;
    jsonLink.download = `${baseFileName}.json`;
    document.body.appendChild(jsonLink);
    jsonLink.click();
    document.body.removeChild(jsonLink);
    URL.revokeObjectURL(jsonUrl);
    recoverySave.done(baseFileName);
    
    // MIDI 파일 다운로드
    try {
      const midiData = exportProjectToMidiFile(project);
      const midiBlob = new Blob([midiData.buffer as ArrayBuffer], { type: 'audio/midi' });
      const midiUrl = URL.createObjectURL(midiBlob);
      const midiLink = document.createElement('a');
      midiLink.href = midiUrl;
      midiLink.download = midiFileName;
      document.body.appendChild(midiLink);
      setTimeout(() => {
        midiLink.click();
        document.body.removeChild(midiLink);
        URL.revokeObjectURL(midiUrl);
      }, 100);
    } catch (error) {
      console.error('Failed to export MIDI file:', error);
      alert('Failed to export MIDI file');
    }
    
    // 저장한 파일 정보를 추적하도록 업데이트 (웹에서는 파일명만 저장)
    setLoadedProjectFile({
      generation: getDocumentGeneration(),
      name: baseFileName,
      midiFileName: midiFileName,
    });
    
    setShowSaveNameModal(false);
  };

  const handleCancelSave = () => {
    setShowSaveNameModal(false);
    setProjectName('project');
  };

  const handleSaveMidiOnly = () => {
    // MIDI만 저장: 프로젝트명 입력 모달 표시
    openSaveDialog('midi', 'project');
  };

  /** 폴더나 zip에서 읽은 곡을 엽니다. */
  const openSong = async (song: LoadedSong, attempt: number, file: Omit<ProjectFile, 'generation' | 'midiFileName'>) => {
    const project: unknown = JSON.parse(song.json);
    if (!isValidProject(project)) throw new Error('Invalid project structure');
    const isCurrent = () => attempt === loadAttempt.current && !preventCollaborativeReplacement();
    if (attempt !== loadAttempt.current) return;
    if (hasUnsavedSounds() && !(await confirmSoundLoss())) return;
    if (!await adoptSong(song, project, isCurrent, onLoad ?? setProject)) return;
    nameRecoveryDocument(file.name);
    setLoadedProjectFile({ ...file, generation: getDocumentGeneration(), midiFileName: SONG_MIDI });
  };

  const openZipFile = async (data: Blob, fileName: string, attempt: number) => {
    await openSong(await openSongZip(data), attempt, { kind: 'zip', name: fileName.replace(/\.zip$/i, '') });
  };

  const handleLoadFolder = async () => {
    closeFileMenu();
    if (preventCollaborativeReplacement()) return;
    const attempt = ++loadAttempt.current;
    try {
      const folder = await pickSongFolder();
      if (!folder || attempt !== loadAttempt.current) return;
      await openSong(await readSong(folder), attempt, { kind: 'folder', folder, name: folder.name });
    } catch (error) {
      console.error('Failed to load project folder:', error);
      alert(error instanceof SongFolderError
        ? 'The folder could not be read.' : `Failed to load project folder. ${errorText(error)}`);
    }
  };

  const handleLoadProject = async () => {
    if (preventCollaborativeReplacement()) {
      closeFileMenu();
      return;
    }
    // Electron 환경: 파일 열기 다이얼로그 사용
    if (!isWeb && window.electronAPI) {
      try {
        const result = await window.electronAPI.loadFile({
          filters: [
            { name: 'Project Files', extensions: ['json', 'zip'] },
            { name: 'All Files', extensions: ['*'] },
          ],
        });
        
        if (result.canceled) {
          closeFileMenu();
          return;
        }
        if (result.kind === 'zip') {
          closeFileMenu();
          await openZipFile(new Blob([result.content]), result.fileName, ++loadAttempt.current);
          return;
        }
        if (result.kind !== 'text') throw new Error('Expected a JSON project');
        const parsed = JSON.parse(result.content);
        if (!isValidProject(parsed)) {
          throw new Error('Invalid project structure');
        }
        
        const project = parsed as Project;
        
        // 로드된 파일 정보 저장 (파일 핸들 포함)
        const baseFileName = result.fileName?.replace(/\.json$/i, '') || 'project';
        if (hasUnsavedSounds() && !(await confirmSoundLoss())) return;
        if (preventCollaborativeReplacement()) return;
        if (onLoad) {
          onLoad(project);
        } else {
          setProject(project);
        }
        nameRecoveryDocument(baseFileName);
        setLoadedProjectFile({
          generation: getDocumentGeneration(),
          name: baseFileName,
          midiFileName: result.midiFileName,
          jsonHandle: result.filePath,
          requestMidiDestination: true,
        });
      } catch (error) {
        console.error('Failed to load project:', error);
        alert('Failed to load project file');
      }
      closeFileMenu();
      return;
    }
    
    // 웹 환경: 파일 입력 사용
    fileInputRef.current?.click();
    closeFileMenu();
  };

  // 읽은 MIDI를 여는 공통 경로. 트랙이 상한을 넘으면 먼저 가져올 트랙을 고르게 한다.
  const receiveMidi = async (project: Project, input: HTMLInputElement | null) => {
    if (project.tracks.length > MAX_TRACKS) {
      setTrackChoice({ project, input });
      closeFileMenu();
      return;
    }

    // 기존 프로젝트에 MIDI 파트가 있으면 확인 모달 표시
    const currentProject = getProject();
    if (isCollaborationSessionActive() || currentProject.midiParts.length > 0 || currentProject.audioClips?.length
      || currentProject.tracks.length > 1) {
      setPendingProject(project);
      setPendingFileInput(input);
      setStartAsNewProject(!isCollaborationSessionActive());
      setImportToSingleTrack(false);
      setStartFromTrack(currentProject.tracks.length);
      setShowConfirmModal(true);
      closeFileMenu();
      return;
    }

    if (hasUnsavedSounds() && !(await confirmSoundLoss())) return;
    // 프로젝트 로드 (마이그레이션은 setProject 내부에서 자동 처리)
    (onLoad ?? setProject)(project);
  };

  const createNewProject = async (kind: NewProjectKind) => {
    setPendingNew(null);
    const attempt = ++loadAttempt.current;
    try {
      const project = kind === 'demo' ? await loadDemoProject()
        : kind === 'band' ? createBandProject() : createEmptyProject();
      // 데모를 받는 사이에 다른 것을 열었거나 방에 들어갔으면 버린다.
      if (attempt !== loadAttempt.current || preventCollaborativeReplacement()) return;
      // 파일 열기와 같은 경로라서 실행 취소 이력, 템포, 박자, 복구본이 함께 새로 시작한다.
      (onLoad ?? setProject)(project);
      setLoadedProjectFile(null);
    } catch (error) {
      console.error('Failed to create a project:', error);
      alert('Failed to create a new project');
    }
  };

  const handleNewProject = (kind: NewProjectKind) => {
    closeFileMenu();
    if (preventCollaborativeReplacement()) return;
    // MIDI를 열 때와 같은 기준으로, 잃을 작업이 있으면 먼저 묻는다.
    const currentProject = getProject();
    if (currentProject.midiParts.length > 0 || currentProject.audioClips?.length
      || currentProject.tracks.length > 1 || hasUnsavedSounds()) {
      setPendingNew(kind);
      return;
    }
    void createNewProject(kind);
  };

  const handleLoadMidi = async () => {
    // Electron 환경: 파일 열기 다이얼로그 사용
    if (!isWeb && window.electronAPI) {
      try {
        const result = await window.electronAPI.loadFile({
          filters: [
            { name: 'MIDI Files', extensions: ['mid', 'midi'] },
            { name: 'All Files', extensions: ['*'] },
          ],
        });
        
        if (result.canceled) {
          closeFileMenu();
          return;
        }
        if (result.kind !== 'binary') throw new Error('Expected a MIDI file');
        const uint8Array = Uint8Array.from(atob(result.content), byte => byte.charCodeAt(0));
        const project = importMidiFileToProject(uint8Array);
        
        await receiveMidi(project, null);
      } catch (error) {
        console.error('Failed to load MIDI file:', error);
        alert('Failed to load MIDI file');
      }
      closeFileMenu();
      return;
    }
    
    // 웹 환경: 파일 입력 사용
    midiFileInputRef.current?.click();
    closeFileMenu();
  };

  const handleExportMidiWithName = (baseFileName: string) => {
    const project = getProject();
    try {
      const range = exportRangeOnly ? songRange : null;
      const midiFileName = `${baseFileName}.mid`;
      const midiData = exportProjectToMidiFile(project, range?.startTick, range?.endTick);
      const blob = new Blob([midiData.buffer as ArrayBuffer], { type: 'audio/midi' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = midiFileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Failed to export MIDI file:', error);
      alert('Failed to export MIDI file');
    }
  };

  const handleMidiFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    const attempt = ++loadAttempt.current;
    reader.onload = (event) => {
      if (attempt !== loadAttempt.current) return;
      try {
        if (!event.target || !(event.target.result instanceof ArrayBuffer)) {
          throw new Error('Invalid file format: expected MIDI file');
        }
        
        const arrayBuffer = event.target.result;
        const uint8Array = new Uint8Array(arrayBuffer);
        const project = importMidiFileToProject(uint8Array);
        
        void receiveMidi(project, e.target).catch(error => {
          console.error('Failed to load MIDI file:', error);
          alert('Failed to load MIDI file');
        });
      } catch (error) {
        console.error('Failed to load MIDI file:', error);
        alert('Failed to load MIDI file');
      }
    };
    reader.readAsArrayBuffer(file);
    
    // 파일 입력 초기화
    e.target.value = '';
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (preventCollaborativeReplacement()) {
      e.target.value = '';
      return;
    }

    const attempt = ++loadAttempt.current;
    if (/\.zip$/i.test(file.name)) {
      e.target.value = '';
      void openZipFile(file, file.name, attempt).catch(error => {
        console.error('Failed to load project:', error);
        alert(`Failed to load project file. ${errorText(error)}`);
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      if (attempt !== loadAttempt.current) return;
      try {
        // FileReader result 타입 가드
        if (!event.target || typeof event.target.result !== 'string') {
          throw new Error('Invalid file format: expected text file');
        }
        
        const json = event.target.result;
        const parsed = JSON.parse(json);
        
        // 기본적인 Project 타입 검증
        if (!isValidProject(parsed)) {
          throw new Error('Invalid project structure');
        }
        
        const project = parsed as Project;
        
        // 로드된 파일 정보 저장 (파일명만 저장)
        const baseFileName = file.name.replace(/\.json$/i, '');
        const midiFileName = project.midiFileName || `${baseFileName}.mid`;

        
        if (hasUnsavedSounds() && !(await confirmSoundLoss())) return;
        // 프로젝트 로드 (마이그레이션은 setProject 내부에서 자동 처리)
        if (attempt !== loadAttempt.current || preventCollaborativeReplacement()) return;
        if (onLoad) {
          onLoad(project);
        } else {
          // 기본 동작: 프로젝트를 스토어에 로드
          setProject(project);
        }
        nameRecoveryDocument(baseFileName);
        setLoadedProjectFile({
          generation: getDocumentGeneration(),
          name: baseFileName,
          midiFileName: midiFileName,
        });
      } catch (error) {
        console.error('Failed to load project:', error);
        alert('Failed to load project file');
      }
    };
    reader.readAsText(file);
    
    // 파일 입력 초기화 (같은 파일을 다시 선택할 수 있도록)
    e.target.value = '';
  };

  // Project 타입 검증 함수 (timing map 지원)
  const isValidProject = (obj: unknown): obj is Project => {
    if (typeof obj !== 'object' || obj === null) {
      return false;
    }
    
    const project = obj as Record<string, unknown>;
    
    // 필수 필드 검증
    const hasTracks = Array.isArray(project.tracks);
    const hasMidiParts = Array.isArray(project.midiParts);
    
    const supportedVersion = project.version === undefined || project.version === 1 || project.version === 2;
    const legacy = project.version === undefined || project.version === 1;
    // Legacy files receive timing defaults and measure conversion in setProject.
    const hasTiming = project.timing !== undefined || legacy;
    
    return supportedVersion && hasTracks && hasMidiParts && hasTiming;
  };

  const handleConfirmLoad = async () => {
    if (!pendingProject) return;
    if (startAsNewProject && hasUnsavedSounds() && !(await confirmSoundLoss())) return;
    // A room can be joined while the standalone import dialog is still open.
    if (startAsNewProject && preventCollaborativeReplacement()) {
      setStartAsNewProject(false);
      return;
    }
    
    if (startAsNewProject) {
      // 새 프로젝트로 시작
      if (onLoad) {
        onLoad(pendingProject);
      } else {
        setProject(pendingProject);
      }
    } else {
      try {
        const plan = planMidiMerge(pendingProject, getProject(), startFromTrack, importToSingleTrack, generateUUID());
        addTracksByUser(plan.tracks, plan.parts);
      } catch (error) {
        alert(error instanceof Error ? error.message : 'Failed to merge MIDI.');
        return;
      }
    }

    // 파일 입력 초기화
    if (pendingFileInput) {
      pendingFileInput.value = '';
    }
    
    setShowConfirmModal(false);
    setPendingProject(null);
    setPendingFileInput(null);
    setStartAsNewProject(true);
    setImportToSingleTrack(false);
  };

  const handleCancelLoad = () => {
    // 파일 입력 초기화
    if (pendingFileInput) {
      pendingFileInput.value = '';
    }
    
    setShowConfirmModal(false);
    setPendingProject(null);
    setPendingFileInput(null);
    setStartAsNewProject(true);
    setImportToSingleTrack(false);
  };

  // Ctrl+S 단축키 처리 (Save)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ctrl+S 또는 Cmd+S
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 's' || e.key === 'S')) {
        // 입력 필드에 포커스가 있으면 기본 동작 허용
        if (e.target instanceof HTMLElement) {
          const target = e.target;
          if (
            (target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'range') ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable
          ) {
            return;
          }
        }
        
        e.preventDefault();
        e.stopPropagation();
        
        // 웹에서는 항상 파일명 입력 모달 표시
        // React Native에서는 로드된 파일이 있으면 빠른 저장
        handleSaveProject();
      }
      
      // Ctrl+Shift+S 또는 Cmd+Shift+S (Save As - 폴더를 쓸 수 있을 때)
      if (supportsSongFolders() && (e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 's' || e.key === 'S')) {
        // 입력 필드에 포커스가 있으면 기본 동작 허용
        if (e.target instanceof HTMLElement) {
          const target = e.target;
          if (
            (target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'range') ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable
          ) {
            return;
          }
        }
        
        e.preventDefault();
        e.stopPropagation();
        
        openNewPlaceDialog();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [loadedProjectFile, handleSaveProject, openNewPlaceDialog]);

  // 저장하지 않은 소리가 있으면 창을 닫거나 새로고침하기 전에 묻습니다.
  useEffect(() => {
    startSoundStore();
    const warn = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedSounds()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  // 저장 창이 열린 동안 바뀐 음표와 범위를 다시 셉니다.
  const midiModalOpen = showSaveNameModal && saveMode === 'midi';
  useEffect(() => {
    if (!midiModalOpen) return;
    return subscribeToProjectChanges(() => setProjectRevision(revision => revision + 1));
  }, [midiModalOpen]);

  const rangeChosen = exportRangeOnly && songRange !== null;
  const exportSummary = useMemo(
    () => midiModalOpen ? summarizeMidiExport(getProject(), rangeChosen ? songRange : null) : null,
    // getProject()는 제자리에서 바뀌므로 revision을 의존성으로 둡니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [midiModalOpen, rangeChosen, songRange, projectRevision],
  );
  const rangeBars = midiModalOpen && songRange
    ? summarizeMidiExport(getProject(), songRange).bars
    : null;

  return (
    <div className={styles.saveLoadButtons}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.zip"
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />
      <input
        ref={midiFileInputRef}
        type="file"
        accept=".mid,.midi"
        style={{ display: 'none' }}
        onChange={handleMidiFileChange}
      />
      <div className={styles.fileButtonContainer} {...fileMenu.containerProps}>
        <button
          className={styles.fileButton}
          title="File operations"
          {...fileMenu.buttonProps}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V5C3 4.46957 3.21071 3.96086 3.58579 3.58579C3.96086 3.21071 4.46957 3 5 3H16L21 8V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
            <path d="M17 21V13H7V21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
            <path d="M7 3V8H15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
          </svg>
          {!isNarrowScreen && <span>File</span>}
          {windowWidth > BREAKPOINTS.HIDE_ARROW && (
            <svg 
              width="12" 
              height="12" 
              viewBox="0 0 24 24" 
              fill="none" 
              xmlns="http://www.w3.org/2000/svg"
              className={styles.dropdownArrow}
            >
              <path d="M6 9L12 15L18 9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
            </svg>
          )}
        </button>
        {fileMenu.open && (
          <div className={styles.fileDropdown}>
            <div className={styles.saveLocation} data-save-location title={saveLocationLabel(currentFile())}>
              <span>{saveLocationLabel(currentFile())}</span>
              {missingSounds().length > 0 && <span>{missingSounds().length} missing {missingSounds().length === 1 ? 'sound' : 'sounds'}</span>}
            </div>
            <div className={styles.dropdownDivider}></div>
            <div className={styles.dropdownSection}>
              <div className={styles.dropdownSectionTitle}>New</div>
              {NEW_PROJECT_ENTRIES.map(entry => (
                <button
                  key={entry.kind}
                  className={styles.dropdownItem}
                  data-new-project={entry.kind}
                  onClick={() => handleNewProject(entry.kind)}
                  title={entry.title}
                >
                  <span>{entry.label}</span>
                </button>
              ))}
            </div>
            <div className={styles.dropdownDivider}></div>
            <div className={styles.dropdownSection}>
              <div className={styles.dropdownSectionTitle}>Save</div>
              <button
                className={styles.dropdownItem}
                onClick={handleSaveProject}
                title="Save project (Ctrl+S)"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V5C3 4.46957 3.21071 3.96086 3.58579 3.58579C3.96086 3.21071 4.46957 3 5 3H16L21 8V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M17 21V13H7V21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M7 3V8H15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                </svg>
                <span>Save</span>
              </button>
              {supportsSongFolders() && (
                <button
                  className={styles.dropdownItem}
                  onClick={() => openNewPlaceDialog()}
                  title="Save project as (Ctrl+Shift+S)"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V5C3 4.46957 3.21071 3.96086 3.58579 3.58579C3.96086 3.21071 4.46957 3 5 3H16L21 8V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                    <path d="M17 21V13H7V21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                    <path d="M7 3V8H15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  </svg>
                  <span>Save As</span>
                </button>
              )}
              <button
                className={styles.dropdownItem}
                onClick={handleSaveMidiOnly}
                title="Save as MIDI only"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M21 15V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M7 10L12 15L17 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M12 15V3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                </svg>
                <span>Save as MIDI</span>
              </button>
            </div>
            <div className={styles.dropdownDivider}></div>
            <div className={styles.dropdownSection}>
              <div className={styles.dropdownSectionTitle}>Load</div>
              {supportsSongFolders() && (
                <button className={styles.dropdownItem} onClick={() => void handleLoadFolder()} title="Open a project folder">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M3 7V5C3 4.4 3.4 4 4 4H9L11 7H20C20.6 7 21 7.4 21 8V19C21 19.6 20.6 20 20 20H4C3.4 20 3 19.6 3 19V7Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  </svg>
                  <span>Load Project Folder</span>
                </button>
              )}
              <button
                className={styles.dropdownItem}
                onClick={handleLoadProject}
                title="Load project (.json or .zip)"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M21 15V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M7 10L12 15L17 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M12 15V3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                </svg>
                <span>{supportsSongFolders() ? 'Load Project File' : 'Load Project'}</span>
              </button>
              <button
                className={styles.dropdownItem}
                onClick={handleLoadMidi}
                title="Load MIDI file"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M21 15V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M17 10L12 15L7 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M12 15V3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                </svg>
                <span>Load MIDI</span>
              </button>
              <button
                className={styles.dropdownItem}
                onClick={() => {
                  closeFileMenu();
                  void chooseAndImportAudio(null);
                }}
                title="Import audio files as new audio tracks at the playhead"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M4 10V14M8 6V18M12 3V21M16 7V17M20 10V14" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
                </svg>
                <span>Import Audio</span>
              </button>
            </div>
            <div className={styles.dropdownDivider}></div>
            <div className={styles.dropdownSection}>
              <button
                className={styles.dropdownItem}
                onClick={event => {
                  // 키보드로 눌렀으면 창을 닫은 뒤 File 버튼으로 돌아온다.
                  if (event.detail === 0) fileMenu.containerProps.ref.current?.querySelector('button')?.focus();
                  fileMenu.close();
                  setAudioSettingsOpen(true);
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
                  <circle cx="15" cy="7" r="2" />
                  <circle cx="9" cy="17" r="2" />
                </svg>
                <span>Audio settings</span>
              </button>
            </div>
          </div>
        )}
      </div>
      
      {pendingNew && (
        <div className={styles.modalOverlay} onClick={() => setPendingNew(null)}>
          <div
            className={styles.modalContent}
            role="dialog"
            aria-modal="true"
            aria-label="Start a new project"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === 'Escape') setPendingNew(null); }}
          >
            <div className={styles.modalHeader}><h3>Start a new project?</h3></div>
            <div className={styles.modalBody}>
              <p>This replaces the current project. Changes you have not saved to a file will be lost.</p>
              {hasUnsavedSounds() && <p>This project has sound that has not been saved to disk. It will be deleted.</p>}
            </div>
            <div className={styles.modalFooter}>
              <button type="button" className={styles.modalButtonCancel} onClick={() => setPendingNew(null)} autoFocus>
                Cancel
              </button>
              <button type="button" className={styles.modalButtonConfirm} onClick={() => void createNewProject(pendingNew)}>
                Start new
              </button>
            </div>
          </div>
        </div>
      )}

      {trackChoice && (
        <ImportTracksDialog
          source={trackChoice.project}
          onCancel={() => setTrackChoice(null)}
          onImport={(trackIds) => {
            setTrackChoice(null);
            void receiveMidi(selectImportTracks(trackChoice.project, trackIds), trackChoice.input);
          }}
        />
      )}

      {/* Save Name Modal */}
      {showSaveNameModal && (
        <div className={styles.modalOverlay} onClick={handleCancelSave}>
          <div className={styles.modalContent} role="dialog" aria-modal="true" aria-label={saveMode === 'midi' ? 'Save as MIDI' : 'Save Project'} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h3>{saveMode === 'midi' ? 'Save as MIDI' : 'Save Project'}</h3>
            </div>
            <div className={styles.modalBody}>
              <div className={styles.modalInputGroup}>
                <label className={styles.modalInputLabel}>
                  {saveMode === 'midi' ? 'MIDI File Name:' : 'Project Name:'}
                  <input
                    ref={projectNameInputRef}
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    onKeyDown={(e) => {
                      // 한글·일본어 조합을 확정하는 키는 저장이나 취소로 처리하지 않는다.
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === 'Enter') {
                        handleConfirmSave();
                      } else if (e.key === 'Escape') {
                        handleCancelSave();
                      }
                    }}
                    className={styles.modalInput}
                    placeholder="project"
                    maxLength={100}
                  />
                </label>
                {saveNotice && <p className={styles.modalHint} data-save-notice>{saveNotice}</p>}
                <p className={styles.modalHint}>
                  {saveMode === 'folder' && (
                    <>A new folder <strong>{songFolderName(projectName)}</strong> is made in the place you choose next. It holds project.json, song.mid and the sound files.</>
                  )}
                  {saveMode === 'zip' && (
                    <>This browser cannot save to a folder. Save downloads <strong>{songFolderName(projectName)}.zip</strong> with project.json, song.mid and the sound files.</>
                  )}
                  {saveMode === 'json' && (
                    <>
                      Files will be saved as: <strong>{projectName.trim() || 'project'}.json</strong> and <strong>{projectName.trim() || 'project'}.mid</strong>
                    </>
                  )}
                  {saveMode === 'midi' && (
                    <>
                      File will be saved as: <strong>{projectName.trim() || 'project'}.mid</strong>
                    </>
                  )}
                </p>
                {rangeBars && (
                  <fieldset className={styles.modalRadioGroup}>
                    <legend>Export</legend>
                    <label className={styles.modalCheckboxLabel}>
                      <input
                        type="radio"
                        name="midi-export-range"
                        checked={!rangeChosen}
                        onChange={() => setExportRangeOnly(false)}
                      />
                      <span>Whole song</span>
                    </label>
                    <label className={styles.modalCheckboxLabel}>
                      <input
                        type="radio"
                        name="midi-export-range"
                        checked={rangeChosen}
                        onChange={() => setExportRangeOnly(true)}
                      />
                      <span>Range, bars {rangeBars.first} to {rangeBars.last}</span>
                    </label>
                  </fieldset>
                )}
                {exportSummary && (
                  <p className={styles.modalHint} data-export-summary>
                    {exportSummary.bars
                      ? <>Writes bars <strong>{exportSummary.bars.first}</strong> to <strong>{exportSummary.bars.last}</strong>, </>
                      : 'Writes '}
                    <strong>{exportSummary.notes}</strong> {exportSummary.notes === 1 ? 'note' : 'notes'}
                  </p>
                )}
                {saveMode === 'midi' && !!getProject().audioClips?.length && (
                  <p data-midi-audio-note>Audio is left out. A MIDI file cannot hold audio tracks or clips.</p>
                )}
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button
                className={styles.modalButtonCancel}
                onClick={handleCancelSave}
              >
                Cancel
              </button>
              <button
                className={styles.modalButtonConfirm}
                onClick={handleConfirmSave}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
      
      <SoundLossDialog />
      <AudioImportDialog />

      {/* Confirm Modal */}
      {showConfirmModal && (
        <div className={styles.modalOverlay} onClick={handleCancelLoad}>
          <div className={styles.modalContent} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h3>Load MIDI File</h3>
            </div>
            <div className={styles.modalBody}>
              <div className={styles.modalCheckboxGroup}>
                {!collaborationActive && <label className={styles.modalCheckboxLabel}>
                  <input
                    type="checkbox"
                    checked={startAsNewProject}
                    onChange={(e) => setStartAsNewProject(e.target.checked)}
                    className={styles.modalCheckbox}
                  />
                  <span>Start as new project</span>
                </label>}
                
                {!replaceProjectOnImport && (
                  <>
                    <label className={styles.modalCheckboxLabel}>
                      <input
                        type="checkbox"
                        checked={importToSingleTrack}
                        onChange={(e) => setImportToSingleTrack(e.target.checked)}
                        className={styles.modalCheckbox}
                      />
                      <span>Import to single track</span>
                    </label>
                    
                    {!importToSingleTrack && (
                      <div className={styles.modalSelectGroup}>
                        <label className={styles.modalSelectLabel}>
                          Start from track:
                          <select
                            value={startFromTrack}
                            onChange={(e) => setStartFromTrack(Number(e.target.value))}
                            className={styles.modalSelect}
                          >
                            {getProject().tracks.map((track, index) => (
                              <option key={track.id} value={index + 1}>
                                Track {index + 1}: {track.name}
                              </option>
                            ))}
                            {getProject().tracks.length < 10 && (
                              <option value={getProject().tracks.length + 1}>
                                New track ({getProject().tracks.length + 1})
                              </option>
                            )}
                          </select>
                        </label>
                      </div>
                    )}
                    
                    {importToSingleTrack && (
                      <div className={styles.modalSelectGroup}>
                        <label className={styles.modalSelectLabel}>
                          Target track:
                          <select
                            value={startFromTrack}
                            onChange={(e) => setStartFromTrack(Number(e.target.value))}
                            className={styles.modalSelect}
                          >
                            {getProject().tracks.map((track, index) => (
                              <option key={track.id} value={index + 1}>
                                Track {index + 1}: {track.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button
                className={styles.modalButtonCancel}
                onClick={handleCancelLoad}
              >
                Cancel
              </button>
              <button
                className={styles.modalButtonConfirm}
                onClick={handleConfirmLoad}
              >
                {replaceProjectOnImport ? 'Load' : 'Import'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SaveLoadButtons;
