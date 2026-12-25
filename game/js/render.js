// Draws the playing screen on the canvas: the starry sky, the falling notes, the keys and their
// effects, and the small piano at the bottom.

window.G = window.G || {};

(function () {
  const HANDS = ['left', 'right'];
  const COLORS = {
    left: { base: '#ff9d7e', dim: '#6b4a45', glow: (a) => `rgba(255,157,126,${a})` },
    right: { base: '#a5abff', dim: '#4a4c74', glow: (a) => `rgba(165,171,255,${a})` },
  };
  const SERIF = 'Georgia, "Times New Roman", serif';
  const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const KEY_HINT_SECONDS = 0.3; // how early the key of the next note starts glowing
  const PIANO_LOW = 36; // C2
  const PIANO_HIGH = 84; // C6
  const VISIBLE_SECONDS = 3.2; // how long a note takes to fall to the line
  const FLASH_SECONDS = 0.35;
  const RIPPLE_SECONDS = 0.45;
  const SHOOTING_STAR_GAP = [1.5, 4]; // seconds between shooting stars, at random
  const HELD_SPARKS_PER_SECOND = 45; // the stream of sparks rising from a key while it is held
  const POPUP_SECONDS = 0.7;
  const POPUP_COLORS = { perfect: '#ffe2a8', good: '#cfe8ff', early: '#ffb3a1', miss: '#b9a9c9', wrong: '#b9a9c9' };

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.clearEffects();
      this.stars = Array.from({ length: 260 }, () => ({
        x: Math.random(),
        y: Math.random(),
        radius: Math.random() < 0.9 ? Math.random() * 0.7 + 0.25 : Math.random() * 0.8 + 0.9,
        phase: Math.random() * Math.PI * 2,
        speed: Math.random() * 1.2 + 0.3,
      }));
      this.shootingStars = [];
      this.nextShootingStar = 1;
      this.lastDraw = performance.now() / 1000;
      window.addEventListener('resize', () => this.resize());
    }

    setSong(song) {
      this.song = song;
      this.clearEffects();
      this.resize();
    }

    clearEffects() {
      this.popups = [];
      this.flashes = [];
      this.ripples = [];
      this.particles = [];
    }

    resize() {
      const rect = this.canvas.parentElement.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      this.W = rect.width;
      this.H = rect.height;
      this.canvas.width = Math.round(rect.width * dpr);
      this.canvas.height = Math.round(rect.height * dpr);
      this.canvas.style.width = rect.width + 'px';
      this.canvas.style.height = rect.height + 'px';
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (this.song) this.layout();
    }

    layout() {
      const { W, H, song } = this;
      const leftKeys = song.hands.left.keys.length;
      const rightKeys = song.hands.right.keys.length;
      this.pianoH = Math.max(36, Math.min(56, H * 0.075));
      this.capH = Math.max(62, Math.min(92, H * 0.13));
      this.hitY = H - this.pianoH - this.capH - 14;
      const gap = Math.max(40, Math.min(120, W * 0.07));
      this.laneW = Math.min(96, (W - 120 - gap) / (leftKeys + rightKeys));
      this.x0 = { left: W / 2 - gap / 2 - leftKeys * this.laneW, right: W / 2 + gap / 2 };
      this.visibleBeats = (VISIBLE_SECONDS * song.bpm) / 60;
      this.pxPerBeat = (this.hitY + 6) / this.visibleBeats;
    }

    laneX(hand, keyIndex) {
      return this.x0[hand] + keyIndex * this.laneW;
    }

    handWidth(hand) {
      return this.song.hands[hand].keys.length * this.laneW;
    }

    flash(hand, keyIndex) {
      this.flashes.push({ hand, keyIndex, t: performance.now() / 1000 });
    }

    // any key press: a ring around the key and a few sparks
    press(hand, keyIndex) {
      const now = performance.now() / 1000;
      this.ripples.push({ hand, keyIndex, t: now });
      this.sparks(hand, keyIndex, 5, [COLORS[hand].base], 90);
    }

    hit(hand, keyIndex, result) {
      this.flash(hand, keyIndex);
      this.popup(hand, keyIndex, result === 'perfect' ? 'Perfeito' : 'Bom', result);
      const perfect = result === 'perfect';
      this.sparks(hand, keyIndex, perfect ? 26 : 12, perfect ? ['#ffe2a8', '#fff6e0', COLORS[hand].base] : [COLORS[hand].base], perfect ? 260 : 170);
    }

    sparks(hand, keyIndex, count, colors, speed) {
      const now = performance.now() / 1000;
      const x = this.laneX(hand, keyIndex) + this.laneW / 2;
      for (let i = 0; i < count; i++) {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
        const v = speed * (0.35 + Math.random() * 0.65);
        this.particles.push({
          x: x + (Math.random() - 0.5) * this.laneW * 0.5,
          y: this.hitY,
          vx: Math.cos(angle) * v,
          vy: Math.sin(angle) * v,
          born: now,
          life: 0.4 + Math.random() * 0.5,
          size: 1 + Math.random() * 2,
          gravity: 260,
          color: colors[i % colors.length],
        });
      }
    }

    popup(hand, keyIndex, text, kind) {
      this.popups.push({ hand, keyIndex, text, kind, t: performance.now() / 1000 });
    }

    // view: { beat, secPerBeat, playing, finished, waitingFor: [events], pressed: {hand: Set}, sounding: Map(midi -> hand), next: {hand: event} }
    draw(view) {
      const { ctx, W, H, song } = this;
      if (!song) return;
      const now = performance.now() / 1000;
      const dt = Math.min(0.1, now - this.lastDraw);
      this.lastDraw = now;
      const yOf = (beat) => this.hitY - (beat - view.beat) * this.pxPerBeat;

      ctx.clearRect(0, 0, W, H);
      this.drawStars(now);
      this.drawShootingStars(now, dt);
      this.drawLanes();
      this.drawBarLines(view.beat, yOf);
      this.drawNotes(view, yOf);
      this.drawHitLine();
      this.drawFlashes(now);
      this.drawHeldKeys(view, now, dt);
      this.drawKeyCaps(view, now);
      this.drawRipples(now);
      this.drawParticles(now, dt);
      this.drawPopups(now);
      this.drawPiano(view.sounding);
      this.drawMessages(view);
    }

    drawStars(now) {
      const { ctx, W, H } = this;
      ctx.fillStyle = '#fff4e6';
      for (const s of this.stars) {
        ctx.globalAlpha = 0.15 + 0.35 * (0.5 + 0.5 * Math.sin(now * s.speed + s.phase));
        ctx.beginPath();
        ctx.arc(s.x * W, s.y * H * 0.85, s.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    drawShootingStars(now, dt) {
      const { ctx, W, H } = this;
      this.nextShootingStar -= dt;
      if (this.nextShootingStar <= 0) {
        const [min, max] = SHOOTING_STAR_GAP;
        this.nextShootingStar = min + Math.random() * (max - min);
        const direction = Math.random() < 0.5 ? 1 : -1;
        const angle = (0.12 + Math.random() * 0.22) * Math.PI;
        const speed = W * (0.55 + Math.random() * 0.35);
        this.shootingStars.push({
          x: W * (direction > 0 ? Math.random() * 0.6 : 0.4 + Math.random() * 0.6),
          y: H * Math.random() * 0.35,
          vx: Math.cos(angle) * speed * direction,
          vy: Math.sin(angle) * speed,
          age: 0,
          life: 0.7 + Math.random() * 0.6,
        });
      }
      this.shootingStars = this.shootingStars.filter((s) => s.age < s.life);
      for (const s of this.shootingStars) {
        s.age += dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const fade = Math.sin((s.age / s.life) * Math.PI);
        const tailX = s.x - s.vx * 0.16;
        const tailY = s.y - s.vy * 0.16;
        const g = ctx.createLinearGradient(tailX, tailY, s.x, s.y);
        g.addColorStop(0, 'rgba(255,240,220,0)');
        g.addColorStop(1, `rgba(255,244,230,${(0.85 * fade).toFixed(3)})`);
        ctx.strokeStyle = g;
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
        ctx.fillStyle = `rgba(255,250,240,${fade.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    drawLanes() {
      const { ctx, hitY } = this;
      for (const hand of HANDS)
        for (const key of this.song.hands[hand].keys) {
          const g = ctx.createLinearGradient(0, 0, 0, hitY);
          g.addColorStop(0, 'rgba(255,255,255,0)');
          g.addColorStop(1, key.index % 2 ? 'rgba(255,255,255,0.045)' : 'rgba(255,255,255,0.07)');
          ctx.fillStyle = g;
          ctx.fillRect(this.laneX(hand, key.index) + 1, 0, this.laneW - 2, hitY);
        }
    }

    drawBarLines(beat, yOf) {
      const { ctx, song, hitY } = this;
      const bpb = song.beatsPerBar;
      const rightEdge = this.x0.right + this.handWidth('right');
      for (let b = Math.max(0, Math.floor(beat) - 1); b <= Math.min(song.totalBeats, beat + this.visibleBeats + 2); b++) {
        const y = yOf(b);
        if (y > hitY || y < 0) continue;
        const isBarStart = b % bpb === 0;
        ctx.strokeStyle = isBarStart ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.045)';
        ctx.lineWidth = 1;
        for (const hand of HANDS) {
          ctx.beginPath();
          ctx.moveTo(this.x0[hand], y + 0.5);
          ctx.lineTo(this.x0[hand] + this.handWidth(hand), y + 0.5);
          ctx.stroke();
        }
        if (!isBarStart) continue;
        const bar = b / bpb;
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.font = '11px ' + SANS;
        ctx.textAlign = 'left';
        ctx.fillText(String(bar + 1), rightEdge + 10, y + 4);
        const section = song.sections.find((s) => s.startBar === bar);
        if (section) {
          ctx.fillStyle = 'rgba(255,226,190,0.75)';
          ctx.font = 'italic 15px ' + SERIF;
          ctx.textAlign = 'right';
          ctx.fillText(section.name, this.x0.left - 14, y + 5);
        }
      }
    }

    drawNotes(view, yOf) {
      const { ctx, W, hitY } = this;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, hitY);
      ctx.clip();
      for (const hand of HANDS) {
        const color = COLORS[hand];
        for (const e of this.song.hands[hand].events) {
          if (e.beat + e.dur < view.beat - 0.5) continue;
          if (e.beat > view.beat + this.visibleBeats + 1) break;
          const x = this.laneX(hand, e.keyIndex) + 5;
          const w = this.laneW - 10;
          const bottom = yOf(e.beat);
          const top = yOf(e.beat + e.dur) + 3;
          const h = bottom - top;
          const isNext = view.next[hand] === e;
          const isHit = e.result === 'perfect' || e.result === 'good' || e.result === 'auto';
          const isMiss = e.result === 'miss';

          ctx.globalAlpha = e.result === 'skip' ? 0.25 : isMiss ? 0.55 : 1;
          if (isHit || isNext) {
            ctx.shadowColor = color.glow(isHit ? 0.9 : 0.6);
            ctx.shadowBlur = isHit ? 22 : 14;
          }
          const fill = ctx.createLinearGradient(0, top, 0, bottom);
          fill.addColorStop(0, isMiss ? '#4a4458' : color.dim);
          fill.addColorStop(1, isMiss ? '#5a5268' : color.base);
          ctx.fillStyle = fill;
          roundRect(ctx, x, top, w, h, 8);
          ctx.fill();
          ctx.shadowBlur = 0;

          if (e.releasedAt !== null && e.releasedAt !== undefined) {
            // grey out the part that wasn't held
            ctx.save();
            ctx.beginPath();
            ctx.rect(x - 2, top - 2, w + 4, Math.min(bottom, yOf(e.releasedAt)) - top + 2);
            ctx.clip();
            roundRect(ctx, x, top, w, h, 8);
            ctx.fillStyle = 'rgba(40,34,58,0.78)';
            ctx.fill();
            ctx.restore();
          }
          if (isNext) {
            roundRect(ctx, x, top, w, h, 8);
            ctx.strokeStyle = 'rgba(255,255,255,0.85)';
            ctx.lineWidth = 2;
            ctx.stroke();
          }

          ctx.fillStyle = isMiss ? 'rgba(255,255,255,0.5)' : 'rgba(20,14,36,0.85)';
          ctx.textAlign = 'center';
          const cx = x + w / 2;
          const labelY = Math.min(bottom, hitY) - 8;
          if (h > 40 && labelY - top > 30) {
            ctx.font = 'bold 16px ' + SANS;
            ctx.fillText(e.sound.letter, cx, labelY - 16);
            ctx.font = '12px ' + SANS;
            ctx.fillText(e.sound.label, cx, labelY);
          } else if (h > 18) {
            ctx.font = 'bold 13px ' + SANS;
            ctx.fillText(e.sound.letter, cx, Math.min(bottom, hitY) - Math.max(5, (h - 12) / 2));
          }
          ctx.globalAlpha = 1;
        }
      }
      ctx.restore();
    }

    drawHitLine() {
      const { ctx, hitY } = this;
      for (const hand of HANDS) {
        const x = this.x0[hand];
        const w = this.handWidth(hand);
        const g = ctx.createLinearGradient(x, 0, x + w, 0);
        g.addColorStop(0, 'rgba(255,230,200,0)');
        g.addColorStop(0.5, 'rgba(255,230,200,0.7)');
        g.addColorStop(1, 'rgba(255,230,200,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - 10, hitY - 1, w + 20, 2);
      }
    }

    drawFlashes(now) {
      const { ctx, hitY, laneW } = this;
      this.flashes = this.flashes.filter((f) => now - f.t < FLASH_SECONDS);
      for (const f of this.flashes) {
        const strength = 1 - (now - f.t) / FLASH_SECONDS;
        const cx = this.laneX(f.hand, f.keyIndex) + laneW / 2;
        const g = ctx.createRadialGradient(cx, hitY, 0, cx, hitY, laneW * 0.9);
        g.addColorStop(0, COLORS[f.hand].glow((0.6 * strength).toFixed(3)));
        g.addColorStop(1, COLORS[f.hand].glow(0));
        ctx.fillStyle = g;
        ctx.fillRect(cx - laneW * 1.5, hitY - laneW, laneW * 3, laneW * 2);
      }
    }

    // A held key lights up the line above it and gives off a stream of rising sparks.
    drawHeldKeys(view, now, dt) {
      const { ctx, hitY, laneW } = this;
      for (const hand of HANDS)
        for (const keyIndex of view.pressed[hand]) {
          const cx = this.laneX(hand, keyIndex) + laneW / 2;
          const flicker = 0.85 + 0.15 * Math.sin(now * 23 + keyIndex);
          const beam = ctx.createLinearGradient(0, hitY - 140, 0, hitY);
          beam.addColorStop(0, COLORS[hand].glow(0));
          beam.addColorStop(1, COLORS[hand].glow((0.22 * flicker).toFixed(3)));
          ctx.fillStyle = beam;
          ctx.fillRect(cx - laneW / 2 + 4, hitY - 140, laneW - 8, 140);
          const glow = ctx.createRadialGradient(cx, hitY, 0, cx, hitY, laneW * 0.8);
          glow.addColorStop(0, `rgba(255,248,235,${(0.55 * flicker).toFixed(3)})`);
          glow.addColorStop(0.35, COLORS[hand].glow((0.4 * flicker).toFixed(3)));
          glow.addColorStop(1, COLORS[hand].glow(0));
          ctx.fillStyle = glow;
          ctx.fillRect(cx - laneW, hitY - laneW, laneW * 2, laneW * 2);

          const count = Math.floor(HELD_SPARKS_PER_SECOND * dt + Math.random());
          for (let i = 0; i < count; i++)
            this.particles.push({
              x: cx + (Math.random() - 0.5) * laneW * 0.6,
              y: hitY - 2,
              vx: (Math.random() - 0.5) * 70,
              vy: -(120 + Math.random() * 220),
              born: now,
              life: 0.35 + Math.random() * 0.45,
              size: 0.8 + Math.random() * 1.6,
              gravity: 150,
              color: Math.random() < 0.3 ? '#fff6e0' : COLORS[hand].base,
            });
        }
    }

    drawKeyCaps(view, now) {
      const { ctx, hitY } = this;
      const pulse = 0.5 + 0.5 * Math.sin(now * 6);
      for (const hand of HANDS) {
        const color = COLORS[hand];
        const next = view.next[hand];
        const target = view.waitingFor.length
          ? view.waitingFor.find((e) => e.hand === hand)
          : next && (next.beat - view.beat) * view.secPerBeat < KEY_HINT_SECONDS && next;
        for (const key of this.song.hands[hand].keys) {
          const x = this.laneX(hand, key.index) + 4;
          const y = hitY + 8;
          const w = this.laneW - 8;
          const h = this.capH - 12;
          const down = view.pressed[hand].has(key.index);
          const isTarget = target && target.keyIndex === key.index;

          roundRect(ctx, x, y, w, h, 10);
          if (down) {
            ctx.shadowColor = color.glow(0.9);
            ctx.shadowBlur = 20;
          }
          ctx.fillStyle = down ? color.base : 'rgba(255,255,255,0.07)';
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.lineWidth = isTarget ? 2.5 : 1;
          ctx.strokeStyle = isTarget ? `rgba(255,255,255,${0.45 + 0.55 * pulse})` : color.glow(0.35);
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.fillStyle = down ? '#1a1230' : '#f3e9df';
          ctx.font = 'bold 22px ' + SANS;
          ctx.fillText(key.letter, x + w / 2, y + h / 2 + 2);
          ctx.font = '12px ' + SANS;
          ctx.fillStyle = down ? 'rgba(26,18,48,0.8)' : color.base;
          ctx.fillText(this.capLabel(hand, key, view.beat), x + w / 2, y + h - 10);
        }
      }
    }

    // A key shared by several sounds shows the one coming next.
    capLabel(hand, key, beat) {
      if (key.sounds.length === 1) return key.label;
      const e = this.song.hands[hand].events.find((e) => e.keyIndex === key.index && e.beat + e.dur > beat);
      return e ? e.sound.label : key.label;
    }

    drawRipples(now) {
      const { ctx, hitY } = this;
      this.ripples = this.ripples.filter((r) => now - r.t < RIPPLE_SECONDS);
      for (const r of this.ripples) {
        const age = (now - r.t) / RIPPLE_SECONDS;
        const grow = 4 + age * 14;
        const x = this.laneX(r.hand, r.keyIndex) + 4 - grow;
        const w = this.laneW - 8 + grow * 2;
        roundRect(ctx, x, hitY + 8 - grow, w, this.capH - 12 + grow * 2, 10 + grow);
        ctx.strokeStyle = COLORS[r.hand].glow((0.7 * (1 - age)).toFixed(3));
        ctx.lineWidth = 2 * (1 - age) + 0.5;
        ctx.stroke();
      }
    }

    drawParticles(now, dt) {
      const { ctx } = this;
      this.particles = this.particles.filter((p) => now - p.born < p.life);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const p of this.particles) {
        p.vy += p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.globalAlpha = 1 - (now - p.born) / p.life;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawPopups(now) {
      const { ctx } = this;
      this.popups = this.popups.filter((p) => now - p.t < POPUP_SECONDS);
      ctx.font = 'italic 15px ' + SERIF;
      ctx.textAlign = 'center';
      for (const p of this.popups) {
        const age = (now - p.t) / POPUP_SECONDS;
        ctx.globalAlpha = 1 - age;
        ctx.fillStyle = POPUP_COLORS[p.kind];
        ctx.fillText(p.text, this.laneX(p.hand, p.keyIndex) + this.laneW / 2, this.hitY - 18 - age * 30);
      }
      ctx.globalAlpha = 1;
    }

    // Spans whole octaves (C to C) and widens past C2-C6 when the song needs it.
    drawPiano(sounding) {
      const { ctx, W, H } = this;
      const [lowest, highest] = this.song.noteRange;
      const low = Math.min(PIANO_LOW, lowest - (lowest % 12));
      const high = Math.max(PIANO_HIGH, highest + ((12 - (highest % 12)) % 12));
      const whites = [];
      for (let m = low; m <= high; m++) if (!G.isBlackKey(m)) whites.push(m);

      const width = Math.min(W - 60, 900);
      const whiteW = width / whites.length;
      const x0 = (W - width) / 2;
      const y = H - this.pianoH - 4;
      const h = this.pianoH;
      const xOf = {};
      whites.forEach((m, i) => {
        xOf[m] = x0 + i * whiteW;
        const hand = sounding.get(m);
        ctx.fillStyle = hand ? COLORS[hand].base : 'rgba(240,232,222,0.82)';
        roundRect(ctx, xOf[m] + 0.5, y, whiteW - 1, h, 3);
        ctx.fill();
      });
      for (let m = low; m <= high; m++) {
        if (!G.isBlackKey(m)) continue;
        const hand = sounding.get(m);
        ctx.fillStyle = hand ? COLORS[hand].base : '#1c1630';
        roundRect(ctx, xOf[m - 1] + whiteW * 0.68, y, whiteW * 0.64, h * 0.6, 2);
        ctx.fill();
      }
      // middle C
      ctx.fillStyle = 'rgba(20,14,36,0.35)';
      ctx.beginPath();
      ctx.arc(xOf[60] + whiteW / 2, y + h - 7, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    drawMessages(view) {
      const { ctx, W, hitY, song } = this;
      ctx.textAlign = 'center';
      if (view.beat < 0 && view.playing) {
        const countdown = Math.ceil(-view.beat);
        ctx.globalAlpha = 0.25 + 0.5 * (-view.beat - Math.floor(-view.beat));
        ctx.fillStyle = '#ffe9cf';
        ctx.font = 'italic 64px ' + SERIF;
        ctx.fillText(String(countdown), W / 2, hitY * 0.5);
        ctx.globalAlpha = 1;
      }
      if (!view.playing && !view.finished) {
        const atStart = view.beat <= -song.leadInBeats + 0.01;
        ctx.fillStyle = 'rgba(255,233,207,0.9)';
        ctx.font = 'italic 26px ' + SERIF;
        ctx.fillText(atStart ? 'Carrega em Espaço (ou ▶ Começar) para começar' : 'Em pausa · Espaço para continuar', W / 2, hitY * 0.45);
      }
      if (view.waitingFor.length && view.playing) {
        const letters = view.waitingFor.map((e) => e.sound.letter);
        ctx.fillStyle = 'rgba(255,233,207,0.85)';
        ctx.font = 'italic 18px ' + SERIF;
        ctx.fillText('à espera de ' + letters.join(' + ') + (letters.length > 1 ? ', ao mesmo tempo' : ''), W / 2, 24);
      }
    }
  }

  G.Renderer = Renderer;
})();
