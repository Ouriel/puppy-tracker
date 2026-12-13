// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, startTransition, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { toast } from '@heroui/react';
import App from '../App';
import { en } from '../i18n/en';
import { setAuthToken, clearAuthToken, setStoredAuthUser } from '../utils/auth';
import { setStoredPuppies, setActivePuppyId, getActivePuppyId, getStoredPuppies, setStoredRecentActivities } from '../utils/storage';
import { clearApiCache } from '../services/api';
import { formatLocalDate } from '../utils/date';
import type { Activity, HealthRecord, PuppyProfile, UserAccount } from '../types';

// The real lock screen loads Google's script; this one signs in with a Google ID token at once.
vi.mock('../components/AuthLockScreen', () => ({
  AuthLockScreen: ({ onUnlockWithSSO }: { onUnlockWithSSO: (token: string) => unknown }) => (
    <button id="sign-in" onClick={() => onUnlockWithSSO('google-id-token')}>
      Sign in
    </button>
  ),
}));

// Holds on an app update (a reload would drop what lives only in the page): taken and not released yet
const updateHolds = vi.hoisted(() => ({ count: 0 }));
vi.mock('../registerServiceWorker', () => ({
  holdUpdate: () => {
    updateHolds.count += 1;
    return () => {
      updateHolds.count -= 1;
    };
  },
}));

// Renders let through by the same shallow prop comparison as the real React.memo components
const renderCounts = vi.hoisted(() => ({ predictorWidget: 0, healthSummary: 0 }));
const countRender = vi.hoisted(() => (name: 'predictorWidget' | 'healthSummary') => {
  renderCounts[name] += 1;
});
// Each render of the prediction cards: whether they waited for the dog's logs (no details shown)
const cardsWaitingForLogs = vi.hoisted(() => [] as boolean[]);
vi.mock('../components/PredictorWidget', async (importOriginal) => {
  const { memo } = await import('react');
  const actual = await importOriginal<typeof import('../components/PredictorWidget')>();
  return {
    PredictorWidget: memo((props: ComponentProps<typeof actual.PredictorWidget>) => {
      countRender('predictorWidget');
      cardsWaitingForLogs.push(Boolean(props.isHistoryUnknown));
      return <actual.PredictorWidget {...props} />;
    }),
  };
});
vi.mock('../components/DogHealthSummary', async (importOriginal) => {
  const { memo } = await import('react');
  const actual = await importOriginal<typeof import('../components/DogHealthSummary')>();
  return {
    DogHealthSummary: memo((props: ComponentProps<typeof actual.DogHealthSummary>) => {
      countRender('healthSummary');
      return <actual.DogHealthSummary {...props} />;
    }),
  };
});

const puppy: PuppyProfile = { id: 'pup-1', name: 'Rex', breed: 'Beagle', birthDate: '2026-01-01', targetMealsPerDay: 3, dailyFoodGramGoal: 200 };
const owner: UserAccount = { email: 'owner@example.com', name: 'Owner', role: 'Member' };

let root: Root | null = null;
let requestedUrls: string[] = [];
let heldResponses: Array<() => void> = [];

const respond = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
/** No answer during the test; answered at teardown so no request stays in flight in the shared API client. */
const heldUntilTeardown = () =>
  new Promise<Response>((resolve) => heldResponses.push(() => resolve(new Response('{}', { status: 503 }))));

/** Routes each request by path; a path missing from `routes` gets a 404. */
function stubApi(routes: Record<string, (url: string, init?: RequestInit) => Promise<Response>>) {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    requestedUrls.push(url);
    return routes[url.split('?')[0]]?.(url, init) ?? respond({ error: 'Not found' }, 404);
  }));
}

function recentPee(): Activity {
  return { id: 'act-1', puppyId: puppy.id, type: 'pee', timestamp: new Date(Date.now() - 30 * 60 * 1000).toISOString(), loggedBy: 'Owner' };
}

function dashboardPayload(activities: Activity[] = [recentPee()]) {
  return { puppies: [puppy], caretakers: [], activities, healthRecords: [] };
}

// Captured before the fake timers: lazy chunks need real time to load
const realSetTimeout = globalThis.setTimeout;

/** Lets pending responses, lazy chunks and React updates finish. Of the app's timers, only those due now (0 ms) run. */
async function settle() {
  for (let round = 0; round < 10; round += 1) {
    await act(async () => {
      await new Promise((resolve) => realSetTimeout(resolve, 0));
      vi.advanceTimersByTime(0);
    });
  }
}

/** Settles until `condition` holds, for lazy views slower than one settle. */
async function settleUntil(condition: () => boolean) {
  for (let round = 0; round < 50 && !condition(); round += 1) await settle();
}

/** Starts `count` transitions, one per act, on a root of their own: each moves React's transition lane counter on by one. */
async function startTransitions(count: number) {
  let bump: (update: (value: number) => number) => void = () => {};
  const Counter = () => {
    const [value, setValue] = useState(0);
    bump = setValue;
    return <i>{value}</i>;
  };
  const counterRoot = createRoot(document.createElement('div'));
  await act(async () => counterRoot.render(<Counter />));
  for (let step = 0; step < count; step++) await act(async () => startTransition(() => bump((value) => value + 1)));
  await act(async () => counterRoot.unmount());
}

async function renderApp() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(<App />));
  await settle();
}

// The skeleton's card placeholders
const isSkeletonShown = () => document.querySelector('main .rounded-3xl.motion-safe\\:animate-pulse') !== null;
// The feed shows 7 days at first
const isTimelineEmpty = () => document.body.textContent!.includes(en.dashboard.noLogsInDays.replace('{days}', '7'));
// The cards' lines for a dog with nothing logged yet
const isPresentedAsNewDog = () => [en.dashboard.noPeeYet, en.dashboard.noPoopYet, 'Next: breakfast', 'Next: first meal'].some((line) => document.body.textContent!.includes(line));
const isLockScreenShown = () => document.getElementById('sign-in') !== null;
const dashboardUrl = '/api/dashboard?puppyId=pup-1&days=14';

/** A returning user on this device: signed in, dog profile cached, no cached logs. */
function signedInWithCachedDogOnly() {
  setAuthToken('app-session');
  setStoredAuthUser(owner);
  setStoredPuppies([puppy]);
  setActivePuppyId(puppy.id);
}

beforeAll(() => {
  // jsdom has no scrolling: a due line's "Done" scrolls its form into view
  Element.prototype.scrollIntoView = vi.fn();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom lacks these; HeroUI / react-aria read them.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});

