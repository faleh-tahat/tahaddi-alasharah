import { useEffect, useRef, useState } from 'react';
import type { PublicState } from '../shared/game';

const melodies = {
  correct: [523, 659, 784], wrong: [150, 110], turn: [440, 523],
  round: [392, 523, 659], victory: [392, 523, 659, 784, 1047], timeout: [220, 165, 110], ability: [523, 784, 1047, 1319]
};
export function useStageSound(state?: PublicState) {
  const audio = useRef<AudioContext | null>(null);
  const played = useRef<number | undefined>(undefined);
  const [unlocked, setUnlocked] = useState(false);
  async function toggle() {
    try {
      if (!audio.current) audio.current = new AudioContext();
      if (unlocked) await audio.current.suspend();
      else await audio.current.resume();
      setUnlocked(audio.current.state === 'running');
    } catch { setUnlocked(false); }
  }
  useEffect(() => {
    const effect = state?.effect;
    if (!effect || effect.version === played.current) return;
    played.current = effect.version;
    const ctx = audio.current;
    if (!state.sound || !unlocked || ctx?.state !== 'running' || state.now - effect.at > 1600) return;
    const finish = effect.kind === 'correct' && state.phase === 'roundEnd';
    const notes = finish ? [...melodies.correct, ...melodies.round] : melodies[effect.kind];
    notes.forEach((note, index) => {
      const oscillator = ctx.createOscillator();
      const envelope = ctx.createGain();
      const time = ctx.currentTime + index * 0.105;
      oscillator.type = effect.kind === 'wrong' ? 'triangle' : 'sine';
      oscillator.frequency.value = note;
      envelope.gain.setValueAtTime(0.001, time);
      envelope.gain.exponentialRampToValueAtTime(0.14, time + 0.025);
      envelope.gain.exponentialRampToValueAtTime(0.001, time + 0.23);
      oscillator.connect(envelope).connect(ctx.destination);
      oscillator.start(time);
      oscillator.stop(time + 0.24);
    });
  }, [state, unlocked]);
  return { toggle, unlocked };
}
