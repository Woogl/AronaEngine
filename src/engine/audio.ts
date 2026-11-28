// 브라우저 전용 효과음. 시뮬레이션은 이벤트만 내고, 소리는 def.sfx 매핑으로 여기서 재생한다.
import type { GameDef, GameEvent, SoundDef } from "./types.ts";

export function createAudio(def: GameDef) {
  let ac: AudioContext | undefined;
  let muted = false;
  const unlock = () => {
    ac ??= new AudioContext();
    if (ac.state === "suspended") void ac.resume();
  };
  const play = (snd: SoundDef) => {
    if (!ac || muted) return;
    const t = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = snd.wave;
    osc.frequency.setValueAtTime(snd.freq, t);
    if (snd.freqEnd) osc.frequency.exponentialRampToValueAtTime(snd.freqEnd, t + snd.duration);
    gain.gain.setValueAtTime(snd.volume ?? 0.2, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + snd.duration);
    osc.connect(gain).connect(ac.destination);
    osc.start(t);
    osc.stop(t + snd.duration);
  };
  return {
    unlock,
    setMuted: (m: boolean) => void (muted = m),
    onEvents(events: GameEvent[]) {
      for (const ev of events) {
        const name = def.sfx?.[ev.type];
        const snd = name && def.sounds?.[name];
        if (snd) play(snd);
      }
    },
  };
}