beforeEach(() => {
  // App timers fire only when a test moves the fake clock. On a real clock, the session extension sent
  // 3 s after boot (never cleared on unmount) lands in whichever test runs then, on a slow machine.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  window.history.pushState({}, '', '/');
  requestedUrls = [];
  heldResponses = [];
  cardsWaitingForLogs.length = 0;
  localStorage.clear();
  clearAuthToken();
  clearApiCache();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  heldResponses.forEach((answer) => answer());
  await new Promise((resolve) => realSetTimeout(resolve, 0));
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('App boot and sign-in data loading', () => {
  it('F2: a dashboard 500 with no cached logs shows the dashboard, not an endless skeleton, and never presents the dog as new', async () => {
    signedInWithCachedDogOnly();
    stubApi({
      '/api/dashboard': () => respond({ error: 'Failed to fetch dashboard payload' }, 500),
      '/api/dogs': () => respond({ error: 'Internal server error' }, 500),
      '/api/households': () => respond({ error: 'Internal server error' }, 500),
    });

    await renderApp();

    expect(isSkeletonShown()).toBe(false);
    // Its logs could not be loaded: the cards never present it as a new dog (review 2026-10-16), nor do the summary and the
    // feed: no "no weigh-in yet", "standard routine", "(0)" or "no activities" (UX review 2026-12-13)
    expect(isPresentedAsNewDog()).toBe(false);
    expect(isTimelineEmpty()).toBe(false);
    const text = document.body.textContent!;
    for (const emptyState of [en.health.noLogsYet, en.health.defaultRoutine, `${en.dashboard.activityFeed} (0)`, en.dashboard.loadEarlier.replace('{days}', '14')]) {
      expect(text).not.toContain(emptyState);
    }
    expect(text).toContain(en.health.notLoaded);
    expect(text).toContain(en.dashboard.logsNotLoaded);
    // Not offline, yet the data could not be loaded: the line at the bottom says so
    expect(document.querySelector('.status-bar [role="status"]')!.textContent).toBe(en.dashboard.loadFailed);
    // The failed dashboard falls back to dogs and household
    expect(requestedUrls).toEqual([dashboardUrl, '/api/dogs', '/api/households']);
  });

  it('a dashboard 401 at boot shows the lock screen and sends no /api/dogs or /api/households request without a token', async () => {
    signedInWithCachedDogOnly();
    stubApi({
      '/api/dashboard': () => respond({ error: 'Unauthorized' }, 401),
      '/api/dogs': () => respond({ error: 'Unauthorized' }, 401),
      '/api/households': () => respond({ error: 'Unauthorized' }, 401),
    });

    await renderApp();

    expect(isLockScreenShown()).toBe(true);
    expect(requestedUrls).toEqual([dashboardUrl]);
  });

  it('Settings paints without waiting for logs, then loads the dashboard payload, so the dashboard opened next shows fresh logs', async () => {
    signedInWithCachedDogOnly();
    let answerDashboard: (response: Response) => void = () => {};
    stubApi({ '/api/dashboard': () => new Promise<Response>((resolve) => { answerDashboard = resolve; }) });
    window.history.pushState({}, '', '/settings');

    await renderApp();

    expect(isSkeletonShown()).toBe(false);
    expect(requestedUrls).toEqual([dashboardUrl]);

    answerDashboard(new Response(JSON.stringify(dashboardPayload())));
    await settle();
    await act(async () => {
      window.history.pushState({}, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await settle();

    // No logs were cached: the timeline shows the log from the payload loaded while on Settings
    expect(isTimelineEmpty()).toBe(false);
    expect(requestedUrls).toEqual([dashboardUrl]);
  });

  it('P2: the dashboard paints from /api/dashboard alone, without waiting on /api/dogs or /api/households', async () => {
    signedInWithCachedDogOnly();
    stubApi({
      '/api/dashboard': () => respond(dashboardPayload()),
      '/api/dogs': heldUntilTeardown,
      '/api/households': heldUntilTeardown,
    });

    await renderApp();

    expect(isSkeletonShown()).toBe(false);
    expect(isTimelineEmpty()).toBe(false);
    expect(requestedUrls.filter((url) => url.startsWith('/api/dogs') || url.startsWith('/api/households'))).toEqual([]);
  });

  it('N1 + P3: one return to the app (visibilitychange, focus, pageshow) makes one /api/dashboard request and shows its logs', async () => {
    signedInWithCachedDogOnly();
    let dashboardAnswers = 0;
    // The boot sees no logs; a log made on another phone is there on the return
    stubApi({ '/api/dashboard': () => respond(dashboardPayload(dashboardAnswers++ === 0 ? [] : [recentPee()])) });
    await renderApp();
    expect(isTimelineEmpty()).toBe(true);
    requestedUrls = [];

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('pageshow'));
    });
    await settle();

    expect(requestedUrls).toEqual([dashboardUrl]);
    expect(isTimelineEmpty()).toBe(false);
  });

  it('C2: a return to the app whose stored dog is gone shows the first dog of the refreshed list with its logs: one more /api/dashboard, no /api/activities', async () => {
    const removedPuppy: PuppyProfile = { ...puppy, id: 'pup-removed', name: 'Gone' };
    setAuthToken('app-session');
    setStoredAuthUser(owner);
    setStoredPuppies([removedPuppy]);
    setActivePuppyId(removedPuppy.id);
    let dashboardAnswers = 0;
    stubApi({
      // Like the server: the logs of the requested dog only
      '/api/dashboard': (url) => {
        if (dashboardAnswers++ === 0) return respond({ error: 'Failed to fetch dashboard payload' }, 500);
        const requestedPuppyId = new URL(url, 'http://localhost').searchParams.get('puppyId');
        return respond(dashboardPayload([recentPee()].filter((activity) => !requestedPuppyId || activity.puppyId === requestedPuppyId)));
      },
      '/api/dogs': () => respond({ error: 'Internal server error' }, 500),
      '/api/households': () => respond({ error: 'Internal server error' }, 500),
    });
    await renderApp();
    requestedUrls = [];

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await settle();

    expect(requestedUrls).toEqual(['/api/dashboard?puppyId=pup-removed&days=14', dashboardUrl]);
    expect(isTimelineEmpty()).toBe(false);
    expect(getActivePuppyId()).toBe(puppy.id);
  });

  it('a return to the app keeps the selected second dog', async () => {
    const secondPuppy: PuppyProfile = { ...puppy, id: 'pup-2', name: 'Second' };
    setAuthToken('app-session');
    setStoredAuthUser(owner);
    setStoredPuppies([puppy, secondPuppy]);
    setActivePuppyId(secondPuppy.id);
    stubApi({ '/api/dashboard': () => respond({ ...dashboardPayload([]), puppies: [puppy, secondPuppy] }) });
    await renderApp();

    for (let round = 0; round < 2; round += 1) {
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await settle();
    }

    expect(requestedUrls.every((url) => url === '/api/dashboard?puppyId=pup-2&days=14')).toBe(true);
    expect(getActivePuppyId()).toBe('pup-2');
  });

  it('a malformed dashboard answer on a return to the app is swallowed, not an unhandled rejection', async () => {
    signedInWithCachedDogOnly();
    let dashboardAnswers = 0;
    stubApi({ '/api/dashboard': () => (dashboardAnswers++ === 0 ? respond(dashboardPayload()) : respond(null)) });
    await renderApp();
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await settle();
    process.off('unhandledRejection', unhandled);

    expect(unhandled).not.toHaveBeenCalled();
  });

  it('F3: after a first Google sign-in, /api/dashboard is called and the logs are shown', async () => {
    stubApi({
      '/api/auth/session': () => respond({ sessionToken: 'app-session', user: owner }),
      '/api/dashboard': () => respond(dashboardPayload()),
      '/api/dogs': () => respond([puppy]),
      '/api/households': () => respond({ caretakers: [] }),
    });

    await renderApp();
    await act(async () => document.getElementById('sign-in')!.click());
    await settle();

    expect(requestedUrls).toContain('/api/dashboard?days=14');
    expect(isSkeletonShown()).toBe(false);
    expect(isTimelineEmpty()).toBe(false);
  });

  it('F3: a first Google sign-in whose dashboard request fails falls back to dogs and household, so an owner never sees the register-a-dog card', async () => {
    stubApi({
      '/api/auth/session': () => respond({ sessionToken: 'app-session', user: owner }),
      '/api/dashboard': () => respond({ error: 'Failed to fetch dashboard payload' }, 500),
      '/api/dogs': () => respond([puppy]),
      '/api/households': () => respond({ caretakers: [] }),
    });

    await renderApp();
    await act(async () => document.getElementById('sign-in')!.click());
    await settle();

    // No dog at boot, and no dashboard to bring its logs: the dog's own load fetches them
    expect(requestedUrls).toEqual([
      '/api/auth/session', '/api/dashboard?days=14', '/api/dogs', '/api/households',
      '/api/activities?puppyId=pup-1&days=14&limit=300', '/api/activities?puppyId=pup-1&type=weight', '/api/activities?puppyId=pup-1&type=medication',
    ]);
    expect(document.body.textContent).not.toContain(en.dashboard.welcomeTitle);
  });

  // UX review 2026-12-13: a failed load with no dog kept on the phone said "Welcome to PupPace – Add a dog" to an owner of dogs
  it('a failed load with no dog kept on the phone shows an error card whose Retry loads the dashboard again, never "Add a dog"', async () => {
    setAuthToken('app-session');
    setStoredAuthUser(owner);
    let isServerUp = false;
    stubApi({
      '/api/dashboard': () => (isServerUp ? respond(dashboardPayload()) : respond({ error: 'Failed to fetch dashboard payload' }, 500)),
      '/api/dogs': () => respond({ error: 'Internal server error' }, 500),
      '/api/households': () => respond({ error: 'Internal server error' }, 500),
    });
    await renderApp();

    expect(document.querySelector('h1')!.textContent).toBe(en.dashboard.loadErrorTitle);
    expect(document.body.textContent).not.toContain(en.dashboard.welcomeTitle);
    expect(document.body.textContent).not.toContain(en.dashboard.registerDog);
    // The card says it: no second line at the bottom
    expect(document.querySelector('.status-bar')).toBeNull();

    isServerUp = true;
    requestedUrls = [];
    const retry = [...document.querySelectorAll('button')].find((button) => button.textContent === en.potty.retry)!;
    await act(async () => retry.click());
    await settle();

    expect(requestedUrls).toEqual(['/api/dashboard?days=14']);
    expect(document.body.textContent).not.toContain(en.dashboard.loadErrorTitle);
    expect(document.querySelector('h1')!.textContent).toBe(puppy.name);
  });

  it('a failed load (not offline) with logs kept on the phone says when they were loaded, in the line at the bottom', async () => {
    signedInWithCachedDogOnly();
    setStoredRecentActivities(puppy.id, [recentPee()]);
    stubApi({
      '/api/dashboard': () => respond({ error: 'Failed to fetch dashboard payload' }, 500),
      '/api/dogs': () => respond({ error: 'Internal server error' }, 500),
      '/api/households': () => respond({ error: 'Internal server error' }, 500),
    });
    await renderApp();

    expect(document.querySelector('.status-bar [role="status"]')!.textContent).toMatch(/^Couldn't load, data from \d\d:\d\d$/);
    // Its logs are here: the feed counts them
    expect(document.body.textContent).toContain(`${en.dashboard.activityFeed} (1)`);
    // Its weigh-ins are never kept on the phone: the weight tile says so, never "No weigh-in yet" with breed-curve figures
    expect(document.body.textContent).toContain(en.health.notLoaded);
    expect(document.body.textContent).not.toContain(en.health.noLogsYet);
  });

  it('a failed dashboard load whose /api/dogs answers no dog shows "Add a dog", not the error card', async () => {
    setAuthToken('app-session');
    setStoredAuthUser(owner);
    stubApi({
      '/api/dashboard': () => respond({ error: 'Failed to fetch dashboard payload' }, 500),
      '/api/dogs': () => respond([]),
      '/api/households': () => respond({ error: 'Internal server error' }, 500),
    });
    await renderApp();

    expect(document.body.textContent).toContain(en.dashboard.registerDog);
    expect(document.body.textContent).not.toContain(en.dashboard.loadErrorTitle);
  });
});

describe('App log state', () => {
  // With a next date: the health summary lists only open next dates
  const testRecord: HealthRecord = { id: 'hr-1', householdId: 'hh-1', puppyId: puppy.id, type: 'vaccination', name: 'Vaccine-T1', date: '2026-09-01', boosterDate: '2030-09-01' };

  it('F4: a refresh after the last health record was deleted removes it from the health summary', async () => {
    signedInWithCachedDogOnly();
    let dashboardAnswers = 0;
    stubApi({ '/api/dashboard': () => respond({ ...dashboardPayload(), healthRecords: dashboardAnswers++ === 0 ? [testRecord] : [] }) });
    await renderApp();
    expect(document.body.textContent).toContain(testRecord.name);

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await settle();

    expect(document.body.textContent).not.toContain(testRecord.name);
  });

  it('F4: the health passport shows only the selected dog\'s weights', async () => {
    const otherPuppy: PuppyProfile = { ...puppy, id: 'pup-2', name: 'Other' };
    const otherWeight: Activity = { id: 'act-w2', puppyId: otherPuppy.id, type: 'weight', timestamp: new Date(Date.now() - 60 * 60 * 1000).toISOString(), loggedBy: 'Owner', weightKg: 33.3 };
    // No dog chosen yet on this device: /api/dashboard sends every dog's logs
    setAuthToken('app-session');
    setStoredAuthUser(owner);
    setStoredPuppies([puppy, otherPuppy]);
    stubApi({ '/api/dashboard': () => respond({ ...dashboardPayload([recentPee(), otherWeight]), puppies: [puppy, otherPuppy] }) });
    window.history.pushState({}, '', '/health-passport');

    await renderApp();
    // The weight card's chart: its title is now a plain "Weight", found elsewhere on the page too
    await settleUntil(() => document.querySelector('svg[role="img"]') !== null);

    expect(document.querySelector('svg[role="img"] title')!.textContent).toContain(en.weightChart.chartTitle.replace('{name}', puppy.name));
    expect(document.body.textContent).not.toContain('33.3 kg');
  });

  it('F5: opening the log form re-renders neither the prediction cards nor the health summary', async () => {
    signedInWithCachedDogOnly();
    stubApi({ '/api/dashboard': () => respond(dashboardPayload()) });
    await renderApp();
    renderCounts.predictorWidget = 0;
    renderCounts.healthSummary = 0;

    await act(async () => document.querySelector<HTMLElement>(`[aria-label="${en.nav.logEvent}"]`)!.click());
    // The form is a lazy chunk: on a slow runner it needs more rounds than settle() gives
    await settleUntil(() => document.getElementById('quicklog-form') !== null);

    expect(document.getElementById('quicklog-form')).not.toBeNull();
    expect(renderCounts).toEqual({ predictorWidget: 0, healthSummary: 0 });
  });

  it('C1: a log tapped while a refresh is in flight stays when the older refresh answer arrives', async () => {
    signedInWithCachedDogOnly();
    let dashboardAnswers = 0;
    let answerRefresh: (response: Response) => void = () => {};
    stubApi({
      '/api/dashboard': () => (dashboardAnswers++ === 0
        ? respond(dashboardPayload([]))
        : new Promise<Response>((resolve) => { answerRefresh = resolve; })),
      '/api/activities': (_url, init) => respond(JSON.parse(String(init!.body)), 201),
    });
    await renderApp();
    expect(isTimelineEmpty()).toBe(true);

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const peeButton = document.querySelector<HTMLButtonElement>(`button[aria-label="${en.potty.peedOutside}"]`)!;
    await act(async () => peeButton.click());
    await settle();
    // The refresh read the logs before the pee was saved
    answerRefresh(new Response(JSON.stringify(dashboardPayload([]))));
    await settle();

    expect(isTimelineEmpty()).toBe(false);
  });

  it('C1: a log saved between two refresh events of one return to the app stays when the refresh sent before the save answers without it', async () => {
    signedInWithCachedDogOnly();
    let dashboardAnswers = 0;
    const heldRefreshes: Array<(response: Response) => void> = [];
    let answerSave: (response: Response) => void = () => {};
    let savedLog: Activity | undefined;
    stubApi({
      '/api/dashboard': () => (dashboardAnswers++ === 0
        ? respond(dashboardPayload([]))
        : new Promise<Response>((resolve) => { heldRefreshes.push(resolve); })),
      '/api/activities': (_url, init) => new Promise<Response>((resolve) => {
        savedLog = JSON.parse(String(init!.body));
        answerSave = resolve;
      }),
    });
    await renderApp();

    const peeButton = document.querySelector<HTMLButtonElement>(`button[aria-label="${en.potty.peedOutside}"]`)!;
    await act(async () => peeButton.click());
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    answerSave(new Response(JSON.stringify(savedLog), { status: 201 }));
    await settle();
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await settle();
    // The refresh sent while the save was in flight read the logs without the pee; one sent after it sees the pee
    heldRefreshes[0](new Response(JSON.stringify(dashboardPayload([]))));
    heldRefreshes.slice(1).forEach((answer) => answer(new Response(JSON.stringify(dashboardPayload([savedLog!])))));
    await settle();

    expect(isTimelineEmpty()).toBe(false);
  });

  // Owner decision 2026-10-15: a dog with no gram goal may log a meal without grams (stored as null, never 0)
  it('a dog with no gram goal: "Feed meal now" saves a meal with the grams box left empty', async () => {
    const noGoalPuppy: PuppyProfile = { ...puppy, dailyFoodGramGoal: 0 };
    setAuthToken('app-session');
    setStoredAuthUser(owner);
    setStoredPuppies([noGoalPuppy]);
    setActivePuppyId(noGoalPuppy.id);
    const posted: Array<Record<string, unknown>> = [];
    stubApi({
      '/api/dashboard': () => respond({ ...dashboardPayload([]), puppies: [noGoalPuppy] }),
      '/api/activities': (_url, init) => {
        posted.push(JSON.parse(String(init!.body)));
        return respond(posted.at(-1), 201);
      },
    });
    await renderApp();

    await act(async () => [...document.querySelectorAll('button')].find((button) => button.textContent === en.dashboard.feedMealNow)!.click());
    await settleUntil(() => document.getElementById('quicklog-quantity-grams') !== null);
    expect((document.getElementById('quicklog-quantity-grams') as HTMLInputElement).value).toBe('');
    await act(async () => document.querySelector<HTMLButtonElement>('button[form="quicklog-form"]')!.click());
    await settle();

    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ type: 'food', puppyId: noGoalPuppy.id });
    expect(posted[0]).not.toHaveProperty('quantityGrams');
  });

  it('14: a meal dated later today counts neither in today\'s grams nor in today\'s meals', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date('2026-10-14T08:00:00.000Z'));
    signedInWithCachedDogOnly();
    const laterMeal: Activity = { id: 'act-meal', puppyId: puppy.id, type: 'food', timestamp: '2026-10-14T12:00:00.000Z', loggedBy: 'Owner', quantityGrams: 150 };
    stubApi({ '/api/dashboard': () => respond(dashboardPayload([recentPee(), laterMeal])) });

    await renderApp();

    expect(document.body.textContent).toContain('0\u00a0g / 200\u00a0g (0/3)');
  });

  // Owner decision 2026-10-15: the server gives an account without a linked badge one on its first log
  describe('an account with no linked badge', () => {
    const ownBadge = { id: 'c-auto', name: 'Owner', role: 'Member', color: '#EC4899', email: 'owner@example.com' };
    const loggedByLine = () => document.getElementById('quicklog-logged-by')?.textContent;

    async function openLogForm() {
      await act(async () => document.querySelector<HTMLElement>(`[aria-label="${en.nav.logEvent}"]`)!.click());
      await settleUntil(() => loggedByLine() !== undefined);
    }

    async function logPeeThenOpenForm() {
      await renderApp();
      const peeButton = document.querySelector<HTMLButtonElement>(`button[aria-label="${en.potty.peedOutside}"]`)!;
      await act(async () => peeButton.click());
      await settle();
      await openLogForm();
    }

    it('after its first log reloads the badges, so the log form reads "Logged by" its new badge', async () => {
      signedInWithCachedDogOnly();
      setStoredAuthUser({ ...owner, name: 'Owner Fullname' });
      stubApi({
        '/api/dashboard': () => respond(dashboardPayload([])),
        '/api/activities': (_url, init) => respond({ ...JSON.parse(String(init!.body)), loggedBy: 'Owner' }, 201),
        '/api/households': () => respond({ household: { id: 'hh-1', name: 'Family Pack' }, caretakers: [ownBadge] }),
      });

      await logPeeThenOpenForm();

      expect(requestedUrls).toContain('/api/households');
      expect(loggedByLine()).toBe(en.potty.loggedBy.replace('{name}', 'Owner'));
    });

    it('a first log saved from the log form also reloads the badges', async () => {
      signedInWithCachedDogOnly();
      setStoredAuthUser({ ...owner, name: 'Owner Fullname' });
      stubApi({
        '/api/dashboard': () => respond(dashboardPayload([])),
        '/api/activities': (_url, init) => respond({ ...JSON.parse(String(init!.body)), loggedBy: 'Owner' }, 201),
        '/api/households': () => respond({ household: { id: 'hh-1', name: 'Family Pack' }, caretakers: [ownBadge] }),
      });
      await renderApp();
      await openLogForm();
      expect(loggedByLine()).toBe(en.potty.loggedBy.replace('{name}', 'Owner Fullname'));

      await act(async () => document.querySelector<HTMLButtonElement>('button[type="submit"][form="quicklog-form"]')!.click());
      await settleUntil(() => loggedByLine() === undefined && requestedUrls.includes('/api/households'));
      await openLogForm();

      expect(requestedUrls).toContain('/api/households');
      expect(loggedByLine()).toBe(en.potty.loggedBy.replace('{name}', 'Owner'));
    });

    it('reloads the badges even when the new badge has the account name', async () => {
      signedInWithCachedDogOnly();
      stubApi({
        '/api/dashboard': () => respond(dashboardPayload([])),
        '/api/activities': (_url, init) => respond({ ...JSON.parse(String(init!.body)), loggedBy: 'Owner' }, 201),
        '/api/households': () => respond({ household: { id: 'hh-1', name: 'Family Pack' }, caretakers: [ownBadge] }),
      });

      await logPeeThenOpenForm();

      expect(requestedUrls).toContain('/api/households');
    });

    it('an account with a linked badge reloads nothing after a log', async () => {
      signedInWithCachedDogOnly();
      setStoredAuthUser({ ...owner, name: 'Owner Fullname' });
      stubApi({
        '/api/dashboard': () => respond({ ...dashboardPayload([]), caretakers: [ownBadge] }),
        '/api/activities': (_url, init) => respond(JSON.parse(String(init!.body)), 201),
      });

      await logPeeThenOpenForm();

      expect(requestedUrls).not.toContain('/api/households');
      expect(loggedByLine()).toBe(en.potty.loggedBy.replace('{name}', 'Owner'));
    });
  });
});

