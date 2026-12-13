// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DogHealthSummary } from '../DogHealthSummary';
import { CarnetDeSanteView } from '../../views/CarnetDeSanteView';
import { PredictorWidget } from '../PredictorWidget';
import { calculatePredictions } from '../../utils/predictions';
import { fr } from '../../i18n/fr';
import { en } from '../../i18n/en';
import type { Activity, HealthRecord, PuppyProfile } from '../../types';

// The French screens of the health card (backlog items 1 and 3), on a made-up dog. Today: 15 Oct 2026, Paris.

const puppy: PuppyProfile = { id: 'pup-1', name: 'Rex', breed: 'Beagle', birthDate: '2026-03-01', targetMealsPerDay: 3, dailyFoodGramGoal: 200 };

const record = (overrides: Partial<HealthRecord> & Pick<HealthRecord, 'id' | 'type' | 'name' | 'date'>): HealthRecord =>
  ({ householdId: 'hh-1', puppyId: puppy.id, ...overrides });

const chppiL4 = 'CHPPi / DAPPi + L4 (Eurican / Nobivac / Versican / Canigen)';
const rage = 'Rage (Eurican LR / Nobivac Rabies / Versiguard / Rabisin)';

let root: Root | null = null;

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
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  localStorage.clear();
  vi.useRealTimers();
});

async function render(element: ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(element));
  return container;
}

const renderCard = (healthRecords: HealthRecord[]) =>
  render(<DogHealthSummary profile={puppy} activities={[]} weightActivities={[]} healthRecords={healthRecords} onOpenHealthPassport={vi.fn()} />);

/** The card's "À faire" lines: name, next date and status. */
// Each line's text, without the "Fait" button that ends it
const dueLines = (container: HTMLElement) =>
  [...[...container.querySelectorAll('h2, h3')].find((heading) => heading.textContent === fr.health.toDo)!.closest('section')!.querySelectorAll('li')]
    .map((line) => line.textContent!.replace(new RegExp(`${fr.health.markDone}$`), ''));

