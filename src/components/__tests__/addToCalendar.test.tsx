// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DogHealthSummary } from '../DogHealthSummary';
import { AddToCalendarButton } from '../common/AddToCalendarButton';
import { CarnetDeSanteView } from '../../views/CarnetDeSanteView';
import { fr } from '../../i18n/fr';
import type { HealthRecord, PuppyProfile } from '../../types';

// "Add to calendar" next to each next date (backlog item 16), on a made-up dog. Today: 15 Oct 2026, Paris.

const puppy: PuppyProfile = { id: 'pup-1', name: 'Rex', breed: 'Beagle', birthDate: '2026-03-01', targetMealsPerDay: 3, dailyFoodGramGoal: 200 };

const record = (overrides: Partial<HealthRecord> & Pick<HealthRecord, 'id' | 'type' | 'name' | 'date'>): HealthRecord =>
  ({ householdId: 'hh-1', puppyId: puppy.id, ...overrides });

const chppiL4 = 'CHPPi / DAPPi + L4 (Eurican / Nobivac / Versican / Canigen)';
// The first dose is renewed by the second; the September Milbemax is renewed by the Credelio; the August one has no next date
const renewedDose = record({ id: 'hr-chppi-1', type: 'vaccination', name: chppiL4, date: '2026-05-01', boosterDate: '2026-06-01' });
const dueDose = record({ id: 'hr-chppi-2', type: 'vaccination', name: chppiL4, date: '2026-06-01', boosterDate: '2026-10-20', vetClinic: 'Clinique des Lilas' });
const noNextDate = record({ id: 'hr-milbemax', type: 'deworming', name: 'Milbemax', productName: 'Milbemax', date: '2026-08-01', boosterDate: null });
const renewedDeworming = record({ id: 'hr-milbemax-2', type: 'deworming', name: 'Milbemax', productName: 'Milbemax', date: '2026-09-01', boosterDate: '2026-10-01' });
const dueDeworming = record({ id: 'hr-credelio', type: 'deworming', name: 'Credelio Plus', productName: 'Credelio Plus', date: '2026-10-01', boosterDate: '2026-11-01' });
const overdueDeworming = record({ id: 'hr-nexgard', type: 'deworming', name: 'Nexgard Spectra', productName: 'Nexgard Spectra', date: '2026-09-01', boosterDate: '2026-10-01' });

let root: Root | null = null;
let blobs: Blob[] = [];
let downloads: string[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  localStorage.setItem('puppace_lang_v1', 'fr');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-15T10:00:00+02:00'));
  blobs = [];
  downloads = [];
  globalThis.URL.createObjectURL = vi.fn((blob: Blob) => {
    blobs.push(blob);
    return 'blob:calendar';
  });
  globalThis.URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function render(element: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(element));
  return container;
}

const calendarButtons = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLButtonElement>(`button[aria-label^="${fr.health.addToCalendar}"]`));

describe('health passport', () => {
  const renderPassport = (healthRecords: HealthRecord[]) =>
    render(
      <CarnetDeSanteView
        activePuppy={puppy}
        weightActivities={[]}
        healthRecords={healthRecords}
        setHealthRecords={vi.fn()}
        isDashboardDown={false}
        currentUser="Owner"
        onAddActivity={vi.fn()}
        onUpdateActivity={vi.fn()}
      />
    );

  // Carnet review 2026-10-16: each open next date is in "À faire" and keeps its full row in its section
  it('one button per next date still due, in "À faire" and on its row: none for a renewed dose or an entry with no next date', async () => {
    const container = await renderPassport([renewedDose, dueDose, noNextDate, dueDeworming]);

    expect(calendarButtons(container)).toHaveLength(4);
  });

  it('the booster\'s button downloads a text/calendar file for that booster, in French', async () => {
    const container = await renderPassport([renewedDose, dueDose]);

    await act(async () => calendarButtons(container)[0].click());

    expect(blobs).toHaveLength(1);
    expect(blobs[0].type).toBe('text/calendar;charset=utf-8');
    const content = await blobs[0].text();
    expect(content).toContain('DTSTART;VALUE=DATE:20261020');
    expect(content.replace(/\r\n /g, '')).toContain(`SUMMARY:Rex\u00a0: CHPPi + L4 à faire`);
    expect(downloads).toEqual(['rex-chppi-l4-2026-10-20.ics']);
  });

  // Like the row's pencil and trash ('Modifier Credelio Plus du 1 oct.'): a screen reader's button list tells them apart
  // Short names on screen (C8): 'CHPPi + L4', not the brand list
  it('each button names its record and date: "Ajouter au calendrier : CHPPi + L4 du 1 juin"', async () => {
    const container = await renderPassport([dueDose, dueDeworming]);
    const labels = ['Ajouter au calendrier\u00a0: CHPPi + L4 du 1 juin', 'Ajouter au calendrier\u00a0: Credelio Plus du 1 oct.'];

    expect(calendarButtons(container).map((button) => button.getAttribute('aria-label'))).toEqual([...labels, ...labels]);
  });

  it('no button on an overdue entry: an event in the past would never remind anyone', async () => {
    const container = await renderPassport([overdueDeworming, dueDose]);

    // The booster's two: in "À faire" and on its row
    expect(calendarButtons(container).map((button) => button.getAttribute('aria-label'))).toEqual(Array(2).fill('Ajouter au calendrier\u00a0: CHPPi + L4 du 1 juin'));
  });

  it('the deworming\'s button downloads the deworming\'s next date: none for a renewed deworming or one with no next date', async () => {
    const container = await renderPassport([noNextDate, renewedDeworming, dueDeworming]);

    // The Credelio Plus in "À faire" and on its row, and the tapeworm line (the renewed Milbemax's praziquantel, + 3 months)
    expect(calendarButtons(container).map((button) => button.getAttribute('aria-label'))).toEqual([
      'Ajouter au calendrier\u00a0: Credelio Plus du 1 oct.',
      'Ajouter au calendrier\u00a0: Milbemax du 1 sept.',
      'Ajouter au calendrier\u00a0: Credelio Plus du 1 oct.',
    ]);
    await act(async () => calendarButtons(container)[0].click());

    expect((await blobs[0].text()).replace(/\r\n /g, '')).toContain('SUMMARY:Rex\u00a0: antiparasitaire tout-en-un à faire');
    expect(downloads).toEqual(['rex-antiparasitaire-tout-en-un-2026-11-01.ics']);
  });
});