/** The dashboard answers; each POST is refused as by a phone with no signal until `isOnline` is set. */
function stubOfflineSaves(connection: { isOnline: boolean }) {
  const posted: Activity[] = [];
  stubApi({
    '/api/dashboard': () => respond(dashboardPayload([])),
    '/api/activities': (_url, init) => {
      posted.push(JSON.parse(String(init!.body)));
      return connection.isOnline ? respond(posted.at(-1), 201) : Promise.reject(new TypeError('Load failed'));
    },
  });
  return posted;
}

/**
 * Layout-shift hunt 2026-10-20: above the cards, the offline and "not sent" lines moved the whole page when they came or went.
 * In a bar stuck to the bottom of the screen, after the page, they take no room above anything.
 */
function expectInBottomBar(line: Element) {
  const bar = line.closest('.sticky');
  expect(bar?.className ?? 'no sticky bar').toMatch(/\bbottom-/);
  const lastCard = [...document.querySelectorAll('main h2, main h3')].at(-1)!;
  expect(bar!.compareDocumentPosition(lastCard) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
}

/** The feed's day card for today: its header button opens and closes it. */
const todayHeader = () => [...document.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].find((button) => button.textContent!.includes(en.dashboard.today))!;

/** Opens today's day card in the feed, as a tap on its header does. */
async function openToday() {
  if (todayHeader().getAttribute('aria-expanded') === 'false') await act(async () => todayHeader().click());
}

/** Picks a dog in the top bar's dog menu. */
async function pickDog(name: string) {
  await act(async () => document.querySelector<HTMLButtonElement>('header button[aria-haspopup="listbox"]')!.click());
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent!.startsWith(name))!.click());
  await settle();
}

