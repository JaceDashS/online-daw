import type { WindowData } from './stats';

declare global {
  interface Window {
    __bench: {
      marks: {
        partAt: number | null;
        openStartedAt: number | null;
        openedAt: number | null;
        clickAt: number | null;
        firstStart: { scheduleMs: number; audibleMs: number } | null;
        anchor: number | null;
        decodedAt: number | null;
        decodeCount: number;
      };
      channelOpens: number[];
      watch(selector: string, key: string): void;
      begin(name: string): void;
      end(): WindowData;
      longTasksBefore(time: number): number[];
      snapshot(): {
        activeBufferSources: number;
        activeOscillators: number;
        startedSources: number;
        liveNodes: number;
        createdNodes: number;
        reactCommits: number;
        visibility: string;
        /** 지금까지 만든 WebSocket 수 */
        sockets: number;
        openAudioContexts: number;
        /** 지금까지 분석기에서 파형을 읽은 횟수 */
        analyserReads: number;
      };
      cutSockets(): void;
      cutChannels(): void;
      block(milliseconds: number): void;
    };
  }
}
