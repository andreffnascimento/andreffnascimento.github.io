// Songs are read from the MIDI files in game/midi/. Each file in js/songs/ describes one:
//   G.songs.push({ id, title, artist, midi: 'song.mid', sections: [['Verso', 1], ['Refrão', 17]] })
// The songs appear in the menu in the order their files are loaded: easy, medium, hard.
// Sections are listed by their first bar. Bar 1 is the first full bar: when the MIDI starts
// with a bar of another length (a pickup), that bar comes before bar 1.
//
// The MIDI holds both hands of a piano part in one track, and each hand plays one sound at a time:
// the left hand plays the bass (with its octave or fifth) and the right hand everything above it.
// Each hand has four keys, and each key is named after a note: it plays that note or the chord
// built on it (the G key plays G or the G chord). When a hand needs more than four names,
// the least used neighbours share a key.

window.G = window.G || {};
G.songs = G.songs || [];

(function () {
  const HANDS = ['left', 'right'];
  const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const KEYS = {
    left: [['KeyQ', 'Q'], ['KeyW', 'W'], ['KeyE', 'E'], ['KeyR', 'R']],
    right: [['KeyU', 'U'], ['KeyI', 'I'], ['KeyO', 'O'], ['KeyP', 'P']],
  };
  const INDEX_FINGER = { left: 3, right: 0 }; // column of the key under each index finger
  const CHORD_TYPES = [
    ['', [0, 4, 7]],
    ['m', [0, 3, 7]],
    ['7', [0, 4, 7, 10]],
    ['7', [0, 4, 10]],
    ['maj7', [0, 4, 7, 11]],
    ['m7', [0, 3, 7, 10]],
    ['m7', [0, 3, 10]],
    ['6', [0, 4, 7, 9]],
    ['m6', [0, 3, 7, 9]],
    ['sus2', [0, 2, 7]],
    ['sus4', [0, 5, 7]],
    ['add9', [0, 2, 4, 7]],
    ['dim', [0, 3, 6]],
    ['aug', [0, 4, 8]],
    ['', [0, 4]],
    ['m', [0, 3]],
    ['', [0, 7]], // a bare fifth is shown as its note: E, not E5 (which reads like an octave)
  ];
  const BASS_MAX = 60; // C4: higher notes are never a new bass
  const FAST_SECONDS = 0.3; // a pair of notes this soon after a single note is played as a melody note
  const MOVE_SECONDS = 0.6; // key changes faster than this should be between nearby keys
  const LEAD_IN_SECONDS = 2.5;

  function readMidi(bytes) {
    let p = 0;
    const u16 = () => (bytes[p++] << 8) | bytes[p++];
    const u32 = () => ((bytes[p++] << 24) | (bytes[p++] << 16) | (bytes[p++] << 8) | bytes[p++]) >>> 0;
    const varLen = () => {
      let value = 0;
      let byte;
      do {
        byte = bytes[p++];
        value = (value << 7) | (byte & 0x7f);
      } while (byte & 0x80);
      return value;
    };
    const text = (length) => String.fromCharCode(...bytes.subarray(p, p + length));

    if (text(4) !== 'MThd') throw new Error('Not a MIDI file');
    p = 10;
    const trackCount = u16();
    const midi = { ppq: u16(), tempo: null, timeSigs: [], notes: [] };
    p = 14;

    for (let t = 0; t < trackCount; t++) {
      const id = text(4);
      p += 4;
      const end = u32() + p;
      let tick = 0;
      let running = 0;
      const open = new Map(); // pitch -> start ticks
      while (id === 'MTrk' && p < end) {
        tick += varLen();
        let status = bytes[p];
        if (status & 0x80) p++;
        else status = running;

        if (status === 0xff) {
          const type = bytes[p++];
          const length = varLen();
          const data = bytes.subarray(p, p + length);
          p += length;
          if (type === 0x51 && midi.tempo === null) midi.tempo = (data[0] << 16) | (data[1] << 8) | data[2];
          if (type === 0x58) midi.timeSigs.push({ tick, beats: (data[0] * 4) / (1 << data[1]) });
        } else if (status === 0xf0 || status === 0xf7) {
          p += varLen();
        } else {
          running = status;
          const kind = status >> 4;
          const pitch = bytes[p++];
          const velocity = kind === 0xc || kind === 0xd ? 0 : bytes[p++];
          if (kind === 0x9 && velocity > 0) {
            if (!open.has(pitch)) open.set(pitch, []);
            open.get(pitch).push(tick);
          } else if (kind === 0x8 || kind === 0x9) {
            const starts = open.get(pitch);
            if (starts && starts.length) midi.notes.push({ tick: starts.shift(), end: tick, midi: pitch });
          }
        }
      }
      p = end;
    }
    midi.tempo = midi.tempo || 500000;
    return midi;
  }

  // Returns each hand's onsets: [{ tick, notes: [{ tick, end, midi }] }], in time order.
  function splitHands(notes) {
    const byTick = new Map();
    for (const n of notes) {
      if (!byTick.has(n.tick)) byTick.set(n.tick, []);
      byTick.get(n.tick).push(n);
    }
    const onsets = { left: [], right: [] };
    const leftNotes = [];
    for (const tick of [...byTick.keys()].sort((a, b) => a - b)) {
      const group = byTick.get(tick).sort((a, b) => a.midi - b.midi);
      // a note with two others within an octave is part of a right-hand chord
      const inChord = (n) => group.filter((o) => o !== n && Math.abs(o.midi - n.midi) <= 12).length >= 2;
      const held = leftNotes.filter((n) => n.tick < tick && n.end > tick);
      const heldBass = held.length ? Math.min(...held.map((n) => n.midi)) : Infinity;
      const low = group[0];

      let isLeft;
      if (low.midi < heldBass) {
        const isBass = low.midi <= BASS_MAX && !inChord(low);
        isLeft = (n) => isBass && (n === low || n.midi - low.midi === 7 || n.midi - low.midi === 12);
      } else {
        // while the bass is held, the left hand may strike it again an octave up
        isLeft = (n) => n.midi < BASS_MAX && (n.midi - heldBass) % 12 === 0 && !inChord(n);
      }
      const left = group.filter(isLeft);
      const right = group.filter((n) => !isLeft(n));
      leftNotes.push(...left);
      if (left.length) onsets.left.push({ tick, notes: left });
      if (right.length) onsets.right.push({ tick, notes: right });
    }
    return onsets;
  }

  const pitchClasses = (notes) => [...new Set(notes.map((m) => m % 12))].sort((a, b) => a - b);
  const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
  const mostCommon = (values) => {
    const counts = new Map();
    for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1])[0][0];
  };

  function chordName(pcs, bass) {
    const named = (root, set) => {
      const intervals = [...set].map((pc) => (pc - root + 12) % 12).sort((a, b) => a - b).join();
      const type = CHORD_TYPES.find(([, iv]) => iv.join() === intervals);
      return type ? NOTE_NAMES[root] + type[0] : null;
    };
    const withBass = bass === null ? null : named(bass, new Set([...pcs, bass]));
    if (withBass) return withBass;
    for (const root of pcs) {
      const name = named(root, new Set(pcs));
      if (name) return name;
    }
    return pcs.map((pc) => NOTE_NAMES[pc]).join('·');
  }

  const rootOf = (chord) => NOTE_NAMES.indexOf(/^[A-G][#b]?/.exec(chord)[0]);

  // Names each event (e.label) and gives it the pitch class of its key (e.root): a note's own,
  // or a chord's root.
  function nameEvents(hand, events, secPerBeat) {
    const shapes = new Map(); // chord shape (pitch classes) -> uses
    for (const e of events) {
      e.pcs = pitchClasses(e.notes);
      if (e.pcs.length >= 3 || (hand === 'left' && e.pcs.length === 2)) {
        e.shape = e.pcs.join(',');
        shapes.set(e.shape, (shapes.get(e.shape) || 0) + 1);
      }
    }
    const shapePcs = (shape) => shape.split(',').map(Number);
    events.forEach((e, i) => {
      if (e.shape || e.pcs.length === 1) return;
      // a pair of notes: part of a chord the song uses, or a melody note with harmony under it
      const prev = events[i - 1];
      if (prev && prev.pcs.length === 1 && (e.beat - prev.beat) * secPerBeat < FAST_SECONDS) return;
      const fit = (shape) => (rootOf(chordName(shapePcs(shape), null)) === e.bass ? 2 : shapePcs(shape).includes(e.bass) ? 1 : 0);
      const candidates = [...shapes.keys()].filter((shape) => e.pcs.every((pc) => shapePcs(shape).includes(pc)));
      candidates.sort((a, b) => fit(b) - fit(a) || shapes.get(b) - shapes.get(a));
      e.shape = candidates[0];
    });
    for (const e of events) {
      if (e.shape) {
        e.label = chordName(shapePcs(e.shape), e.bass);
        e.root = rootOf(chordName(shapePcs(e.shape), null));
      } else {
        e.root = e.notes[e.notes.length - 1] % 12;
        e.label = NOTE_NAMES[e.root];
      }
    }
  }

  // Every way to put n keys on distinct columns.
  function arrangements(n) {
    if (n === 0) return [[]];
    return arrangements(n - 1).flatMap((a) => [0, 1, 2, 3].filter((c) => !a.includes(c)).map((c) => a.concat(c)));
  }

  // groups: in pitch order. Returns their columns: in that order and near the index finger,
  // unless another order saves the hand from jumping around in fast passages.
  function placeGroups(hand, groups, events, secPerBeat) {
    const transitions = [];
    events.forEach((e, i) => {
      const next = events[i + 1];
      const gap = next ? (next.beat - e.beat) * secPerBeat : Infinity;
      if (gap < MOVE_SECONDS) transitions.push([groups.indexOf(e.group), groups.indexOf(next.group), 1 - gap / MOVE_SECONDS]);
    });
    let best = null;
    for (const columns of arrangements(groups.length)) {
      let cost = 0;
      columns.forEach((c, i) => {
        cost += 0.3 * Math.abs(c - INDEX_FINGER[hand]);
        for (let j = i + 1; j < columns.length; j++) if (columns[j] < c) cost += 1;
      });
      for (const [a, b, weight] of transitions) cost += weight * Math.abs(columns[a] - columns[b]);
      if (!best || cost < best.cost) best = { cost, columns };
    }
    return best.columns;
  }

  function buildHand(hand, events, secPerBeat) {
    nameEvents(hand, events, secPerBeat);
    const byRoot = new Map();
    for (const e of events) {
      if (!byRoot.has(e.root)) byRoot.set(e.root, { events: [] });
      byRoot.get(e.root).events.push(e);
    }
    // the bass is ordered by pitch, the right hand by note name
    const pitch = (g) => (hand === 'left' ? mean(g.events.map((e) => e.notes[0])) : g.events[0].root);
    const groups = [...byRoot.values()].sort((a, b) => pitch(a) - pitch(b));
    while (groups.length > KEYS[hand].length) {
      let i = 0;
      for (let j = 1; j < groups.length - 1; j++)
        if (groups[j].events.length + groups[j + 1].events.length < groups[i].events.length + groups[i + 1].events.length) i = j;
      groups[i].events.push(...groups.splice(i + 1, 1)[0].events);
    }
    for (const g of groups) for (const e of g.events) e.group = g;
    const columns = placeGroups(hand, groups, events, secPerBeat);

    return groups
      .map((g, i) => ({ g, column: columns[i] }))
      .sort((a, b) => a.column - b.column)
      .map(({ g, column }, index) => {
        const [code, letter] = KEYS[hand][column];
        const sounds = new Map();
        for (const e of g.events) {
          const id = e.notes.join(',');
          if (!sounds.has(id)) sounds.set(id, { notes: e.notes, labels: [], letter, keyIndex: index });
          e.sound = sounds.get(id);
          e.sound.labels.push(e.label);
        }
        for (const s of sounds.values()) {
          s.label = mostCommon(s.labels);
          delete s.labels;
        }
        return { index, sounds: [...sounds.values()], label: mostCommon(g.events.map((e) => e.sound.label)), code, letter };
      });
  }

  G.compileSong = function (def, bytes) {
    const midi = readMidi(bytes);
    const sigs = midi.timeSigs.length ? midi.timeSigs : [{ tick: 0, beats: 4 }];
    const beatsPerBar = sigs[sigs.length - 1].beats;
    const origin = sigs.length > 1 ? sigs[sigs.length - 1].tick : 0;
    const toBeat = (tick) => (tick - origin) / midi.ppq;
    const bpm = 60e6 / midi.tempo;
    const secPerBeat = 60 / bpm;

    const onsets = splitHands(midi.notes);
    const bassAt = (tick) => {
      let bass = null;
      for (const o of onsets.left) {
        if (o.tick > tick) break;
        bass = o.notes[0].midi % 12;
      }
      return bass;
    };
    const hands = {};
    for (const hand of HANDS) {
      const list = onsets[hand];
      const events = list.map((onset, i) => {
        const end = Math.min(Math.max(...onset.notes.map((n) => n.end)), i + 1 < list.length ? list[i + 1].tick : Infinity);
        return {
          hand,
          beat: toBeat(onset.tick),
          dur: (end - onset.tick) / midi.ppq,
          notes: onset.notes.map((n) => n.midi),
          bass: hand === 'right' ? bassAt(onset.tick) : null,
        };
      });
      const keys = buildHand(hand, events, secPerBeat);
      hands[hand] = {
        keys,
        events: events.map(({ hand, beat, dur, sound }) => ({ hand, beat, dur, sound, keyIndex: sound.keyIndex })),
      };
    }

    const totalBeats = toBeat(Math.max(...midi.notes.map((n) => n.end)));
    const bars = Math.ceil(totalBeats / beatsPerBar - 1e-6);
    const sections = def.sections.map(([name, firstBar], i) => ({
      name,
      startBar: firstBar - 1,
      endBar: i + 1 < def.sections.length ? def.sections[i + 1][1] - 1 : bars,
    }));
    const allNotes = midi.notes.map((n) => n.midi);
    const barSeconds = beatsPerBar * secPerBeat;
    return {
      id: def.id,
      title: def.title,
      artist: def.artist,
      bpm,
      beatsPerBar,
      bars,
      totalBeats,
      leadInBeats: beatsPerBar * Math.ceil(LEAD_IN_SECONDS / barSeconds),
      sections,
      hands,
      noteRange: [Math.min(...allNotes), Math.max(...allNotes)],
    };
  };

  G.noteName = (midi) => NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
  G.isBlackKey = (midi) => [1, 3, 6, 8, 10].includes(midi % 12);
})();
