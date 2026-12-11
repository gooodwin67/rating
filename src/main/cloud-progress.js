import { normalizeGameState } from './storage.js';

export const CLOUD_BOOT_BUDGET_MS = 2000;

const PLAYER_COUNTERS = ['stars', 'guessScore', 'correctGuesses', 'totalGuesses', 'sessionsCompleted'];
const number = value => Number(value) || 0;

function mergeCounter(local, cloud, before) {
  if (before === undefined) return Math.max(number(local), number(cloud));
  return Math.max(number(before), number(cloud)) + Math.max(0, number(local) - number(before));
}

export function hasLocalProgress(state) {
  return PLAYER_COUNTERS.some(key => number(state.player?.[key]) > 0)
    || Boolean(state.tutorial?.choiceCompleted || state.tutorial?.completed)
    || Boolean(state.matchHistory?.length || state.guessHistory?.length)
    || Object.values(state.categoryProgress ?? {}).some(p => p?.completedRounds > 0 || p?.guessModeUnlocked)
    || Object.values(state.categoryStatisticsPurchases ?? {}).some(Boolean);
}

// Read before enabling writes; keep an independent copy of the pre-read
// counters so a late response cannot absorb newly earned progress.
export function snapshotCloudBaseline(state) {
  return {
    player: Object.fromEntries(PLAYER_COUNTERS.map(key => [key, number(state.player?.[key])])),
    rounds: Object.fromEntries(Object.entries(state.categoryProgress ?? {}).map(
      ([id, p]) => [id, number(p?.completedRounds)],
    )),
    itemRatings: Object.fromEntries(Object.entries(state.itemRatings ?? {}).map(
      ([categoryId, ratings]) => [categoryId, Object.fromEntries(
        Object.entries(ratings ?? {}).map(([id, rating]) => [id, { ...rating }]),
      )],
    )),
  };
}

// Keep the small counter checkpoint across a reload while the first
// cloud read is outstanding; the profile and vote history stay in the
// existing local save. Ratings are measured from this process' baseline.
const CHECKPOINT_KEY = 'rating:cloud-read-baseline:v1';

export function loadCloudBaseline(state, storage) {
  const baseline = snapshotCloudBaseline(state);
  try {
    const store = storage ?? globalThis.localStorage;
    const saved = JSON.parse(store.getItem(CHECKPOINT_KEY) || 'null');
    if (saved?.playerId === state.player.id && saved.player && saved.rounds) {
      return { ...baseline, player: saved.player, rounds: saved.rounds };
    }
    store.setItem(CHECKPOINT_KEY, JSON.stringify({
      playerId: state.player.id,
      player: baseline.player,
      rounds: baseline.rounds,
    }));
  } catch {
    // The in-memory checkpoint still protects this session.
  }
  return baseline;
}

export function clearCloudBaseline(playerId, storage) {
  try {
    const store = storage ?? globalThis.localStorage;
    const saved = JSON.parse(store.getItem(CHECKPOINT_KEY) || 'null');
    if (saved?.playerId === playerId) store.removeItem(CHECKPOINT_KEY);
  } catch {
    // An unavailable local store must not prevent the menu from opening.
  }
}

