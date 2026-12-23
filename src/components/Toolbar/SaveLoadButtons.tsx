import { getDocumentGeneration } from '../../store/projectState';
import { boundFile, quickSaveNativeProject, saveNativeProjectAs, type ProjectFile } from './projectFiles';
import { planMidiMerge } from '../../core/midi/importPlan';
import { generateUUID } from '../../core/sync/utils/uuid';
import { isCollaborationSessionActive } from '../../core/sync/collaborationSession';
import { showWarning } from '../../utils/toastStore';
import { beginRecoverySave, nameRecoveryDocument } from '../../core/recovery/projectRecovery';
import React, { useRef, useState, useEffect, useCallback } from 'react';
import styles from './SaveLoadButtons.module.css';
import { getProject, setProject } from '../../store/projectStore';
import type { Project } from '../../types/project';
import { exportProjectToMidiFile } from '../../core/midi/MidiExporter';
import { importMidiFileToProject } from '../../core/midi/MidiParser';
import { useWindowWidth } from '../../hooks/useWindowWidth';
import { BREAKPOINTS } from '../../constants/ui';
import { useUIState } from '../../store/uiStore';
import { secondsToTicksPure, getTimeSignature, getPpqn } from '../../utils/midiTickUtils';
import { addMidiParts } from '../../store/midiPartActions';
import { addTrack } from '../../store/actions/trackActions';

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
  const ui = useUIState();
  const exportRangeStart = ui.exportRangeStart;
  const exportRangeEnd = ui.exportRangeEnd;
  const currentPlatform = platform || detectPlatform();
  const isWeb = currentPlatform === 'web';
  const fileInputRef = useRef<HTMLInputElement>(null);
  const midiFileInputRef = useRef<HTMLInputElement>(null);
  const [showSaveDropdown, setShowSaveDropdown] = useState(false);
  const [showLoadDropdown, setShowLoadDropdown] = useState(false);
  const [showFileDropdown, setShowFileDropdown] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showSaveNameModal, setShowSaveNameModal] = useState(false);
  const [saveMode, setSaveMode] = useState<'project' | 'midi'>('project');
  const [projectName, setProjectName] = useState('project');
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
  const windowWidth = useWindowWidth();
  const fileButtonRef = useRef<HTMLDivElement>(null);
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
    
    // 로케이터 범위가 설정되어 있으면 해당 범위 내의 MIDI만 저장
    let rangeStartTick: number | undefined;
    let rangeEndTick: number | undefined;
    
    if (exportRangeStart !== null && exportRangeEnd !== null) {
      const timing = project.timing || {
        ppqn: 480,
        tempoMap: [{ tick: 0, mpqn: 500000 }],
        timeSigMap: [{ tick: 0, num: 4, den: 4 }],
      };
      const timeSignature = getTimeSignature(project);
      const ppqn = getPpqn(project);
      
      // 초를 tick으로 변환
      const startResult = secondsToTicksPure(
        exportRangeStart,
        0,
        timing.tempoMap,
        timeSignature,
        ppqn
      );
      const endResult = secondsToTicksPure(
        exportRangeEnd,
        0,
        timing.tempoMap,
        timeSignature,
        ppqn
      );
      
      rangeStartTick = startResult.startTick;
      rangeEndTick = endResult.startTick;
    }
    
    // 저장할 프로젝트 데이터 생성 (JSON용)
    const savedProject = {
      ...project,
      midiFileName: midiFileName,
      locatorStart: exportRangeStart,
      locatorEnd: exportRangeEnd,
    };
    
    const json = JSON.stringify(savedProject, null, 2);
    
    // Electron 환경: 파일 핸들로 덮어쓰기
    if (!isWeb && window.electronAPI && destination.jsonHandle) {
      try {
        const generation = getDocumentGeneration();
        const attempt = ++saveAttempt.current;
        const isCurrent = () => attempt === saveAttempt.current && generation === getDocumentGeneration();
        const midi = destination.midiHandle || destination.requestMidiDestination
          ? exportProjectToMidiFile(project, rangeStartTick, rangeEndTick) : new Uint8Array();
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
      const midiData = exportProjectToMidiFile(project, rangeStartTick, rangeEndTick);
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
  }, [currentFile, exportRangeStart, exportRangeEnd, isWeb]);

  const handleSaveProjectAs = useCallback(() => {
    // Save As: 항상 프로젝트명 입력 모달 표시
    // 웹에서는 사용되지 않지만, React Native 확장을 위해 유지
    setSaveMode('project');
    setShowSaveNameModal(true);
    setProjectName(currentFile()?.name || 'project');
    // 모달이 열릴 때 입력 필드에 포커스
    setTimeout(() => {
      projectNameInputRef.current?.focus();
      projectNameInputRef.current?.select();
    }, 0);
    setShowSaveDropdown(false);
  }, [currentFile]);

  const handleSaveProject = useCallback(() => {
    if (isWeb) {
      // 웹 환경: 항상 파일명 입력 모달 표시 (덮어쓰기 불가능하므로)
      setSaveMode('project');
      setShowSaveNameModal(true);
      setProjectName(currentFile()?.name || 'project');
      // 모달이 열릴 때 입력 필드에 포커스
      setTimeout(() => {
        projectNameInputRef.current?.focus();
        projectNameInputRef.current?.select();
      }, 0);
      setShowFileDropdown(false);
    } else {
      // React Native 환경: 로드된 파일이 있으면 바로 저장, 없으면 Save As
      // TODO: React Native에서 File System Access API 사용하여 덮어쓰기 구현
      if (currentFile()) {
        void handleQuickSave();
        setShowFileDropdown(false);
      } else {
        handleSaveProjectAs();
      }
    }
  }, [isWeb, currentFile, handleQuickSave, handleSaveProjectAs]);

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
    
    // 프로젝트 저장: JSON + MIDI 파일 모두 저장
    const midiFileName = `${baseFileName}.mid`;
    
    if (onSave) {
      onSave(project);
      setShowSaveNameModal(false);
      return;
    }
    
    // 로케이터 범위가 설정되어 있으면 해당 범위 내의 MIDI만 저장
    let rangeStartTick: number | undefined;
    let rangeEndTick: number | undefined;
    
    if (ui.exportRangeStart !== null && ui.exportRangeEnd !== null) {
      const timing = project.timing || {
        ppqn: 480,
        tempoMap: [{ tick: 0, mpqn: 500000 }],
        timeSigMap: [{ tick: 0, num: 4, den: 4 }],
      };
      const timeSignature = getTimeSignature(project);
      const ppqn = getPpqn(project);
      
      // 초를 tick으로 변환
      const startResult = secondsToTicksPure(
        ui.exportRangeStart,
        0,
        timing.tempoMap,
        timeSignature,
        ppqn
      );
      const endResult = secondsToTicksPure(
        ui.exportRangeEnd,
        0,
        timing.tempoMap,
        timeSignature,
        ppqn
      );
      
      rangeStartTick = startResult.startTick;
      rangeEndTick = endResult.startTick;
    }
    
    const recoverySave = beginRecoverySave();
    // 저장할 프로젝트 데이터 생성 (JSON용)
    const savedProject = {
      ...project,
      midiFileName: midiFileName,
      locatorStart: ui.exportRangeStart,
      locatorEnd: ui.exportRangeEnd,
    };
    
    const json = JSON.stringify(savedProject, null, 2);
    
    // Electron 환경: 파일 저장 다이얼로그 사용
    if (!isWeb && window.electronAPI) {
      try {
        const generation = getDocumentGeneration();
        const attempt = ++saveAttempt.current;
        const midi = exportProjectToMidiFile(project, rangeStartTick, rangeEndTick);
        const isCurrent = () => attempt === saveAttempt.current && generation === getDocumentGeneration();
        await saveNativeProjectAs(window.electronAPI, baseFileName, json, midi, generation, file => {
          if (isCurrent()) setLoadedProjectFile(file);
        }, isCurrent, name => recoverySave.done(name));
      } catch (error) {
        console.error('Failed to save file:', error);
        alert('Failed to save file');
      }
      setShowSaveNameModal(false);
      return;
    }
    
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
      const midiData = exportProjectToMidiFile(project, rangeStartTick, rangeEndTick);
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
    setSaveMode('midi');
    setShowSaveNameModal(true);
    setProjectName('project');
    // 모달이 열릴 때 입력 필드에 포커스
    setTimeout(() => {
      projectNameInputRef.current?.focus();
      projectNameInputRef.current?.select();
    }, 0);
    setShowSaveDropdown(false);
  };

  const handleLoadProject = async () => {
    if (preventCollaborativeReplacement()) {
      setShowFileDropdown(false);
      return;
    }
    // Electron 환경: 파일 열기 다이얼로그 사용
    if (!isWeb && window.electronAPI) {
      try {
        const result = await window.electronAPI.loadFile({
          filters: [
            { name: 'Project Files', extensions: ['json'] },
            { name: 'All Files', extensions: ['*'] },
          ],
        });
        
        if (result.canceled) {
          setShowFileDropdown(false);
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
      setShowFileDropdown(false);
      return;
    }
    
    // 웹 환경: 파일 입력 사용
    fileInputRef.current?.click();
    setShowFileDropdown(false);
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
          setShowFileDropdown(false);
          return;
        }
        if (result.kind !== 'binary') throw new Error('Expected a MIDI file');
        const uint8Array = Uint8Array.from(atob(result.content), byte => byte.charCodeAt(0));
        const project = importMidiFileToProject(uint8Array);
        
        // 기존 프로젝트에 MIDI 파트가 있으면 확인 모달 표시
        const currentProject = getProject();
        if (isCollaborationSessionActive() || currentProject.midiParts.length > 0 || currentProject.tracks.length > 1) {
          setPendingProject(project);
          setPendingFileInput(null);
          setStartAsNewProject(!isCollaborationSessionActive());
          setImportToSingleTrack(false);
          setStartFromTrack(currentProject.tracks.length);
          setShowConfirmModal(true);
          setShowFileDropdown(false);
          return;
        }
        
        // 프로젝트 로드
        if (onLoad) {
          onLoad(project);
        } else {
          setProject(project);
        }
      } catch (error) {
        console.error('Failed to load MIDI file:', error);
        alert('Failed to load MIDI file');
      }
      setShowFileDropdown(false);
      return;
    }
    
    // 웹 환경: 파일 입력 사용
    midiFileInputRef.current?.click();
    setShowFileDropdown(false);
  };

  const handleExportMidiWithName = (baseFileName: string) => {
    const project = getProject();
    try {
      // 로케이터 범위가 설정되어 있으면 해당 범위 내의 MIDI만 저장
      let rangeStartTick: number | undefined;
      let rangeEndTick: number | undefined;
      
      if (ui.exportRangeStart !== null && ui.exportRangeEnd !== null) {
        const timing = project.timing || {
          ppqn: 480,
          tempoMap: [{ tick: 0, mpqn: 500000 }],
          timeSigMap: [{ tick: 0, num: 4, den: 4 }],
        };
        const timeSignature = getTimeSignature(project);
        const ppqn = getPpqn(project);
        
        // 초를 tick으로 변환
        const startResult = secondsToTicksPure(
          ui.exportRangeStart,
          0,
          timing.tempoMap,
          timeSignature,
          ppqn
        );
        const endResult = secondsToTicksPure(
          ui.exportRangeEnd,
          0,
          timing.tempoMap,
          timeSignature,
          ppqn
        );
        
        rangeStartTick = startResult.startTick;
        rangeEndTick = endResult.startTick;
      }
      
      const midiFileName = `${baseFileName}.mid`;
      const midiData = exportProjectToMidiFile(project, rangeStartTick, rangeEndTick);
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
        
        // 기존 프로젝트에 MIDI 파트가 있으면 확인 모달 표시
        const currentProject = getProject();
        if (isCollaborationSessionActive() || currentProject.midiParts.length > 0 || currentProject.tracks.length > 1) {
          setPendingProject(project);
          setPendingFileInput(e.target);
          setStartAsNewProject(!isCollaborationSessionActive());
          setImportToSingleTrack(false);
          setStartFromTrack(currentProject.tracks.length);
          setShowConfirmModal(true);
          return;
        }
        
        // 프로젝트 로드 (마이그레이션은 setProject 내부에서 자동 처리)
        if (onLoad) {
          onLoad(project);
        } else {
          // 기본 동작: 프로젝트를 스토어에 로드
          setProject(project);
        }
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

    const reader = new FileReader();
    const attempt = ++loadAttempt.current;
    reader.onload = (event) => {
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

        
        // 프로젝트 로드 (마이그레이션은 setProject 내부에서 자동 처리)
        if (preventCollaborativeReplacement()) return;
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

  const handleConfirmLoad = () => {
    if (!pendingProject) return;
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
        plan.tracks.forEach(track => addTrack(track));
        addMidiParts(plan.parts);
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
      
      // Ctrl+Shift+S 또는 Cmd+Shift+S (Save As - React Native용, 웹에서는 사용 안 함)
      if (!isWeb && (e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 's' || e.key === 'S')) {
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
        
        // Save As: 항상 프로젝트명 입력 모달 표시 (React Native용)
        handleSaveProjectAs();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [loadedProjectFile, ui, isWeb, handleSaveProject, handleSaveProjectAs]);

  // 드롭다운 외부 클릭 시 닫기
  React.useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (fileButtonRef.current && !fileButtonRef.current.contains(event.target as Node)) {
        setShowFileDropdown(false);
        setShowSaveDropdown(false);
        setShowLoadDropdown(false);
      }
    };

    if (showFileDropdown || showSaveDropdown || showLoadDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showFileDropdown, showSaveDropdown, showLoadDropdown]);

  return (
    <div className={styles.saveLoadButtons}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json"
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
      <div 
        ref={fileButtonRef}
        className={styles.fileButtonContainer}
        onMouseEnter={() => setShowFileDropdown(true)}
        onMouseLeave={() => setShowFileDropdown(false)}
      >
        <button
          className={styles.fileButton}
          title="File operations"
          aria-haspopup="menu"
          aria-expanded={showFileDropdown}
          onClick={() => setShowFileDropdown(isOpen => !isOpen)}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V5C3 4.46957 3.21071 3.96086 3.58579 3.58579C3.96086 3.21071 4.46957 3 5 3H16L21 8V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
            <path d="M17 21V13H7V21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
            <path d="M7 3V8H15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
          </svg>
          {!isNarrowScreen && <span>File</span>}
          {!isNarrowScreen && (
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
        {showFileDropdown && (
          <div 
            className={styles.fileDropdown}
            onMouseEnter={() => setShowFileDropdown(true)}
            onMouseLeave={() => setShowFileDropdown(false)}
          >
            <div className={styles.dropdownSection}>
              <div className={styles.dropdownSectionTitle}>Save</div>
              <button
                className={styles.dropdownItem}
                onClick={handleSaveProject}
                title={isWeb ? "Save project (Ctrl+S)" : (loadedProjectFile ? "Save project (Ctrl+S)" : "Save project (JSON + MIDI)")}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V5C3 4.46957 3.21071 3.96086 3.58579 3.58579C3.96086 3.21071 4.46957 3 5 3H16L21 8V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M17 21V13H7V21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M7 3V8H15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                </svg>
                <span>Save</span>
              </button>
              {!isWeb && (
                <button
                  className={styles.dropdownItem}
                  onClick={handleSaveProjectAs}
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
              <button
                className={styles.dropdownItem}
                onClick={handleLoadProject}
                title="Load project (JSON)"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M21 15V19C21 19.5304 20.7893 20.0391 20.4142 20.4142C20.0391 20.7893 19.5304 21 19 21H5C4.46957 21 3.96086 20.7893 3.58579 20.4142C3.21071 20.0391 3 19.5304 3 19V15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M7 10L12 15L17 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M12 15V3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                </svg>
                <span>Load Project</span>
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
            </div>
          </div>
        )}
      </div>
      
      {/* Save Name Modal */}
      {showSaveNameModal && (
        <div className={styles.modalOverlay} onClick={handleCancelSave}>
          <div className={styles.modalContent} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h3>{saveMode === 'project' ? 'Save Project' : 'Save as MIDI'}</h3>
            </div>
            <div className={styles.modalBody}>
              <div className={styles.modalInputGroup}>
                <label className={styles.modalInputLabel}>
                  {saveMode === 'project' ? 'Project Name:' : 'MIDI File Name:'}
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
                <p className={styles.modalHint}>
                  {saveMode === 'project' ? (
                    <>
                      Files will be saved as: <strong>{projectName.trim() || 'project'}.json</strong> and <strong>{projectName.trim() || 'project'}.mid</strong>
                    </>
                  ) : (
                    <>
                      File will be saved as: <strong>{projectName.trim() || 'project'}.mid</strong>
                    </>
                  )}
                </p>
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
      
      {/* Confirm Modal */}
      {showConfirmModal && (
        <div className={styles.modalOverlay} onClick={handleCancelLoad}>
          <div className={styles.modalContent} onClick={(e) => e.stopPropagation()}>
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
