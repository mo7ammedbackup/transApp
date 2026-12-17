let audioContext: AudioContext | null = null;

function getAudioContext() {
  if (typeof window === 'undefined' || !window.AudioContext) return null;
  audioContext ??= new window.AudioContext();
  return audioContext;
}

export function prepareBarcodeAudio() {
  try {
    const context = getAudioContext();
    if (context?.state === 'suspended') void context.resume().catch(() => {});
  } catch {
    // Audio feedback is optional when the browser does not support Web Audio.
  }
}

export function playBarcodeFeedback(success: boolean) {
  try {
    const context = getAudioContext();
    if (!context) return;

    const play = () => {
      const start = context.currentTime;
      const notes = success
        ? [{ frequency: 880, endFrequency: 1175, offset: 0, duration: 0.14 }]
        : [
            { frequency: 820, endFrequency: 470, offset: 0, duration: 0.16 },
            { frequency: 540, endFrequency: 300, offset: 0.2, duration: 0.18 },
          ];

      for (const note of notes) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const noteStart = start + note.offset;
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(note.frequency, noteStart);
        oscillator.frequency.exponentialRampToValueAtTime(note.endFrequency, noteStart + note.duration);
        gain.gain.setValueAtTime(0.08, noteStart);
        gain.gain.exponentialRampToValueAtTime(0.001, noteStart + note.duration);
        oscillator.connect(gain).connect(context.destination);
        oscillator.start(noteStart);
        oscillator.stop(noteStart + note.duration);
      }
    };

    if (context.state === 'suspended') {
      void context.resume().then(play).catch(() => {});
    } else {
      play();
    }
  } catch {
    // Audio feedback must not interrupt barcode lookup or item entry.
  }
}
