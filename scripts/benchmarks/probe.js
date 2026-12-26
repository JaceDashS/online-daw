// 앱 스크립트보다 먼저 페이지에 넣는 측정 코드. 제품 코드를 바꾸지 않고 바깥에서 관찰한다.
// 타입 변환기가 끼워 넣는 도우미가 브라우저에 없어서 순수 JavaScript로 둔다.
(() => {
  if (window.__bench) return;
  const now = () => performance.now();
  const sources = { bufferStarted: 0, bufferEnded: 0, oscillatorStarted: 0, oscillatorEnded: 0 };
  const nodes = { created: 0, live: 0 };
  const marks = {
    partAt: null, openStartedAt: null, openedAt: null,
    clickAt: null, firstStart: null, anchor: null, decodedAt: null, decodeCount: 0,
  };
  const longTasks = [];
  const channels = [];
  const channelOpens = [];
  const sockets = [];
  let current = null;
  let lastFrameAt = null;
  let lastTickAt = null;
  let peakActive = 0;
  let commits = 0;

  const active = () => sources.bufferStarted - sources.bufferEnded
    + sources.oscillatorStarted - sources.oscillatorEnded;

  // 再生ソース
  // 닫힌 컨텍스트의 음원에는 `ended`가 오지 않는다(편집 창의 미리듣기 엔진은 창을 닫을 때 함께 닫힌다).
  // 그래서 컨텍스트마다 끝나지 않은 음원을 모아 두고, 닫힐 때 끝난 것으로 센다.
  const contexts = new Map();
  const unendedOf = (context) => {
    if (!contexts.has(context)) contexts.set(context, new Map());
    return contexts.get(context);
  };
  const finish = (context, source) => {
    const unended = contexts.get(context);
    const kind = unended?.get(source);
    if (!kind) return;
    unended.delete(source);
    sources[kind + 'Ended'] += 1;
  };
  function onEnded() { finish(this.context, this); }
  const close = AudioContext.prototype.close;
  AudioContext.prototype.close = function (...args) {
    for (const source of contexts.get(this)?.keys() ?? []) finish(this, source);
    contexts.delete(this);
    return close.apply(this, args);
  };
  // 앱은 늦은 노트를 '지금'으로 당겨 시작하므로 start()의 인자로는 지연을 알 수 없다.
  // 끝 시각은 그대로이므로 '예정 시작 = stop 시각 - 온전한 길이'로 되짚는다.
  // 온전한 길이는 음색(샘플, 또는 파형과 디튠)마다 가장 자주 나온 길이다.
  const lengths = new Map();
  const entries = new WeakMap();
  const fullLength = (voice) => {
    let best = null;
    let top = 0;
    for (const [length, count] of lengths.get(voice)) {
      if (count > top) { best = length; top = count; }
    }
    return best / 10000;
  };
  const wrapSource = (prototype, kind) => {
    const start = prototype.start;
    const stop = prototype.stop;
    prototype.start = function (when = 0, ...rest) {
      start.call(this, when, ...rest);
      if (this.context instanceof OfflineAudioContext) return;
      const at = now();
      const entry = {
        sampled: kind === 'buffer',
        voice: kind === 'buffer' ? kind : `${this.type}:${this.detune.value}`,
        when, scheduledAt: this.context.currentTime, stopAt: null,
      };
      entries.set(this, entry);
      sources[kind + 'Started'] += 1;
      peakActive = Math.max(peakActive, active());
      unendedOf(this.context).set(this, kind);
      this.addEventListener('ended', onEnded, { once: true });
      if (marks.clickAt !== null && marks.firstStart === null) {
        const waitMs = Math.max(0, when - entry.scheduledAt) * 1000;
        marks.firstStart = { scheduleMs: at - marks.clickAt, audibleMs: at - marks.clickAt + waitMs };
        // 처음 예약하는 음은 재생 위치 0의 음이므로 타임라인 0의 오디오 시각이다.
        marks.anchor = when;
      }
      if (current) {
        current.entries.push(entry);
        current.startedAt.push(at);
      }
    };
    prototype.stop = function (when = 0, ...rest) {
      stop.call(this, when, ...rest);
      const entry = entries.get(this);
      // 나중의 취소용 stop()은 예정 길이가 아니므로 첫 번째만 쓴다.
      if (!entry || entry.stopAt !== null) return;
      entry.stopAt = when;
      const length = Math.round((when - entry.when) * 10000);
      const counts = lengths.get(entry.voice) ?? new Map();
      counts.set(length, (counts.get(length) ?? 0) + 1);
      lengths.set(entry.voice, counts);
    };
  };
  wrapSource(AudioBufferSourceNode.prototype, 'buffer');
  wrapSource(OscillatorNode.prototype, 'oscillator');

  const decode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = function (...args) {
    const result = decode.apply(this, args);
    result.then(() => { marks.decodeCount += 1; marks.decodedAt = now(); }, () => {});
    return result;
  };

  // 分析器の読み取り
  let analyserReads = 0;
  const readTimeDomain = AnalyserNode.prototype.getFloatTimeDomainData;
  AnalyserNode.prototype.getFloatTimeDomainData = function (...args) {
    analyserReads += 1;
    return readTimeDomain.apply(this, args);
  };

  // ノード数
  const registry = new FinalizationRegistry(() => { nodes.live -= 1; });
  for (const name of [
    'createGain', 'createBufferSource', 'createOscillator', 'createAnalyser', 'createChannelSplitter',
    'createChannelMerger', 'createStereoPanner', 'createBiquadFilter', 'createDelay', 'createConvolver',
    'createDynamicsCompressor', 'createConstantSource', 'createWaveShaper',
  ]) {
    const create = BaseAudioContext.prototype[name];
    BaseAudioContext.prototype[name] = function (...args) {
      const node = create.apply(this, args);
      if (!(this instanceof OfflineAudioContext)) {
        unendedOf(this);
        nodes.created += 1;
        nodes.live += 1;
        registry.register(node, 0);
      }
      return node;
    };
  }

  // 프로파일링 빌드의 React는 개발자 도구 훅이 있을 때만 렌더 시간을 잰다.
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    isDisabled: false,
    supportsFiber: true,
    renderers: new Map(),
    inject(renderer) { this.renderers.set(1, renderer); return 1; },
    checkDCE() {},
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id, root) {
      const duration = root.current.actualDuration;
      if (typeof duration !== 'number') return;
      commits += 1;
      if (current) current.renders.push(duration);
    },
  };

  // フレーム・長いタスク・タイマー
  const frame = () => {
    // 화면 갱신 시각이 아니라 콜백이 실제로 실행된 시각을 잰다.
    const time = now();
    if (current && lastFrameAt !== null) current.frames.push(time - lastFrameAt);
    lastFrameAt = time;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  setInterval(() => {
    const at = now();
    if (current && lastTickAt !== null) current.timerGaps.push(at - lastTickAt);
    lastTickAt = at;
  }, 50);
  const keepLongTasks = (entries) => {
    for (const entry of entries) longTasks.push({ start: entry.startTime, duration: entry.duration });
  };
  const observer = new PerformanceObserver((list) => keepLongTasks(list.getEntries()));
  observer.observe({ type: 'longtask', buffered: true });
  document.addEventListener('visibilitychange', () => {
    if (current) current.visibility.push(document.visibilityState);
  });

  // 画面表示
  const watch = (selector, key) => {
    marks[key] = null;
    const found = () => {
      if (!document.querySelector(selector)) return false;
      // 화면에 그려진 뒤의 시각을 남긴다.
      requestAnimationFrame(() => requestAnimationFrame(() => { marks[key] = now(); }));
      return true;
    };
    if (found()) return;
    const mutations = new MutationObserver(() => { if (found()) mutations.disconnect(); });
    mutations.observe(document, { childList: true, subtree: true });
  };
  watch('[data-part-id]', 'partAt');
  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element) || !event.target.closest('[aria-label="Play"]')) return;
    Object.assign(marks, { clickAt: now(), firstStart: null, anchor: null, decodedAt: null, decodeCount: 0 });
  }, true);
  document.addEventListener('change', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'file') marks.openStartedAt = now();
  }, true);

  // 接続
  const createDataChannel = RTCPeerConnection.prototype.createDataChannel;
  const keepChannel = (channel) => {
    channels.push(channel);
    channel.addEventListener('open', () => channelOpens.push(now()));
  };
  RTCPeerConnection.prototype.createDataChannel = function (...args) {
    const channel = createDataChannel.apply(this, args);
    keepChannel(channel);
    return channel;
  };
  const setRemoteDescription = RTCPeerConnection.prototype.setRemoteDescription;
  RTCPeerConnection.prototype.setRemoteDescription = function (...args) {
    this.addEventListener('datachannel', (event) => keepChannel(event.channel));
    return setRemoteDescription.apply(this, args);
  };
  const Socket = window.WebSocket;
  window.WebSocket = class extends Socket {
    constructor(...args) {
      super(...args);
      sockets.push(this);
    }
  };

  window.__bench = {
    marks,
    channelOpens,
    watch,
    begin(name) {
      lastFrameAt = null;
      lastTickAt = null;
      peakActive = active();
      current = {
        name, from: now(), frames: [], entries: [], startedAt: [], renders: [], timerGaps: [],
        visibility: [document.visibilityState],
      };
    },
    end() {
      keepLongTasks(observer.takeRecords());
      const to = now();
      const window_ = current;
      current = null;
      const { entries: scheduled, ...rest } = window_;
      const planned = scheduled.filter((entry) => entry.stopAt !== null)
        .map((entry) => ({ ...entry, plannedAt: entry.stopAt - fullLength(entry.voice) }));
      return {
        ...rest, to, peakActive,
        anchor: marks.anchor,
        leads: planned.map((entry) => (entry.plannedAt - entry.scheduledAt) * 1000),
        sampledStarts: planned.filter((entry) => entry.sampled).map((entry) => entry.plannedAt),
        longTasks: longTasks.filter((task) => task.start >= window_.from && task.start < to).map((task) => task.duration),
      };
    },
    longTasksBefore(time) {
      keepLongTasks(observer.takeRecords());
      return longTasks.filter((task) => task.start < time).map((task) => task.duration);
    },
    snapshot() {
      return {
        activeBufferSources: sources.bufferStarted - sources.bufferEnded,
        activeOscillators: sources.oscillatorStarted - sources.oscillatorEnded,
        startedSources: sources.bufferStarted + sources.oscillatorStarted,
        liveNodes: nodes.live,
        createdNodes: nodes.created,
        reactCommits: commits,
        visibility: document.visibilityState,
        sockets: sockets.length,
        openAudioContexts: contexts.size,
        analyserReads,
      };
    },
    cutSockets() {
      for (const socket of sockets) socket.close();
    },
    cutChannels() {
      for (const channel of channels) channel.close();
    },
    block(milliseconds) {
      // 주입 지연은 타이머 안에서 실행해 앱의 일반 작업처럼 긴 작업으로 잡히게 한다.
      setTimeout(() => {
        const until = now() + milliseconds;
        while (now() < until);
      }, 0);
    },
  };
})();