// Carnet review 2026-10-16 (C6): the card lists every open next date, overdue first, like the passport
describe('dashboard health card, in French (backlog item 1)', () => {
  it('a later Rage shot does not hide the CHPPi + L4 booster due first: both are listed, the sooner first, with short names', async () => {
    const container = await renderCard([
      record({ id: 'hr-chppi', type: 'vaccination', name: chppiL4, date: '2026-07-01', boosterDate: '2026-10-20' }),
      record({ id: 'hr-rage', type: 'vaccination', name: rage, date: '2026-09-01', boosterDate: '2027-09-01' }),
    ]);

    expect(dueLines(container)).toEqual([`CHPPi + L420 oct.${fr.potty.dueSoon}`, `Rage1 sept. 2027${fr.health.statusUpToDate}`]);
  });

  it('a vaccine renewed by a later shot of the same vaccine is not listed', async () => {
    const container = await renderCard([
      record({ id: 'hr-chppi-1', type: 'vaccination', name: chppiL4, date: '2026-05-01', boosterDate: '2026-06-01' }),
      record({ id: 'hr-chppi-2', type: 'vaccination', name: chppiL4, date: '2026-06-01', boosterDate: '2027-03-01' }),
    ]);

    expect(dueLines(container)).toEqual([`CHPPi + L41 mars 2027${fr.health.statusUpToDate}`]);
    expect(container.textContent).not.toContain(fr.potty.overdue);
  });

  it('an antiparasitic whose date has passed says so', async () => {
    const container = await renderCard([
      record({ id: 'hr-dose', type: 'deworming', name: 'Credelio Plus', productName: 'Credelio Plus', date: '2026-09-10', boosterDate: '2026-10-10' }),
    ]);

    // Rex is past 6 months and Credelio Plus has no tapeworm drug: the tapeworm line comes first, due since 1 Sept
    expect(dueLines(container)).toEqual([`Vermifuge ténias1 sept.${fr.potty.overdue}`, `Tout-en-un · Credelio Plus10 oct.${fr.potty.overdue}`]);
  });

  // Owner, 2026-11-22: a wormer and a flea and tick product given apart are two lines, each saying what is due
  it('a flea and tick product never hides the worm dose still due: one line per protection', async () => {
    const credelio = record({ id: 'hr-credelio', type: 'deworming', name: 'Credelio Plus', productName: 'Credelio Plus', date: '2026-07-27', boosterDate: '2026-10-27' });
    const bravecto = record({ id: 'hr-bravecto', type: 'deworming', name: 'Bravecto', productName: 'Bravecto', date: '2026-10-01', boosterDate: '2026-12-24' });
    expect(dueLines(await renderCard([credelio, bravecto]))).toEqual([
      `Vermifuge ténias1 sept.${fr.potty.overdue}`,
      `Vermifuge · Credelio Plus27 oct.${fr.potty.dueSoon}`,
      `Antipuces et antitiques · Bravecto24 déc.${fr.health.statusUpToDate}`,
    ]);

    const milpro = record({ id: 'hr-milpro', type: 'deworming', name: 'Milpro', productName: 'Milpro', date: '2026-10-10', boosterDate: '2027-01-10' });
    // The Milpro (praziquantel) also covers tapeworms: its own line says when, no tapeworm line
    expect(dueLines(await renderCard([credelio, bravecto, milpro]))).toEqual([
      `Antipuces et antitiques · Bravecto24 déc.${fr.health.statusUpToDate}`,
      `Vermifuge · Milpro10 janv. 2027${fr.health.statusUpToDate}`,
    ]);
  });

  it('on the due day the dose is due soon, not overdue', async () => {
    const container = await renderCard([
      record({ id: 'hr-dose', type: 'deworming', name: 'Credelio Plus', productName: 'Credelio Plus', date: '2026-09-15', boosterDate: '2026-10-15' }),
    ]);

    expect(dueLines(container).find((line) => line?.includes('Credelio'))).toBe(`Tout-en-un · Credelio Plus15 oct.${fr.potty.dueSoon}`);
  });

  it('with no records, one line says nothing is due', async () => {
    const container = await renderCard([]);

    expect(dueLines(container)).toEqual([]);
    expect(container.textContent).toContain(fr.health.nothingDue);
    expect(container.textContent).not.toContain('vermifuge');
  });

  it('a record with no next date is not listed, and no date is made up for it', async () => {
    const container = await renderCard([
      record({ id: 'hr-dose', type: 'deworming', name: 'Milbemax', productName: 'Milbemax', date: '2026-10-01', boosterDate: null }),
    ]);

    expect(dueLines(container)).toEqual([]);
    expect(container.textContent).not.toMatch(new RegExp(`${fr.potty.overdue}|${fr.potty.dueSoon}|${fr.health.statusUpToDate}`));
  });
});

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

// An overdue Rage shot, an up-to-date CHPPi + L4, a renewed dose and a dose due in 5 days
const passportRecords = [
  record({ id: 'hr-rage', type: 'vaccination', name: rage, date: '2025-10-01', boosterDate: '2026-10-01' }),
  record({ id: 'hr-chppi', type: 'vaccination', name: chppiL4, date: '2026-07-01', boosterDate: '2027-07-01' }),
  record({ id: 'hr-dose-1', type: 'deworming', name: 'Credelio Plus', productName: 'Credelio Plus', date: '2026-08-20', boosterDate: '2026-09-20' }),
  record({ id: 'hr-dose-2', type: 'deworming', name: 'Credelio Plus', productName: 'Credelio Plus', date: '2026-09-20', boosterDate: '2026-10-20' }),
];

