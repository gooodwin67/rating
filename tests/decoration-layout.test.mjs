import test from 'node:test';
import assert from 'node:assert/strict';
import { fitDecoration } from '../src/game/decoration-layout.js';

const viewport = { width: 398, height: 612 };
const original = { left: 17, right: 381, top: 375, bottom: 610 };

test('only show characters when there is usable room for them', () => {
  for (const available of [
    { left: 10, right: 388, top: 490, bottom: 555 },
    { left: 10, right: 388, top: 635, bottom: 555 },
    { left: 10, right: 48, top: 420, bottom: 555 },
  ]) assert.equal(fitDecoration(viewport, available, original), null);
});

test('one fit puts the whole group under a tall menu and preserves its clip-space mapping', () => {
  const available = { left: 8, right: 390, top: 462, bottom: 553 };
  const fit = fitDecoration(viewport, available, original);
  assert.ok(fit && fit.scale < 1);
  assert.ok(original.top * fit.scale + fit.y >= available.top);
  assert.ok(original.bottom * fit.scale + fit.y <= available.bottom);
  assert.ok(original.left * fit.scale + fit.x >= available.left);
  assert.ok(original.right * fit.scale + fit.x <= available.right);
  const x = (1 + (original.left * 2 / viewport.width - 1) * fit.scale + fit.ndcX) * viewport.width / 2;
  const y = (1 - ((1 - original.bottom * 2 / viewport.height) * fit.scale + fit.ndcY)) * viewport.height / 2;
  assert.ok(Math.abs(x - (original.left * fit.scale + fit.x)) < 0.0001);
  assert.ok(Math.abs(y - (original.bottom * fit.scale + fit.y)) < 0.0001);
});

test('with abundant room the original scale and placement are retained', () => {
  const fit = fitDecoration(viewport, { left: 0, right: 398, top: 340, bottom: 612 },
    { left: 20, right: 378, top: 368, bottom: 587 });
  assert.equal(fit.scale, 1);
  assert.equal(fit.x, 0);
  assert.equal(fit.y, 0);
});

test('portrait podium is centered and sits close to the bottom of the safe area', () => {
  const size = { width: 334, height: 708 };
  const rect = { left: 8, right: 326, top: 420, bottom: 650 };
  const original = { left: 44, right: 290, top: 402, bottom: 521 };
  const result = fitDecoration(size, rect, original, { bottomAlign: true });
  assert.ok(result.scale > 1);
  assert.ok(original.top * result.scale + result.y >= rect.top);
  assert.equal(original.bottom * result.scale + result.y, rect.bottom - 3);
  assert.ok(Math.abs((original.left + original.right) / 2 * result.scale + result.x - size.width / 2) < 0.001);
});
