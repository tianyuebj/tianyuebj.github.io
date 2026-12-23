// Procedural game-feel audio (Web Audio API) + Japanese TTS (Web Speech API)
window.ScissorsAudio = (() => {
  let ctx = null;
  let muted = false;

  function getCtx() {
    if (muted) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function tone(freq, dur, type = 'sine', vol = 0.08, delay = 0, endFreq = null) {
    const c = getCtx();
    if (!c) return;
    const t0 = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function burst(dur, freq, q = 2, vol = 0.06, delay = 0) {
    const c = getCtx();
    if (!c) return;
    const t0 = c.currentTime + delay;
    const len = Math.floor(c.sampleRate * dur);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(c.destination);
    src.start(t0);
  }

  return {
    isMuted: () => muted,
    toggleMute() {
      muted = !muted;
      if (muted && 'speechSynthesis' in window) window.speechSynthesis.cancel();
      return muted;
    },
    // Crisp metallic ticket-punch snip!
    snip() {
      burst(0.055, 3200, 3, 0.11);
      tone(1480, 0.045, 'triangle', 0.07, 0, 740);
    },
    // Solid magnetic slot clack!
    snap() {
      tone(220, 0.09, 'triangle', 0.14, 0, 95);
      burst(0.04, 1600, 2, 0.06, 0.01);
      tone(660, 0.14, 'sine', 0.05, 0.03);
    },
    // Blocked / rule rejection thud
    reject() {
      tone(140, 0.16, 'sawtooth', 0.07, 0, 88);
      tone(110, 0.22, 'sawtooth', 0.06, 0.09, 70);
    },
    // Rewind click on Z undo
    undo() {
      tone(520, 0.06, 'triangle', 0.06, 0, 340);
    },
    // Lantern gloss glow
    lantern() {
      tone(440, 0.16, 'sine', 0.04, 0, 520);
    },
    // Weird easter egg (Mimic box / Human station / Self locked in box)
    weird() {
      tone(311, 0.24, 'sawtooth', 0.06, 0, 233);
      tone(466, 0.28, 'triangle', 0.06, 0.12, 622);
      burst(0.12, 800, 4, 0.05, 0.06);
    },
    // Mask shatter / rule breakthrough
    shatter() {
      burst(0.18, 2400, 1.5, 0.12);
      tone(587.33, 0.5, 'sine', 0.07, 0.05);
      tone(880, 0.65, 'sine', 0.06, 0.16);
    },
    // Act clear resonant station bell
    clear() {
      tone(523.25, 0.45, 'sine', 0.08, 0);
      tone(659.25, 0.5, 'sine', 0.08, 0.12);
      tone(783.99, 0.6, 'sine', 0.08, 0.24);
      tone(1046.5, 1.0, 'sine', 0.09, 0.36);
    },
    speakJa(text) {
      if (muted || !text || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'ja-JP';
        u.rate = 0.95;
        const voices = window.speechSynthesis.getVoices();
        const jp = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('ja'));
        if (jp) u.voice = jp;
        window.speechSynthesis.speak(u);
      } catch (e) {}
    }
  };
})();
