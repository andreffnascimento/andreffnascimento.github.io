// Scores one play of a song: how close to time each note was hit, how long it was held,
// and the mistakes (missed notes and wrong keys).

window.G = window.G || {};

(function () {
  const HANDS = ['left', 'right'];

  // Timing windows in real seconds, so slowing the song down doesn't make it harder.
  const PERFECT_WINDOW = 0.09;
  const GOOD_WINDOW = 0.2;

  // Every note is worth 1 point: a perfect hit earns all of it, a good one half.
  // Each mistake (a missed note or a wrong key) takes half a point away, so pressing keys
  // at random doesn't pay, and a fair performance scores around 60%.
  const GOOD_VALUE = 0.5;
  const MISTAKE_COST = 0.5;

  // Half of a note's points come from holding its key until the end. Letting go within the
  // last HOLD_SLACK seconds (or the last HOLD_SLACK_SHARE of the note) costs nothing.
  const HOLD_SHARE = 0.5;
  const HOLD_SLACK = 0.2;
  const HOLD_SLACK_SHARE = 0.25;

  // Event results: null (not played yet), 'perfect', 'good', 'miss',
  // 'skip' (jumped over in Treino: left out of the score),
  // 'unplayed' (song ended early: scores 0), 'auto' (played by Ouvir: left out of the score).
  class Scoring {
    constructor(song) {
      this.song = song;
      this.reset();
    }

    events() {
      return HANDS.flatMap((hand) => this.song.hands[hand].events);
    }

    reset() {
      this.seek(-Infinity);
      this.wrong = { left: 0, right: 0 };
    }

    seek(beat) {
      for (const e of this.events()) {
        e.result = e.beat < beat - 1e-6 ? 'skip' : null;
        e.hold = null; // share of the note that was held, 0..1
        e.releasedAt = null; // beat at which the key was let go too early
      }
      this.holding = { left: null, right: null };
      this.combo = 0;
      this.bestCombo = 0;
    }

    // Returns the event that was hit, 'wrong' (a note was due on another key) or null.
    press(hand, keyIndex, beat, secPerBeat) {
      let best = null;
      let noteDue = false;
      for (const e of this.song.hands[hand].events) {
        if (e.result) continue;
        const offset = Math.abs(e.beat - beat) * secPerBeat;
        if (offset > GOOD_WINDOW) {
          if (e.beat > beat) break;
          continue;
        }
        noteDue = true;
        if (e.keyIndex === keyIndex && (!best || offset < best.offset)) best = { e, offset };
      }
      if (best) {
        this.endHold(hand, beat, secPerBeat);
        best.e.result = best.offset <= PERFECT_WINDOW ? 'perfect' : 'good';
        this.holding[hand] = best.e;
        this.combo++;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        return best.e;
      }
      if (noteDue) {
        this.wrong[hand]++;
        this.combo = 0;
        return 'wrong';
      }
      return null;
    }

    holdSlack(e, secPerBeat) {
      return Math.max(HOLD_SLACK / secPerBeat, e.dur * HOLD_SLACK_SHARE);
    }

    // Returns the event if it was let go too early.
    endHold(hand, beat, secPerBeat) {
      const e = this.holding[hand];
      if (!e) return null;
      this.holding[hand] = null;
      const needed = e.dur - this.holdSlack(e, secPerBeat);
      const held = beat - e.beat;
      if (held >= needed) {
        e.hold = 1;
        return null;
      }
      e.hold = Math.max(0, held / needed);
      e.releasedAt = beat;
      return e;
    }

    release(hand, keyIndex, beat, secPerBeat) {
      const e = this.holding[hand];
      if (!e || e.keyIndex !== keyIndex) return null;
      return this.endHold(hand, beat, secPerBeat);
    }

    // Completes holds that reached their end and returns the notes that were just missed.
    update(beat, secPerBeat) {
      for (const hand of HANDS) {
        const e = this.holding[hand];
        if (e && beat >= e.beat + e.dur - this.holdSlack(e, secPerBeat)) {
          e.hold = 1;
          this.holding[hand] = null;
        }
      }
      const missed = [];
      for (const hand of HANDS)
        for (const e of this.song.hands[hand].events) {
          if (e.beat > beat) break;
          if (!e.result && (beat - e.beat) * secPerBeat > GOOD_WINDOW) {
            e.result = 'miss';
            missed.push(e);
          }
        }
      if (missed.length) this.combo = 0;
      return missed;
    }

    stats(hand) {
      const s = { perfect: 0, good: 0, miss: 0, skipped: 0, short: 0, wrong: this.wrong[hand], total: 0, points: 0 };
      for (const e of this.song.hands[hand].events) {
        if (e.result === 'auto') continue;
        if (e.result === 'skip' || e.result === 'unplayed') s.skipped++;
        if (e.result === 'skip') continue;
        s.total++;
        if (e.result !== 'perfect' && e.result !== 'good') {
          if (e.result === 'miss') s.miss++;
          continue;
        }
        s[e.result]++;
        if (e.hold !== null && e.hold < 1) s.short++;
        const hold = e.hold === null ? 1 : e.hold;
        const timing = e.result === 'perfect' ? 1 : GOOD_VALUE;
        s.points += timing * (1 - HOLD_SHARE + HOLD_SHARE * hold);
      }
      return s;
    }

    // Points earned out of all the notes, never below 0. Notes not played because the song
    // ended early score 0 without counting as mistakes.
    scorePercent() {
      const l = this.stats('left');
      const r = this.stats('right');
      const total = l.total + r.total;
      const points = l.points + r.points - MISTAKE_COST * (l.miss + r.miss + l.wrong + r.wrong);
      return total ? (Math.max(0, points) / total) * 100 : 0;
    }
  }

  G.Scoring = Scoring;
})();
