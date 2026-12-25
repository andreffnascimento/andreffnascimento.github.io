// The game itself: the menu, the reward screens and playing a song (the clock, waiting for the
// player, scoring and the results), wired to the keyboard, the piano and the renderer.

(function () {
  const $ = (selector) => document.querySelector(selector);
  const HANDS = ['left', 'right'];
  const SEEK_LEAD_BEATS = 2; // jumps in Treino start this many beats before the bar
  const FADE_SECONDS = 3.5; // the end of each song fades out
  const DIFFICULTIES = ['Fácil', 'Médio', 'Difícil']; // by position in the menu, like the rewards

  const piano = G.piano;
  const input = new G.Input();
  const renderer = new G.Renderer($('#canvas'));
  let songs = []; // compiled once their MIDI files load

  const S = {
    screen: 'menu',
    song: null,
    scoring: null,
    mode: 'play', // 'play' (Jogar), 'train' (Treino) or 'listen' (Ouvir)
    beat: 0,
    playing: false,
    finished: false,
    countsForRewards: true,
    endedEarly: false,
    speed: 1,
    wait: false,
    waitingAt: null,
    jumpBar: null,
    held: { left: new Map(), right: new Map() }, // keyIndex -> piano handle
    pressedAt: { left: new Map(), right: new Map() }, // keyIndex -> beat of the last press
    autoNotes: [], // notes played by Ouvir: { end, handle, hand, keyIndex }
    lastFrame: performance.now() / 1000,
  };

  const isPlayMode = () => S.mode === 'play';
  const isListening = () => S.mode === 'listen';
  const waitsForPlayer = () => S.mode === 'train' && S.wait;
  const speed = () => (isPlayMode() ? 1 : S.speed);
  const secPerBeat = () => 60 / (S.song.bpm * speed());
  const hasStarted = () => S.beat > -S.song.leadInBeats + 1e-6;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const isSongOpen = (index) => G.progress.isSongOpen(songs.map((s) => s.id), index);
  const LOCK_ICON =
    '<svg class="lock" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="8" rx="2" fill="currentColor"/>' +
    '<path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
  const OPEN_LOCK_ICON =
    '<svg class="lock" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="8" rx="2" fill="currentColor"/>' +
    '<path d="M5 7V4.5a3 3 0 0 1 5.8-1.1" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
  const NOTE_PATHS =
    '<path d="M6 12.5V3.6l7.5-1.6v9" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
    '<circle cx="4.2" cy="12.5" r="2.1" fill="currentColor"/><circle cx="11.7" cy="11" r="2.1" fill="currentColor"/>';
  const MUSIC_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true">' + NOTE_PATHS + '</svg>';
  const MUSIC_OFF_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true">' + NOTE_PATHS + '<path d="M1.5 1.5l13 13" stroke="currentColor" stroke-width="1.6"/></svg>';
  const isUnlocked = (reward) => G.progress.isUnlocked(reward.id);
  // Won and not opened yet: it pulses in the circle and turns over the first time it's opened
  // (the open lock shows the other rewards without using that up).
  const isNew = (reward) => G.progress.isEarned(reward.id) && !G.progress.isSeen(reward.id);
  // Every reward of a song still locked keeps everything hidden, its challenge too.
  const isHidden = (reward, song) => song !== null && !isUnlocked(reward) && !isSongOpen(songs.indexOf(song));
  // Gold and special rewards show what they give from the start (a special one's challenge stays
  // secret, all but its name), unless their song is still locked.
  const showsReward = (reward, song) => !isHidden(reward, song) && (reward.size === 'gold' || reward.size === 'special' || isUnlocked(reward));
  // scores are shown rounded down, so 94.6% never reads as the 95% a reward asks for
  const bestText = (songId) => {
    const best = G.progress.best(songId);
    return best === undefined ? 'ainda não tocada' : 'recorde ' + Math.floor(best) + '%';
  };

  // ----- screens and menu -----

  function show(screen) {
    S.screen = screen;
    for (const el of document.querySelectorAll('.screen')) el.hidden = el.id !== screen;
    G.ambient.want(screen !== 'play');
  }

  function showMenu() {
    stopPlayback();
    input.clear();
    show('menu');
    const list = $('#song-list');
    list.innerHTML = '';
    songs.forEach((song, i) => {
      const open = isSongOpen(i);
      const card = document.createElement('div');
      card.className = 'song-card' + (open ? '' : ' locked');
      card.innerHTML =
        '<div class="song-info"><span class="song-title"></span><span class="song-artist"></span>' +
        '<span class="song-meta"><span class="song-diff"></span> · <span class="song-best"></span></span></div>' +
        (open
          ? '<div class="song-modes">' +
            '<button class="primary" data-mode="play" title="A valer: conta para as recompensas">Jogar</button>' +
            '<button data-mode="train" title="Pausar, recuar, abrandar, esperar por ti">Treino</button>' +
            '<button data-mode="listen" title="O jogo toca a música sozinho">Ouvir</button></div>'
          : '<div class="song-lock">' + LOCK_ICON + '<p><span>Ganha as duas recompensas pequenas de</span><span><b class="lock-song"></b> para desbloquear.</span></p></div>');
      card.querySelector('.song-title').textContent = song.title;
      card.querySelector('.song-artist').textContent = song.artist;
      card.querySelector('.song-diff').textContent = DIFFICULTIES[i];
      card.querySelector('.song-best').textContent = open ? bestText(song.id) : 'bloqueada';
      if (!open) card.querySelector('.lock-song').textContent = '«' + songs[i - 1].title + '»';
      for (const b of card.querySelectorAll('.song-modes button')) b.addEventListener('click', () => openSong(song, b.dataset.mode));
      list.appendChild(card);
    });
    $('#rewards-count').textContent = G.progress.unlockedCount() + ' / ' + G.ALL_REWARDS.length;
  }

  // ----- reward circle -----

  // The reward tree is a circle: the gold reward in the middle, each song's big reward around it
  // and the song's two small rewards and special one further out, linked to the big one.
  const BRANCH_ANGLES = [150, 30, 270]; // degrees, counter-clockwise from the right
  // % of the tree's width: the small rewards on each side of the branch's line, the special one further out on it
  const RADIUS = { big: 25, small: 41, special: 48, sideLabel: 61, bottomLabel: 58 };
  const SMALL_SPREAD = 30; // degrees from a big reward to each of its small ones
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const polar = (angle, radius) => {
    const a = (angle * Math.PI) / 180;
    return [50 + radius * Math.cos(a), 50 - radius * Math.sin(a)];
  };

  function svgElement(tag, attributes) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
    return el;
  }

  function showRewards() {
    stopPlayback();
    show('rewards');
    closeReward();
    drawTree();
  }

  function drawTree() {
    const tree = $('#reward-tree');
    tree.innerHTML = '';
    const svg = svgElement('svg', { viewBox: '0 0 100 100', class: 'tree-links' });
    tree.append(svg);
    for (const r of [RADIUS.big, RADIUS.small]) svg.append(svgElement('circle', { cx: 50, cy: 50, r, class: 'ring' }));
    const link = (from, to, className) => svg.append(svgElement('line', { x1: from[0], y1: from[1], x2: to[0], y2: to[1], class: className }));
    const center = [50, 50];

    songs.forEach((song, i) => {
      const branch = 'song-' + i;
      const angle = BRANCH_ANGLES[i];
      const rewards = G.REWARDS[song.id];
      const big = rewards.find((r) => r.size === 'big');
      const bigAt = polar(angle, RADIUS.big);
      link(bigAt, center, branch + (isUnlocked(big) ? ' lit' : ''));
      const outer = [
        ...rewards.filter((r) => r.size === 'small').map((r, j) => [r, polar(angle + (j ? -SMALL_SPREAD : SMALL_SPREAD), RADIUS.small)]),
        ...rewards.filter((r) => r.size === 'special').map((r) => [r, polar(angle, RADIUS.special)]),
      ];
      for (const [r, at] of outer) {
        link(at, bigAt, branch + (isUnlocked(r) ? ' lit' : ''));
        tree.append(rewardNode(r, song, at, branch));
      }
      tree.append(rewardNode(big, song, bigAt, branch));

      // song names sit outside the circle, pointing away from it
      const label = document.createElement('div');
      const side = Math.cos((angle * Math.PI) / 180);
      const anchor = side > 0.3 ? 'out-right' : side < -0.3 ? 'out-left' : 'out-down';
      const [x, y] = polar(angle, anchor === 'out-down' ? RADIUS.bottomLabel : RADIUS.sideLabel);
      label.className = ['tree-song', anchor, branch, isSongOpen(i) ? '' : 'closed'].join(' ');
      label.style.left = x + '%';
      label.style.top = y + '%';
      label.innerHTML = '<span class="tree-song-title"></span><span class="tree-song-best"></span>';
      label.firstChild.textContent = song.title;
      label.lastChild.textContent = isSongOpen(i) ? bestText(song.id) : 'bloqueada';
      tree.append(label);
    });
    tree.append(rewardNode(G.GOLD_REWARD, null, center, 'gold'));

    $('#tree-sub').textContent = G.progress.unlockedCount() + ' de ' + G.ALL_REWARDS.length + ' desbloqueadas';
  }

  // A challenge that can be won now: not won yet, its song is open and, for a big reward, both small
  // ones are in; the gold one once the three big ones are.
  const allBigsIn = () => G.ALL_REWARDS.filter((r) => r.size === 'big').every(isUnlocked);
  function canBeWon(reward, song) {
    if (reward.size === 'gold') return !isUnlocked(reward) && allBigsIn();
    if (isUnlocked(reward) || !isSongOpen(songs.indexOf(song))) return false;
    return reward.size !== 'big' || G.REWARDS[song.id].filter((r) => r.size === 'small').every(isUnlocked);
  }

  // Can't be won yet: its song is still locked, or it's a big reward before both small ones
  // (or the gold one before the three big ones).
  const outOfReach = (reward, song) => !isUnlocked(reward) && !canBeWon(reward, song);

  function rewardNode(reward, song, [x, y], branch) {
    const open = isUnlocked(reward);
    const hidden = isHidden(reward, song);
    const node = document.createElement('button');
    node.className = ['node', reward.size, branch, open ? 'open' : '', isNew(reward) ? 'new' : '', canBeWon(reward, song) ? 'available' : '', outOfReach(reward, song) ? 'far' : ''].join(' ');
    node.style.left = x + '%';
    node.style.top = y + '%';
    node.title = hidden ? 'Desafio secreto' : showsReward(reward, song) ? reward.title : reward.goalName;
    // the gold reward sparkles like a diamond: a light sweep and a few twinkling glints;
    // a special one has question marks popping up inside, and little stars once it's won
    let extras = '';
    if (reward.size === 'gold') extras = '<span class="gold-shine"></span>' + '<span class="glint"></span>'.repeat(5);
    else if (reward.size === 'special' && !hidden) extras = open ? '<span class="qm stars">' + '<i>✦</i>'.repeat(5) + '</span>' : '<span class="qm">' + '<i>?</i>'.repeat(5) + '</span>';
    node.innerHTML = extras + '<span class="node-icon"></span>';
    const icon = node.querySelector('.node-icon');
    if (showsReward(reward, song)) icon.textContent = reward.icon;
    else icon.innerHTML = LOCK_ICON;
    node.addEventListener('click', () => openReward(reward, song));
    return node;
  }

  // ----- reward card -----

  const SIZE_NAMES = { small: 'Recompensa', special: 'Recompensa especial', big: 'Grande recompensa', gold: 'Recompensa dourada' };
  const HEADLINES = { small: 'Nova recompensa!', special: 'Nova recompensa!', big: 'Grande recompensa!', gold: 'Recompensa dourada!' };
  const TAG_SIZE = 12; // .rc-tag in style.css
  const TAG_MIN_SIZE = 9;
  const REVEAL_BURST_MS = 1850; // when the card turns over in the reveal animation (card-reveal in style.css)
  const CONFETTI_COLORS = ['#ffcf8f', '#ff9eb5', '#9ecbff', '#c8a6ff', '#fff3d6', '#9be8c4'];
  let revealTimers = [];
  let fanfareNotes = [];

  function openReward(reward, song) {
    const open = isUnlocked(reward);
    fillCard(reward, song, open);
    const modal = $('#reward-modal');
    modal.className = 'overlay ' + reward.size;
    modal.hidden = false;
    fitTag();
    if (isNew(reward)) reveal(reward);
  }

  function fillCard(reward, song, open) {
    const secret = reward.size === 'special'; // the reward is known, and its challenge's name as a clue
    const hidden = isHidden(reward, song); // its song is still locked
    const showMedia = open && reward.media;
    $('#reward-card').className = 'reward-card ' + reward.size + (open ? '' : ' locked') + (showMedia ? ' has-media' : '');
    $('#rc-tag').textContent = song ? song.title + ' · ' + (hidden ? 'Desafio secreto' : reward.goalName) : SIZE_NAMES.gold;
    const icon = $('#rc-icon');
    if (showsReward(reward, song)) icon.textContent = reward.icon;
    else icon.innerHTML = LOCK_ICON;
    $('#rc-title').textContent = (open || secret) && !hidden ? reward.title : '???';

    let text;
    // an open card also says which challenge won it
    if (hidden) text = 'Desbloqueia esta música para descobrires o desafio.';
    else if (open) text = reward.text + '\n\n' + (secret ? 'Desafio secreto:' : 'Desafio:') + '\n' + reward.goalText;
    else if (secret) text = reward.text + '\n\nO desafio para a ganhar é segredo.\nDescobre-o a tocar.';
    else {
      text = reward.goalText;
      const record = G.progress.recordOf(reward);
      if (record !== undefined) text += '\n' + reward.goal.record.text(record);
    }
    writeLines($('#rc-text'), text);

    const media = $('#rc-media');
    media.innerHTML = '';
    Object.assign(album, { photos: [], box: null, video: false });
    if (showMedia) media.append(mediaElement(reward));
    $('#rc-foot').textContent =
      SIZE_NAMES[reward.size] +
      (open ? ' · desbloqueada a ' + new Date(G.progress.unlockedAt(reward.id)).toLocaleDateString('pt-PT') : ' · por desbloquear');
  }

  // The song and the challenge stay on one line: a long one gets a smaller letter (it must be on screen to measure).
  function fitTag() {
    const tag = $('#rc-tag');
    tag.style.fontSize = '';
    for (let size = TAG_SIZE; tag.scrollWidth > tag.clientWidth && size > TAG_MIN_SIZE; size -= 0.5) tag.style.fontSize = size - 0.5 + 'px';
  }

  // Each line of the text is its own block, so it wraps (balanced) on its own and the same way on
  // every card; an empty line starts a new paragraph.
  function writeLines(box, text) {
    box.innerHTML = '';
    for (const [i, paragraph] of text.split('\n\n').entries())
      paragraph.split('\n').forEach((line, j) => {
        const span = document.createElement('span');
        span.className = 'rc-line' + (i > 0 && j === 0 ? ' rc-para' : '');
        span.textContent = line;
        box.append(span);
      });
  }

  // Photos (one, or an album) show one at a time; a click opens the photo full screen. Videos play in
  // the card with their own controls (loaded in full, so the first frame shows before playing).
  // The arrows (or ← →) go through an album of either.
  const album = { photos: [], index: 0, title: '', box: null, video: false };

  function mediaElement(reward) {
    const media = reward.media;
    const video = media.type === 'video';
    const photos = media.type === 'album' ? media.photos : (video && media.videos) || [media.src];
    const box = document.createElement('div');
    Object.assign(album, { photos: photos.map((p) => '/game/' + p), index: 0, title: reward.title, box, video });
    box.className = 'album' + (video ? ' videos' : '') + (photos.length > 1 ? ' many' : '');
    box.innerHTML =
      (video ? '<video controls playsinline preload="auto"></video>' : '<img title="Clica para ver em grande" />') +
      '<button class="album-prev" title="Anterior (←)">‹</button><button class="album-next" title="Seguinte (→)">›</button>' +
      '<span class="album-count"></span>';
    if (!video) box.querySelector('img').addEventListener('click', openZoom);
    else {
      // the videos have their own sound: the background music waits
      const player = box.querySelector('video');
      player.addEventListener('play', () => G.ambient.duck('video', true));
      for (const type of ['pause', 'ended', 'emptied']) player.addEventListener(type, () => G.ambient.duck('video', false));
    }
    box.querySelector('.album-prev').addEventListener('click', () => turnAlbum(-1));
    box.querySelector('.album-next').addEventListener('click', () => turnAlbum(1));
    showAlbumPhoto();
    return box;
  }

  function turnAlbum(step) {
    const count = album.photos.length;
    if (count < 2) return;
    album.index = (album.index + step + count) % count;
    // a video that was playing hands over to the next one, which starts on its own
    const video = album.video && album.box.querySelector('video');
    const playing = video && !video.paused && !video.ended;
    showAlbumPhoto();
    if (playing) video.play();
  }

  function albumPhoto() {
    const count = album.photos.length;
    const alt = album.title + (count > 1 ? ' (' + (album.index + 1) + ' de ' + count + ')' : '');
    return { src: album.photos[album.index], alt };
  }

  function showAlbumPhoto() {
    const count = album.photos.length;
    album.box.querySelector('.album-count').textContent = album.index + 1 + ' / ' + count;
    if (album.video) return void (album.box.querySelector('video').src = album.photos[album.index]);
    Object.assign(album.box.querySelector('img'), albumPhoto());
    if (!$('#media-zoom').hidden) Object.assign($('#media-zoom img'), albumPhoto());
    if (count > 1) new Image().src = album.photos[(album.index + 1) % count]; // the next one, ready
  }

  // The first time a reward is opened, the card turns over with a fanfare, confetti and sparkles.
  function reveal(reward) {
    G.progress.markSeen(reward.id);
    drawTree();
    $('#rc-headline').textContent = HEADLINES[reward.size];
    const card = $('#reward-card');
    void card.offsetWidth; // restart the animations
    $('#reward-modal').classList.add('revealing');
    card.classList.add('revealing');
    revealTimers.push(
      setTimeout(() => {
        sparkleBurst();
        confettiBurst(reward.size === 'big' || reward.size === 'gold' ? 160 : 90);
      }, REVEAL_BURST_MS)
    );
    // the background music makes way for the fanfare, and comes back once it has rung out
    G.ambient.duck('reveal', true);
    revealTimers.push(setTimeout(() => G.ambient.duck('reveal', false), REVEAL_BURST_MS + 2500));
    fanfare();
  }

  // A drum-roll of soft high notes while the card shakes, then a rising arpeggio and a big chord as it turns over.
  // On the effects bus, so a song that just faded out doesn't silence it.
  function fanfare() {
    const at = (ms, notes, velocity) =>
      revealTimers.push(setTimeout(() => fanfareNotes.push(piano.play(notes, velocity, { bus: 'fx' })), ms));
    for (let i = 0; i < 8; i++) at(500 + i * 150, [i % 2 ? 79 : 84], 0.25 + i * 0.04);
    [72, 76, 79].forEach((note, i) => at(REVEAL_BURST_MS - 330 + i * 110, [note], 0.5));
    at(REVEAL_BURST_MS, [48, 60, 64, 67, 72, 76], 0.75);
  }

  function confettiBurst(count) {
    const box = $('#rc-confetti');
    box.innerHTML = '';
    for (let i = 0; i < count; i++) {
      const piece = document.createElement('span');
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1; // mostly upwards
      const speed = 220 + Math.random() * 380;
      piece.style.setProperty('--dx', Math.cos(angle) * speed + 'px');
      piece.style.setProperty('--dy', Math.sin(angle) * speed + 'px');
      piece.style.setProperty('--fall', 60 + Math.random() * 50 + 'vh');
      piece.style.setProperty('--spin', (Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 900) + 'deg');
      piece.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      piece.style.width = 6 + Math.random() * 6 + 'px';
      piece.style.height = 10 + Math.random() * 8 + 'px';
      if (i % 5 === 0) piece.style.borderRadius = '50%';
      piece.style.animationDuration = 2.4 + Math.random() * 1.6 + 's';
      piece.style.animationDelay = Math.random() * 0.12 + 's';
      box.append(piece);
    }
  }

  function sparkleBurst() {
    const box = $('#rc-sparkles');
    box.innerHTML = '';
    for (let i = 0; i < 40; i++) {
      const spark = document.createElement('span');
      const angle = Math.random() * Math.PI * 2;
      const distance = 140 + Math.random() * 200;
      spark.style.setProperty('--dx', Math.cos(angle) * distance + 'px');
      spark.style.setProperty('--dy', Math.sin(angle) * distance + 'px');
      spark.style.animationDelay = Math.random() * 0.15 + 's';
      box.append(spark);
    }
  }

  // A reward's photo, full screen; a click or Esc closes it, the arrows still go through an album.
  function openZoom() {
    Object.assign($('#media-zoom img'), albumPhoto());
    $('#media-zoom').classList.toggle('many', album.photos.length > 1);
    $('#media-zoom').hidden = false;
  }

  function closeZoom() {
    $('#media-zoom').hidden = true;
    $('#media-zoom img').src = '';
  }

  function closeReward() {
    closeZoom();
    revealTimers.forEach(clearTimeout);
    revealTimers = [];
    fanfareNotes.forEach((handle) => piano.release(handle));
    fanfareNotes = [];
    $('#reward-modal').classList.remove('revealing');
    $('#reward-card').classList.remove('revealing');
    $('#rc-sparkles').innerHTML = '';
    $('#rc-confetti').innerHTML = '';
    $('#rc-media').innerHTML = '';
    $('#reward-modal').hidden = true;
    G.ambient.duck('video', false);
    G.ambient.duck('reveal', false);
  }

  // ----- playing a song -----

  function openSong(song, mode) {
    piano.ensure();
    S.song = song;
    S.scoring = new G.Scoring(song);
    show('play');
    input.setSong(song);
    renderer.setSong(song);
    buildProgressBar();
    $('#hud-title').textContent = song.title;
    $('#hud-artist').textContent = song.artist;
    setMode(mode, false);
    restart(isListening());
  }

  function stopPlayback() {
    S.playing = false;
    S.waitingAt = null;
    stopAutoNotes();
    $('#results').hidden = true;
  }

  function moveTo(beat, jumpBar) {
    stopAutoNotes();
    stopChime();
    piano.setVolume(1);
    S.beat = beat;
    S.jumpBar = jumpBar;
    S.waitingAt = null;
    S.finished = false;
    $('#results').hidden = true;
  }

  function restart(autoStart = true) {
    S.scoring.reset();
    moveTo(-S.song.leadInBeats, null);
    S.countsForRewards = isPlayMode();
    S.endedEarly = false;
    S.playing = autoStart;
  }

  // Jumps start a little before the bar, to give time to get ready.
  function seekBar(bar) {
    if (isPlayMode()) return;
    bar = clamp(bar, 0, S.song.bars - 1);
    S.scoring.seek(bar * S.song.beatsPerBar);
    moveTo(bar * S.song.beatsPerBar - SEEK_LEAD_BEATS, bar);
    S.countsForRewards = false;
  }

  // During the lead-in of a jump we are already "at" the target bar,
  // so pressing Avançar twice moves two bars.
  function currentBar() {
    if (S.jumpBar !== null && S.beat < S.jumpBar * S.song.beatsPerBar) return S.jumpBar;
    return Math.max(0, Math.floor(S.beat / S.song.beatsPerBar));
  }

  function togglePlay() {
    if (S.finished) return restart();
    if (isPlayMode() && S.playing) return endEarly();
    S.playing = !S.playing;
    if (!S.playing) stopAutoNotes();
  }

  function endEarly() {
    S.endedEarly = true;
    for (const hand of HANDS) {
      S.scoring.endHold(hand, S.beat, secPerBeat());
      for (const e of S.song.hands[hand].events) if (!e.result) e.result = 'unplayed';
    }
    finish();
  }

  function setSpeed(value) {
    S.speed = clamp(Math.round(value * 20) / 20, 0.3, 1);
    $('#speed').value = Math.round(S.speed * 100);
    $('#speed-label').textContent = Math.round(S.speed * 100) + '%';
  }

  // Jogar always starts from the beginning; leaving it mid-song keeps playing, but no longer counts.
  function setMode(mode, byPlayer = true) {
    const previous = S.mode;
    S.mode = mode;
    if (!isListening()) stopAutoNotes();
    for (const b of document.querySelectorAll('.mode')) b.setAttribute('aria-checked', b.dataset.mode === mode);
    $('#play').className = 'screen mode-' + mode;
    if (!byPlayer || previous === mode) return;
    if (isPlayMode()) restart(false);
    else S.countsForRewards = false;
  }

  function stopAutoNotes() {
    for (const n of S.autoNotes) piano.release(n.handle);
    S.autoNotes = [];
  }

  function firstUnplayedBeat(upTo) {
    let first = null;
    for (const hand of HANDS)
      for (const e of S.song.hands[hand].events) {
        if (e.beat > upTo + 1e-6) break;
        if (e.result) continue;
        if (first === null || e.beat < first) first = e.beat;
        break;
      }
    return first;
  }

  const eventsAt = (beat) =>
    HANDS.map((hand) => S.song.hands[hand].events.find((e) => Math.abs(e.beat - beat) < 1e-6)).filter(Boolean);

  // A key pressed a little early still counts, but not one still held from the note before.
  function allDueKeysHeld(beat) {
    const due = eventsAt(beat);
    const isHeld = (e) => {
      const events = S.song.hands[e.hand].events;
      const previous = events[events.indexOf(e) - 1];
      return S.held[e.hand].has(e.keyIndex) && (!previous || S.pressedAt[e.hand].get(e.keyIndex) > previous.beat + 1e-6);
    };
    if (!due.every(isHeld)) return false;
    for (const e of due)
      if (!e.result) {
        S.scoring.press(e.hand, e.keyIndex, beat, secPerBeat());
        renderer.hit(e.hand, e.keyIndex, e.result);
      }
    return true;
  }

  function autoplay(from, to) {
    for (const hand of HANDS)
      for (const e of S.song.hands[hand].events) {
        if (e.beat >= to) break;
        if (e.beat < from || e.result) continue;
        e.result = 'auto';
        S.autoNotes.push({ end: e.beat + e.dur - 0.08, handle: piano.play(e.sound.notes, 0.65), hand, keyIndex: e.keyIndex });
        renderer.flash(hand, e.keyIndex);
      }
    S.autoNotes = S.autoNotes.filter((n) => {
      if (n.end > to) return true;
      piano.release(n.handle);
      return false;
    });
  }

  function step(dt) {
    if (!S.playing) return;
    const waitForPlayer = waitsForPlayer();
    let next = S.beat + dt / secPerBeat();
    if (waitForPlayer) {
      // the song stops at each note until its keys (both hands', when both play) are held together
      const due = S.waitingAt !== null ? S.waitingAt : firstUnplayedBeat(next);
      if (due !== null && !allDueKeysHeld(due)) {
        next = Math.max(S.beat, Math.min(next, due));
        S.waitingAt = next >= due - 1e-9 ? due : null;
      } else S.waitingAt = null;
    } else S.waitingAt = null;
    if (isListening()) autoplay(S.beat, next);
    S.beat = next;
    const fadeBeats = (FADE_SECONDS * S.song.bpm) / 60;
    piano.setVolume(clamp((S.song.totalBeats - S.beat) / fadeBeats, 0, 1));

    if (!waitForPlayer && !isListening())
      for (const e of S.scoring.update(S.beat, secPerBeat())) renderer.popup(e.hand, e.keyIndex, 'falhou', 'miss');

    if (S.beat >= S.song.totalBeats + 1) finish();
  }

  // ----- results -----

  // A song played to the end: a soft cadence in its key (the last bass note), with a sparkle on top
  // when it won a reward.
  let chimeNotes = [];

  function finishChime(won) {
    const bass = S.song.hands.left.events;
    const root = bass.length ? bass[bass.length - 1].sound.notes[0] % 12 : 0;
    const shift = ((root + 5) % 12) - 5; // written in C, moved to the nearest key
    const start = piano.ctx.currentTime + 0.15;
    const at = (seconds, notes, velocity) =>
      chimeNotes.push(piano.play(notes.map((n) => n + shift), velocity, { at: start + seconds, bus: 'fx' }));
    [67, 72, 76].forEach((note, i) => at(i * 0.09, [note], 0.4));
    at(0.3, [48, 60, 64, 67, 72], 0.5);
    if (!won) return;
    [76, 79, 84, 88, 91].forEach((note, i) => at(0.85 + i * 0.08, [note], 0.28 + i * 0.03));
    at(1.3, [60, 67, 76, 84], 0.45);
  }

  function stopChime() {
    chimeNotes.forEach((handle) => piano.release(handle));
    chimeNotes = [];
  }

  function finish() {
    S.playing = false;
    S.finished = true;
    stopAutoNotes();
    const score = S.scoring.scorePercent();
    const stats = HANDS.map((hand) => S.scoring.stats(hand));
    const songsOpen = songs.map((_, i) => isSongOpen(i));
    const song = S.song;
    const missedIn = (fromBeat, toBeat) =>
      HANDS.reduce(
        (count, hand) =>
          count + song.hands[hand].events.filter((e) => e.beat >= fromBeat && e.beat < toBeat && e.result !== 'perfect' && e.result !== 'good').length,
        0
      );
    const allHit = (fromBeat, toBeat) => missedIn(fromBeat, toBeat) === 0;
    const sectionMisses = (name) =>
      song.sections.filter((s) => s.name === name).reduce((count, s) => count + missedIn(s.startBar * song.beatsPerBar, s.endBar * song.beatsPerBar), 0);
    const run = {
      score,
      completed: !S.endedEarly,
      missed: stats[0].miss + stats[1].miss,
      short: stats[0].short + stats[1].short,
      perfect: stats[0].perfect + stats[1].perfect,
      notes: stats[0].total + stats[1].total,
      hands: { left: stats[0], right: stats[1] },
      bestCombo: S.scoring.bestCombo,
      date: new Date(),
      // bars count from 1; the pickup before bar 1 belongs to the first bars
      cleanBars: (first, last) => allHit(first === 1 ? -Infinity : (first - 1) * song.beatsPerBar, last * song.beatsPerBar),
      cleanSection: (name) => sectionMisses(name) === 0,
      sectionMisses,
    };
    const record = S.countsForRewards ? G.progress.record(song.id, run) : null;
    const newSongs = songs.filter((_, i) => !songsOpen[i] && isSongOpen(i));
    if (run.completed) finishChime(record !== null && record.unlocked.length > 0);

    $('#res-title').textContent = song.title;
    $('#res-score').textContent = isListening() ? '—' : Math.floor(score) + '%';
    if (record) $('#res-note').textContent = record.newBest ? 'Novo recorde!' : 'Recorde: ' + Math.floor(G.progress.best(song.id)) + '%';
    else $('#res-note').textContent = (isListening() ? 'Modo Ouvir' : 'Treino') + ': não conta para as recompensas. Para as ganhar, usa o modo Jogar.';

    HANDS.forEach((hand, i) => {
      const s = stats[i];
      const name = hand === 'left' ? '<th class="l">Esquerda</th>' : '<th class="r">Direita</th>';
      const counts = [s.perfect, s.good, s.miss, s.skipped, s.short, s.wrong];
      $('#res-' + hand).innerHTML = name + counts.map((n) => '<td>' + n + '</td>').join('');
    });

    // rewards won here: a big button to the circle, where they wait (pulsing) to be opened
    const won = record ? record.unlocked.length : 0;
    $('#res-open').hidden = !won;
    $('#res-open').textContent = '🎁 ' + (won > 1 ? 'Ver as recompensas novas' : 'Ver a recompensa nova');
    $('#res-rewards').hidden = won > 0;
    $('#res-again').classList.toggle('primary', !won);

    const unlockedBox = $('#res-unlocked');
    unlockedBox.innerHTML = '';
    const unlockedLine = (r) => r.icon + ' ' + r.title + (r.size === 'special' ? ' (desafio secreto: ' + r.goalName + ')' : '');
    const lines = (record ? record.unlocked.map(unlockedLine) : []).concat(
      newSongs.map((opened) => '♪ Nova música: «' + opened.title + '»')
    );
    if (lines.length) {
      const title = document.createElement('p');
      title.className = 'res-unlock-title';
      title.textContent = 'Desbloqueaste:';
      unlockedBox.append(title);
      for (const text of lines) {
        const line = document.createElement('div');
        line.className = 'res-unlock';
        line.textContent = text;
        unlockedBox.append(line);
      }
    }
    $('#results').hidden = false;
  }

  // ----- drawing: the canvas, the HUD and the progress bar -----

  function frame(ms) {
    const now = ms / 1000;
    const dt = Math.min(0.1, now - S.lastFrame);
    S.lastFrame = now;
    if (S.screen === 'play') {
      step(dt);
      const pressed = { left: new Set(S.held.left.keys()), right: new Set(S.held.right.keys()) };
      const sounding = new Map();
      for (const hand of HANDS) for (const h of S.held[hand].values()) for (const n of h.notes) sounding.set(n, hand);
      for (const n of S.autoNotes) {
        pressed[n.hand].add(n.keyIndex);
        for (const note of n.handle.notes) sounding.set(note, n.hand);
      }
      const next = {};
      for (const hand of HANDS) next[hand] = S.song.hands[hand].events.find((e) => !e.result) || null;
      renderer.draw({
        beat: S.beat,
        secPerBeat: secPerBeat(),
        playing: S.playing,
        finished: S.finished,
        waitingFor: S.waitingAt === null ? [] : eventsAt(S.waitingAt),
        pressed,
        sounding,
        next,
      });
      updateHud();
    }
    requestAnimationFrame(frame);
  }

  const formatTime = (sec) => Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
  const barPercent = (bars) => (bars / S.song.bars) * 100 + '%';

  function sectionAt(bar) {
    const sections = S.song.sections;
    return sections.find((s) => bar >= s.startBar && bar < s.endBar) || sections[sections.length - 1];
  }

  function updateHud() {
    const done = clamp(S.beat / S.song.totalBeats, 0, 1);
    $('#hud-progress').textContent = Math.floor(done * 100) + '%';
    $('#hud-combo').textContent = S.scoring.combo > 1 ? S.scoring.combo + ' seguidas' : '';
    let playLabel;
    if (isPlayMode()) playLabel = S.playing ? '■ Terminar' : '▶ Começar';
    else playLabel = S.playing ? '❚❚ Pausa' : hasStarted() ? '▶ Continuar' : '▶ Começar';
    $('#btn-play').textContent = playLabel;
    $('#btn-wait').setAttribute('aria-pressed', S.wait);

    $('#pg-fill').style.width = done * 100 + '%';
    $('#pg-head').style.left = done * 100 + '%';
    $('#pg-time-now').textContent = formatTime((Math.max(0, S.beat) * 60) / S.song.bpm);
    const current = sectionAt(currentBar());
    for (const el of document.querySelectorAll('.pg-sec')) el.classList.toggle('current', Number(el.dataset.start) === current.startBar);
  }

  function buildProgressBar() {
    const song = S.song;
    $('#pg-time-total').textContent = formatTime((song.totalBeats * 60) / song.bpm);
    const labels = $('#pg-sections');
    labels.innerHTML = '';
    for (const el of document.querySelectorAll('.pg-div')) el.remove();
    song.sections.forEach((section, i) => {
      const label = document.createElement('button');
      label.className = 'pg-sec';
      label.dataset.start = section.startBar;
      label.style.left = barPercent(section.startBar);
      label.style.width = barPercent(section.endBar - section.startBar);
      label.textContent = section.name;
      label.title = 'Saltar para: ' + section.name;
      label.addEventListener('click', () => seekBar(section.startBar));
      labels.append(label);
      if (i === 0) return;
      const divider = document.createElement('div');
      divider.className = 'pg-div';
      divider.style.left = barPercent(section.startBar);
      $('#pg-track').append(divider);
    });
  }

  const track = $('#pg-track');
  const tip = $('#pg-tip');
  let drag = null; // { bar } while dragging along the progress bar
  const fractionAt = (ev) => {
    const r = track.getBoundingClientRect();
    return clamp((ev.clientX - r.left) / r.width, 0, 1);
  };
  const barAt = (fraction) => Math.min(S.song.bars - 1, Math.floor(fraction * S.song.bars));

  track.addEventListener('pointerdown', (ev) => {
    track.setPointerCapture(ev.pointerId);
    drag = { bar: barAt(fractionAt(ev)) };
    seekBar(drag.bar);
  });
  track.addEventListener('pointermove', (ev) => {
    const fraction = fractionAt(ev);
    const bar = barAt(fraction);
    tip.hidden = false;
    tip.style.left = fraction * 100 + '%';
    tip.textContent = sectionAt(bar).name + ' · compasso ' + (bar + 1);
    if (drag && bar !== drag.bar) {
      drag.bar = bar;
      seekBar(bar);
    }
  });
  track.addEventListener('pointerup', () => (drag = null));
  track.addEventListener('pointerleave', () => (tip.hidden = true));

  // ----- keyboard -----

  // A key shared by several sounds plays the one whose note is closest in time.
  function soundOfKey(hand, keyIndex) {
    const key = S.song.hands[hand].keys[keyIndex];
    if (key.sounds.length === 1) return key.sounds[0];
    let closest = null;
    for (const e of S.song.hands[hand].events) {
      if (e.keyIndex !== keyIndex) continue;
      if (!closest || Math.abs(e.beat - S.beat) < Math.abs(closest.beat - S.beat)) closest = e;
      if (e.beat > S.beat) break;
    }
    return closest ? closest.sound : key.sounds[0];
  }

  input.onPress = (hand, keyIndex) => {
    if (S.screen !== 'play') return;
    piano.release(S.held[hand].get(keyIndex));
    S.held[hand].set(keyIndex, piano.play(soundOfKey(hand, keyIndex).notes, 0.8));
    S.pressedAt[hand].set(keyIndex, S.beat);
    renderer.press(hand, keyIndex);
    // when the song waits for the player, a note counts once all its keys are held (see allDueKeysHeld)
    if (!S.playing || isListening() || waitsForPlayer()) return;
    const result = S.scoring.press(hand, keyIndex, S.beat, secPerBeat());
    if (result === 'wrong') renderer.popup(hand, keyIndex, 'ups', 'wrong');
    else if (result) renderer.hit(hand, keyIndex, result.result);
  };

  input.onRelease = (hand, keyIndex) => {
    piano.release(S.held[hand].get(keyIndex));
    S.held[hand].delete(keyIndex);
    if (S.screen !== 'play' || isListening()) return;
    // the clock is stopped while paused or waiting, so letting go then costs nothing
    if (!S.playing || S.waitingAt !== null) return void S.scoring.endHold(hand, Infinity, secPerBeat());
    if (S.scoring.release(hand, keyIndex, S.beat, secPerBeat())) renderer.popup(hand, keyIndex, 'segura!', 'early');
  };

  input.onControl = (code) => {
    if (S.screen === 'rewards') {
      if (code === 'ArrowLeft' || code === 'ArrowRight') {
        if (!$('#reward-modal').hidden) turnAlbum(code === 'ArrowLeft' ? -1 : 1);
        return;
      }
      if (code !== 'Escape') return;
      if (!$('#media-zoom').hidden) closeZoom();
      else if ($('#reward-modal').hidden) showMenu();
      else closeReward();
      return;
    }
    if (S.screen !== 'play') return;
    piano.ensure();

    if (isPlayMode()) {
      if (code === 'Space') togglePlay();
      else if (code === 'Escape') S.playing ? endEarly() : showMenu();
      else if (code === 'Backspace' && !S.playing) restart();
      return;
    }
    const bar = currentBar();
    const beatInBar = S.beat - bar * S.song.beatsPerBar;
    switch (code) {
      case 'Space': togglePlay(); break;
      case 'Escape': showMenu(); break;
      case 'Backspace': restart(); break;
      case 'ArrowLeft': seekBar(S.beat < 0 ? 0 : beatInBar < 1 ? bar - 1 : bar); break;
      case 'ArrowRight': seekBar(bar + 1); break;
      case 'ArrowUp': setSpeed(S.speed + 0.05); break;
      case 'ArrowDown': setSpeed(S.speed - 0.05); break;
    }
  };

  // ----- buttons and startup -----

  const onClick = (selector, handler) => $(selector).addEventListener('click', handler);
  onClick('#btn-rewards', showRewards);
  onClick('#btn-rewards-back', showMenu);
  onClick('#rm-close', closeReward);
  onClick('#btn-reset', () => {
    if (!confirm('Apagar todos os recordes e recompensas?')) return;
    G.progress.reset();
    showRewards();
  });
  onClick('#btn-menu', showMenu);
  onClick('#btn-restart', () => restart());
  onClick('#btn-back', () => seekBar(currentBar() - 1));
  onClick('#btn-fwd', () => seekBar(currentBar() + 1));
  onClick('#btn-play', togglePlay);
  onClick('#btn-wait', () => (S.wait = !S.wait));
  onClick('#res-again', () => restart());
  onClick('#res-menu', showMenu);
  onClick('#res-rewards', showRewards);
  onClick('#res-open', showRewards);
  for (const b of document.querySelectorAll('.mode')) b.addEventListener('click', () => setMode(b.dataset.mode));
  onClick('#media-zoom', closeZoom);
  for (const [selector, step] of [['.zoom-prev', -1], ['.zoom-next', 1]])
    onClick(selector, (e) => {
      e.stopPropagation(); // a click anywhere else closes the photo
      turnAlbum(step);
    });
  $('#reward-modal').addEventListener('click', (e) => {
    if (e.target.id === 'reward-modal') closeReward();
  });
  // a soft click from the buttons, but not on the song's screen (seen before the click changes screens)
  document.addEventListener(
    'click',
    (e) => {
      if (S.screen !== 'play' && e.target.closest('button')) piano.blip('click');
    },
    true
  );
  // a faint tick when the mouse comes onto a reward in the circle
  $('#reward-tree').addEventListener('pointerover', (e) => {
    const node = e.target.closest('.node');
    if (node && !(e.relatedTarget && node.contains(e.relatedTarget))) piano.blip('hover');
  });
  $('#speed').addEventListener('input', (e) => setSpeed(e.target.value / 100));
  $('#speed').addEventListener('change', (e) => e.target.blur());
  // a focused button would also be "clicked" by Space; a click elsewhere closes the password box
  document.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (button) button.blur();
    if (!$('#lock-form').hidden && !$('#lock-form').contains(e.target) && e.target.closest('#lock') === null) closeLockForm();
  });

  // ----- the lock in the corner: the password opens every song and reward (G.lock in rewards.js) -----
  const LOCK_HASH = 'fcf187d1a25274f562c69c4ff93d48e76a756371a90bd1a38d48014991789c69'; // SHA-256 of the password

  function drawLock() {
    const open = G.lock.isOpen();
    $('#lock').innerHTML = open ? OPEN_LOCK_ICON : LOCK_ICON;
    $('#lock').title = open ? 'Tudo desbloqueado. Clica para voltar ao jogo normal.' : 'Desbloquear tudo';
    $('#lock').classList.toggle('open', open);
  }

  function setLock(open) {
    G.lock.set(open);
    drawLock();
    if (S.screen === 'rewards') drawTree();
    else if (S.screen === 'menu') showMenu();
  }

  function closeLockForm() {
    $('#lock-form').hidden = true;
    $('#lock-pass').value = '';
  }

  onClick('#lock', () => {
    if (G.lock.isOpen()) return setLock(false); // closing needs no password
    const form = $('#lock-form');
    form.hidden = !form.hidden;
    if (!form.hidden) $('#lock-pass').focus();
  });
  $('#lock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode($('#lock-pass').value));
    const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    if (hash === LOCK_HASH) {
      closeLockForm();
      setLock(true);
      return;
    }
    const form = $('#lock-form');
    form.classList.remove('wrong');
    void form.offsetWidth; // restart the shake
    form.classList.add('wrong');
    $('#lock-pass').value = '';
  });
  // typing the password plays no notes and works no shortcuts; Esc closes the box
  for (const type of ['keydown', 'keyup'])
    $('#lock-pass').addEventListener(type, (e) => {
      e.stopPropagation();
      if (type === 'keydown' && e.key === 'Escape') closeLockForm();
    });
  closeLockForm();
  drawLock();


  // ----- the background music: on from the first click or key, with a button to switch it off -----
  function drawMusicButton() {
    const on = G.ambient.isOn();
    $('#music').innerHTML = on ? MUSIC_ICON : MUSIC_OFF_ICON;
    $('#music').title = on ? 'Desligar a música de fundo' : 'Ligar a música de fundo';
    $('#music').classList.toggle('off', !on);
  }
  onClick('#music', () => {
    G.ambient.setOn(!G.ambient.isOn());
    drawMusicButton();
  });
  for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, () => G.ambient.unlock(), true);
  drawMusicButton();

  setSpeed(1);
  // no-cache: the browser asks each time whether the song changed, so an edited MIDI is never stale
  const loadSong = (def) =>
    fetch('/game/midi/' + def.midi, { cache: 'no-cache' })
      .then((response) => {
        if (!response.ok) throw new Error('Cannot load ' + def.midi);
        return response.arrayBuffer();
      })
      .then((buffer) => G.compileSong(def, new Uint8Array(buffer)));
  Promise.all(G.songs.map(loadSong))
    .then((list) => {
      songs = list;
      showMenu();
    })
    .catch((error) => {
      console.error(error);
      $('#song-list').textContent = 'Não foi possível carregar as músicas.';
    });
  requestAnimationFrame(frame);
})();
