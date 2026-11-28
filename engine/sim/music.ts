// 음표 문자열 파서. 순수 함수라 검증(validate)과 브라우저 재생이 함께 쓴다.
//   "C4 E4 G4 - _ A#3 Bb3"  → 음 이름+옥타브, "-" 쉼표, "_" 앞 음 한 칸 더 늘이기
const SEMI: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export type Note = { midi: number; steps: number } | { rest: true; steps: number };

/** MIDI 음 번호 (A4 = 69). 잘못된 토큰이면 undefined. 주파수(거듭제곱)는 브라우저가 계산한다 (sim 은 결정론 수학만) */
export function noteMidi(tok: string): number | undefined {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(tok);
  if (!m) return undefined;
  const semis = SEMI[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + (Number(m[3]) + 1) * 12;
  return semis;
}

/** 오류가 있으면 { error } */
export function parseNotes(notes: string): Note[] | { error: string } {
  const out: Note[] = [];
  for (const tok of notes.trim().split(/\s+/).filter(Boolean)) {
    if (tok === "_") {
      if (!out.length) return { error: `"_" 는 앞 음이 필요함` };
      out[out.length - 1].steps++;
    } else if (tok === "-") out.push({ rest: true, steps: 1 });
    else {
      const midi = noteMidi(tok);
      if (midi === undefined) return { error: `알 수 없는 음 "${tok}" (예: C4, F#3, Bb5, -, _)` };
      out.push({ midi, steps: 1 });
    }
  }
  return out;
}

export const noteSteps = (n: Note[]) => n.reduce((s, x) => s + x.steps, 0);
