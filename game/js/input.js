// The computer keyboard: the song's keys (QWER, UIOP) and the controls (Space, arrows, Esc, Backspace).

window.G = window.G || {};

(function () {
  const CONTROL_CODES = new Set(['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape', 'Backspace']);

  class Input {
    constructor() {
      this.keys = new Map(); // code -> { hand, keyIndex }
      this.held = new Map(); // code -> { hand, keyIndex }
      this.onPress = null; // (hand, keyIndex)
      this.onRelease = null; // (hand, keyIndex)
      this.onControl = null; // (code)

      window.addEventListener('keydown', (e) => this.keyDown(e));
      window.addEventListener('keyup', (e) => this.keyUp(e));
      window.addEventListener('blur', () => this.releaseAll());
    }

    setSong(song) {
      this.clear();
      for (const hand of ['left', 'right'])
        for (const k of song.hands[hand].keys) this.keys.set(k.code, { hand, keyIndex: k.index });
    }

    clear() {
      this.releaseAll();
      this.keys.clear();
    }

    keyDown(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = this.keys.get(e.code);
      if (key) {
        e.preventDefault();
        if (e.repeat || this.held.has(e.code)) return;
        this.held.set(e.code, key);
        this.onPress(key.hand, key.keyIndex);
        return;
      }
      if (!CONTROL_CODES.has(e.code)) return;
      // a focused slider keeps its arrow keys, and a reward's video its Space and arrows
      if (e.target.tagName === 'INPUT' && e.code !== 'Escape' && e.code !== 'Space') return;
      if (e.target.tagName === 'VIDEO' && e.code !== 'Escape') return;
      e.preventDefault();
      if (!e.repeat || e.code.startsWith('Arrow')) this.onControl(e.code);
    }

    keyUp(e) {
      const key = this.held.get(e.code);
      if (!key) return;
      this.held.delete(e.code);
      this.onRelease(key.hand, key.keyIndex);
    }

    releaseAll() {
      for (const [code, key] of this.held) {
        this.held.delete(code);
        this.onRelease(key.hand, key.keyIndex);
      }
    }
  }

  G.Input = Input;
})();
