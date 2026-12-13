import { useState, useCallback, useEffect, useRef, startTransition, createElement } from 'react';
import { toast } from '@heroui/react';
import type { Activity, PuppyProfile, StoolConsistency } from '../types';
import { fetchActivities, createActivity, updateActivity as apiUpdateActivity, deleteActivity as apiDeleteActivity, type ApiErrorKey } from '../services/api';
import { useI18n } from '../i18n';
import type { TranslationKeys } from '../i18n/types';
import { getStoredRecentActivities, getStoredRecentActivitiesTime, setStoredRecentActivities } from '../utils/storage';
import { StoolToastChoice } from '../components/common/StoolToastChoice';

// Construct sanitized optimistic activity without stale fields from previous types
export function sanitizeActivityUpdate(target: Activity, updatedFields: Partial<Activity> & { id: string }): Activity {
  const newType = updatedFields.type || target.type;
  const isPotty = newType === 'pee' || newType === 'poop';
  const isFood = newType === 'food';
  const isWeight = newType === 'weight';
  const isMedication = newType === 'medication';

  return {
    ...target,
    ...updatedFields,
    type: newType,
    pottyLocation: isPotty ? (updatedFields.pottyLocation ?? target.pottyLocation) : undefined,
    stoolConsistency: newType === 'poop' ? (updatedFields.stoolConsistency ?? target.stoolConsistency) : undefined,
    foodType: isFood ? (updatedFields.foodType ?? target.foodType) : undefined,
    quantityGrams: isFood ? (updatedFields.quantityGrams ?? target.quantityGrams) : undefined,
    quantityCups: isFood ? (updatedFields.quantityCups ?? target.quantityCups) : undefined,
    weightKg: isWeight ? (updatedFields.weightKg ?? target.weightKg) : undefined,
    medicationName: isMedication ? (updatedFields.medicationName ?? target.medicationName) : undefined,
  };
}

/** Types loaded whatever their date: weigh-ins come weeks apart, and the passport lists every medication. */
const ALL_TIME_TYPES: readonly Activity['type'][] = ['weight', 'medication'];

/** `rows` with the row `id` set to `activity`, or without it when `activity` is missing or not an all-time type; the same list when nothing changes. */
function replaceAllTimeRow(rows: Activity[], id: string, activity?: Activity): Activity[] {
  const others = rows.filter((row) => row.id !== id);
  if (activity && ALL_TIME_TYPES.includes(activity.type)) return [activity, ...others];
  return others.length === rows.length ? rows : others;
}

/** `current` followed by the rows of `older` it does not hold yet. */
export function mergeOlderActivities(current: Activity[], older: Activity[]): Activity[] {
  const currentIds = new Set(current.map((activity) => activity.id));
  return [...current, ...older.filter((activity) => !currentIds.has(activity.id))];
}

// The recent window: what /api/dashboard sends (days=14, limit 300) and what a dog switch fetches
const RECENT_LOGS_DAYS = 14;
const RECENT_LOGS_LIMIT = 300;
const LOAD_MORE_LIMIT = 500;
const DAY_MS = 24 * 60 * 60 * 1000;
// Owner decision 2026-10-13: a second log of the same type within 5 s of the first is a double tap
const DOUBLE_LOG_WINDOW_MS = 5000;

/** Oldest time a recent window covers: its oldest log when it is full, else the start of its days. */
function recentWindowStart(recentActivities: Activity[]): number {
  return recentActivities.length >= RECENT_LOGS_LIMIT
    ? Date.parse(recentActivities[recentActivities.length - 1].timestamp)
    : Date.now() - RECENT_LOGS_DAYS * DAY_MS;
}

/** A log kept as not saved: why, never "changes reverted" since it is kept, and Retry, since its marked row may be off screen. */
function toastNotSaved(t: TranslationKeys, errorKey: ApiErrorKey, onRetry: () => void) {
  const key = toast.danger(errorKey === 'offline' ? t.toasts.offline : t.potty.saveFailed, {
    actionProps: { children: t.potty.retry, onPress: () => { toast.close(key); onRetry(); } },
  });
}

