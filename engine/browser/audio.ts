// 브라우저 전용 오디오. 시뮬레이션은 이벤트만 내고, 효과음(def.sfx)과 배경음악(def.music)은 여기서 재생한다.
import { parseNotes, type Note } from "../sim/music.ts";
import type { GameDef, GameEvent, MusicDef, SoundDef } from "../sim/types.ts";

export function createAudio(def: GameDef) {
  let ac: AudioContext | undefined;
  let master: GainNode | undefined;
  let muted = false;
  let volume = 1; // 0~1 (def.volume 변수)
  const level = () => (muted ? 0 : volume);
  let wanted: string | undefined; // 지금 틀어야 하는 곡
  let playing: { name: string; stop(): void } | undefined;

  const unlock = () => {
    if (!ac) {
      ac = new AudioContext();
      master = ac.createGain();
      master.connect(ac.destination);
      master.gain.value = level();
    }
    if (ac.state === "suspended") void ac.resume();
    sync();
  };
  const play = (snd: SoundDef) => {
    if (!ac || !master || muted) return;
    const t = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = snd.wave;
    osc.frequency.setValueAtTime(snd.freq, t);
    if (snd.freqEnd) osc.frequency.exponentialRampToValueAtTime(snd.freqEnd, t + snd.duration);
    gain.gain.setValueAtTime(snd.volume ?? 0.2, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + snd.duration);
    osc.connect(gain).connect(master);
    osc.start(t);
    osc.stop(t + snd.duration);
  };

  /** 미리 0.25초씩 예약하는 간단한 시퀀서 */
  const startMusic = (name: string, m: MusicDef) => {
    const a = ac!;
    const out = a.createGain();
    out.connect(master!);
    const stepSec = 60 / m.bpm / (m.stepsPerBeat ?? 2);
    const voices = m.voices.map((v) => ({ v, notes: parseNotes(v.notes) as Note[], i: 0, t: a.currentTime + 0.05 }));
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
        out.gain.setTargetAtTime(0, a.currentTime, 0.05);
        setTimeout(() => out.disconnect(), 300);
      },
    };
  };

  const sync = () => {
    if (playing?.name === wanted) return;
    playing?.stop();
    playing = undefined;
    const m = wanted ? def.music?.[wanted] : undefined;
    if (ac && m) playing = startMusic(wanted!, m);
  };

  let tap: MediaStreamAudioDestinationNode | undefined;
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
      if (master) master.gain.value = level();
    },
    /** 소리 크기 0~100 (def.volume 변수의 값). 범위를 벗어나면 잘라 쓴다 */
    setVolume(percent: number) {
      const v = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) / 100 : volume; // 숫자가 아니면 그대로 둔다
      if (v === volume) return;
      volume = v;
      if (master) master.gain.value = level();
    },
    /** 틀어야 할 곡 이름 (씬 bgm 또는 게임 bgm). 같은 곡이면 이어서 재생 */
    setMusic(name: string | undefined) {
      wanted = name;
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
      for (const ev of events) {
        const name = def.sfx?.[ev.type];
        const snd = name && def.sounds?.[name];
        if (snd) play(snd);
      }
    },
  };
}
