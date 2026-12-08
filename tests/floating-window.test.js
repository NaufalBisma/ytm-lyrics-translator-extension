import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../content/floating-window.js';

const floating = globalThis.YTML_FLOATING;

function createMockElement(tag) {
  const listeners = {};
  const classes = new Set();
  const children = [];
  const attrs = {};
  const el = {
    tagName: String(tag).toUpperCase(),
    id: '',
    type: '',
    className: '',
    textContent: '',
    innerHTML: '',
    title: '',
    value: '',
    min: '',
    max: '',
    step: '',
    src: '',
    alt: '',
    isConnected: false,
    dataset: {},
    style: {
      props: {},
      setProperty(k, v) {
        this.props[k] = v;
      }
    },
    classList: {
      add(...cls) {
        cls.forEach((c) => classes.add(c));
      },
      remove(...cls) {
        cls.forEach((c) => classes.delete(c));
      },
      toggle(c, force) {
        if (force === undefined) {
          classes.has(c) ? classes.delete(c) : classes.add(c);
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
      contains(c) {
        return classes.has(c);
      }
    },
    children,
    setAttribute(k, v) {
      attrs[k] = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k);
    },
    appendChild(child) {
      children.push(child);
      if (this.isConnected) child.isConnected = true;
      return child;
    },
    insertBefore(child) {
      children.unshift(child);
      if (this.isConnected) child.isConnected = true;
      return child;
    },
    addEventListener(evt, fn) {
      listeners[evt] = listeners[evt] || [];
      listeners[evt].push(fn);
    },
    trigger(evt, eventObj = {}) {
      (listeners[evt] || []).forEach((fn) => fn(eventObj));
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    scrollTo() {}
  };
  return el;
}

function createMockChildWindow(width = 400, height = 560) {
  const head = createMockElement('head');
  const body = createMockElement('body');
  head.isConnected = true;
  body.isConnected = true;
  const listeners = {};
  const intervals = new Set();

  const win = {
    closed: false,
    innerWidth: width,
    innerHeight: height,
    document: {
      title: '',
      head,
      body,
      createElement: createMockElement,
      createDocumentFragment: () => createMockElement('fragment')
    },
    addEventListener(evt, fn) {
      listeners[evt] = listeners[evt] || [];
      listeners[evt].push(fn);
    },
    setInterval(fn) {
      const id = Symbol('interval');
      intervals.add(id);
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    setTimeout(fn, ms) {
      return setTimeout(fn, ms);
    },
    clearTimeout(id) {
      clearTimeout(id);
    },
    close() {
      this.closed = true;
      (listeners.pagehide || []).forEach((fn) => fn());
    }
  };
  return win;
}

describe('Miniplayer (Picture-in-Picture & Standard Window) Helpers', () => {
  it('isSyncedLineActive recognizes YouTube Music active attributes and classes', () => {
    const makeEl = ({ attrs = {}, className = '' }) => ({
      nodeType: 1,
      className,
      hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrs, k),
      getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null)
    });

    assert.equal(floating.isSyncedLineActive(makeEl({ attrs: { 'is-active': '' } })), true);
    assert.equal(floating.isSyncedLineActive(makeEl({ attrs: { 'aria-current': 'true' } })), true);
    assert.equal(floating.isSyncedLineActive(makeEl({ className: 'lyrics-line active' })), true);
    assert.equal(floating.isSyncedLineActive(makeEl({ className: 'lyrics-line' })), false);
    assert.equal(floating.isSyncedLineActive(null), false);
  });

  it('computeCenteredScrollTop centers the active line and clamps within valid scroll bounds', () => {
    assert.equal(floating.computeCenteredScrollTop(400, 500, 40, 1000), 320);
    assert.equal(floating.computeCenteredScrollTop(400, 20, 40, 1000), 0);
    assert.equal(floating.computeCenteredScrollTop(400, 1200, 40, 1000), 1000);
  });

  it('formatTime, parseTimeString, parseTimeInfoText, upgradeArtworkUrl, and pickBestArtwork work properly', () => {
    assert.equal(floating.formatTime(0), '0:00');
    assert.equal(floating.formatTime(65), '1:05');
    assert.equal(floating.formatTime(3661), '1:01:01');
    assert.equal(floating.formatTime(-5), '0:00');

    assert.equal(floating.parseTimeString('3:45'), 225);
    assert.equal(floating.parseTimeString('1:02:05'), 3725);
    assert.equal(floating.parseTimeString('0:00'), 0);
    assert.ok(Number.isNaN(floating.parseTimeString('invalid')));

    assert.deepEqual(floating.parseTimeInfoText(' 1:23 / 3:45 '), {
      currentTime: 83,
      duration: 225
    });
    assert.deepEqual(floating.parseTimeInfoText('0:10 / 1:05:30'), {
      currentTime: 10,
      duration: 3930
    });
    assert.equal(floating.parseTimeInfoText('no time here'), null);

    assert.equal(
      floating.upgradeArtworkUrl('https://lh3.googleusercontent.com/abc=w60-h60-l90-rj'),
      'https://lh3.googleusercontent.com/abc=w544-h544-l90-rj'
    );

    const best = floating.pickBestArtwork(
      [
        { src: 'https://lh3.googleusercontent.com/small=w60-h60', sizes: '60x60' },
        { src: 'https://lh3.googleusercontent.com/large=w512-h512', sizes: '512x512' }
      ],
      'https://lh3.googleusercontent.com/fallback=w60-h60'
    );
    assert.equal(best, 'https://lh3.googleusercontent.com/large=w544-h544-l90-rj');
  });

  it('openMiniplayer opens Document PiP when Stay on Top is ON and Standard Popout when OFF, with Settings button in both', async () => {
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;

    let pipCalls = 0;
    let popupCalls = 0;
    let lastPipWin = null;
    let lastPopupWin = null;

    globalThis.document = {
      querySelector: () => null,
      getElementById: () => null,
      createElement: createMockElement
    };

    globalThis.window = {
      screen: { availWidth: 1920, availHeight: 1080 },
      documentPictureInPicture: {
        async requestWindow({ width, height }) {
          pipCalls += 1;
          lastPipWin = createMockChildWindow(width, height);
          return lastPipWin;
        }
      },
      open(_url, _name, _features) {
        popupCalls += 1;
        lastPopupWin = createMockChildWindow(400, 560);
        return lastPopupWin;
      }
    };

    try {
      const mediaCalls = [];
      const seekCalls = [];
      let openSettingsCalls = 0;
      const ctrl = floating.createFloatingController({
        onMediaControl(action, value) {
          mediaCalls.push({ action, value });
        },
        onSeek(sec) {
          seekCalls.push(sec);
        },
        onOpenSettings() {
          openSettingsCalls += 1;
        },
        getPlaybackState() {
          return {
            paused: false,
            currentTime: 30,
            duration: 180,
            volume: 0.6,
            muted: false,
            shuffle: false,
            repeat: 'off',
            artworkUrl: ''
          };
        }
      });

      // 1. Default stayOnTop = true -> opens Document PiP
      const resPip = await ctrl.openMiniplayer({ stayOnTop: true });
      assert.equal(resPip.ok, true);
      assert.equal(resPip.mode, 'pip');
      assert.equal(pipCalls, 1);
      assert.deepEqual(ctrl.getState(), { isOpen: true, windowMode: 'pip', stayOnTop: true });

      // 2. Click Settings and Stay on Top buttons inside PiP -> switches to Standard Popout
      const findByClass = (node, cls) => {
        if (node.className && node.className.includes(cls)) return node;
        for (const ch of node.children || []) {
          const found = findByClass(ch, cls);
          if (found) return found;
        }
        return null;
      };
      const menuBtn = findByClass(lastPipWin.document.body, 'ytml-pip-menu-btn');
      assert.ok(menuBtn, 'Extension Settings button must exist inside PiP window');
      menuBtn.trigger('click');
      assert.equal(openSettingsCalls, 1);

      const pinBtn = findByClass(lastPipWin.document.body, 'ytml-pip-pin-btn');
      assert.ok(pinBtn, 'Stay on Top toggle button must exist inside PiP window');
      pinBtn.trigger('click');
      await new Promise((r) => setTimeout(r, 10));

      assert.equal(popupCalls, 1);
      assert.equal(lastPipWin.closed, true);
      assert.equal(lastPopupWin.closed, false);
      assert.deepEqual(ctrl.getState(), { isOpen: true, windowMode: 'popup', stayOnTop: false });

      const popupMenuBtn = findByClass(lastPopupWin.document.body, 'ytml-pip-menu-btn');
      assert.ok(popupMenuBtn, 'Extension Settings button must exist inside popout window');
      popupMenuBtn.trigger('click');
      assert.equal(openSettingsCalls, 2);

      // 3. Close Miniplayer -> state resets cleanly
      ctrl.closeMiniplayer();
      assert.equal(lastPopupWin.closed, true);
      assert.deepEqual(ctrl.getState(), { isOpen: false, windowMode: 'none', stayOnTop: false });

      // 4. Reopen with Stay on Top OFF -> opens Standard Popout directly
      const resPopup = await ctrl.openMiniplayer({ stayOnTop: false });
      assert.equal(resPopup.ok, true);
      assert.equal(resPopup.mode, 'popup');
      assert.equal(popupCalls, 2);
      assert.equal(ctrl.isEnabled(), true);

      ctrl.closeMiniplayer();
      assert.equal(ctrl.isEnabled(), false);
    } finally {
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
    }
  });
});