async function tapPeeOutside() {
  await act(async () => document.querySelector<HTMLButtonElement>(`button[aria-label="${en.potty.peedOutside}"]`)!.click());
  await settle();
}

// Backlog item 5: a quick log tapped with no signal used to vanish, so its real time had to be typed again by hand
describe('a quick log that could not be saved', () => {
  const isMarkedNotSaved = () => document.body.textContent!.includes(en.potty.notSaved);
  // The feed rows' Retry (the amber line above the cards has its own)
  const retryButtons = () => [...document.querySelectorAll<HTMLButtonElement>('.group button')].filter((button) => button.textContent === en.potty.retry);

  it('stays in the feed marked "not saved"; Retry sends it again under the same id and clears the mark', async () => {
    signedInWithCachedDogOnly();
    const connection = { isOnline: false };
    const posted = stubOfflineSaves(connection);
    const danger = vi.spyOn(toast, 'danger');
    await renderApp();

    await tapPeeOutside();
    await openToday();
    expect(danger.mock.calls.map(([message]) => message)).toEqual([en.toasts.offline]);
    expect(isMarkedNotSaved()).toBe(true);

    connection.isOnline = true;
    await act(async () => retryButtons()[0].click());
    await settle();

    expect(posted).toHaveLength(2);
    expect(posted[1].id).toBe(posted[0].id);
    expect(isMarkedNotSaved()).toBe(false);
    expect(isTimelineEmpty()).toBe(false);
  });

  // Layout-shift hunt 2026-10-20: its day opened by itself on the failure and closed on the save, moving the whole page
  it('leaves the days as they were: the failure closes none, a Retry that works closes none', async () => {
    signedInWithCachedDogOnly();
    const connection = { isOnline: false };
    stubOfflineSaves(connection);
    await renderApp();

    await tapPeeOutside();
    // Today starts open, and the failure leaves it so
    expect(todayHeader().getAttribute('aria-expanded')).toBe('true');
    // Closed by hand, its header says it holds one
    await act(async () => todayHeader().click());
    expect(todayHeader().textContent).toContain('1 not sent');

    await openToday();
    connection.isOnline = true;
    await act(async () => retryButtons()[0].click());
    await settle();

    expect(isMarkedNotSaved()).toBe(false);
    expect(todayHeader().getAttribute('aria-expanded')).toBe('true');
  });

  it('a Retry that fails again keeps the mark', async () => {
    signedInWithCachedDogOnly();
    stubOfflineSaves({ isOnline: false });
    await renderApp();

    await tapPeeOutside();
    await openToday();
    await act(async () => retryButtons()[0].click());
    await settle();

    expect(isMarkedNotSaved()).toBe(true);
  });

  it('Retry keeps the row in view: marked while the request runs, then shown saved', async () => {
    signedInWithCachedDogOnly();
    const posted: Activity[] = [];
    let answerRetry: (response: Response) => void = () => {};
    stubApi({
      '/api/dashboard': () => respond(dashboardPayload([])),
      '/api/activities': (_url, init) => {
        posted.push(JSON.parse(String(init!.body)));
        return posted.length === 1 ? Promise.reject(new TypeError('Load failed')) : new Promise<Response>((resolve) => { answerRetry = resolve; });
      },
    });
    await renderApp();
    await tapPeeOutside();
    await openToday();

    await act(async () => retryButtons()[0].click());
    await settle();
    expect(isMarkedNotSaved()).toBe(true);
    expect(retryButtons()).toHaveLength(1);

    await act(async () => answerRetry(new Response(JSON.stringify(posted[1]), { status: 201 })));
    await settle();
    expect(isMarkedNotSaved()).toBe(false);
    expect(document.querySelector('[aria-label^="Delete pee "]')).not.toBeNull();
  });

  it('the red message carries Retry too, since the marked row may be off screen', async () => {
    signedInWithCachedDogOnly();
    const connection = { isOnline: false };
    const posted = stubOfflineSaves(connection);
    const danger = vi.spyOn(toast, 'danger');
    await renderApp();
    await tapPeeOutside();

    const [message, options] = danger.mock.calls[0];
    expect(message).toBe(en.toasts.offline);
    expect(options?.actionProps?.children).toBe(en.potty.retry);

    connection.isOnline = true;
    await act(async () => (options!.actionProps!.onPress as () => void)());
    await settle();

    expect(posted.map((post) => post.id)).toEqual([posted[0].id, posted[0].id]);
    expect(isMarkedNotSaved()).toBe(false);
  });

  it('a server error says "Not saved, try again.", never "changes reverted": the log is kept', async () => {
    signedInWithCachedDogOnly();
    stubApi({
      '/api/dashboard': () => respond(dashboardPayload([])),
      '/api/activities': () => respond({ error: 'Internal server error' }, 500),
    });
    const danger = vi.spyOn(toast, 'danger');
    await renderApp();
    await tapPeeOutside();
    await openToday();

    expect(danger.mock.calls.map(([message]) => message)).toEqual([en.potty.saveFailed]);
    expect(isMarkedNotSaved()).toBe(true);
  });

  it('a second tap within 5 s is still a double tap: one POST, one marked row', async () => {
    signedInWithCachedDogOnly();
    const posted = stubOfflineSaves({ isOnline: false });
    const warning = vi.spyOn(toast, 'warning');
    await renderApp();

    await tapPeeOutside();
    await tapPeeOutside();
    await openToday();

    expect(posted).toHaveLength(1);
    expect(warning).toHaveBeenCalledWith(en.toasts.alreadyLogged);
    expect(retryButtons()).toHaveLength(1);
  });

  it('a return to the app keeps it', async () => {
    signedInWithCachedDogOnly();
    stubOfflineSaves({ isOnline: false });
    await renderApp();
    await tapPeeOutside();
    await openToday();

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await settle();

    expect(isMarkedNotSaved()).toBe(true);
  });

  // App review 2026-10-16, decision 8: once its toast closed, a failed log looked saved; its mark was 2 screens down
  describe('the amber line at the bottom of the screen', () => {
    const unsentLine = () => [...document.querySelectorAll('[role="status"]')].find((status) => /not sent/.test(status.textContent!))?.parentElement ?? null;
    const lineButton = (label: string) => [...unsentLine()!.querySelectorAll('button')].find((button) => button.textContent === label)!;
    const tapPoopOutside = async () => {
      await act(async () => document.querySelector<HTMLButtonElement>(`button[aria-label="${en.potty.poopedOutside}"]`)!.click());
      await settle();
    };

    it('counts the logs not sent, in a bar stuck to the bottom of the screen; its Retry sends them all again and the line goes', async () => {
      signedInWithCachedDogOnly();
      const connection = { isOnline: false };
      const posted = stubOfflineSaves(connection);
      await renderApp();

      await tapPeeOutside();
      expect(unsentLine()!.textContent).toContain('1 not sent');
      await tapPoopOutside();
      expect(unsentLine()!.textContent).toContain('2 not sent');
      expectInBottomBar(unsentLine()!);

      connection.isOnline = true;
      await act(async () => lineButton(en.potty.retry).click());
      await settle();

      expect(posted.slice(2).map((post) => post.id).sort()).toEqual(posted.slice(0, 2).map((post) => post.id).sort());
      expect(unsentLine()).toBeNull();
      expect(isMarkedNotSaved()).toBe(false);
    });

    // Review 2026-10-16: one tap, 4 px from Retry, dropped every log not sent, with no way back
    const dialogButton = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((button) => button.textContent === label);

    it('its Discard of 2 logs asks first; confirmed, it drops them all and sends nothing', async () => {
      signedInWithCachedDogOnly();
      const posted = stubOfflineSaves({ isOnline: false });
      await renderApp();
      await tapPeeOutside();
      await tapPoopOutside();

      const clearToasts = vi.spyOn(toast, 'clear');
      await act(async () => lineButton(en.potty.discard).click());
      await settle();
      expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Discard 2 activities not sent?');
      expect(unsentLine()!.textContent).toContain('2 not sent');
      // Their "not saved" toasts, at the bottom like the dialog on a phone, would cover its buttons
      expect(clearToasts).toHaveBeenCalled();

      await act(async () => dialogButton(en.potty.discard)!.click());
      await settle();

      expect(posted).toHaveLength(2);
      expect(unsentLine()).toBeNull();
      expect(isTimelineEmpty()).toBe(true);
    });

    it('its Discard of the one log shown below drops it at once, as the row\'s Discard does', async () => {
      signedInWithCachedDogOnly();
      stubOfflineSaves({ isOnline: false });
      await renderApp();
      await tapPeeOutside();

      await act(async () => lineButton(en.potty.discard).click());
      await settle();

      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(unsentLine()).toBeNull();
      expect(isTimelineEmpty()).toBe(true);
    });

    it('counts a log kept through a dog switch; on the other dog\'s screen, Discard asks first, and Cancel keeps it', async () => {
      signedInWithCachedDogOnly();
      const second: PuppyProfile = { ...puppy, id: 'pup-2', name: 'Second' };
      setStoredPuppies([puppy, second]);
      stubApi({
        '/api/dashboard': () => respond({ ...dashboardPayload([]), puppies: [puppy, second] }),
        '/api/activities': (_url, init) => (init?.method === 'POST' ? Promise.reject(new TypeError('Load failed')) : respond([])),
      });
      await renderApp();
      await tapPeeOutside();

      await pickDog('Second');
      expect(unsentLine()!.textContent).toContain('1 not sent');
      expect(isMarkedNotSaved()).toBe(false);

      await act(async () => lineButton(en.potty.discard).click());
      await settle();
      expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Discard 1 activity not sent?');
      await act(async () => dialogButton(en.potty.cancel)!.click());
      await settle();

      expect(unsentLine()!.textContent).toContain('1 not sent');
      await pickDog('Rex');
      await openToday();
      expect(isMarkedNotSaved()).toBe(true);
    });

    // Review 2026-10-20: the offline line and this one, stacked, made a 116 px bar over the cards
    it('offline, one line says both, the time of the data and the count, beside Retry and Discard', async () => {
      signedInWithCachedDogOnly();
      setStoredRecentActivities(puppy.id, [recentPee()]);
      const offline = () => Promise.reject(new TypeError('Load failed'));
      stubApi({ '/api/dashboard': offline, '/api/dogs': offline, '/api/households': offline, '/api/activities': offline });
      await renderApp();
      await tapPeeOutside();

      const statuses = [...document.querySelector('main > .sticky')!.querySelectorAll('[role="status"]')].map((status) => status.textContent);
      expect(statuses).toEqual([expect.stringMatching(/^Offline, data from \d\d:\d\d1 not sent$/)]);
      expect([...unsentLine()!.querySelectorAll('button')].map((button) => button.textContent)).toEqual([en.potty.retry, en.potty.discard]);
    });

    it('says it in French, short enough for one line at 320 px: "1 non envoyé"', async () => {
      signedInWithCachedDogOnly();
      localStorage.setItem('puppace_lang_v1', 'fr');
      stubOfflineSaves({ isOnline: false });
      await renderApp();
      await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Pipi dehors"]')!.click());
      await settle();

      expect(document.querySelector('.status-bar')!.textContent).toContain('1 non envoyé');
      expect(document.body.textContent).not.toContain('enregistrement non envoyé');
    });
  });

  it('Discard removes it and sends nothing', async () => {
    signedInWithCachedDogOnly();
    const posted = stubOfflineSaves({ isOnline: false });
    await renderApp();
    await tapPeeOutside();
    await openToday();

    await act(async () => document.querySelector<HTMLElement>(`[aria-label="${en.potty.discard}"]`)!.click());
    await settle();

    expect(posted).toHaveLength(1);
    expect(isTimelineEmpty()).toBe(true);
  });
});

