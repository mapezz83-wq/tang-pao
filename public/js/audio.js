let ctx = null;
let muted = false;

function ac() {
  if (!ctx) {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

export function unlockAudio() {
  ac();
}

export function setMuted(value) {
  muted = Boolean(value);
}

export function isMuted() {
  return muted;
}

function tone(freq, dur, type, gain, slide) {
  if (muted) return;
  const audio = ac();
  if (!audio) return;
  const now = audio.currentTime;
  const osc = audio.createOscillator();
  const amp = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slide), now + dur);
  amp.gain.setValueAtTime(gain, now);
  amp.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  osc.connect(amp);
  amp.connect(audio.destination);
  osc.start(now);
  osc.stop(now + dur + 0.02);
}

function noise(dur, gain) {
  if (muted) return;
  const audio = ac();
  if (!audio) return;
  const now = audio.currentTime;
  const buffer = audio.createBuffer(1, Math.floor(audio.sampleRate * dur), audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const src = audio.createBufferSource();
  const amp = audio.createGain();
  const filter = audio.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 1400;
  src.buffer = buffer;
  amp.gain.setValueAtTime(gain, now);
  amp.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  src.connect(filter);
  filter.connect(amp);
  amp.connect(audio.destination);
  src.start(now);
}

export const sfx = {
  place() {
    tone(420, 0.09, "sine", 0.05, 620);
  },
  boom() {
    noise(0.22, 0.12);
    tone(180, 0.18, "triangle", 0.06, 70);
  },
  crate() {
    tone(260, 0.08, "square", 0.03, 140);
  },
  pickup() {
    tone(660, 0.08, "sine", 0.05, 880);
    tone(990, 0.12, "sine", 0.04, 1200);
  },
  trap() {
    tone(520, 0.16, "sine", 0.05, 240);
  },
  out() {
    tone(300, 0.22, "triangle", 0.05, 90);
  },
  win() {
    tone(523, 0.12, "sine", 0.05);
    setTimeout(() => tone(659, 0.12, "sine", 0.05), 110);
    setTimeout(() => tone(784, 0.2, "sine", 0.06), 220);
  },
  click() {
    tone(740, 0.05, "sine", 0.03);
  },
};
