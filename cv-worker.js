// Dice reading off the main thread so taps, voice and speech never wait on the camera (Version 5).
import { readDice, toGray } from './dice-cv.js';
self.postMessage({ hello: true });
self.onmessage = e => {
  const { id, buf, w, h, expect } = e.data; const t0 = performance.now();
  let res; try { res = readDice(toGray(new Uint8ClampedArray(buf), w, h), w, h, { expect }); } catch (err) { res = { ok: false, faces: [], dice: [], why: 'reader error' }; }
  self.postMessage({ id, res, ms: performance.now() - t0 });
};