/** A one-tap log's name, for its toast: 'Pipi dehors', 'Accident de caca'. */
function quickLogName(t: TranslationKeys, activity: Activity): string {
  const isAccident = activity.pottyLocation === 'indoor_accident';
  if (activity.type === 'poop') return isAccident ? t.potty.poopAccident : t.potty.poopedOutside;
  return isAccident ? t.potty.peeAccident : t.potty.peedOutside;
}

/** After a change the server took, this phone's copy of the dog's recent logs (shown when the app opens offline) gets it too, with its time unchanged. */
function storeAcceptedChange(puppyId: string | undefined, change: (rows: Activity[]) => Activity[]) {
  if (!puppyId) return;
  const rows = getStoredRecentActivities(puppyId);
  const savedAt = getStoredRecentActivitiesTime(puppyId);
  if (rows && savedAt !== null) setStoredRecentActivities(puppyId, change(rows), savedAt);
}

/** `rows` with `saved` first, in place of an earlier copy. */
const withSavedLog = (saved: Activity) => (rows: Activity[]) => [saved, ...rows.filter((row) => row.id !== saved.id)];

/** Counts an add, edit or delete from its request to its answer: a dashboard answer read meanwhile may miss it. */
async function trackMutation<T>(mutations: { version: number; pending: number }, request: Promise<T>): Promise<T> {
  mutations.pending += 1;
  try {
    return await request;
  } finally {
    mutations.pending -= 1;
    mutations.version += 1;
  }
}

