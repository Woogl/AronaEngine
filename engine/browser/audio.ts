// 브라우저 전용 오디오. 시뮬레이션은 이벤트·음악 시계만 내고, 효과음(def.sfx)과 배경음악(def.music)은 여기서 재생한다.
// 신스 소리와 오디오 파일(def.audio, 단일 HTML 에 data URI 로 들어 있다)을 같은 길로 낸다. 버스: 전체(volume) → 음악(musicVolume)·효과음(sfxVolume).
import { parseNotes, type Note } from "../sim/music.ts";
import type { FileMusicDef, GameDef, GameEvent, MusicClock, SoundDef, SynthMusicDef } from "../sim/types.ts";
import { clamp } from "../sim/math.ts";

/** 곡의 재생 위치가 음악 시계에서 이만큼(초, 세 틱보다는 길게) 벗어나면 시계 자리로 다시 맞춘다 */
const DRIFT_SEC = 0.1;
/** 같은 효과음을 다시 내기까지 두는 틈 (초). 한 프레임에 같은 일이 수백 번 일어나도 소리는 한 번 */
const SFX_GAP = 0.04;

/** 이 효과음을 지금(now 초) 내도 되는가: 마지막으로 낸 지 SFX_GAP 초가 지났으면 낸 때를 적고 true */
export function sfxDue(heard: Map<string, number>, name: string, now: number): boolean {
  const last = heard.get(name);
  if (last !== undefined && now >= last && now - last < SFX_GAP) return false;
  heard.set(name, now);
  return true;
}

/** 음악 시계의 초 → 곡 안의 위치 (반복 구간을 돈다). 반복하지 않는 곡이 끝났으면 undefined */
export function trackPosition(m: FileMusicDef, duration: number, seconds: number): number | undefined {
  const t = Math.max(0, seconds);
  const end = Math.min(m.loopEnd ?? duration, duration);
  if (t < end) return t;
  if (m.loop === false) return undefined;
  const start = Math.min(m.loopStart ?? 0, end);
  return end > start ? start + ((t - start) % (end - start)) : undefined;
}

