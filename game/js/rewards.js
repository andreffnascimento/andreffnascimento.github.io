// Each song has two small rewards, a special one and a big one, all earned in Jogar mode.
// The two small rewards of a song unlock its big reward (which also needs 90%) and the next song.
// The three big rewards open the gold one, won with a best of 95% on every song. Special rewards show what they give from the start,
// but their challenge stays secret until it's done.
// `media` is optional, with paths under /game/, and shows in the card once the reward is won:
//   { type: 'image', src: 'assets/file.jpg' }         a photo, full screen on click
//   { type: 'album', photos: ['assets/a.jpg', ...] }  photos seen one at a time, with arrows (or ← →);
//                                                     made for 4:3 landscape, others are cropped in the card
//   { type: 'video', src: 'assets/file.mp4' }         plays in the card, with controls; MP4 (H.264), which
//                                                     every browser plays (WebM failed in some)
//   { type: 'video', videos: ['assets/a.mp4', ...] }  the same, one at a time with arrows; made 3:4 portrait

window.G = window.G || {};

(function () {
  // run: { score, best, completed, missed, short, perfect, notes, hands: { left, right }, bestCombo,
  //        date, cleanBars(first, last), cleanSection(name), sectionMisses(name) } of one Jogar run;
  //        best includes this run, hands are scoring stats ({ perfect, good, total, ... })
  // record (optional): how close a run came, kept across runs and shown on the locked card.
  //        measure(run) gives a number (null: the run doesn't count), best is 'max' or 'min',
  //        text(value) is the line on the card.
  const goal = (key, name, text, test, record) => ({ key, name, text, test, record });
  const hits = (stats) => stats.perfect + stats.good;
  // "O teu recorde são 3 notas seguidas.", or "é 1 nota seguida."
  const recordLine = (n, one, many) => (n === 1 ? 'O teu recorde é 1 ' + one : 'O teu recorde são ' + n + ' ' + many) + '.';
  const GOALS = {
    // the best score counts, so a 90% earned before the small rewards still unlocks it once they're in
    score: (min) =>
      goal('score', min + '%', 'Chega a ' + min + '% de pontuação nesta música.', (run) => run.best >= min, {
        measure: (run) => run.score,
        best: 'max',
        text: (score) => 'O teu recorde nesta música é ' + Math.floor(score) + '%.',
      }),
    debut: () => goal('debut', 'Estreia', 'Completa a música pela primeira vez.', (run) => run.completed),
    streak: (notes) =>
      goal('streak', 'Em série', 'Acerta ' + notes + ' notas seguidas, sem falhar nenhuma.', (run) => run.bestCombo >= notes, {
        measure: (run) => run.bestCombo,
        best: 'max',
        text: (n) => recordLine(n, 'nota seguida', 'notas seguidas'),
      }),
    // hitting at least half the notes keeps it from being won by not playing at all
    steady: () =>
      goal(
        'steady',
        'Mãos firmes',
        'Completa a música sem largar notas antes do tempo.',
        (run) => run.completed && run.short === 0 && run.notes - run.missed >= run.notes / 2,
        {
          measure: (run) => (run.completed && run.notes - run.missed >= run.notes / 2 ? run.short : null),
          best: 'min',
          text: (n) => recordLine(n, 'nota largada antes do tempo', 'notas largadas antes do tempo'),
        }
      ),
    chorus: () =>
      goal('chorus', 'Refrão limpo', 'Toca o refrão inteiro sem falhar nenhuma nota.', (run) => run.cleanSection('Refrão'), {
        measure: (run) => run.sectionMisses('Refrão'),
        best: 'min',
        text: (n) => recordLine(n, 'nota falhada no refrão', 'notas falhadas no refrão'),
      }),
    start: (bars) =>
      goal('start', 'Arranque perfeito', 'Toca os primeiros ' + bars + ' compassos sem falhar nenhuma nota.', (run) => run.cleanBars(1, bars), {
        measure: (run) => {
          let clean = 0;
          while (clean < bars && run.cleanBars(1, clean + 1)) clean++;
          return clean;
        },
        best: 'max',
        text: (n) => recordLine(n, 'compasso sem falhar', 'compassos sem falhar'),
      }),
    perfectionist: () =>
      goal(
        'perfectionist',
        'Perfeccionista',
        'Completa a música com 70% das notas em «Perfeito».',
        (run) => run.completed && run.perfect >= run.notes * 0.7,
        {
          measure: (run) => (run.completed ? (run.perfect / run.notes) * 100 : null),
          best: 'max',
          // rounded down, so it never shows 70% on a card that is still locked
          text: (share) => 'O teu recorde são ' + Math.floor(share) + '% das notas em «Perfeito».',
        }
      ),
    insomnia: () =>
      goal('insomnia', 'Noite de insónias', 'Completa a música entre as 3h e as 5h da manhã.', (run) => run.completed && [3, 4].includes(run.date.getHours())),
    // the right hand still has to hit at least half its notes
    oneHand: () =>
      goal(
        'one-hand',
        'Maneta',
        'Completa a música sem tocar nenhuma nota da mão esquerda.',
        (run) => run.completed && hits(run.hands.left) === 0 && hits(run.hands.right) >= run.hands.right.total / 2
      ),
    // it has to be played badly, not just left running: keys pressed (right or wrong) for at least half the notes
    worst: () =>
      goal('worst', 'O pior concerto', 'Completa a música com menos de 5%, sem deixar de tocar.', (run) => {
        const pressed = hits(run.hands.left) + hits(run.hands.right) + run.hands.left.wrong + run.hands.right.wrong;
        return run.completed && run.score < 5 && pressed >= run.notes / 2;
      }),
  };

  // By position in the menu (easy, medium, hard), not by song: reordering the songs keeps these in place.
  // In each: the two small rewards, the special one and the big one. A \n in a text starts a new line.
  const SLOTS = [
    {
      key: 'easy',
      rewards: [
        {
          size: 'small',
          goal: GOALS.debut(),
          icon: '🍷',
          title: 'Moscatel',
          text: 'Uma garrafa de moscatel, para abrirmos juntos.',
        },
        {
          size: 'small',
          goal: GOALS.streak(20),
          icon: '🍫',
          title: 'Chocolates',
          text: 'Uma caixa de chocolates, à tua escolha.',
        },
        {
          size: 'special',
          goal: GOALS.insomnia(),
          icon: '🎤',
          title: 'Serenata',
          text: 'Toco e canto uma música à tua escolha, dentro das minhas capacidades.',
        },
        {
          size: 'big',
          goal: GOALS.score(90),
          icon: '🥾',
          title: 'Voucher: Grutas e Hiking',
          text: 'Vale uma visita às grutas e uma caminhada pela serra.',
        },
      ],
    },
    {
      key: 'medium',
      rewards: [
        {
          size: 'small',
          goal: GOALS.steady(),
          icon: '🌅',
          title: 'Pôr do Sol',
          text: 'Os pores do sol que fui fotografando,\njuntos num álbum para guardares.',
          media: {
            type: 'album',
            photos: [1, 2, 3, 4, 5, 6].map((n) => 'assets/por-do-sol-' + n + '.jpg'),
          },
        },
        {
          size: 'small',
          goal: GOALS.chorus(),
          icon: '🐱',
          title: 'Gatinha',
          text: 'Uns vídeos perdidos da gata antiga.',
          media: { type: 'video', videos: [1, 2, 3, 4].map((n) => 'assets/gatinha-' + n + '.mp4') },
        },
        {
          size: 'special',
          goal: GOALS.oneHand(),
          icon: '🧘',
          title: 'Pilates a Dois',
          text: 'Vou contigo a uma aula de pilates e faço tudo até ao fim, sem reclamar.',
        },
        {
          size: 'big',
          goal: GOALS.score(90),
          icon: '⛷️',
          title: 'Voucher: Ski',
          text: 'Vale um dia na Serra da Estrela, a fazer ski.',
        },
      ],
    },
    {
      key: 'hard',
      rewards: [
        {
          size: 'small',
          goal: GOALS.perfectionist(),
          icon: '☝️',
          title: 'Cartão «Tens Razão»',
          text: 'Mostra este cartão em qualquer ocasião e eu dou-te razão.\nVálido uma vez.',
        },
        {
          size: 'small',
          goal: GOALS.start(8),
          icon: '✋',
          title: 'Cartão «Alto Lá!»',
          text: 'Mostra este cartão em qualquer situação e eu desisto do que ia fazer.\nVálido uma vez.',
        },
        {
          size: 'special',
          goal: GOALS.worst(),
          icon: '🕺',
          title: 'Dança no TikTok',
          text: 'Faço uma dança do TikTok à tua escolha, dentro das minhas capacidades.',
        },
        {
          size: 'big',
          goal: GOALS.score(90),
          icon: '🏝️',
          title: 'Voucher: Berlengas',
          text: 'Vale uma visita às Berlengas.',
        },
      ],
    },
  ];

  G.GOLD_REWARD = {
    id: 'gold',
    size: 'gold',
    icon: '🍽️',
    title: 'Jantar Surpresa',
    text: 'Vale um jantar surpresa.\nO sítio fica em segredo até lá.',
    goalName: 'Todas as músicas',
    goalText: 'Chega a 95% de pontuação em todas as músicas.',
    minScore: 95, // each song's best counts, so one played to 95% before still counts
  };

  // song id -> its rewards, following the songs' menu order (the order of the scripts in index.html)
  G.REWARDS = {};
  G.songs.forEach((song, i) => {
    const slot = SLOTS[i];
    G.REWARDS[song.id] = slot.rewards;
    for (const r of slot.rewards) {
      r.id = slot.key + '-' + r.goal.key;
      r.goalName = r.goal.name;
      r.goalText = r.goal.text;
    }
  });
  const songRewards = Object.values(G.REWARDS).flat();
  const bigRewards = songRewards.filter((r) => r.size === 'big');
  G.ALL_REWARDS = songRewards.concat(G.GOLD_REWARD);

  const STORAGE_KEY = 'finalgame.v2'; // v2: reward ids follow the menu position

  function load() {
    try {
      const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (data && data.best && data.unlocked && data.seen) return { records: {}, ...data };
    } catch (e) {}
    return { best: {}, unlocked: {}, seen: [], records: {} }; // unlocked: reward id -> time; records: reward id -> value
  }

  const save = (data) => localStorage.setItem(STORAGE_KEY, JSON.stringify(data));

  // The lock in the corner: with the password every song and reward opens, while what was really
  // won is still kept underneath; closing it goes back to the real game.
  const LOCK_KEY = 'finalgame.open';
  const lockOpen = () => localStorage.getItem(LOCK_KEY) === '1';
  G.lock = {
    isOpen: lockOpen,
    set: (open) => (open ? localStorage.setItem(LOCK_KEY, '1') : localStorage.removeItem(LOCK_KEY)),
  };

  G.progress = {
    best: (songId) => load().best[songId],
    isUnlocked: (id) => lockOpen() || id in load().unlocked,
    // really won, not just shown by the open lock
    isEarned: (id) => id in load().unlocked,
    unlockedAt: (id) => load().unlocked[id] || Date.now(),
    // the best a run came to a reward's challenge, if it has a record and one was played
    recordOf: (reward) => (reward.goal && reward.goal.record ? load().records[reward.id] : undefined),
    isSeen: (id) => load().seen.includes(id),
    unlockedCount: () => G.ALL_REWARDS.filter((r) => G.progress.isUnlocked(r.id)).length,
    reset: () => localStorage.removeItem(STORAGE_KEY),

    markSeen(id) {
      const data = load();
      if (!data.seen.includes(id)) data.seen.push(id);
      save(data);
    },

    // songIds in menu order: the first song is always open, the others open with both
    // small rewards of the song before
    isSongOpen(songIds, index) {
      if (index === 0 || lockOpen()) return true;
      return G.REWARDS[songIds[index - 1]].filter((r) => r.size === 'small').every((r) => this.isUnlocked(r.id));
    },

    // Returns { newBest, unlocked: [rewards] }.
    record(songId, run) {
      const data = load();
      const newBest = data.best[songId] === undefined || run.score > data.best[songId];
      if (newBest) data.best[songId] = run.score;
      run.best = data.best[songId];

      const now = Date.now();
      const rewards = G.REWARDS[songId];
      for (const r of rewards.filter((r) => r.goal.record)) {
        const value = r.goal.record.measure(run);
        if (value === null || value === undefined) continue;
        const old = data.records[r.id];
        if (old === undefined || (r.goal.record.best === 'max' ? value > old : value < old)) data.records[r.id] = value;
      }
      const unlocked = [];
      const tryUnlock = (r) => {
        if (r.id in data.unlocked || !r.goal.test(run)) return;
        data.unlocked[r.id] = now;
        unlocked.push(r);
      };
      rewards.filter((r) => r.size !== 'big').forEach(tryUnlock);
      // the big reward only once both small ones are in (this run's included)
      if (rewards.filter((r) => r.size === 'small').every((r) => r.id in data.unlocked)) rewards.filter((r) => r.size === 'big').forEach(tryUnlock);
      // the gold reward once the three big ones are in (this run's included) and every song's best is 95% or more
      const gold = G.GOLD_REWARD;
      const goldWon = bigRewards.every((r) => r.id in data.unlocked) && G.songs.every((s) => data.best[s.id] >= gold.minScore);
      if (!(gold.id in data.unlocked) && goldWon) {
        data.unlocked[gold.id] = now;
        unlocked.push(gold);
      }
      save(data);
      return { newBest, unlocked };
    },
  };
})();
