// The piano: recordings of a grand piano (game/piano/, see CREDITS.txt there), one every three
// semitones and retuned to the notes in between, played in a concert hall reverb.

window.G = window.G || {};

(function () {
  const SAMPLE_NAMES = ['Ds1', 'Fs1', 'A1', 'C2', 'Ds2', 'Fs2', 'A2', 'C3', 'Ds3', 'Fs3', 'A3', 'C4', 'Ds4', 'Fs4', 'A4', 'C5', 'Ds5', 'Fs5', 'A5', 'C6', 'Ds6'];
  const NOTE_OF = { C: 0, Ds: 3, Fs: 6, A: 9 };
  const midiOf = (name) => {
    const [, note, octave] = /^([A-G]s?)(\d)$/.exec(name);
    return NOTE_OF[note] + (Number(octave) + 1) * 12;
  };

  const MASTER_GAIN = 0.9;
  const STRIKE_RMS = 0.1; // how loud every recording is made at the strike
  const STRUM_DELAY = 0.006; // between the notes of a chord
  const DAMPER_TIME = 0.2; // how fast a note fades once its key is let go (time constant, seconds)
  const SILENCE = 0.002; // a recording starts where its sound gets louder than this

  // the hall
  const REVERB_SECONDS = 3;
  const REVERB_DECAY = 2.2; // seconds for the echo to fade by 60 dB
  const REVERB_PREDELAY = 0.025;
  const REVERB_MIX = 0.32;

  // The echo of a hall: noise in stereo that fades away, getting darker as it goes.
  function hallImpulse(ctx) {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * REVERB_SECONDS);
    const start = Math.floor(rate * REVERB_PREDELAY);
    const impulse = ctx.createBuffer(2, length, rate);
    for (let c = 0; c < 2; c++) {
      const data = impulse.getChannelData(c);
      let smooth = 0;
      for (let i = start; i < length; i++) {
        const t = (i - start) / rate;
        const brightness = 0.85 * Math.exp(-t * 2.2) + 0.08; // the walls soak up the highs first
        smooth += brightness * (Math.random() * 2 - 1 - smooth);
        data[i] = smooth * Math.pow(10, (-3 * t) / REVERB_DECAY);
      }
    }
    return impulse;
  }

  // Where a recording's sound begins (seconds), and the gain that makes its strike (the first
  // 0.1 s, both channels) as loud as the others', so the melody isn't drowned by the bass.
  function measure(buffer) {
    const channels = [...Array(buffer.numberOfChannels).keys()].map((c) => buffer.getChannelData(c));
    let start = 0;
    while (start < buffer.length && channels.every((d) => Math.abs(d[start]) < SILENCE)) start++;
    const end = Math.min(buffer.length, start + Math.floor(buffer.sampleRate * 0.1));
    let power = 0;
    for (const d of channels) for (let i = start; i < end; i++) power += d[i] * d[i];
    const rms = Math.sqrt(power / (channels.length * (end - start)));
    return { offset: Math.max(0, start - 32) / buffer.sampleRate, level: STRIKE_RMS / rms };
  }

  class Piano {
    constructor() {
      this.ctx = null;
      this.volume = 1;
      this.samples = []; // { midi, buffer, offset, level }, in pitch order, filled in as they arrive
      this.load();
    }

    // The recordings load with the page. They are decoded apart from the real audio, which browsers
    // only start after a click or a key.
    load() {
      const decoder = new OfflineAudioContext(2, 1, 44100);
      for (const name of SAMPLE_NAMES)
        fetch('/game/piano/' + name + '.mp3')
          .then((response) => response.arrayBuffer())
          .then((bytes) => decoder.decodeAudioData(bytes))
          .then((buffer) => {
            this.samples.push({ midi: midiOf(name), buffer, ...measure(buffer) });
            this.samples.sort((a, b) => a.midi - b.midi);
          })
          .catch(() => {}); // a missing recording: its neighbours are retuned to cover for it
    }

    // Called from key and click handlers.
    ensure() {
      if (!this.ctx) this.build();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    }

    build() {
      const ctx = (this.ctx = new AudioContext());

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.ratio.value = 3;
      compressor.connect(ctx.destination);

      this.master = ctx.createGain();
      this.master.gain.value = MASTER_GAIN;
      this.master.connect(compressor);

      // the bass is kept out of the echo, so it stays clear
      const lowCut = ctx.createBiquadFilter();
      lowCut.type = 'highpass';
      lowCut.frequency.value = 180;
      const reverb = ctx.createConvolver();
      reverb.buffer = hallImpulse(ctx);
      const wet = ctx.createGain();
      wet.gain.value = REVERB_MIX;
      this.master.connect(lowCut);
      lowCut.connect(reverb);
      reverb.connect(wet);
      wet.connect(compressor);

      // the background music and the sound effects have volumes of their own, apart from the songs' fade-out
      this.buses = {};
      for (const [name, level] of [['music', 0], ['fx', MASTER_GAIN]]) {
        const bus = (this.buses[name] = ctx.createGain());
        bus.gain.value = level;
        bus.connect(compressor);
        bus.connect(lowCut);
      }
    }

    // A bus's volume (0..1 of the normal level), reached gradually over about `seconds`.
    fadeBus(name, volume, seconds) {
      if (!this.ctx) return;
      const gain = this.buses[name].gain;
      gain.cancelScheduledValues(this.ctx.currentTime);
      gain.setTargetAtTime(MASTER_GAIN * volume, this.ctx.currentTime, seconds / 3);
    }

    // volume: 0..1 of the normal level
    setVolume(volume) {
      if (!this.ctx || volume === this.volume) return;
      this.volume = volume;
      this.master.gain.setTargetAtTime(MASTER_GAIN * volume, this.ctx.currentTime, 0.05);
    }

    // velocity: 0..1; at: when (audio clock), now by default; bus: 'music' or 'fx' instead of the songs'.
    // Returns a handle for release(), which also says which notes are sounding.
    play(notes, velocity, { at = 0, bus = null } = {}) {
      this.ensure();
      const t = Math.max(this.ctx.currentTime, at);
      const out = bus ? this.buses[bus] : this.master;
      const voices = notes.map((midi, i) => this.voice(midi, velocity, t + i * STRUM_DELAY, out)).filter(Boolean);
      return { notes, voices, released: false };
    }

    voice(midi, velocity, t, out) {
      if (!this.samples.length) return null; // still loading
      const ctx = this.ctx;
      const sample = this.samples.reduce((a, b) => (Math.abs(b.midi - midi) < Math.abs(a.midi - midi) ? b : a));

      const source = ctx.createBufferSource();
      source.buffer = sample.buffer;
      source.playbackRate.value = Math.pow(2, (midi - sample.midi) / 12);

      // played softly, a piano is quieter and darker
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 1500 + 12000 * velocity * velocity;

      const gain = ctx.createGain();
      gain.gain.value = sample.level * Math.pow(velocity, 1.4);

      source.connect(tone);
      tone.connect(gain);
      gain.connect(out);
      source.start(t, sample.offset);
      return { source, gain };
    }

    // The buttons' sounds, made on the spot: 'click' is a soft low thock, 'hover' a faint low tick.
    blip(kind) {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const ctx = this.ctx;
      const t = ctx.currentTime;
      const [from, to, length, level] = kind === 'click' ? [300, 190, 0.13, 0.4] : [420, 380, 0.06, 0.16];
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(from, t);
      osc.frequency.exponentialRampToValueAtTime(to, t + length);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(level, t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
      osc.connect(gain);
      gain.connect(this.buses.fx);
      osc.start(t);
      osc.stop(t + length + 0.02);
    }

    // Letting go of a key: the damper stops the string (at: when, now by default).
    release(handle, at = 0) {
      if (!handle || handle.released) return;
      handle.released = true;
      const t = Math.max(this.ctx.currentTime, at);
      for (const { source, gain } of handle.voices) {
        gain.gain.cancelScheduledValues(t);
        gain.gain.setTargetAtTime(0, t, DAMPER_TIME);
        source.stop(t + DAMPER_TIME * 8);
      }
    }
  }

  G.piano = new Piano();
})();