// Backlog item 5: the log form closed before the save was answered, so a failed save lost what was typed
describe('a log form whose save fails', () => {
  const notesBox = () => document.getElementById('quicklog-notes') as HTMLInputElement | null;
  const alertText = () => document.querySelector('[role="alert"]')?.textContent;

  async function typeNotes(text: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(notesBox(), text);
      notesBox()!.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  async function openLogForm() {
    await act(async () => document.querySelector<HTMLElement>(`[aria-label="${en.nav.logEvent}"]`)!.click());
    await settleUntil(() => notesBox() !== null);
  }

  async function pressSave() {
    await act(async () => document.querySelector<HTMLButtonElement>('button[form="quicklog-form"]')!.click());
    await settle();
  }

  it('stays open with what was typed; Save again sends the same log under the same id and closes it', async () => {
    signedInWithCachedDogOnly();
    const connection = { isOnline: false };
    const posted = stubOfflineSaves(connection);
    await renderApp();
    await openLogForm();
    await typeNotes('by the door');

    await pressSave();
    expect(notesBox()?.value).toBe('by the door');
    expect(alertText()).toBe(en.potty.saveFailed);

    connection.isOnline = true;
    await pressSave();
    expect(posted.map((post) => post.id)).toEqual([posted[0].id, posted[0].id]);
    expect(notesBox()).toBeNull();
  });

  it('a Save the double-tap guard ignores closes the form, as before ("Already logged")', async () => {
    signedInWithCachedDogOnly();
    const posted = stubOfflineSaves({ isOnline: true });
    const warning = vi.spyOn(toast, 'warning');
    await renderApp();
    await tapPeeOutside();
    await openLogForm();

    await pressSave();

    expect(warning).toHaveBeenCalledWith(en.toasts.alreadyLogged);
    expect(posted).toHaveLength(1);
    expect(notesBox()).toBeNull();
  });

  it('an edit the server does not take keeps the edit form open with the edited note', async () => {
    signedInWithCachedDogOnly();
    stubApi({
      '/api/dashboard': () => respond(dashboardPayload()),
      '/api/activities': () => Promise.reject(new TypeError('Load failed')),
    });
    await renderApp();
    await openToday();
    await act(async () => document.querySelector<HTMLElement>('[aria-label^="Edit "]')!.click());
    await settleUntil(() => notesBox() !== null);
    await typeNotes('edited');

    await pressSave();

    expect(notesBox()?.value).toBe('edited');
    expect(alertText()).toBe(en.potty.saveFailed);
  });
});

// Backlog item 5: an app opened with no connection showed cached cards and predictions with no sign they were old
describe('a dashboard that cannot be reached', () => {
  it('says "Offline, data from HH:mm" with the time of the logs it shows, until a load works again', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    // 09:15 in Paris: the last load that worked, before the app was closed
    vi.setSystemTime(new Date('2026-10-14T07:15:00.000Z'));
    signedInWithCachedDogOnly();
    const connection = { isOnline: true };
    stubApi({ '/api/dashboard': () => (connection.isOnline ? respond(dashboardPayload()) : Promise.reject(new TypeError('Load failed'))) });
    await renderApp();
    expect(document.body.textContent).not.toContain('Offline');
    await act(async () => root!.unmount());

    // Opened again at 11:40 with no signal
    vi.setSystemTime(new Date('2026-10-14T09:40:00.000Z'));
    connection.isOnline = false;
    clearApiCache();
    await renderApp();
    expect(document.body.textContent).toContain('Offline, data from 09:15');
    expectInBottomBar([...document.querySelectorAll('[role="status"]')].find((status) => status.textContent!.startsWith('Offline'))!);

    connection.isOnline = true;
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await settle();
    expect(document.body.textContent).not.toContain('Offline');
  });
});