export function useActivities(
  activePuppy: PuppyProfile | null,
  options?: { skipInitialFetch?: boolean }
) {
  const { t } = useI18n();
  const [activities, setActivities] = useState<Activity[]>(() => {
    if (activePuppy?.id) {
      return getStoredRecentActivities(activePuppy.id) || [];
    }
    return [];
  });
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    // Skipping the initial fetch: the caller loads the logs and owns the loading state, so a failed load never leaves a skeleton.
    if (!activePuppy?.id || options?.skipInitialFetch) return false;
    const cached = getStoredRecentActivities(activePuppy.id);
    return !cached || cached.length === 0;
  });
  // Every weight and medication event of the loaded dog, whatever its date: the recent window often holds no weigh-in
  const [allTimeActivities, setAllTimeActivities] = useState<Activity[]>([]);
  // The dog whose all-time list is here. Never kept on the phone, so cached recent logs say nothing about its weigh-ins.
  const [weighInsPuppyId, setWeighInsPuppyId] = useState<string | null>(null);
  const [isFetchingMore, setIsFetchingMore] = useState(false);
  const [hasMoreRemote, setHasMoreRemote] = useState(true);
  // Quick logs the server did not take, kept in the list for Retry or Discard
  const [unsavedIds, setUnsavedIds] = useState<ReadonlySet<string>>(() => new Set());
  // The dog whose logs are here (the server's, or this phone's copy at boot). Another dog's are unknown, not "none yet".
  const [knownPuppyId, setKnownPuppyId] = useState<string | null>(() =>
    (activePuppy?.id && getStoredRecentActivities(activePuppy.id) ? activePuppy.id : null));
  const loadedPuppyIdRef = useRef<string | null>(null);
  const isInitialMountRef = useRef(true);
  // Tap time of the last log per dog and type, for the double-log guard
  const lastLogTapRef = useRef(new Map<string, number>());
  // version: bumped when an add, edit or delete is answered; pending: requests not answered yet
  const mutationsRef = useRef({ version: 0, pending: 0 });
  const locallyDeletedIdsRef = useRef(new Set<string>());
  // Since when the server's logs of the loaded dog are all here: "load more" pages after the local logs since then
  const historyStartRef = useRef(Infinity);
  // Adds not on the server (not answered yet, or kept as not saved): not counted in the next page's offset, kept by a refresh
  const pendingAddIdsRef = useRef(new Set<string>());

  // Read before requesting the recent window, and given back to setActivitiesForPuppy with the answer
  const getMutationVersion = useCallback(() => mutationsRef.current.version, []);

  // The recent window replaces the rows it covers; the older ones ("load more") stay. `allTimeLogs` replaces the all-time list.
  const setActivitiesForPuppy = useCallback((recentActivities: Activity[], puppyId: string, mutationVersion = mutationsRef.current.version, allTimeLogs?: Activity[]) => {
    // A change answered or still pending while the window was read may be missing from it: only add its new rows
    const isStale = mutationVersion !== mutationsRef.current.version || mutationsRef.current.pending > 0;
    const windowStart = recentWindowStart(recentActivities);
    const isSamePuppy = loadedPuppyIdRef.current === puppyId;
    loadedPuppyIdRef.current = puppyId;
    historyStartRef.current = isSamePuppy ? Math.min(historyStartRef.current, windowStart) : windowStart;
    setStoredRecentActivities(puppyId, recentActivities);
    startTransition(() => {
      setActivities((previous) => (isStale
        ? mergeOlderActivities(previous, recentActivities.filter((activity) => !locallyDeletedIdsRef.current.has(activity.id)))
        : mergeOlderActivities(
          recentActivities,
          previous.filter((activity) => pendingAddIdsRef.current.has(activity.id)
            || (activity.puppyId === puppyId && Date.parse(activity.timestamp) <= windowStart))
        )));
      if (allTimeLogs) {
        setAllTimeActivities((previous) => (isStale
          ? mergeOlderActivities(previous, allTimeLogs.filter((activity) => !locallyDeletedIdsRef.current.has(activity.id)))
          : allTimeLogs));
        setWeighInsPuppyId(puppyId);
      }
      setIsLoading(false);
      setKnownPuppyId(puppyId);
      // A window shorter than its limit ends its 14 days, not the dog's history: only an all-time page hides "load more"
      setHasMoreRemote((previous) => (isSamePuppy ? previous : true));
    });
  }, []);

  // Fetch activities when active puppy changes (skips duplicate fetch if already loaded via dashboard BFF)
  useEffect(() => {
    // The skip covers the dog shown at mount only: on an account with no dog, the first dog added must be fetched
    const isInitialMount = isInitialMountRef.current;
    isInitialMountRef.current = false;

    if (!activePuppy?.id) {
      return;
    }

    if (isInitialMount && options?.skipInitialFetch) {
      return;
    }

    // Back to the loaded dog before another dog's answer (A → B → A): that load was dropped, so nothing else ends its dimming
    if (loadedPuppyIdRef.current === activePuppy.id) {
      setIsLoading(false);
      return;
    }

    let isMounted = true;
    async function loadActivities() {
      setIsLoading(true);
      // Read first: a log added or deleted before the answer arrives (the dimmed dashboard stays usable) may be missing from it
      const mutationVersion = mutationsRef.current.version;
      // Fetch initial 14-day window (matches 10-day decay learning history & 7-day timeline view), and every weigh-in and medication
      const [result, ...allTimeResults] = await Promise.all([
        fetchActivities(activePuppy!.id, { days: RECENT_LOGS_DAYS, limit: RECENT_LOGS_LIMIT, offset: 0 }),
        ...ALL_TIME_TYPES.map((type) => fetchActivities(activePuppy!.id, { type })),
      ]);
      if (!isMounted) return;
      // Only with the weigh-ins: without them the weight tile would read as a dog never weighed
      const allTimeLogs = allTimeResults[ALL_TIME_TYPES.indexOf('weight')].ok
        ? allTimeResults.flatMap((allTimeResult) => (allTimeResult.ok ? allTimeResult.data : []))
        : undefined;
      if (result.ok) {
        setActivitiesForPuppy(result.data, activePuppy!.id, mutationVersion, allTimeLogs);
        return;
      }
      if (allTimeLogs) {
        setAllTimeActivities(allTimeLogs);
        setWeighInsPuppyId(activePuppy!.id);
      }
      setIsLoading(false);
    }

    loadActivities();
    return () => {
      isMounted = false;
    };
  }, [activePuppy?.id, options?.skipInitialFetch, setActivitiesForPuppy]);

  const activePuppyId = activePuppy?.id;

  const loadMoreActivities = useCallback(async (targetDays?: number) => {
    if (!activePuppyId || isFetchingMore) return;
    setIsFetchingMore(true);

    const isAllTime = targetDays === Infinity;
    const requestedDays = isAllTime ? undefined : (targetDays || 90);

    // The server's logs since historyStart are loaded: the next page starts after them. A log back-dated before it, or not saved yet, is not one of them.
    const result = await fetchActivities(activePuppyId, {
      days: requestedDays,
      limit: LOAD_MORE_LIMIT,
      offset: activities.filter((activity) => activity.puppyId === activePuppyId
        && Date.parse(activity.timestamp) >= historyStartRef.current
        && !pendingAddIdsRef.current.has(activity.id)).length,
    });

    if (result.ok) {
      // A full page reaches its oldest log; a shorter one, every log of the requested days
      const pageStart = result.data.length >= LOAD_MORE_LIMIT
        ? Date.parse(result.data[result.data.length - 1].timestamp)
        : requestedDays ? Date.now() - requestedDays * DAY_MS : -Infinity;
      historyStartRef.current = Math.min(historyStartRef.current, pageStart);
    }
    if (result.ok && result.data.length > 0) {
      setActivities((previous) => mergeOlderActivities(previous, result.data));
    }
    // A short page of some days ends those days only: older logs may lie before them (a night with no log, a quiet week)
    if (result.ok) setHasMoreRemote(!isAllTime || result.data.length >= LOAD_MORE_LIMIT);
    setIsFetchingMore(false);
  }, [activePuppyId, activities, isFetchingMore]);

  /** Removes a log at once, then asks the server; refused, `removed` and `removedWeight` (its rows as shown) come back. */
  const removeActivity = useCallback(async (id: string, removed?: Activity, removedWeight?: Activity) => {
    locallyDeletedIdsRef.current.add(id);
    setActivities((previous) => previous.filter((activity) => activity.id !== id));
    setAllTimeActivities((previous) => replaceAllTimeRow(previous, id));

    const result = await trackMutation(mutationsRef.current, apiDeleteActivity(id));
    if (result.ok) {
      storeAcceptedChange((removed ?? removedWeight)?.puppyId, (rows) => rows.filter((row) => row.id !== id));
      toast(t.toasts.activityDeleted);
    } else {
      locallyDeletedIdsRef.current.delete(id);
      if (removed) setActivities((previous) => [removed, ...previous]);
      if (removedWeight) setAllTimeActivities((previous) => replaceAllTimeRow(previous, id, removedWeight));
      toast.danger(t.toasts[result.errorKey]);
    }
  }, [t]);

  /** Drops a log kept as not saved, without sending anything. */
  const discardActivity = useCallback((id: string) => {
    pendingAddIdsRef.current.delete(id);
    setUnsavedIds((previous) => new Set([...previous].filter((unsavedId) => unsavedId !== id)));
    setActivities((previous) => previous.filter((activity) => activity.id !== id));
    setAllTimeActivities((previous) => replaceAllTimeRow(previous, id));
  }, []);

  /** Sends a log kept as not saved again, under the same id (the server keeps one copy). The saved log, or undefined. */
  const retryActivity = useCallback(async function retry(unsaved: Activity): Promise<Activity | undefined> {
    // Discarded, or saved by an earlier Retry
    if (!pendingAddIdsRef.current.has(unsaved.id)) return;
    // The mark stays until the answer: its row (and its open day) stays in view meanwhile
    const result = await trackMutation(mutationsRef.current, createActivity(unsaved));
    // The household's daily limit: a Retry would fail until tomorrow, so the log goes
    if (!result.ok && result.errorKey === 'limitReached') {
      discardActivity(unsaved.id);
      toast.danger(t.toasts.limitReached);
      return;
    }
    if (!result.ok) {
      toastNotSaved(t, result.errorKey, () => void retry(unsaved));
      return;
    }
    pendingAddIdsRef.current.delete(unsaved.id);
    storeAcceptedChange(result.data.puppyId, withSavedLog(result.data));
    setUnsavedIds((previous) => new Set([...previous].filter((unsavedId) => unsavedId !== unsaved.id)));
    startTransition(() => {
      setActivities((previous) => previous.map((activity) => (activity.id === unsaved.id ? result.data : activity)));
      setAllTimeActivities((previous) => replaceAllTimeRow(previous, unsaved.id, result.data));
    });
    toast.success(t.toasts.activityLogged);
    return result.data;
  }, [t, discardActivity]);

  /** Whether the edit of `target` (the row as shown) was saved; refused, the row gets its old values back. */
  const saveEdit = useCallback(async (target: Activity, updatedFields: Partial<Activity> & { id: string }): Promise<boolean> => {
    const optimisticActivity = sanitizeActivityUpdate(target, updatedFields);

    setActivities((previous) => previous.map((activity) => (activity.id === updatedFields.id ? optimisticActivity : activity)));
    setAllTimeActivities((previous) => replaceAllTimeRow(previous, updatedFields.id, optimisticActivity));

    const result = await trackMutation(mutationsRef.current, apiUpdateActivity(updatedFields));
    if (result.ok) {
      storeAcceptedChange(result.data.puppyId, (rows) => rows.map((row) => (row.id === result.data.id ? result.data : row)));
      setActivities((previous) => previous.map((activity) => (activity.id === updatedFields.id ? result.data : activity)));
      setAllTimeActivities((previous) => replaceAllTimeRow(previous, updatedFields.id, result.data));
      toast.success(t.toasts.activityUpdated);
      return true;
    }
    setActivities((previous) => previous.map((activity) => (activity.id === updatedFields.id ? target : activity)));
    setAllTimeActivities((previous) => replaceAllTimeRow(previous, updatedFields.id, target));
    toast.danger(t.toasts[result.errorKey]);
    return false;
  }, [t]);

  /**
   * The saved log; 'alreadyLogged' for a double tap, ignored; undefined when it was not saved.
   * `keepUnsaved` (a one-tap log): a refused log stays, marked, for Retry; a saved one gets Undo in its toast.
   * `id`: the log form's own, the same for each Save of one form.
   */
  const addActivity = useCallback(
    async (activityData: Omit<Activity, 'id'>, options?: { keepUnsaved?: boolean; id?: string }): Promise<Activity | 'alreadyLogged' | undefined> => {
      if (!activePuppy) {
        toast.danger(t.toasts.selectPuppyFirst);
        return;
      }

      // Tap time, not the log's time: a double tap on a quick action, or Save pressed twice
      const tapKey = `${activePuppy.id}:${activityData.type}`;
      const tapTime = Date.now();
      // A clock moved back (network time correction) gives a negative gap: never a double tap
      const elapsedSinceLastTap = tapTime - (lastLogTapRef.current.get(tapKey) ?? -Infinity);
      if (elapsedSinceLastTap >= 0 && elapsedSinceLastTap < DOUBLE_LOG_WINDOW_MS) {
        toast.warning(t.toasts.alreadyLogged);
        return 'alreadyLogged';
      }
      lastLogTapRef.current.set(tapKey, tapTime);

      const newActivity: Activity = {
        ...activityData,
        id: options?.id ?? `act-${crypto.randomUUID()}`,
        puppyId: activePuppy.id,
      };

      startTransition(() => {
        // A form saved again after a lost answer: a refresh may have brought its log in meanwhile
        setActivities((previous) => [newActivity, ...previous.filter((activity) => activity.id !== newActivity.id)]);
        setAllTimeActivities((previous) => replaceAllTimeRow(previous, newActivity.id, newActivity));
      });

      pendingAddIdsRef.current.add(newActivity.id);
      const result = await trackMutation(mutationsRef.current, createActivity(newActivity));
      // The household's daily limit: a Retry would fail until tomorrow, so a one-tap log goes, as a form's does
      const keepUnsaved = options?.keepUnsaved && (result.ok || result.errorKey !== 'limitReached');
      if (result.ok || !keepUnsaved) pendingAddIdsRef.current.delete(newActivity.id);
      if (result.ok) {
        storeAcceptedChange(result.data.puppyId, withSavedLog(result.data));
        startTransition(() => {
          setActivities((previous) => previous.map((activity) => (activity.id === newActivity.id ? result.data : activity)));
          setAllTimeActivities((previous) => replaceAllTimeRow(previous, newActivity.id, result.data));
        });
        if (!options?.keepUnsaved) {
          toast.success(t.toasts.activityLogged);
          return result.data;
        }
        // App review decision 7: one tap logged it, one tap undoes it. The toast says what was logged.
        const saved = result.data;
        const key = toast.success(t.toasts.quickLogged.replace('{log}', quickLogName(t, saved)), {
          // Logged "normal" at one tap: a softer stool is one more tap, saved as an edit of this log
          description: saved.type === 'poop' ? createElement(StoolToastChoice, {
            onPick: (stoolConsistency: StoolConsistency) => {
              toast.close(key);
              void saveEdit(saved, { id: saved.id, stoolConsistency });
            },
          }) : undefined,
          actionProps: {
            children: t.common.undo,
            onPress: () => {
              toast.close(key);
              // The tap that corrects it ("Accident" for "Dehors") is not a double tap
              if (lastLogTapRef.current.get(tapKey) === tapTime) lastLogTapRef.current.delete(tapKey);
              void removeActivity(saved.id, saved, saved.type === 'weight' ? saved : undefined);
            },
          },
        });
        return saved;
      } else if (keepUnsaved) {
        // Still on screen, marked: a second tap within the window stays a double tap
        setUnsavedIds((previous) => new Set(previous).add(newActivity.id));
        // ponytail: the toast's Retry skips App's badge reload (an account's first log); the next dashboard load brings the badge
        toastNotSaved(t, result.errorKey, () => void retryActivity(newActivity));
      } else {
        // Gone from the list: the form can be saved again at once
        if (lastLogTapRef.current.get(tapKey) === tapTime) lastLogTapRef.current.delete(tapKey);
        startTransition(() => {
          setActivities((previous) => previous.filter((activity) => activity.id !== newActivity.id));
          setAllTimeActivities((previous) => replaceAllTimeRow(previous, newActivity.id));
        });
        toast.danger(t.toasts[result.errorKey]);
      }
    },
    [activePuppy, t, retryActivity, removeActivity, saveEdit]
  );

  /** Whether the edit was saved; refused, the row gets its old values back. */
  const updateActivity = useCallback(async (updatedFields: Partial<Activity> & { id: string }): Promise<boolean> => {
    // A weigh-in older than the loaded logs is only in the weight list
    const target = activities.find((activity) => activity.id === updatedFields.id) ?? allTimeActivities.find((weight) => weight.id === updatedFields.id);
    if (!target) return false;
    return saveEdit(target, updatedFields);
  }, [activities, allTimeActivities, saveEdit]);

  const deleteActivity = useCallback(
    (id: string) => removeActivity(id, activities.find((activity) => activity.id === id), allTimeActivities.find((weight) => weight.id === id)),
    [activities, allTimeActivities, removeActivity]
  );

  return {
    activities,
    allTimeActivities,
    getMutationVersion,
    setActivitiesForPuppy,
    isLoadingActivities: isLoading,
    areActivitiesKnown: !!activePuppy && knownPuppyId === activePuppy.id,
    areWeighInsKnown: !!activePuppy && weighInsPuppyId === activePuppy.id,
    hasMoreRemoteActivities: hasMoreRemote,
    isFetchingMoreActivities: isFetchingMore,
    loadMoreActivities,
    addActivity,
    updateActivity,
    deleteActivity,
    unsavedActivityIds: unsavedIds,
    retryActivity,
    discardActivity,
  };
}