export async function awaitCloudStartup(pending, budgetMs = CLOUD_BOOT_BUDGET_MS) {
  let timer;
  try {
    await Promise.race([
      pending,
      new Promise(resolve => { timer = setTimeout(resolve, budgetMs); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function mergeHistory(localHistory = [], cloudHistory = []) {
  const entries = new Map();
  [...cloudHistory, ...localHistory].forEach((entry) => {
    if (!entry?.id) return;
    const current = entries.get(entry.id);
    if (!current || Number(entry.playedAt) >= Number(current.playedAt)) {
      entries.set(entry.id, entry);
    }
  });
  return [...entries.values()].sort(
    (left, right) => Number(left.playedAt) - Number(right.playedAt),
  );
}

function mergeItemRatings(localRatings = {}, cloudRatings = {}) {
  const merged = { ...cloudRatings };
  Object.entries(localRatings).forEach(([categoryId, categoryRatings]) => {
    const mergedCategory = { ...(merged[categoryId] ?? {}) };
    Object.entries(categoryRatings ?? {}).forEach(([itemId, rating]) => {
      const cloudRating = mergedCategory[itemId];
      if (!cloudRating || Number(rating?.updatedAt) >= Number(cloudRating?.updatedAt)) {
        mergedCategory[itemId] = rating;
      }
    });
    merged[categoryId] = mergedCategory;
  });
  return merged;
}

export function mergeProgressStates(localRaw, cloudRaw, baseline = null, getRating = (itemId, rating) => rating?.rating ?? 1500) {
  const local = normalizeGameState(localRaw);
  const cloud = normalizeGameState(cloudRaw);
  const localUpdatedAt = Number(local.player?.updatedAt) || 0;
  const cloudUpdatedAt = Number(cloud.player?.updatedAt) || 0;
  const latest = cloudUpdatedAt > localUpdatedAt ? cloud : local;
  const merged = normalizeGameState(latest);

  merged.player = { ...latest.player };
  for (const field of PLAYER_COUNTERS) {
    merged.player[field] = mergeCounter(local.player[field], cloud.player[field], baseline?.player?.[field]);
  }
  merged.player.bestStreak = Math.max(number(local.player.bestStreak), number(cloud.player.bestStreak));
  merged.player.createdAt = Math.min(
    Number(local.player?.createdAt) || Date.now(),
    Number(cloud.player?.createdAt) || Date.now(),
  );
  merged.player.updatedAt = Math.max(localUpdatedAt, cloudUpdatedAt);

  const categoryIds = new Set([
    ...Object.keys(local.categoryProgress ?? {}),
    ...Object.keys(cloud.categoryProgress ?? {}),
  ]);
  merged.categoryProgress = {};
  categoryIds.forEach((categoryId) => {
    const localProgress = local.categoryProgress?.[categoryId] ?? {};
    const cloudProgress = cloud.categoryProgress?.[categoryId] ?? {};
    const newest = Number(cloudProgress.lastPlayedAt) > Number(localProgress.lastPlayedAt)
      ? cloudProgress
      : localProgress;
    const completedRounds = mergeCounter(localProgress.completedRounds, cloudProgress.completedRounds,
      baseline ? baseline.rounds[categoryId] ?? 0 : undefined);
    merged.categoryProgress[categoryId] = {
      ...newest,
      completedRounds,
      guessModeUnlocked: Boolean(
        localProgress.guessModeUnlocked || cloudProgress.guessModeUnlocked
        || (baseline && completedRounds >= 10),
      ),
      lastPlayedAt: Math.max(
        Number(localProgress.lastPlayedAt) || 0,
        Number(cloudProgress.lastPlayedAt) || 0,
      ),
    };
  });

  merged.categoryStatisticsPurchases = {
    ...(cloud.categoryStatisticsPurchases ?? {}),
    ...(local.categoryStatisticsPurchases ?? {}),
  };
  merged.itemRatings = mergeItemRatings(local.itemRatings, cloud.itemRatings);
  if (baseline) {
    // When the cloud already knew an item, carry across the votes made
    // while the read was pending instead of replacing its earlier tally.
    for (const [categoryId, localRatings] of Object.entries(local.itemRatings)) {
      if (categoryId === 'tutorial') continue;
      for (const [itemId, rating] of Object.entries(localRatings ?? {})) {
        const previous = baseline.itemRatings[categoryId]?.[itemId];
        const remote = cloud.itemRatings[categoryId]?.[itemId];
        if (!remote || !rating || number(rating.shown) <= number(previous?.shown)) continue;
        const start = previous && number(previous.updatedAt) >= number(remote.updatedAt) ? previous : remote;
        merged.itemRatings[categoryId][itemId] = {
          ...start,
          rating: getRating(itemId, start) + getRating(itemId, rating) - getRating(itemId, previous),
          wins: mergeCounter(rating.wins, remote.wins, previous?.wins ?? 0),
          losses: mergeCounter(rating.losses, remote.losses, previous?.losses ?? 0),
          shown: mergeCounter(rating.shown, remote.shown, previous?.shown ?? 0),
          chosen: mergeCounter(rating.chosen, remote.chosen, previous?.chosen ?? 0),
          updatedAt: Math.max(number(rating.updatedAt), number(remote.updatedAt)),
        };
      }
    }
  }
  merged.matchHistory = mergeHistory(local.matchHistory, cloud.matchHistory);
  merged.guessHistory = mergeHistory(local.guessHistory, cloud.guessHistory);
  merged.pendingVoteBatches = local.pendingVoteBatches;
  merged.worldStats = local.worldStats;
  merged.tutorial = {
    ...latest.tutorial,
    completed: Boolean(local.tutorial?.completed || cloud.tutorial?.completed),
    choiceCompleted: Boolean(
      local.tutorial?.choiceCompleted || cloud.tutorial?.choiceCompleted,
    ),
    chosenItemId: latest.tutorial?.chosenItemId || local.tutorial?.chosenItemId || cloud.tutorial?.chosenItemId || null,
    completedAt: local.tutorial?.completedAt || cloud.tutorial?.completedAt || null,
  };
  if (merged.tutorial.completed) delete merged.itemRatings.tutorial;
  merged.analytics = {
    ...latest.analytics,
    completedGuessCategoryIds: [...new Set([
      ...(local.analytics?.completedGuessCategoryIds ?? []),
      ...(cloud.analytics?.completedGuessCategoryIds ?? []),
    ])],
  };

  return normalizeGameState(merged);
}