// Carnet review 2026-10-16, phase 3: the passport never reads "nothing recorded" while it waits, and says when it is offline
describe('the health passport while its data loads', () => {
  const isPassportBusy = () => document.querySelector('[aria-busy="true"]')?.textContent === en.common.loading;

  it('shows skeletons until the first dashboard answer, then the records', async () => {
    signedInWithCachedDogOnly();
    let answerDashboard: (response: Response) => void = () => {};
    stubApi({
      '/api/dashboard': () => new Promise<Response>((resolve) => {
        answerDashboard = resolve;
        heldResponses.push(() => resolve(new Response('{}', { status: 503 })));
      }),
    });
    window.history.pushState({}, '', '/health-passport');

    await renderApp();
    await settleUntil(isPassportBusy);
    expect(isPassportBusy()).toBe(true);
    expect(document.body.textContent).not.toMatch(/\(0\)/);

    answerDashboard(new Response(JSON.stringify(dashboardPayload())));
    await settleUntil(() => !isPassportBusy());
    expect(document.body.textContent).toContain(`${en.health.vaccinations} (0)`);
  });

  // No health records kept on the phone yet (a first open) and no answer: the passport cannot know what is due
  const expectNoMadeUpState = () => {
    const text = document.body.textContent!;
    expect(text).not.toContain(en.health.nothingDue);
    expect(text).not.toMatch(/\(0\)/);
    expect(text).not.toContain('No weigh-in yet');
  };
  const overdueRabies: HealthRecord = {
    id: 'hr-rabies', householdId: 'hh-1', puppyId: puppy.id, type: 'vaccination',
    name: 'Rage (Eurican LR / Nobivac Rabies / Versiguard / Rabisin)', date: '2025-01-10', boosterDate: '2026-01-10',
  };

  it('offline: "Offline, data from HH:mm", then one line saying the health book is unavailable', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    // The last load that worked, at 09:15 in Paris; opened again at 11:40 with no signal
    vi.setSystemTime(new Date('2026-10-14T07:15:00.000Z'));
    signedInWithCachedDogOnly();
    setStoredRecentActivities(puppy.id, [recentPee()]);
    vi.setSystemTime(new Date('2026-10-14T09:40:00.000Z'));
    const offline = () => Promise.reject(new TypeError('Load failed'));
    stubApi({ '/api/dashboard': offline, '/api/health-records': offline, '/api/dogs': offline, '/api/households': offline });
    window.history.pushState({}, '', '/health-passport');

    await renderApp();
    await settleUntil(() => document.body.textContent!.includes(en.health.recordsUnavailable));

    expect(document.body.textContent).toContain('Offline, data from 09:15');
    expect(document.body.textContent).toContain(en.health.recordsUnavailable);
    expectNoMadeUpState();
  });

  it('a dashboard 500: skeletons while the passport loads its records itself, then the records', async () => {
    signedInWithCachedDogOnly();
    let answerRecords: (response: Response) => void = () => {};
    stubApi({
      '/api/dashboard': () => respond({ error: 'Failed to fetch dashboard payload' }, 500),
      '/api/health-records': () => new Promise<Response>((resolve) => {
        answerRecords = resolve;
        heldResponses.push(() => resolve(new Response('{}', { status: 503 })));
      }),
    });
    window.history.pushState({}, '', '/health-passport');

    await renderApp();
    await settleUntil(() => requestedUrls.includes('/api/health-records?puppyId=pup-1') && document.body.textContent!.includes(en.nav.carnetDeSante));
    expect(isPassportBusy()).toBe(true);
    expectNoMadeUpState();

    answerRecords(new Response(JSON.stringify([overdueRabies])));
    await settleUntil(() => !isPassportBusy());
    const toDoLine = [...document.querySelectorAll('h2, h3')].find((title) => title.textContent === en.health.toDo)!.closest('section')!.querySelector('li')!;
    expect(toDoLine.textContent).toMatch(new RegExp(`^Rabies.*${en.potty.overdue}${en.health.markDone}$`));
  });

  it('a dashboard 500 and no records either: the line says so, with no offline line to explain it', async () => {
    signedInWithCachedDogOnly();
    stubApi({
      '/api/dashboard': () => respond({ error: 'Failed to fetch dashboard payload' }, 500),
      '/api/health-records': () => respond({ error: 'Internal server error' }, 500),
    });
    window.history.pushState({}, '', '/health-passport');

    await renderApp();
    await settleUntil(() => document.body.textContent!.includes(en.health.recordsUnavailable));

    expect(document.body.textContent).toContain(en.health.recordsUnavailable);
    expect(document.body.textContent).not.toContain('Offline');
    expectNoMadeUpState();
  });

  it('a stored dog that is gone: skeletons until the answer for the first dog, which carries the records', async () => {
    const removedPuppy: PuppyProfile = { ...puppy, id: 'pup-removed', name: 'Gone' };
    signedInWithCachedDogOnly();
    setStoredPuppies([removedPuppy]);
    setActivePuppyId(removedPuppy.id);
    // Its logs kept on the phone: the app opens on the passport at once, before any answer
    setStoredRecentActivities(removedPuppy.id, [{ ...recentPee(), puppyId: removedPuppy.id }]);
    let answerSecond: (response: Response) => void = () => {};
    stubApi({
      '/api/dashboard': (url) => (url.includes('pup-removed')
        ? respond(dashboardPayload())
        : new Promise<Response>((resolve) => {
          answerSecond = resolve;
          heldResponses.push(() => resolve(new Response('{}', { status: 503 })));
        })),
    });
    window.history.pushState({}, '', '/health-passport');

    await renderApp();
    await settleUntil(() => requestedUrls.includes(dashboardUrl) && document.body.textContent!.includes(en.nav.carnetDeSante));
    expect(isPassportBusy()).toBe(true);
    expectNoMadeUpState();

    answerSecond(new Response(JSON.stringify({ ...dashboardPayload(), healthRecords: [overdueRabies] })));
    await settleUntil(() => !isPassportBusy());
    expect(document.body.textContent).toContain(`${en.health.vaccinations} (1)`);
  });

  // Layout-shift hunt 2026-10-20: the To do skeleton (2 short rows) gave way to the records' taller rows, moving the page below it
  it('the dashboard card\'s "To do" paints at once from the records the last answer left on the phone', async () => {
    signedInWithCachedDogOnly();
    let isAnswering = true;
    stubApi({ '/api/dashboard': () => (isAnswering ? respond({ ...dashboardPayload(), healthRecords: [overdueRabies] }) : heldUntilTeardown()) });
    await renderApp();
    await act(async () => root!.unmount());

    // Opened again: the dashboard request is still on its way
    isAnswering = false;
    clearApiCache();
    await renderApp();

    const toDo = [...document.querySelectorAll('h2, h3')].find((title) => title.textContent === en.health.toDo)!.closest('section')!;
    expect(toDo.getAttribute('aria-busy')).toBeNull();
    expect(toDo.querySelector('li')!.textContent).toMatch(new RegExp(`^Rabies.*${en.potty.overdue}${en.health.markDone}$`));
  });

  it('a record deleted in the passport stays deleted in the records kept on the phone', async () => {
    signedInWithCachedDogOnly();
    let isAnswering = true;
    stubApi({
      '/api/dashboard': () => (isAnswering ? respond({ ...dashboardPayload(), healthRecords: [overdueRabies] }) : heldUntilTeardown()),
      '/api/health-records': () => respond({ success: true, deletedId: overdueRabies.id }),
    });
    window.history.pushState({}, '', '/health-passport');
    await renderApp();
    await settleUntil(() => document.querySelector('[aria-label^="Edit Rabies"]') !== null);
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label^="Edit Rabies"]')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('form [aria-label^="Delete Rabies"]')!.click());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent!.trim() === en.common.delete)!.click());
    await settle();
    expect(requestedUrls).toContain(`/api/health-records?id=${overdueRabies.id}`);
    await act(async () => root!.unmount());

    // Opened again on the dashboard: its request is still on its way
    isAnswering = false;
    clearApiCache();
    window.history.pushState({}, '', '/');
    await renderApp();

    const toDo = [...document.querySelectorAll('h2, h3')].find((title) => title.textContent === en.health.toDo)!.closest('section')!;
    expect(toDo.textContent).not.toContain('Rabies');
    expect(toDo.textContent).toContain(en.health.nothingDue);
  });

  it('the dashboard card\'s "To do": busy until the first answer, then unavailable offline, never "nothing due"', async () => {
    signedInWithCachedDogOnly();
    setStoredRecentActivities(puppy.id, [recentPee()]);
    let failDashboard: () => void = () => {};
    stubApi({
      '/api/dashboard': () => new Promise<Response>((resolve, reject) => {
        failDashboard = () => reject(new TypeError('Load failed'));
        heldResponses.push(() => resolve(new Response('{}', { status: 503 })));
      }),
    });

    await renderApp();
    const toDo = () => [...document.querySelectorAll('h2, h3')].find((title) => title.textContent === en.health.toDo)!.closest('section')!;
    expect(toDo().getAttribute('aria-busy')).toBe('true');
    expect(toDo().textContent).not.toContain(en.health.nothingDue);

    failDashboard();
    await settle();
    expect(toDo().getAttribute('aria-busy')).toBeNull();
    expect(toDo().textContent).toContain(en.health.recordsUnavailable);
    expect(toDo().textContent).not.toContain(en.health.nothingDue);
  });
});