describe('a tapeworm line before any tapeworm dose', () => {
  it('names its button after what is due, not an empty product: "Ajouter au calendrier : Vermifuge ténias"', async () => {
    const tapeworms = record({ id: 'tapeworms-due-pup-1', type: 'deworming', name: '', date: '2026-09-01', boosterDate: '2026-12-01' });
    const container = await render(<AddToCalendarButton record={tapeworms} status="upToDate" dogName="Rex" protections={['tapeworms']} />);

    expect(calendarButtons(container).map((button) => button.getAttribute('aria-label'))).toEqual(['Ajouter au calendrier\u00a0: Vermifuge ténias']);
  });
});

describe('dashboard health card', () => {
  const renderCard = (healthRecords: HealthRecord[]) =>
    render(<DogHealthSummary profile={puppy} activities={[]} weightActivities={[]} healthRecords={healthRecords} onOpenHealthPassport={vi.fn()} />);

  it('a button on the vaccine and the deworming lines when each shows a next date', async () => {
    const container = await renderCard([renewedDose, dueDose, noNextDate, dueDeworming]);

    expect(calendarButtons(container)).toHaveLength(2);
    await act(async () => calendarButtons(container)[0].click());
    await act(async () => calendarButtons(container)[1].click());
    expect(downloads).toEqual(['rex-chppi-l4-2026-10-20.ics', 'rex-antiparasitaire-tout-en-un-2026-11-01.ics']);
  });

  it('a record with no next date gets no line and no button', async () => {
    const container = await renderCard([noNextDate]);

    expect(container.textContent).not.toContain('Milbemax');
    expect(calendarButtons(container)).toHaveLength(0);
  });
});

describe('by phone', () => {
  const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
  const iPhone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
  const renderCard = () =>
    render(<DogHealthSummary profile={puppy} activities={[]} weightActivities={[]} healthRecords={[dueDeworming]} onOpenHealthPassport={vi.fn()} />);

  it('on Android, opens Google Calendar\'s event template in a new tab and downloads nothing', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(android);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const container = await renderCard();

    await act(async () => calendarButtons(container)[0].click());

    expect(open).toHaveBeenCalledTimes(1);
    const [url, target, features] = open.mock.calls[0];
    const params = new URL(String(url)).searchParams;
    expect(String(url).startsWith('https://calendar.google.com/calendar/render?')).toBe(true);
    expect(params.get('action')).toBe('TEMPLATE');
    expect(params.get('text')).toBe('Rex\u00a0: antiparasitaire tout-en-un à faire');
    expect(params.get('dates')).toBe('20261101/20261102');
    expect(params.get('details')).toBe('Credelio Plus\nDonné le 1 octobre 2026');
    expect([target, features]).toEqual(['_blank', 'noopener']);
    expect(globalThis.URL.createObjectURL).not.toHaveBeenCalled();
    expect(downloads).toEqual([]);
  });

  it('on iPhone, downloads the .ics as before and opens nothing', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iPhone);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const container = await renderCard();

    await act(async () => calendarButtons(container)[0].click());

    expect(open).not.toHaveBeenCalled();
    expect(blobs).toHaveLength(1);
    expect((await blobs[0].text()).replace(/\r\n /g, '')).toContain('SUMMARY:Rex\u00a0: antiparasitaire tout-en-un à faire');
    expect(downloads).toEqual(['rex-antiparasitaire-tout-en-un-2026-11-01.ics']);
  });
});
