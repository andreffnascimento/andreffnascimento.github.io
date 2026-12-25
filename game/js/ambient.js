// Soft background music for the menu and the reward screens: slow piano chords broken into gentle
// arpeggios, with a few high notes floating above them. It is made up as it plays, so it never
// repeats exactly. Browsers only allow sound after a click or a key, so it starts with the first one.

window.G = window.G || {};

(function () {
  const BEAT = 60 / 56; // seconds
  const BEATS_PER_CHORD = 8; // two bars of four
  const LEVEL = 1.6; // its volume, next to the songs'
  const FADE_IN = 3; // seconds
  const FADE_OUT = 1.2;
  const DUCK_FADE = 0.6; // going quiet for a video or the reward fanfare
  const LOOKAHEAD = 1; // seconds: each chord is written this long before it starts
  const TICK_MS = 250;
  const STORAGE_KEY = 'finalgame.music'; // '0' when switched off

  // IV iii ii I in C (Fmaj9, Em7, Dm9, Cmaj9): a bass of root and fifth, and four notes to break up.
  const CHORDS = [
    { bass: [41, 48], notes: [57, 60, 64, 67] },
    { bass: [40, 47], notes: [55, 59, 62, 64] },
    { bass: [38, 45], notes: [53, 57, 60, 64] },
    { bass: [36, 43], notes: [52, 55, 59, 62] },
  ];
  // the high notes float on the chord's own notes, an octave or two up
  const melodyNotes = (chord) => [...new Set(chord.notes.flatMap((n) => [n + 12, n + 24]))].filter((n) => n >= 67 && n <= 86);
  const MELODY_BEATS = [0, 1.5, 2, 3.5, 4, 5.5, 6];

  const ducks = new Set(); // reasons to be quiet: 'video', 'reveal'
  let wanted = false; // the screen has music
  let unlocked = false; // a click or a key came, so sound is allowed
  let running = false;
  let timer = null;
  let nextChord = 0; // when the next chord starts (audio clock)
  let chordIndex = 0;
  let lastMelody = 76;
  let notes = []; // { handle, releaseAt } of notes still to be let go

  const isOn = () => localStorage.getItem(STORAGE_KEY) !== '0';
  const level = () => (ducks.size ? 0 : LEVEL);
  const vary = (velocity) => velocity * (0.85 + Math.random() * 0.3);

  function writeChord(start) {
    const chord = CHORDS[chordIndex];
    chordIndex = (chordIndex + 1) % CHORDS.length;
    const end = start + BEATS_PER_CHORD * BEAT;
    const add = (midis, beat, velocity, releaseAt = end + 0.6) => {
      const at = start + beat * BEAT + Math.random() * 0.03;
      notes.push({ handle: G.piano.play(midis, vary(velocity), { at, bus: 'music' }), releaseAt });
    };

    add(chord.bass, 0, 0.34);
    add([chord.bass[1]], 4, 0.22);
    // up the chord in the first bar, back down in the second, with a note left out now and then
    const [a, b, c, d] = chord.notes;
    for (const [midi, beat] of [[a, 1], [b, 2], [c, 2.5], [d, 3], [d, 5], [c, 6], [b, 7]])
      if (Math.random() > 0.15) add([midi], beat, 0.22);

    // two or three high notes, near one another, or none (a rest) one chord in three
    if (Math.random() < 0.33) return;
    const pool = melodyNotes(chord);
    const beats = MELODY_BEATS.filter(() => Math.random() < 0.4).slice(0, 3);
    beats.forEach((beat, i) => {
      const near = pool.filter((n) => Math.abs(n - lastMelody) <= 5 && n !== lastMelody);
      const choices = near.length ? near : pool;
      lastMelody = choices[Math.floor(Math.random() * choices.length)];
      const until = i + 1 < beats.length ? start + beats[i + 1] * BEAT + 0.4 : end + 0.6;
      add([lastMelody], beat, 0.3, until);
    });
  }

  function tick() {
    const now = G.piano.ctx.currentTime;
    while (nextChord < now + LOOKAHEAD) {
      writeChord(nextChord);
      nextChord += BEATS_PER_CHORD * BEAT;
    }
    notes = notes.filter((n) => {
      if (n.releaseAt > now + LOOKAHEAD) return true;
      G.piano.release(n.handle, n.releaseAt);
      return false;
    });
    timer = setTimeout(tick, TICK_MS);
  }

  function begin() {
    running = true;
    chordIndex = 0;
    nextChord = G.piano.ctx.currentTime + 0.2;
    G.piano.fadeBus('music', level(), FADE_IN);
    tick();
  }

  function end() {
    running = false;
    clearTimeout(timer);
    const fadeEnd = G.piano.ctx.currentTime + FADE_OUT;
    G.piano.fadeBus('music', 0, FADE_OUT);
    for (const n of notes) G.piano.release(n.handle, fadeEnd);
    notes = [];
  }

  function update() {
    const play = wanted && unlocked && isOn() && !document.hidden;
    if (play && !running) begin();
    else if (!play && running) end();
  }

  G.ambient = {
    // music on the menu and the reward screens, none while playing a song
    want(on) {
      wanted = on;
      update();
    },
    // the first click or key: sound is allowed from then on
    unlock() {
      if (unlocked) return;
      unlocked = true;
      G.piano.ensure();
      update();
    },
    isOn,
    setOn(on) {
      if (on) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, '0');
      update();
    },
    // quiet while something else plays (a video, the reward fanfare), back once nothing does
    duck(reason, on) {
      const before = ducks.size;
      if (on) ducks.add(reason);
      else ducks.delete(reason);
      if (running && before !== ducks.size) G.piano.fadeBus('music', level(), on ? DUCK_FADE : FADE_IN);
    },
  };

  // a hidden tab stops it, and it comes back with the tab
  document.addEventListener('visibilitychange', update);
})();