// Backlog item 15 (owner default: yes, only while visible)
describe('a screen left open, like a tablet in the kitchen', () => {
  // The session extension sent 3 s after boot is not a dashboard load
  const dashboardRequests = () => requestedUrls.filter((url) => url.startsWith('/api/dashboard'));

  /** Moves the clock minute by minute, as the app's 60 s ticker sees it. */
  async function waitMinutes(minutes: number) {
    for (let minute = 0; minute < minutes; minute += 1) {
      await act(async () => vi.advanceTimersByTime(60_000));
      await settle();
    }
  }

  it('reloads the dashboard once its data is 15 minutes old, so a log made on another phone shows; never while the screen is hidden', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    signedInWithCachedDogOnly();
    let dashboardAnswers = 0;
    stubApi({ '/api/dashboard': () => respond(dashboardPayload(dashboardAnswers++ === 0 ? [] : [recentPee()])) });
    await renderApp();
    requestedUrls = [];

    await waitMinutes(14);
    expect(dashboardRequests()).toEqual([]);
    expect(isTimelineEmpty()).toBe(true);

    await waitMinutes(1);
    expect(dashboardRequests()).toEqual([dashboardUrl]);
    expect(isTimelineEmpty()).toBe(false);

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await waitMinutes(30);
    expect(dashboardRequests()).toEqual([dashboardUrl]);
  });

  it('a return to the app just before the reload is due makes one request: the reload joins it', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    signedInWithCachedDogOnly();
    let dashboardAnswers = 0;
    // The return's request is slow: still running when the reload is due
    stubApi({ '/api/dashboard': () => (dashboardAnswers++ === 0 ? respond(dashboardPayload()) : heldUntilTeardown()) });
    await renderApp();
    requestedUrls = [];

    await act(async () => vi.advanceTimersByTime(14 * 60_000 + 59_000));
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => vi.advanceTimersByTime(1_000));
    await settle();

    expect(dashboardRequests()).toEqual([dashboardUrl]);
  });

  it('a return to the app whose request is still running when the reload is due makes one request, even if it hangs for minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    signedInWithCachedDogOnly();
    let dashboardAnswers = 0;
    stubApi({ '/api/dashboard': () => (dashboardAnswers++ === 0 ? respond(dashboardPayload()) : heldUntilTeardown()) });
    await renderApp();
    requestedUrls = [];

    await act(async () => vi.advanceTimersByTime(14 * 60_000 + 57_000));
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // The reload is due while the return's request is 3 s old: too old to join it
    await act(async () => vi.advanceTimersByTime(3_000));
    await settle();
    await waitMinutes(24);

    expect(dashboardRequests()).toEqual([dashboardUrl]);
  });

  it('a dashboard that keeps failing is retried every 15 minutes, not every minute', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    signedInWithCachedDogOnly();
    let dashboardAnswers = 0;
    stubApi({
      '/api/dashboard': () =>
        dashboardAnswers++ === 0 ? respond(dashboardPayload()) : respond({ error: 'Failed to fetch dashboard payload' }, 500),
    });
    await renderApp();
    requestedUrls = [];

    await waitMinutes(45);

    expect(dashboardRequests()).toEqual([dashboardUrl, dashboardUrl, dashboardUrl]);
  });
});

// Backlog item 20: /api/dashboard sends the owner's deleted dogs; Settings lists them and Restore brings one back
describe('restorable dog delete', () => {
  it("lists the dashboard's deleted dogs in Settings, and Restore puts the dog back in Dog Profiles", async () => {
    signedInWithCachedDogOnly();
    const mia: PuppyProfile = { ...puppy, id: 'pup-2', name: 'Mia' };
    stubApi({
      '/api/dashboard': () => respond({ ...dashboardPayload(), deletedPuppies: [mia] }),
      '/api/dogs': (_url, init) => (init?.method === 'PUT' ? respond({ ...mia, deletedAt: null }) : respond({ error: 'Not found' }, 404)),
    });
    window.history.pushState({}, '', '/settings');
    const restoreButton = () => document.querySelector<HTMLElement>('button[aria-label="Restore Mia"]');

    await renderApp();
    await settleUntil(() => restoreButton() !== null);
    expect(document.body.textContent).toContain(`${en.settings.dogProfiles} (1)`);

    await act(async () => restoreButton()!.click());
    await settle();

    expect(requestedUrls).toContain('/api/dogs?id=pup-2&restore=true');
    expect(restoreButton()).toBeNull();
    expect(document.body.textContent).toContain(`${en.settings.dogProfiles} (2)`);
  });

  it('the owner restores the only dog when every dog is deleted (the dashboard has no dog left)', async () => {
    setAuthToken('app-session');
    setStoredAuthUser(owner);
    stubApi({
      '/api/dashboard': () => respond({ ...dashboardPayload([]), puppies: [], deletedPuppies: [puppy] }),
      '/api/dogs': (_url, init) => (init?.method === 'PUT' ? respond({ ...puppy, deletedAt: null }) : respond({ error: 'Not found' }, 404)),
    });
    window.history.pushState({}, '', '/settings');
    const restoreButton = () => document.querySelector<HTMLElement>('button[aria-label="Restore Rex"]');

    await renderApp();
    await settleUntil(() => restoreButton() !== null);
    await act(async () => restoreButton()!.click());
    await settle();

    expect(requestedUrls).toContain('/api/dogs?id=pup-1&restore=true');
    expect(document.body.textContent).toContain(`${en.settings.dogProfiles} (1)`);
  });

  it("a member's phone drops a cached dog once the dashboard has none left (the owner deleted the last one)", async () => {
    signedInWithCachedDogOnly();
    stubApi({ '/api/dashboard': () => respond({ ...dashboardPayload([]), puppies: [], deletedPuppies: [] }) });

    await renderApp();

    expect(getStoredPuppies()).toEqual([]);
    expect(document.body.textContent).toContain(en.dashboard.welcomeTitle);
  });
});