/** data URI(base64) → 바이트 */
function dataBytes(src: string): ArrayBuffer {
  const bin = atob(src.slice(src.indexOf(",") + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function createAudio(def: GameDef) {
  let ac: AudioContext | undefined;
  let master: GainNode | undefined;
  let musicBus: GainNode | undefined;
  let sfxBus: GainNode | undefined;
  let muted = false;
  const volume = { master: 1, music: 1, sfx: 1 }; // 0~1 (def.volume·musicVolume·sfxVolume 변수)
  const level = () => (muted ? 0 : volume.master);
  const heard = new Map<string, number>(); // 효과음 이름 → 마지막으로 낸 때 (오디오 시계 초)
  const buffers = new Map<string, AudioBuffer>(); // 풀어 놓은 오디오 파일 (이름 → 소리)
  let wanted: MusicClock | undefined; // 지금 틀어야 하는 곡과 그 시계
  let lastSeconds: number | undefined; // 지난번 시계 (시계가 멈췄으면 위치를 다시 맞추지 않는다)
  let playing: { name: string; stop(): void; drift(seconds: number): number } | undefined;

  const applyGains = () => {
    if (master) master.gain.value = level();
    if (musicBus) musicBus.gain.value = volume.music;
    if (sfxBus) sfxBus.gain.value = volume.sfx;
  };
  const unlock = () => {
    if (!ac) {
      ac = new AudioContext();
      master = ac.createGain();
      master.connect(ac.destination);
      musicBus = ac.createGain();
      musicBus.connect(master);
      sfxBus = ac.createGain();
      sfxBus.connect(master);
      applyGains();
      // 탭을 숨기면 소리를 세운다 (숨긴 동안은 시뮬레이션·음악 시계도 서므로 곡이 혼자 흘러가지 않고, 숨긴 탭이 소리 처리에 CPU·전지를 쓰지 않는다). 돌아오면 멈춘 자리부터
      document.addEventListener("visibilitychange", () => void (document.hidden ? ac?.suspend() : ac?.resume()));
      // 파일을 미리 다 풀어 둔다 (처음 나는 효과음이 늦지 않게). 못 푸는 파일은 조용히 건너뛴다 (콘솔에 알림)
      for (const [name, f] of Object.entries(def.audio ?? {}))
        ac.decodeAudioData(dataBytes(f.src)).then(
          (b) => (buffers.set(name, b), sync()),
          (e: unknown) => console.warn(`오디오 파일 "${name}" 을 풀지 못했다:`, e),
        );
    }
    if (ac.state === "suspended") void ac.resume();
    sync();
  };
  /** 소리가 귀에 닿기까지 걸리는 시간 (초). 파일 곡은 이만큼 앞서 틀어, 들리는 위치가 시계와 같게 한다 */
  const latency = () => (ac ? ac.baseLatency + (ac.outputLatency || 0) : 0);

  const play = (snd: SoundDef) => {
    if (!ac || !sfxBus || muted) return;
    const t = ac.currentTime;
    if ("file" in snd) {
      const buf = buffers.get(snd.file);
      if (!buf) return; // 아직 푸는 중
      const gain = ac.createGain();
      gain.gain.value = snd.volume ?? 1;
      gain.connect(sfxBus);
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.connect(gain);
      src.start(t);
      return;
    }
    const gain = ac.createGain();
    gain.connect(sfxBus);
    const osc = ac.createOscillator();
    osc.type = snd.wave;
    osc.frequency.setValueAtTime(snd.freq, t);
    if (snd.freqEnd) osc.frequency.exponentialRampToValueAtTime(snd.freqEnd, t + snd.duration);
    gain.gain.setValueAtTime(snd.volume ?? 0.2, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + snd.duration);
    osc.connect(gain);
    osc.start(t);
    osc.stop(t + snd.duration);
  };

  /** 곡 하나의 출력: 끝낼 때 살짝 줄이며 끊는다 */
  const trackOut = (a: AudioContext, vol: number) => {
    const out = a.createGain();
    out.gain.value = vol;
    out.connect(musicBus!);
    return { out, fade: () => (out.gain.setTargetAtTime(0, a.currentTime, 0.05), setTimeout(() => out.disconnect(), 300)) };
  };

  /** 파일 곡: 시계 자리부터 튼다. 반복 구간은 브라우저가 이음매 없이 돈다 */
  const startFile = (name: string, m: FileMusicDef, buf: AudioBuffer, seconds: number) => {
    const a = ac!;
    const { out, fade } = trackOut(a, m.volume ?? 1);
    const lead = latency();
    const pos = trackPosition(m, buf.duration, seconds + lead);
    const src = a.createBufferSource();
    src.buffer = buf;
    if (m.loop !== false) {
      src.loop = true;
      src.loopStart = m.loopStart ?? 0;
      src.loopEnd = Math.min(m.loopEnd ?? buf.duration, buf.duration);
    }
    src.connect(out);
    if (pos !== undefined) src.start(a.currentTime, pos);
    const t0 = a.currentTime;
    return {
      name,
      stop() {
        if (pos !== undefined) src.stop(a.currentTime + 0.3);
        fade();
      },
      /** 지금 나오는 자리 - 시계가 가리키는 자리 (초, 반복을 펴서 센다) */
      drift: (now: number) => seconds + (a.currentTime - t0) - now,
    };
  };

  /** 신스 곡: 미리 0.25초씩 예약하는 간단한 시퀀서. 파일 곡처럼 시계 자리(다음 음표)부터 튼다 */
  const startSynth = (name: string, m: SynthMusicDef, seconds: number) => {
    const a = ac!;
    const { out, fade } = trackOut(a, 1);
    const stepSec = 60 / m.bpm / (m.stepsPerBeat ?? 2);
    const now = a.currentTime;
    const at = seconds + latency(); // 지금 내는 소리는 지연만큼 뒤에 들리므로, 그만큼 앞선 자리를 지금 낸다 (파일 곡과 같다)
    const voices = m.voices.map((v) => {
      const notes = parseNotes(v.notes) as Note[];
      const total = notes.reduce((n, x) => n + x.steps, 0) * stepSec;
      // 시계 자리 다음의 첫 음표부터 (반복하지 않는 곡이 끝났으면 i = 끝)
      const pos = m.loop === false || total <= 0 ? at : at % total;
      let i = 0, start = 0;
      while (i < notes.length && start < pos) start += notes[i++].steps * stepSec;
      return { v, notes, i, t: now + (start - pos) };
    });
    const t0 = a.currentTime;
    const pump = () => {
      const horizon = a.currentTime + 0.25;
      for (const vc of voices) {
        if (!vc.notes.length) continue;
        while (vc.t < horizon) {
          if (vc.i >= vc.notes.length) {
            if (m.loop === false) break;
            vc.i = 0;
          }
          const n = vc.notes[vc.i++];
          const dur = n.steps * stepSec;
          if ("midi" in n) {
            const osc = a.createOscillator();
            const g = a.createGain();
            osc.type = vc.v.wave;
            osc.frequency.value = 440 * 2 ** ((n.midi - 69) / 12);
            const vol = vc.v.volume ?? 0.08;
            g.gain.setValueAtTime(0.0001, vc.t);
            g.gain.exponentialRampToValueAtTime(vol, vc.t + 0.01);
            g.gain.setValueAtTime(vol, vc.t + dur * 0.8);
            g.gain.exponentialRampToValueAtTime(0.0001, vc.t + dur * 0.98);
            osc.connect(g).connect(out);
            osc.start(vc.t);
            osc.stop(vc.t + dur);
          }
          vc.t += dur;
        }
      }
    };
    pump();
    const timer = setInterval(pump, 100);
    return {
      name,
      stop() {
        clearInterval(timer);
        fade();
      },
      drift: (clockNow: number) => seconds + (a.currentTime - t0) - clockNow,
    };
  };

  const sync = () => {
    const clock = wanted;
    const advanced = clock !== undefined && clock.seconds !== lastSeconds;
    lastSeconds = clock?.seconds;
    // 같은 곡이면 이어 간다. 시계가 흐르는데 자리가 벗어났으면(되감기·멈춘 탭·느린 프레임) 시계 자리로 다시 튼다
    if (playing && playing.name === clock?.name && !(advanced && Math.abs(playing.drift(clock.seconds)) > Math.max(DRIFT_SEC, 3 / def.tickRate))) return;
    playing?.stop();
    playing = undefined;
    const m = clock ? def.music?.[clock.name] : undefined;
    if (!ac || !clock || !m) return;
    if ("file" in m) {
      const buf = buffers.get(m.file);
      if (buf) playing = startFile(clock.name, m, buf, clock.seconds); // 아직 푸는 중이면 다 풀린 뒤(sync) 튼다
    } else playing = startSynth(clock.name, m, clock.seconds);
  };

  let tap: MediaStreamAudioDestinationNode | undefined;
  /** 0~100 → 0~1. 숫자가 아니면 그대로 둔다 */
  const unitOf = (percent: number, now: number) => (Number.isFinite(percent) ? clamp(percent, 0, 100) / 100 : now);
  return {
    unlock,
    /** 게임 소리 출력(효과음+음악)을 MediaStream 으로 (녹화용). 오디오를 켠다 */
    stream(): MediaStream {
      unlock();
      if (!tap) master!.connect((tap = ac!.createMediaStreamDestination()));
      return tap.stream;
    },
    setMuted(m: boolean) {
      muted = m;
      applyGains();
    },
    /** 소리 크기 0~100 (def.volume·musicVolume·sfxVolume 변수의 값). 범위를 벗어나면 잘라 쓴다 */
    setVolume(bus: keyof typeof volume, percent: number) {
      const v = unitOf(percent, volume[bus]);
      if (v === volume[bus]) return;
      volume[bus] = v;
      applyGains();
    },
    /** 틀어야 할 곡과 그 음악 시계 (시뮬레이션의 musicClock). 같은 곡이면 이어서 재생 */
    setMusic(clock: MusicClock | undefined) {
      wanted = clock;
      sync();
    },
    /** 지금 나가는 소리 크기 0~1 (음소거면 0) */
    get level() {
      return level();
    },
    get music() {
      return playing?.name;
    },
    onEvents(events: GameEvent[]) {
      const now = ac?.currentTime ?? 0;
      for (const ev of events) {
        const name = def.sfx?.[ev.type];
        const snd = name && def.sounds?.[name];
        if (!snd) continue;
        // 같은 소리는 SFX_GAP 초에 한 번만: 수백 명이 한꺼번에 치고받아도 소리가 뭉개지거나 소리 마디가 쌓이지 않게
        if (!sfxDue(heard, name, now)) continue;
        play(snd);
      }
    },
  };
}
