/** 소리가 들어오는지 보여 주기 위해 마이크를 열고 크기를 읽습니다. 소리는 내보내지 않습니다. */
export interface MicMonitor {
  stream: MediaStream;
  /** 0 ~ 1 */
  readLevel(): number;
  stop(): void;
}

export async function openMicrophone(deviceId: string): Promise<{ stream: MediaStream; missing: boolean }> {
  const open = (audio: MediaTrackConstraints | boolean) => navigator.mediaDevices.getUserMedia({ audio });
  if (!deviceId) return { stream: await open(true), missing: false };
  try {
    return { stream: await open({ deviceId: { exact: deviceId } }), missing: false };
  } catch (error) {
    const name = (error as DOMException).name;
    if (name !== 'NotFoundError' && name !== 'OverconstrainedError') throw error;
    return { stream: await open(true), missing: true };
  }
}

export function monitorStream(stream: MediaStream): MicMonitor {
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  const data = new Float32Array(analyser.fftSize);
  context.createMediaStreamSource(stream).connect(analyser);
  void context.resume().catch(() => {});
  return {
    stream,
    readLevel() {
      analyser.getFloatTimeDomainData(data);
      let peak = 0;
      for (const sample of data) peak = Math.max(peak, Math.abs(sample));
      return Math.min(1, peak);
    },
    stop() {
      for (const track of stream.getTracks()) track.stop();
      void context.close().catch(() => {});
    },
  };
}
