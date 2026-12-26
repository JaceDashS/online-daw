import { useSyncExternalStore } from 'react';
import { readAudioBufferSize } from '../domain/projectSettings';
import { subscribeToProjectChanges } from '../store/projectEvents';
import { getProject } from '../store/projectState';

const getSnapshot = () => readAudioBufferSize(getProject());

export const useAudioBufferSize = (): number =>
  useSyncExternalStore(subscribeToProjectChanges, getSnapshot, getSnapshot);
