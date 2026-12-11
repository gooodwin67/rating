import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeGameState } from '../src/main/storage.js';
import {
  awaitCloudStartup, clearCloudBaseline, hasLocalProgress, loadCloudBaseline,
  mergeProgressStates, snapshotCloudBaseline,
} from '../src/main/cloud-progress.js';

const makeState = (fields = {}) => normalizeGameState({
  ratingModelVersion: 2,
  ...fields,
  player: { id: 'local-fixture', ...fields.player },
});
const item = (rating, shown, wins, updatedAt) => ({ rating, shown, wins, chosen: wins, losses: shown - wins, updatedAt });

test('a fresh profile may wait briefly, any saved tutorial progress or purchase can open immediately', () => {
  assert.equal(hasLocalProgress(makeState()), false);
  assert.equal(hasLocalProgress(makeState({ tutorial: { choiceCompleted: true } })), true);
  assert.equal(hasLocalProgress(makeState({ categoryStatisticsPurchases: { test: true } })), true);
});

test('the startup wait ends without cancelling a late cloud read', async () => {
  let resolve;
  let received = false;
  const read = new Promise(r => { resolve = r; }).then(() => { received = true; });
  await awaitCloudStartup(read, 18);
  assert.equal(received, false);
  resolve();
  await read;
  assert.equal(received, true);
});

test('shared totals are not duplicated on a normal read', () => {
  const local = makeState({ player: { stars: 45, totalGuesses: 5 }, categoryProgress: { test: { completedRounds: 4 } } });
  const result = mergeProgressStates(local, structuredClone(local), snapshotCloudBaseline(local));
  assert.equal(result.player.stars, 45);
  assert.equal(result.player.totalGuesses, 5);
  assert.equal(result.categoryProgress.test.completedRounds, 4);
});

test('late cloud merge preserves the old cloud profile plus the new local play and pending votes', () => {
  const old = { id: 'old', playedAt: 1 };
  const earned = { id: 'new', playedAt: 3 };
  const local = makeState({
    player: { stars: 12, bestStreak: 1 },
    categoryProgress: { test: { completedRounds: 7 } },
    itemRatings: { test: { a: item(1500, 3, 1, 1) } },
    matchHistory: [old],
  });
  const base = snapshotCloudBaseline(local);
  local.player.stars += 5;
  local.player.totalGuesses = 2;
  local.player.correctGuesses = 1;
  local.categoryProgress.test.completedRounds += 1;
  local.itemRatings.test.a = item(1515, 4, 2, 3);
  local.matchHistory.push(earned);
  local.pendingVoteBatches.push({ id: 'pending', votes: [earned] });
  local.worldStats.lastSyncAt = 100;
  const cloud = makeState({
    player: { stars: 100, bestStreak: 8, totalGuesses: 10, correctGuesses: 7 },
    categoryProgress: { test: { completedRounds: 9 } },
    categoryStatisticsPurchases: { test: true },
    itemRatings: { test: { a: item(1700, 13, 9, 2) } },
    matchHistory: [old, { id: 'cloud', playedAt: 2 }],
    tutorial: { completed: true },
  });
  const result = mergeProgressStates(local, cloud, base);
  assert.equal(result.player.stars, 105);
  assert.equal(result.player.bestStreak, 8);
  assert.equal(result.player.totalGuesses, 12);
  assert.equal(result.player.correctGuesses, 8);
  assert.equal(result.categoryProgress.test.completedRounds, 10);
  assert.equal(result.categoryProgress.test.guessModeUnlocked, true);
  assert.deepEqual(result.itemRatings.test.a, item(1715, 14, 10, 3));
  assert.equal(result.categoryStatisticsPurchases.test, true);
  assert.deepEqual(result.matchHistory.map(x => x.id), ['old', 'cloud', 'new']);
  assert.deepEqual(result.pendingVoteBatches.map(x => x.id), ['pending']);
  assert.equal(result.worldStats.lastSyncAt, 100);
  assert.equal(result.tutorial.completed, true);
});

test('the pending read checkpoint survives a reload and is cleared by a successful hydration', () => {
  const entries = new Map();
  const storage = {
    getItem: key => entries.get(key),
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  };
  const local = makeState({ player: { stars: 8 }, categoryProgress: { test: { completedRounds: 3 } } });
  loadCloudBaseline(local, storage);
  const reopened = makeState({ player: { stars: 19 }, categoryProgress: { test: { completedRounds: 4 } } });
  const cloud = makeState({ player: { stars: 100 }, categoryProgress: { test: { completedRounds: 8 } } });
  const hydrated = mergeProgressStates(reopened, cloud, loadCloudBaseline(reopened, storage));
  assert.equal(hydrated.player.stars, 111);
  assert.equal(hydrated.categoryProgress.test.completedRounds, 9);
  clearCloudBaseline(local.player.id, storage);
  assert.equal(entries.size, 0);
});

test('blocked browser storage still leaves an in-memory checkpoint', () => {
  const storage = { getItem() { throw new Error('unavailable'); } };
  const local = makeState({ player: { stars: 7 } });
  assert.equal(loadCloudBaseline(local, storage).player.stars, 7);
  assert.doesNotThrow(() => clearCloudBaseline(local.player.id, storage));
});

test('slow background SDK player lookup cannot replace the signed-in player', async () => {
  const { SdkManager } = await import('../src/utils/yan.js');
  const pending = [];
  const sdk = Object.assign(Object.create(SdkManager.prototype), {
    playerRequestEpoch: 0,
    playerRequest: null,
    player: null,
    ysdk: { getPlayer: () => new Promise(resolve => pending.push(resolve)) },
  });
  const a = sdk.getPlayer();
  const b = sdk.getPlayer();
  await Promise.resolve();
  assert.equal(pending.length, 1);
  const c = sdk.getPlayer({ force: true });
  await Promise.resolve();
  assert.equal(pending.length, 2);
  pending[1]({ id: 'signed-in' });
  assert.equal((await c).id, 'signed-in');
  pending[0]({ id: 'guest' });
  await Promise.all([a, b]);
  assert.equal((await sdk.getPlayer()).id, 'signed-in');
});