describe('health passport, in French (backlog item 3)', () => {
  it('every status chip is French: no "Overdue" or "Due Soon"', async () => {
    const container = await renderPassport(passportRecords);
    const chips = [...container.querySelectorAll('.chip')].map((chip) => chip.textContent);

    // A renewed dose is a grey history line, with no chip (carnet review C7)
    expect(chips).toEqual(expect.arrayContaining([fr.potty.overdue, fr.health.statusUpToDate, fr.potty.dueSoon]));
    expect(container.textContent).not.toMatch(/Overdue|Due Soon/);
  });

  it('dates read the French way, never 2026-09-27', async () => {
    const container = await renderPassport(passportRecords);

    expect(container.textContent).toContain(`${fr.health.injectedOn} 1 juil.`);
    expect(container.textContent).toContain(`${fr.health.booster}${fr.common.colon} 1 juil. 2027`);
    expect(container.textContent).toContain(`${fr.health.givenOn} 20 sept.`);
    expect(container.textContent).toContain(`${fr.health.nextDeworming}${fr.common.colon} 20 oct.`);
    expect(container.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('a record whose next date was emptied shows an em dash and no chip (backlog item 1)', async () => {
    const container = await renderPassport([
      record({ id: 'hr-dose', type: 'deworming', name: 'Milbemax', productName: 'Milbemax', date: '2026-10-01', boosterDate: null }),
    ]);

    expect(container.textContent).toContain(`${fr.health.nextDeworming}${fr.common.colon} —`);
    expect(container.querySelectorAll('.chip')).toHaveLength(0);
  });
});

describe('a new dog with no logs, in French (backlog item 3)', () => {
  // App review 2026-10-16, section 3.3: one line instead of an em dash
  it('the prediction cards say there is nothing yet, never "N/A"', async () => {
    const now = new Date();
    const container = await render(
      <PredictorWidget
        predictions={calculatePredictions([], puppy, now, 'Europe/Paris')}
        profile={puppy}
        activities={[]}
        todayFoodLoggedGrams={0}
        todayMealsCount={0}
        nextMealPortionGrams={67}
        onQuickAction={vi.fn()}
        onOpenQuickLogModal={vi.fn()}
        referenceTime={now}
      />
    );

    expect(container.textContent).not.toContain('N/A');
    expect(container.textContent).toContain('Pas encore de pipi.');
  });
});

describe('weight card units (backlog item 3)', () => {
  const weighIn = (id: string, timestamp: string, weightKg: number): Activity => ({ id, puppyId: puppy.id, type: 'weight', timestamp, weightKg, loggedBy: 'Owner' });
  const weighIns = [weighIn('act-w1', '2026-09-01T08:00:00.000Z', 9), weighIn('act-w2', '2026-10-01T08:00:00.000Z', 10)];
  const renderWeightCard = () =>
    render(<DogHealthSummary profile={puppy} activities={[]} weightActivities={weighIns} healthRecords={[]} onOpenHealthPassport={vi.fn()} />);

  it('a breed the app does not know, no adult weight typed, no weigh-in: no made-up adult range or current weight', async () => {
    const container = await render(
      <DogHealthSummary profile={{ ...puppy, breed: 'Unknown Breed', birthDate: '2026-08-01', expectedAdultWeightKg: undefined }} activities={[]} weightActivities={[]} healthRecords={[]} onOpenHealthPassport={vi.fn()} />
    );
    expect(container.textContent).not.toMatch(new RegExp(`${fr.health.estAdult} \\d`));
    expect(container.textContent).not.toMatch(/~\d/);
  });

  it('the same with only a birth weight (before 4 weeks): still no made-up adult range or current weight', async () => {
    const container = await render(
      <DogHealthSummary profile={{ ...puppy, breed: 'Unknown Breed', birthDate: '2026-08-01', expectedAdultWeightKg: undefined }} activities={[]} weightActivities={[weighIn('birth', '2026-08-15T08:00:00.000Z', 0.6)]} healthRecords={[]} onOpenHealthPassport={vi.fn()} />
    );
    expect(container.textContent).not.toMatch(new RegExp(`${fr.health.estAdult} \\d`));
    expect(container.textContent).not.toMatch(/~\d/);
  });

  it('in French, ages read "sem." and the daily gain "g/j"', async () => {
    const container = await renderWeightCard();

    expect(container.textContent).toContain('(30\u00a0sem.)'); // the last weigh-in, at 30 weeks
    expect(container.textContent).toContain(`${fr.dashboard.today} (32\u00a0sem.)`);
    // The measured pace, not the model's: 9 kg on 1 Sep, 10 kg on 1 Oct
    expect(container.textContent).toContain('+33\u00a0g/j');
    expect(container.textContent).not.toMatch(/\d+w\)/);
  });

  it('in French, weights read "10,4 kg", never "10.4 kg", and the adult range in whole kilos (formatKg)', async () => {
    const container = await render(
      <DogHealthSummary profile={puppy} activities={[]} weightActivities={[weighIns[0], weighIn('act-w3', '2026-10-01T08:00:00.000Z', 10.4)]} healthRecords={[]} onOpenHealthPassport={vi.fn()} />
    );

    expect(container.textContent).toContain(`${fr.health.lastLogged}10,4\u00a0kg`);
    expect(container.textContent).toMatch(new RegExp(`${fr.health.estAdult} \\d+–\\d+\u00a0kg`));
    expect(container.textContent).toMatch(/~\d+,\d\u00a0kg/); // today's estimate
    expect(container.textContent).not.toMatch(/\d\.\d/);
  });

  it('a weigh-in that looks like a typo (104 for 10,4) stays out of the card until edited', async () => {
    const container = await render(
      <DogHealthSummary profile={puppy} activities={[]} weightActivities={[...weighIns, weighIn('act-typo', '2026-10-08T08:00:00.000Z', 104)]} healthRecords={[]} onOpenHealthPassport={vi.fn()} />
    );

    expect(container.textContent).toContain(`${fr.health.lastLogged}10\u00a0kg`);
    expect(container.textContent).toContain('+33\u00a0g/j');
    expect(container.textContent).not.toContain('104');
  });

  it('in English, the daily gain reads "g/day", not the French "g/j"', async () => {
    localStorage.setItem('puppace_lang_v1', 'en');
    const container = await renderWeightCard();

    expect(container.textContent).toContain(`${en.dashboard.today} (32 wk)`);
    expect(container.textContent).toContain('+33 g/day');
    expect(container.textContent).not.toContain('g/j');
  });

  const renderGrowthCard = () =>
    render(<CarnetDeSanteView activePuppy={puppy} weightActivities={weighIns} healthRecords={[]} setHealthRecords={vi.fn()} isDashboardDown={false} currentUser="Owner" onAddActivity={vi.fn()} onUpdateActivity={vi.fn()} />);

  it('the passport\'s weight card, in French: ages read "mois" and the measured pace "g/j"', async () => {
    const container = await renderGrowthCard();

    expect(container.textContent).toContain('1 oct. · 7\u00a0mois'); // the 1 Oct weigh-in, at 30 weeks
    expect(container.querySelector('[data-tile="pace"]')!.textContent).toContain('+33\u00a0g/j');
    expect(container.textContent).not.toMatch(/\d+w /);
  });

  it('the passport\'s weight card, in English: the pace reads "g/day", not the French "g/j"', async () => {
    localStorage.setItem('puppace_lang_v1', 'en');
    const container = await renderGrowthCard();

    expect(container.textContent).toContain('Oct 1 · 7 mo');
    expect(container.querySelector('[data-tile="pace"]')!.textContent).toContain('+33 g/day');
    expect(container.textContent).not.toContain('g/j');
  });
});

describe('status chips on the dark cards (accessibility)', () => {
  it('each chip text is light enough to read, and the overdue chip\'s sign pulses only for viewers who allow motion, never its text', async () => {
    const container = await renderPassport(passportRecords);
    const chip = (label: string) => [...container.querySelectorAll('.chip')].find((item) => item.textContent === label)!;
    const chipClasses = (label: string) => chip(label).className.split(/\s+/);

    expect(chipClasses(fr.potty.overdue)).toContain('text-rose-300');
    // A pulsing chip dimmed its text to 4:1 at the faint end
    expect(chipClasses(fr.potty.overdue).some((name) => name.includes('animate-pulse'))).toBe(false);
    expect(chip(fr.potty.overdue).querySelector('svg')!.getAttribute('class')!.split(/\s+/)).toContain('motion-safe:animate-pulse');
    expect(chipClasses(fr.potty.dueSoon)).toContain('text-amber-300');
    expect(chipClasses(fr.health.statusUpToDate)).toContain('text-emerald-300');
  });
});

describe('health card leftovers, in French', () => {
  const setDate = async (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const suggestionButtons = (container: HTMLElement) =>
    [...container.querySelectorAll('button')].map((button) => button.textContent!.trim()).filter((text) => text.startsWith('Suggéré'));

  it('the weight card shows no WALTHAM label or category, and weigh-in dates without the time: "14 oct.", "1 oct."', async () => {
    const weighIns: Activity[] = [
      { id: 'act-w1', puppyId: puppy.id, type: 'weight', timestamp: '2026-10-01T08:00:00.000Z', weightKg: 10, loggedBy: 'Owner' },
      { id: 'act-w2', puppyId: puppy.id, type: 'weight', timestamp: '2026-10-14T16:00:00.000Z', weightKg: 10.4, loggedBy: 'Owner' },
    ];
    const container = await render(
      <CarnetDeSanteView activePuppy={puppy} weightActivities={weighIns} healthRecords={[]} setHealthRecords={vi.fn()} isDashboardDown={false} currentUser="Owner" onAddActivity={vi.fn()} onUpdateActivity={vi.fn()} />
    );
    const rows = [...container.querySelectorAll('tbody tr')].map((row) => row.textContent);

    expect(container.textContent).not.toMatch(/WALTHAM|Catégorie|Cat\. /);
    expect(rows[0]).toMatch(/^14 oct\./);
    expect(rows[1]).toMatch(/^1 oct\./);
    expect(container.textContent).not.toMatch(/Hier 18:00|10:00|Yesterday|Oct 1/);
  });

  it('the edit forms offer "Suggéré : 10 juil. 2027" and "Suggéré : 21 oct.", never an ISO date', async () => {
    const container = await renderPassport([
      record({ id: 'hr-rage', type: 'vaccination', name: rage, date: '2026-07-01', boosterDate: '2027-07-01' }),
      record({ id: 'hr-dose', type: 'deworming', name: 'Credelio Plus', productName: 'Credelio Plus', date: '2026-09-20', boosterDate: '2026-10-20' }),
    ]);
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Modifier Rage du 1 juil."]')!.click());
    await setDate(container.querySelector<HTMLInputElement>('input[type="date"][value="2026-07-01"]')!, '2026-07-10');
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Modifier Credelio Plus du 20 sept."]')!.click());
    await setDate(container.querySelector<HTMLInputElement>('input[type="date"][value="2026-09-20"]')!, '2026-09-21');

    expect(suggestionButtons(container)).toEqual(['Suggéré\u00a0: 10 juil. 2027', 'Suggéré\u00a0: 21 oct.']);
  });

  it('the dashboard card\'s breed chip is light enough to read on the dark card', async () => {
    const container = await renderCard([]);
    const breedChip = [...container.querySelectorAll('.chip')].find((chip) => chip.textContent === 'Beagle')!;

    expect(breedChip.className.split(/\s+/)).toContain('text-blue-300');
  });
});

// AGENTS.md: labels stay short enough for a 320 px phone. Measured there (review 2026-10-16): 'Petit-déjeuner', 'Déjeuner'
// and 'Accident intérieur' were cut, 'Dernier enregistrement' overflowed its tile. The meal names now wrap instead of being
// cut, and use the meal card's words ('Petit-déjeuner (~07:30, repas 1 sur 2)'), not times of day.
describe('French labels in narrow tiles', () => {
  it('meal tiles read "Petit-déjeuner", "Déjeuner", "Goûter", "Dîner", wrapped rather than cut, and the weight tile "Dernière pesée"', async () => {
    const fourMeals = { ...puppy, targetMealsPerDay: 4 };
    const container = await render(
      <DogHealthSummary profile={fourMeals} activities={[]} healthRecords={[]} onOpenHealthPassport={vi.fn()}
        predictions={calculatePredictions([], fourMeals, new Date(), 'Europe/Paris')}
        weightActivities={[{ id: 'act-w1', puppyId: puppy.id, type: 'weight', timestamp: '2026-10-01T08:00:00.000Z', weightKg: 10, loggedBy: 'Owner' }]} />
    );
    const leaves = [...container.querySelectorAll('div, span')].filter((element) => !element.children.length).map((element) => element.textContent);

    expect(leaves).toEqual(expect.arrayContaining(['Petit-déjeuner', 'Déjeuner', 'Goûter', 'Dîner', 'Dernière pesée']));
    expect(container.textContent).not.toMatch(/Matin|Midi|Soir|Dernier enregistrement/);
    const breakfastTile = container.querySelector('[title="Petit-déjeuner"]')!;
    expect(breakfastTile.className).toContain('break-words');
    expect(breakfastTile.className).not.toContain('truncate');
  });

  it('the potty cards\' accident buttons read "Accident": the card already says pipi or caca', async () => {
    const now = new Date();
    const container = await render(
      <PredictorWidget predictions={calculatePredictions([], puppy, now, 'Europe/Paris')} profile={puppy} activities={[]} todayFoodLoggedGrams={0}
        todayMealsCount={0} nextMealPortionGrams={67} onQuickAction={vi.fn()} onOpenQuickLogModal={vi.fn()} referenceTime={now} />
    );
    const buttons = [...container.querySelectorAll('button')].map((button) => button.textContent!.trim());

    expect(buttons.filter((text) => text === 'Accident')).toHaveLength(2);
    expect(container.textContent).not.toContain('Accident intérieur');
  });
});