// App review 2026-10-16, 5.3: the tab title names the screen, in the app language
describe('page title', () => {
  it('follows the screen and the language: "Tableau de bord — PupPace", then "Gestion du foyer — PupPace"', async () => {
    signedInWithCachedDogOnly();
    localStorage.setItem('puppace_lang_v1', 'fr');
    stubApi({ '/api/dashboard': () => respond(dashboardPayload()) });

    await renderApp();
    expect(document.title).toBe('Tableau de bord — PupPace');

    await act(async () => {
      window.history.pushState({}, '', '/settings');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(document.title).toBe('Gestion du foyer — PupPace');
  });

  // AGENTS.md concise labels: 'Profils des chiens (1)' and 'Membres du foyer (3)' were cut at 320 px
  it('in French, the Settings tabs read "Chiens (1)" and "Membres (…)"', async () => {
    signedInWithCachedDogOnly();
    localStorage.setItem('puppace_lang_v1', 'fr');
    stubApi({ '/api/dashboard': () => respond(dashboardPayload()) });
    window.history.pushState({}, '', '/settings');

    await renderApp();
    await settleUntil(() => document.querySelector('button[aria-pressed]') !== null);
    const tabs = [...document.querySelectorAll('button[aria-pressed]')].map((tab) => tab.textContent);
    expect(tabs[0]).toBe('Chiens (1)');
    expect(tabs[1]).toMatch(/^Membres \(\d+\)$/);
  });

  it('in English, the health passport reads "Health passport — PupPace"', async () => {
    signedInWithCachedDogOnly();
    localStorage.setItem('puppace_lang_v1', 'en');
    stubApi({ '/api/dashboard': () => respond(dashboardPayload()) });
    window.history.pushState({}, '', '/health-passport');

    await renderApp();
    expect(document.title).toBe('Health passport — PupPace');
  });
});

// App review 2026-10-16, 5.7: a screen reader's heading list starts with the dog's name
describe('dashboard headings', () => {
  it('one page heading, the dog\'s name, hidden on screen; the cards are headings under it', async () => {
    signedInWithCachedDogOnly();
    stubApi({ '/api/dashboard': () => respond(dashboardPayload()) });

    await renderApp();
    const pageHeadings = [...document.querySelectorAll('h1')];
    expect(pageHeadings.map((heading) => [heading.textContent, heading.className])).toEqual([['Rex', 'sr-only']]);
    expect([...document.querySelectorAll('h2')].map((heading) => heading.textContent)).toEqual(
      expect.arrayContaining([en.potty.nextPee, en.potty.nextPoop, en.potty.nextMeal])
    );
  });
});

// App review 2026-10-16, flow 4: a dog switch blanked the dashboard to the skeleton and the page jumped back to the top
describe('switching dogs', () => {
  const second: PuppyProfile = { ...puppy, id: 'pup-2', name: 'Second' };

  it('keeps the dashboard on screen, dimmed and marked busy, until the second dog\'s logs arrive: never the skeleton', async () => {
    signedInWithCachedDogOnly();
    setStoredPuppies([puppy, second]);
    const heldLogs: Array<() => void> = [];
    stubApi({
      '/api/dashboard': () => respond({ ...dashboardPayload(), puppies: [puppy, second] }),
      '/api/activities': () => new Promise<Response>((resolve) => heldLogs.push(() => resolve(new Response('[]')))),
    });
    await renderApp();

    await pickDog('Second');
    const busy = document.querySelector('[aria-busy="true"]');
    expect(isSkeletonShown()).toBe(false);
    expect(document.querySelector('h1')!.textContent).toBe('Second');
    expect(busy?.textContent).toContain(en.potty.nextPee);
    expect(busy?.className).toMatch(/opacity-/);
    // Its logs are not here yet: the cards never present it as a new dog (review 2026-10-16)
    expect(isPresentedAsNewDog()).toBe(false);

    await act(async () => heldLogs.forEach((answer) => answer()));
    await settle();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    // The server says it has none: now it is a new dog
    expect(isPresentedAsNewDog()).toBe(true);
  });

  it('a switch whose request fails never presents the dog as new, and switching back shows the first dog at once', async () => {
    signedInWithCachedDogOnly();
    setStoredPuppies([puppy, second]);
    stubApi({
      '/api/dashboard': () => respond({ ...dashboardPayload(), puppies: [puppy, second] }),
      '/api/activities': () => respond({ error: 'Internal server error' }, 500),
    });
    await renderApp();

    await pickDog('Second');
    expect(document.body.textContent).toContain(en.potty.nextPee);
    expect(isPresentedAsNewDog()).toBe(false);

    await pickDog('Rex');
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    expect(isTimelineEmpty()).toBe(false);
  });

  // Layout-shift hunt 2026-10-20: a refresh answered after a switch went back to the dog it was sent for
  it('a refresh still on its way when another dog is picked keeps that dog, with its own logs', async () => {
    signedInWithCachedDogOnly();
    setStoredPuppies([puppy, second]);
    const secondPoop: Activity = { ...recentPee(), id: 'act-2', puppyId: second.id, type: 'poop' };
    let dashboardAnswers = 0;
    let answerRefresh: (response: Response) => void = () => {};
    stubApi({
      '/api/dashboard': () => (dashboardAnswers++ === 0
        ? respond({ ...dashboardPayload(), puppies: [puppy, second] })
        : new Promise<Response>((resolve) => { answerRefresh = resolve; })),
      '/api/activities': (url) => respond(url.includes('type=') ? [] : [secondPoop]),
    });
    await renderApp();

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await pickDog('Second');
    // The refresh, sent for Rex before the switch, answers now
    answerRefresh(new Response(JSON.stringify({ ...dashboardPayload(), puppies: [puppy, second] })));
    await settle();

    expect(document.querySelector('h1')!.textContent).toBe('Second');
    expect(getActivePuppyId()).toBe(second.id);
    await openToday();
    expect(document.querySelector('[aria-label^="Delete poop "]')).not.toBeNull();
    expect(document.querySelector('[aria-label^="Delete pee "]')).toBeNull();
  });

  // A slow phone: the pick is saved at once, its render comes later. A refresh fired in between asks for the dog picked.
  it('a refresh fired between the pick and its render keeps the dog picked', async () => {
    signedInWithCachedDogOnly();
    setStoredPuppies([puppy, second]);
    const secondPoop: Activity = { ...recentPee(), id: 'act-2', puppyId: second.id, type: 'poop' };
    let dashboardAnswers = 0;
    const heldRefreshes: Array<{ url: string; answer: () => void }> = [];
    stubApi({
      '/api/dashboard': (url) => (dashboardAnswers++ === 0
        ? respond({ ...dashboardPayload(), puppies: [puppy, second] })
        : new Promise<Response>((resolve) => heldRefreshes.push({
          url,
          answer: () => resolve(new Response(JSON.stringify({ ...dashboardPayload(url.includes(second.id) ? [secondPoop] : [recentPee()]), puppies: [puppy, second] }))),
        }))),
      '/api/activities': (url) => respond(url.includes('type=') ? [] : [secondPoop]),
    });
    await renderApp();

    await act(async () => document.querySelector<HTMLButtonElement>('header button[aria-haspopup="listbox"]')!.click());
    await act(async () => {
      [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent!.startsWith('Second'))!.click();
      document.dispatchEvent(new Event('visibilitychange'));
    });
    heldRefreshes.forEach((refresh) => refresh.answer());
    await settle();

    expect(document.querySelector('h1')!.textContent).toBe('Second');
    expect(getActivePuppyId()).toBe(second.id);
    expect(heldRefreshes.map((refresh) => refresh.url)).toEqual([`/api/dashboard?puppyId=${second.id}&days=14`]);
    await openToday();
    expect(document.querySelector('[aria-label^="Delete poop "]')).not.toBeNull();
    expect(document.querySelector('[aria-label^="Delete pee "]')).toBeNull();
  });
});

// App review 2026-10-16, section 3 (loading): screen readers heard nothing while the skeleton showed
describe('the first load\'s skeleton', () => {
  it('is announced: a status in the app language, inside the main landmark, which stays a landmark', async () => {
    signedInWithCachedDogOnly();
    localStorage.setItem('puppace_lang_v1', 'fr');
    stubApi({ '/api/dashboard': () => heldUntilTeardown() });
    await renderApp();

    expect(isSkeletonShown()).toBe(true);
    const skeleton = document.querySelector('main')!;
    // A role on <main> replaced its landmark: "skip to main" and landmark lists lost it
    expect(skeleton.hasAttribute('role')).toBe(false);
    expect(skeleton.getAttribute('aria-busy')).toBe('true');
    expect(skeleton.querySelector('[role="status"]')!.textContent).toBe('Chargement…');
  });

  // React gives each transition the next of its lanes, in a cycle, and renders each lane on its own. Started apart, the logs'
  // transition on the last lane and the skeleton's on the first (wrapped round) committed the skeleton's first: these tests
  // failed or passed depending on how many transitions the tests before them had started. One of 16 starting points hits it.
  const laneOffsets = Array.from({ length: 16 }, (_, offset) => offset);

  // Layout-shift hunt 2026-10-20: one frame showed the cards waiting for the logs, smaller, between the skeleton and them (CLS 0.2)
  it.each(laneOffsets)('gives way to the cards with the logs in one step, never to the cards waiting for them (lane offset %i)', async (offset) => {
    signedInWithCachedDogOnly();
    stubApi({ '/api/dashboard': () => respond(dashboardPayload()) });
    await startTransitions(offset);

    await renderApp();

    expect(isSkeletonShown()).toBe(false);
    expect(cardsWaitingForLogs.length).toBeGreaterThan(0);
    expect(cardsWaitingForLogs).not.toContain(true);
  });

  it.each(laneOffsets)('after a first sign-in too (lane offset %i)', async (offset) => {
    stubApi({
      '/api/auth/session': () => respond({ sessionToken: 'app-session', user: owner }),
      '/api/dashboard': () => respond(dashboardPayload()),
    });
    await startTransitions(offset);
    await renderApp();

    await act(async () => document.getElementById('sign-in')!.click());
    await settle();

    expect(isSkeletonShown()).toBe(false);
    expect(cardsWaitingForLogs.length).toBeGreaterThan(0);
    expect(cardsWaitingForLogs).not.toContain(true);
  });
});


// App review 2026-10-16, decision 9: after saving the first dog the family stayed in Settings, with no card in sight
describe('adding a dog', () => {
  const settingsButton = (text: string) => [...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === text);

  /** Fills and saves the add form; `isFormOpen`: it opened by itself (no dog yet), so "Add a dog" is not pressed. */
  async function addDog(name: string, isFormOpen = false) {
    await settleUntil(() => (isFormOpen ? document.getElementById('dog-name') !== null : settingsButton('Add a dog') !== undefined));
    if (!isFormOpen) await act(async () => settingsButton('Add a dog')!.click());
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const type = async (id: string, value: string) => act(async () => {
      setter.call(document.getElementById(id), value);
      document.getElementById(id)!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await type('dog-name', name);
    await act(async () => {
      // The breed picker's hidden native select (the dog picker in the bar has one too)
      const breedSelect = document.getElementById('dog-name')!.closest('form')!.querySelector('select')!;
      breedSelect.value = 'Beagle';
      breedSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await type('dog-birth-date', '2026-07-01');
    await type('dog-food-goal', '200');
    await act(async () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await settle();
  }

  function stubDogs(puppies: PuppyProfile[]) {
    stubApi({
      '/api/dashboard': () => respond({ ...dashboardPayload([]), puppies }),
      '/api/dogs': (_url, init) => respond({ ...JSON.parse(String(init!.body)), householdId: 'hh-1' }, 201),
      '/api/activities': () => respond([]),
    });
  }

  // App review 2026-10-16, Settings: Dogs and the first day: the welcome button opened a list, not the form
  it('the welcome button opens the add form at once; the first dog saved opens the dashboard, with its cards', async () => {
    setAuthToken('app-session');
    setStoredAuthUser(owner);
    stubDogs([]);
    await renderApp();
    await act(async () => settingsButton(en.dashboard.registerDog)!.click());

    await addDog('Biscuit', true);

    expect(window.location.pathname).toBe('/');
    expect(document.querySelector('h1')?.textContent).toBe('Biscuit');
    // Audit: its cards read "No pee yet", not "—" (logs unknown) until the next return to the app
    expect(isPresentedAsNewDog()).toBe(true);
  });

  it('a second dog keeps Settings open', async () => {
    signedInWithCachedDogOnly();
    stubDogs([puppy]);
    window.history.pushState({}, '', '/settings');
    await renderApp();

    await addDog('Biscuit');

    expect(document.body.textContent).toContain(`${en.settings.dogProfiles} (2)`);
    expect(window.location.pathname).toBe('/settings');
  });
});

// Audit 2026-11-10: an update found meanwhile reloaded the page once it was in the background, and the log was gone.
describe('a quick log not sent and app updates', () => {
  it('holds an app update until it is sent: a reload would lose it', async () => {
    signedInWithCachedDogOnly();
    const connection = { isOnline: false };
    stubOfflineSaves(connection);
    await renderApp();
    expect(updateHolds.count).toBe(0);

    await tapPeeOutside();
    expect(updateHolds.count).toBe(1);

    connection.isOnline = true;
    await openToday();
    const rowRetry = [...document.querySelectorAll<HTMLButtonElement>('.group button')].find((button) => button.textContent === en.potty.retry)!;
    await act(async () => rowRetry.click());
    await settle();
    expect(updateHolds.count).toBe(0);
  });
});

// A due line's "Done" on the dashboard card: the passport opens on that record's add form
describe('"Done" on the dashboard card', () => {
  const dueRabies: HealthRecord = {
    id: 'hr-rabies', householdId: 'hh-1', puppyId: puppy.id, type: 'vaccination',
    name: 'Rage (Eurican LR / Nobivac Rabies / Versiguard / Rabisin)', date: '2025-01-10', boosterDate: '2026-01-10',
  };

  it('opens the passport on that vaccine\'s add form, dated today', async () => {
    signedInWithCachedDogOnly();
    stubApi({ '/api/dashboard': () => respond({ ...dashboardPayload(), healthRecords: [dueRabies] }) });
    await renderApp();
    await settleUntil(() => document.querySelector('[aria-label^="Done: Rabies"]') !== null);

    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label^="Done: Rabies"]')!.click());
    await settleUntil(() => document.getElementById('vaccine-date') !== null);

    // Read once, then dropped from the address: a reload does not reopen the form
    expect(window.location.pathname + window.location.search).toBe('/health-passport');
    const form = document.getElementById('vaccine-date')!.closest('form')!;
    expect(form.querySelector('[data-slot="select-value"]')!.textContent).toBe(dueRabies.name);
    expect((document.getElementById('vaccine-date') as HTMLInputElement).value).toBe(formatLocalDate());
  });
});
