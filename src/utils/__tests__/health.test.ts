import { describe, it, expect, vi } from 'vitest';
import { calculateNextVaccineBooster, calculateNextAntiparasiticDate, findVaccineProtocol, getTapewormDue, getAntiparasiticLabel, getHealthProtocols, getHealthRecordDateError, getHealthRecordStatus, getNextDue, getProtections, getRecordShortName } from '../health';
import { en } from '../../i18n/en';
import { fr } from '../../i18n/fr';
import type { HealthRecord } from '../../types';

describe('Health Passport — French Veterinary Protocol & Dataset Test Suite', () => {
  /**
   * Complete realistic lifetime health passport dataset for a puppy (Pistache)
   * covering initial primer shots, 12w/16w boosters, 1yr annual boosters, and ESCCAP deworming history.
   */
  const healthPassportDataset: HealthRecord[] = [
    // --- Vaccination History ---
    {
      id: 'v1-8w',
      householdId: 'hh-001',
      puppyId: 'pup-pistache',
      type: 'vaccination',
      name: 'CHPPi + L4 (Primovaccination 8 sem)',
      date: '2026-05-29',
      boosterDate: '2026-06-29',
      vetClinic: 'Clinique Vétérinaire des Alizés',
      batchNumber: 'LOT-CHPPi-2026A',
    },
    {
      id: 'v2-12w',
      householdId: 'hh-001',
      puppyId: 'pup-pistache',
      type: 'vaccination',
      name: 'CHPPi + L4 (Rappel 1 - 12 sem)',
      date: '2026-06-29',
      boosterDate: '2026-07-29',
      vetClinic: 'Clinique Vétérinaire des Alizés',
      batchNumber: 'LOT-CHPPi-2026B',
    },
    {
      id: 'v3-16w',
      householdId: 'hh-001',
      puppyId: 'pup-pistache',
      type: 'vaccination',
      name: 'CHPPi + L4 + Rage (Rappel 2 - 16 sem)',
      date: '2026-07-29',
      boosterDate: '2027-07-29',
      vetClinic: 'Clinique Vétérinaire des Alizés',
      batchNumber: 'LOT-RAGE-2026C',
    },

    // --- Deworming History (ESCCAP France) ---
    {
      id: 'd1-4w',
      householdId: 'hh-001',
      puppyId: 'pup-pistache',
      type: 'deworming',
      name: 'Milbemax Tab Chiot',
      productName: 'Milbemax Tab Chiot',
      date: '2026-05-02',
      boosterDate: '2026-05-16',
    },
    {
      id: 'd2-6w',
      householdId: 'hh-001',
      puppyId: 'pup-pistache',
      type: 'deworming',
      name: 'Milbemax Tab Chiot',
      productName: 'Milbemax Tab Chiot',
      date: '2026-05-16',
      boosterDate: '2026-05-30',
    },
    {
      id: 'd3-8w',
      householdId: 'hh-001',
      puppyId: 'pup-pistache',
      type: 'deworming',
      name: 'Milbemax Tab Chiot',
      productName: 'Milbemax Tab Chiot',
      date: '2026-05-30',
      boosterDate: '2026-06-30',
    },
    {
      id: 'd4-12w',
      householdId: 'hh-001',
      puppyId: 'pup-pistache',
      type: 'deworming',
      name: 'Credelio Plus',
      productName: 'Credelio Plus',
      date: '2026-06-30',
      boosterDate: '2026-07-30',
    },
    {
      id: 'd5-16w',
      householdId: 'hh-001',
      puppyId: 'pup-pistache',
      type: 'deworming',
      name: 'Credelio Plus',
      productName: 'Credelio Plus',
      date: '2026-07-30',
      boosterDate: '2026-08-23',
    },
  ];

  it('calculates 1-month DHPP booster date for puppy primers', () => {
    // 2 months old on the injection day
    const nextDue = calculateNextVaccineBooster('2026-05-22', 'DHPP', '2026-03-22');
    expect(nextDue).toBe('2026-06-22');
  });

  it('calculates 12-month Leptospirose booster date after an earlier L4 dose', () => {
    const earlierL4: HealthRecord = { id: 'l4-1', householdId: 'hh-001', puppyId: 'pup-pistache', type: 'vaccination', name: 'L4 (Leptospirose 4 souches)', date: '2025-05-22', boosterDate: '2026-05-22' };
    const nextDue = calculateNextVaccineBooster('2026-05-22', 'Leptospirose', undefined, [earlierL4]);
    expect(nextDue).toBe('2027-05-22');
  });

  it('calculates 1-year Rabies (Rage) annual booster date', () => {
    const nextDue = calculateNextVaccineBooster('2026-07-22', 'Rage');
    expect(nextDue).toBe('2027-07-22');
  });

  it('CHPPi sans L4 is yearly at every adult age (its parainfluenza lasts a year); parvo alone every 3 years from the 1-year booster', () => {
    expect(calculateNextVaccineBooster('2026-07-22', 'chppi_sans_l4', '2025-01-22')).toBe('2027-07-22'); // 18 months
    expect(calculateNextVaccineBooster('2026-07-22', 'chppi_sans_l4', '2022-07-22')).toBe('2027-07-22'); // 4 years

    // 12 months on the injection day is the cutoff for parvo alone: the 1-year booster ends the primary course
    expect(calculateNextVaccineBooster('2026-07-22', 'vanguard_cpv', '2025-07-22')).toBe('2029-07-22');
    expect(calculateNextVaccineBooster('2026-07-21', 'vanguard_cpv', '2025-07-22')).toBe('2027-07-21');
    expect(calculateNextVaccineBooster('2026-07-22', 'vanguard_cpv', '2024-07-22')).toBe('2029-07-22'); // 24 months
  });

  it('calculates 12-month annual booster for combined CHPPi + L4 even for adult dogs (L4 drives annual cadence)', () => {
    const nextDueCombined = calculateNextVaccineBooster('2026-07-22', 'chppi_l4', '2025-01-22');
    expect(nextDueCombined).toBe('2027-07-22');
  });

  it('calculates Credelio Plus, Nexgard Spectra, and Simparica Trio as strictly monthly (+1 month)', () => {
    expect(calculateNextAntiparasiticDate('2026-06-15', 'Credelio Plus', '2026-02-15')).toBe('2026-07-15');
    expect(calculateNextAntiparasiticDate('2026-06-15', 'Nexgard Spectra', '2025-10-15')).toBe('2026-07-15');
    expect(calculateNextAntiparasiticDate('2026-06-15', 'Simparica Trio', '2025-06-15')).toBe('2026-07-15');
  });

  it('calculates Bravecto as every 12 weeks, its label\'s protection (not 3 calendar months, about 13)', () => {
    expect(calculateNextAntiparasiticDate('2026-06-15', 'Bravecto', '2025-10-15')).toBe('2026-09-07');
    expect(calculateNextAntiparasiticDate('2026-11-19', 'Bravecto', '2026-03-27')).toBe('2027-02-11');
  });

  it('calculates Milbemax puppy as monthly (<6m) and adult as quarterly (>=6m)', () => {
    expect(calculateNextAntiparasiticDate('2026-06-15', 'Milbemax Tab', '2026-03-15')).toBe('2026-07-15');
    expect(calculateNextAntiparasiticDate('2026-06-15', 'Milbemax Tab', '2025-12-15')).toBe('2026-09-15');
    expect(calculateNextAntiparasiticDate('2026-06-15', 'Milbemax Tab', '2025-10-15')).toBe('2026-09-15');
  });

  it('falls back to monthly (<6m) and quarterly (>=6m) for an unknown product', () => {
    expect(calculateNextAntiparasiticDate('2026-06-15', 'Xyzzy', '2026-03-15')).toBe('2026-07-15');
    expect(calculateNextAntiparasiticDate('2026-06-15', 'Xyzzy', '2025-12-15')).toBe('2026-09-15');
    expect(calculateNextAntiparasiticDate('2026-06-15', 'Xyzzy', '2025-10-15')).toBe('2026-09-15');
  });

  it('calculates biweekly vermifuge for a young puppy according to ESCCAP France', () => {
    const nextDeworming = calculateNextAntiparasiticDate('2026-04-25', 'Milbemax', '2026-03-25');
    expect(nextDeworming).toBe('2026-05-09');
  });

  it('calculates monthly vermifuge between 12 weeks and 6 months according to ESCCAP France', () => {
    const nextDeworming = calculateNextAntiparasiticDate('2026-05-23', 'Milbemax', '2026-02-23');
    expect(nextDeworming).toBe('2026-06-23');
  });

  it('calculates quarterly vermifuge over 6 months according to ESCCAP France', () => {
    const nextDeworming = calculateNextAntiparasiticDate('2026-09-23', 'Milbemax', '2026-01-23');
    expect(nextDeworming).toBe('2026-12-23');
  });

  it('evaluates vaccines per vaccine: only a later record of the same vaccine renews one (same-day CHPPi + Rage stay overdue)', () => {
    // Same call as VaccineSection: each record against the vaccination list. The 16-week visit is logged as two
    // records on the same day, and a kennel-cough shot comes later; both 2027-07-29 boosters are past on 2027-08-08.
    const vaccines: HealthRecord[] = [
      ...healthPassportDataset.filter((record) => record.id === 'v1-8w' || record.id === 'v2-12w'),
      { id: 'v3-chppi', householdId: 'hh-001', puppyId: 'pup-pistache', type: 'vaccination', name: 'CHPPi + L4 (Rappel 2 - 16 sem)', date: '2026-07-29', boosterDate: '2027-07-29' },
      { id: 'v3-rage', householdId: 'hh-001', puppyId: 'pup-pistache', type: 'vaccination', name: 'Rage (Eurican LR / Nobivac Rabies / Versiguard / Rabisin)', date: '2026-07-29', boosterDate: '2027-07-29' },
      { id: 'v4-kc', householdId: 'hh-001', puppyId: 'pup-pistache', type: 'vaccination', name: 'Toux de Chenil (Nobivac KC / Bronchi-Shield)', date: '2026-09-08', boosterDate: '2027-09-08' },
    ];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-08-08T10:00:00.000Z'));
    try {
      const urgencyById = Object.fromEntries(
        vaccines.map((record) => [record.id, getHealthRecordStatus(record, vaccines)])
      );
      expect(urgencyById).toEqual({
        'v1-8w': 'fulfilled',
        'v2-12w': 'fulfilled',
        'v3-chppi': 'overdue',
        'v3-rage': 'overdue',
        'v4-kc': 'upToDate',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('matches hand-typed vaccine names to the right vaccine (longest alias wins; r, l4, kc only as whole words)', () => {
    const record = (id: string, name: string, date: string, boosterDate: string): HealthRecord => (
      { id, householdId: 'hh-001', puppyId: 'pup-pistache', type: 'vaccination', name, date, boosterDate }
    );
    const statusOf = (target: HealthRecord, records: HealthRecord[]) => getHealthRecordStatus(target, records);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-08-01T10:00:00.000Z'));
    try {
      // 'chppi sans l4' must resolve to CHPPi sans L4 (which does not include L4), not to the first 'chppi' alias (CHPPi + L4)
      const lepto = record('lepto', 'Leptospirose L4', '2026-01-10', '2027-01-10');
      expect(statusOf(lepto, [lepto, record('sans', 'CHPPi sans L4', '2026-03-10', '2026-04-10')])).toBe('overdue');
      // An unknown name containing the letter r is not a rabies shot
      const rage = record('rage', 'Rage', '2026-01-10', '2027-01-10');
      expect(statusOf(rage, [rage, record('herpes', 'Herpès', '2026-03-10', '2027-03-10')])).toBe('overdue');
      // Whole-word short aliases still work: a later 'Lepto L4' renews the L4 shot
      expect(statusOf(lepto, [lepto, record('lepto2', 'Lepto L4', '2026-12-01', '2027-12-01')])).toBe('fulfilled');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a typed name saying L4 is CHPPi + L4, even after a brand ("Nobivac DHPPi + L4"); "sans L4" and a bare "Nobivac DHPPi" stay without L4', () => {
    // Both are yearly as adults: the name decides which line it renews
    for (const typedName of ['Nobivac DHPPi + L4', 'Nobivac DHPPi L4', 'Eurican DAPPi-L4', 'Eurican DAPPi + L4']) {
      expect(findVaccineProtocol(typedName)?.id).toBe('chppi_l4');
    }
    for (const typedName of ['CHPPi sans L4', 'Nobivac DHPPi', 'Eurican DAPPi']) {
      expect(findVaccineProtocol(typedName)?.id).toBe('chppi_sans_l4');
    }
    // An L4-only name stays L4: its first dose +4 weeks (primary course)
    expect(calculateNextVaccineBooster('2026-03-02', 'Lepto L4', '2026-01-05')).toBe('2026-03-30');

    const combo: HealthRecord = { id: 'combo', householdId: 'hh-001', puppyId: 'pup-pistache', type: 'vaccination', name: 'CHPPi / DAPPi + L4 (Eurican / Nobivac / Versican / Canigen)', date: '2026-07-22', boosterDate: '2027-07-22' };
    const typed: HealthRecord = { ...combo, id: 'typed', name: 'Nobivac DHPPi + L4', date: '2027-07-20', boosterDate: '2028-07-20' };
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-08-01T10:00:00.000Z'));
    try {
      expect(getHealthRecordStatus(combo, [combo, typed])).toBe('fulfilled');
    } finally {
      vi.useRealTimers();
    }
  });

  it('renews a CHPPi + L4 shot with a later L4-only booster (L4 sets its yearly date; owner decision F2)', () => {
    const combo: HealthRecord = { id: 'combo', householdId: 'hh-001', puppyId: 'pup-pistache', type: 'vaccination', name: 'CHPPi + L4 (Eurican / Nobivac / Versican)', date: '2027-04-03', boosterDate: '2028-04-03' };
    const leptoOnly: HealthRecord = { id: 'l4', householdId: 'hh-001', puppyId: 'pup-pistache', type: 'vaccination', name: 'Leptospirose L4', date: '2028-04-03', boosterDate: '2029-04-03' };
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2028-06-08T10:00:00.000Z'));
    try {
      expect(getHealthRecordStatus(combo, [combo, leptoOnly])).toBe('fulfilled');
      expect(getHealthRecordStatus(leptoOnly, [combo, leptoOnly])).toBe('upToDate');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not let two records of the same vaccine on the same day renew each other', () => {
    const first: HealthRecord = { id: 'rage-a', householdId: 'hh-001', puppyId: 'pup-pistache', type: 'vaccination', name: 'Rage', date: '2026-07-22', boosterDate: '2027-07-22' };
    const duplicate: HealthRecord = { ...first, id: 'rage-b' };
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-08-01T10:00:00.000Z'));
    try {
      expect(getHealthRecordStatus(first, [first, duplicate])).toBe('overdue');
      expect(getHealthRecordStatus(duplicate, [first, duplicate])).toBe('overdue');
    } finally {
      vi.useRealTimers();
    }
  });

  it('renews a vaccine with a later vaccine that covers it (real carnet: CHPPi sans L4 primo, then CHPPi + L4 shots)', () => {
    const vaccines: HealthRecord[] = [
      { id: 'sans-l4', householdId: 'hh-001', puppyId: 'pup-pistache', type: 'vaccination', name: 'CHPPi / DAPPi (sans L4)', date: '2026-06-03', boosterDate: '2026-07-04' },
      { id: 'l4-1', householdId: 'hh-001', puppyId: 'pup-pistache', type: 'vaccination', name: 'CHPPi + L4 (Eurican / Nobivac / Versican)', date: '2026-07-04', boosterDate: '2026-08-01' },
      { id: 'l4-2', householdId: 'hh-001', puppyId: 'pup-pistache', type: 'vaccination', name: 'CHPPi / DAPPi + L4 (Eurican / Nobivac / Versican / Canigen)', date: '2026-08-01', boosterDate: '2027-04-03' },
    ];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-21T10:00:00.000Z'));
    try {
      const urgencyById = Object.fromEntries(
        vaccines.map((record) => [record.id, getHealthRecordStatus(record, vaccines)])
      );
      expect(urgencyById).toEqual({ 'sans-l4': 'fulfilled', 'l4-1': 'fulfilled', 'l4-2': 'upToDate' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('evaluates deworming dataset: older doses (d1..d4) are fulfilled and the latest dose (d5) is overdue after its booster date', () => {
    // Same call as DewormingSection: each record against the deworming list. d5's booster is 2026-08-30.
    const dewormingLogs = healthPassportDataset.filter((record) => record.type === 'deworming');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-08T10:00:00.000Z'));
    try {
      const urgencyById = Object.fromEntries(
        dewormingLogs.map((record) => [record.id, getHealthRecordStatus(record, dewormingLogs)])
      );
      expect(urgencyById).toEqual({
        'd1-4w': 'fulfilled',
        'd2-6w': 'fulfilled',
        'd3-8w': 'fulfilled',
        'd4-12w': 'fulfilled',
        'd5-16w': 'overdue',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('flags the latest record as due soon up to 14 days before its booster date, up to date after that', () => {
    const urgencyForBooster = (boosterDate: string) => {
      const record = { type: 'vaccination' as const, name: 'Rage', date: '2026-08-01', boosterDate };
      return getHealthRecordStatus(record, [record]);
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-01T10:00:00.000Z'));
    try {
      expect(urgencyForBooster('2026-09-11')).toBe('soon'); // 10 days
      expect(urgencyForBooster('2026-09-15')).toBe('soon'); // 14 days
      expect(urgencyForBooster('2026-09-16')).toBe('upToDate'); // 15 days
    } finally {
      vi.useRealTimers();
    }
  });

  it('compares calendar dates (Paris): a dose due today is "soon" until midnight, overdue from the next day', () => {
    const urgencyForBooster = (boosterDate: string) => {
      const record = { type: 'deworming' as const, name: 'Credelio Plus', date: '2026-09-15', boosterDate };
      return getHealthRecordStatus(record, [record]);
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-10-15T01:30:00+02:00'));
      expect(urgencyForBooster('2026-10-15')).toBe('soon');
      vi.setSystemTime(new Date('2026-10-15T23:30:00+02:00'));
      expect(urgencyForBooster('2026-10-15')).toBe('soon');
      vi.setSystemTime(new Date('2026-10-16T00:30:00+02:00'));
      expect(urgencyForBooster('2026-10-15')).toBe('overdue');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Suggested next dates (pre-fill review items 11, 12, 13; TZ=Europe/Paris)', () => {
  // Made-up dog born 5 Jan 2026: 16 weeks old on 27 Apr 2026, 1 year old on 5 Jan 2027
  const birthDate = '2026-01-05';

  describe('vaccines: age on the injection day, French puppy series (owner decision 2026-10-14)', () => {
    it('a CHPPi-family dose before 16 weeks suggests +1 month, even when entered months later', () => {
      expect(calculateNextVaccineBooster('2026-03-02', 'chppi_l4', birthDate)).toBe('2026-04-02'); // 8 weeks
      expect(calculateNextVaccineBooster('2026-04-20', 'CHPPi / DAPPi (sans L4)', birthDate)).toBe('2026-05-20'); // 15 weeks
      expect(calculateNextVaccineBooster('2026-03-02', 'vanguard_cpv', birthDate)).toBe('2026-04-02');
    });

    it('a dose from 16 weeks to just before 6 months suggests the 1st birthday', () => {
      expect(calculateNextVaccineBooster('2026-04-27', 'chppi_l4', birthDate)).toBe('2027-01-05'); // exactly 16 weeks
      expect(calculateNextVaccineBooster('2026-05-04', 'CHPPi / DAPPi + L4 (Eurican / Nobivac / Versican / Canigen)', birthDate)).toBe('2027-01-05');
      expect(calculateNextVaccineBooster('2026-07-04', 'chppi_sans_l4', birthDate)).toBe('2027-01-05'); // the day before 6 months
    });

    it('a dose at 6 months or later is not a puppy dose: the adult rule applies (owner decision 2026-10-15)', () => {
      expect(calculateNextVaccineBooster('2026-07-05', 'chppi_l4', birthDate)).toBe('2027-07-05'); // exactly 6 months
      expect(calculateNextVaccineBooster('2026-09-10', 'chppi_sans_l4', birthDate)).toBe('2027-09-10');
      // The annual booster given a week early: +12 months, not the birthday a week later
      expect(calculateNextVaccineBooster('2026-12-29', 'chppi_l4', birthDate)).toBe('2027-12-29');
    });

    it('from the 1st birthday, the adult rules apply unchanged (yearly, parvo alone every 3 years)', () => {
      expect(calculateNextVaccineBooster('2027-01-05', 'chppi_l4', birthDate)).toBe('2028-01-05');
      expect(calculateNextVaccineBooster('2027-01-05', 'chppi_sans_l4', birthDate)).toBe('2028-01-05'); // 12 months old
      expect(calculateNextVaccineBooster('2027-07-05', 'chppi_sans_l4', birthDate)).toBe('2028-07-05'); // 18 months old
      expect(calculateNextVaccineBooster('2027-01-05', 'vanguard_cpv', birthDate)).toBe('2030-01-05'); // the 1-year booster
    });

    it('12 months is on the calendar, as 6 months is, not in average 30.4-day months', () => {
      expect(calculateNextVaccineBooster('2026-03-31', 'vanguard_cpv', '2025-03-31')).toBe('2029-03-31'); // exactly 12 months
      expect(calculateNextVaccineBooster('2026-03-30', 'vanguard_cpv', '2025-03-31')).toBe('2027-03-30'); // the day before
    });

    it('other vaccines keep their own interval, whatever the age', () => {
      expect(calculateNextVaccineBooster('2026-03-02', 'Rage', birthDate)).toBe('2027-03-02');
      const earlierL4: HealthRecord = { id: 'l4-1', householdId: 'hh-001', puppyId: 'pup-pistache', type: 'vaccination', name: 'l4', date: '2026-02-02', boosterDate: '2026-03-02' };
      expect(calculateNextVaccineBooster('2026-03-02', 'l4', birthDate, [earlierL4])).toBe('2027-03-02');
    });

    it('with no birth date, a CHPPi-family dose suggests +12 months, as before', () => {
      expect(calculateNextVaccineBooster('2026-03-02', 'chppi_l4')).toBe('2027-03-02');
      expect(calculateNextVaccineBooster('2026-03-02', 'chppi_sans_l4', '')).toBe('2027-03-02');
    });
  });

  describe('age-based wormers: age on the dose day, every 2 weeks until 12 weeks', () => {
    it('a Drontal dose under 12 weeks suggests +14 days, even when entered months later', () => {
      expect(calculateNextAntiparasiticDate('2026-03-02', 'Drontal Chiot (Sirop / Comprimés)', birthDate)).toBe('2026-03-16'); // 8 weeks
      expect(calculateNextAntiparasiticDate('2026-03-26', 'Drontal Chiot (Sirop / Comprimés)', birthDate)).toBe('2026-04-09'); // 11 weeks
    });

    it('from 12 weeks to 6 months monthly, then quarterly', () => {
      expect(calculateNextAntiparasiticDate('2026-03-30', 'Drontal Chiot (Sirop / Comprimés)', birthDate)).toBe('2026-04-30'); // 12 weeks
      expect(calculateNextAntiparasiticDate('2026-08-10', 'Milbemax', birthDate)).toBe('2026-11-10'); // 7 months
    });

    it('6 months is on the calendar, not in average 30.4-day months', () => {
      expect(calculateNextAntiparasiticDate('2026-07-01', 'Milbemax', '2026-01-01')).toBe('2026-10-01'); // exactly 6 months
      expect(calculateNextAntiparasiticDate('2026-09-29', 'Milbemax', '2026-03-31')).toBe('2026-10-29'); // the day before (30 Sep)
    });

    it('a monthly product stays +1 month at any age', () => {
      expect(calculateNextAntiparasiticDate('2026-03-02', 'Credelio Plus', birthDate)).toBe('2026-04-02');
    });

    it('with no birth date, an age-based wormer suggests +1 month, as before', () => {
      expect(calculateNextAntiparasiticDate('2026-03-02', 'Drontal Chiot (Sirop / Comprimés)')).toBe('2026-04-02');
    });
  });

  describe('calendar month arithmetic', () => {
    it('keeps the day of the month across the spring clock change', () => {
      expect(calculateNextAntiparasiticDate('2027-03-15', 'Credelio Plus', birthDate)).toBe('2027-04-15');
      expect(calculateNextAntiparasiticDate('2027-03-20', 'Credelio Plus', birthDate)).toBe('2027-04-20');
    });

    it('caps a month end at the last day of the target month', () => {
      expect(calculateNextAntiparasiticDate('2027-01-31', 'Credelio Plus', birthDate)).toBe('2027-02-28');
      expect(calculateNextAntiparasiticDate('2027-05-31', 'Simparica Trio', birthDate)).toBe('2027-06-30');
      expect(calculateNextAntiparasiticDate('2028-01-31', 'Credelio Plus', birthDate)).toBe('2028-02-29');
      expect(calculateNextVaccineBooster('2028-02-29', 'Rage', birthDate)).toBe('2029-02-28');
    });

    it('a dog born on 29 February has its 1st birthday on 28 February', () => {
      expect(calculateNextVaccineBooster('2024-06-28', 'chppi_l4', '2024-02-29')).toBe('2025-02-28');
    });

    it('+14 days crosses the clock change on the calendar', () => {
      expect(calculateNextAntiparasiticDate('2027-03-20', 'Drontal Chiot (Sirop / Comprimés)', '2027-01-20')).toBe('2027-04-03');
    });
  });
});

describe('getHealthRecordDateError (pre-fill review items 37, 38)', () => {
  it('needs a date, not after today, and a next date not before it', () => {
    expect(getHealthRecordDateError('', '2026-11-01', '2026-10-15')).toBe('dateRequired');
    expect(getHealthRecordDateError('2026-10-16', '2026-11-16', '2026-10-15')).toBe('dateInFuture');
    expect(getHealthRecordDateError('2026-10-15', '2026-10-14', '2026-10-15')).toBe('boosterBeforeDate');
    expect(getHealthRecordDateError('2026-10-15', '2026-10-15', '2026-10-15')).toBeNull();
    expect(getHealthRecordDateError('2026-10-15', '', '2026-10-15')).toBeNull(); // no next date: allowed in an edit
  });
});

// Carnet review 2026-10-16, owner decisions C6 and C8. Today: 15 Oct 2026, Paris.
describe('"À faire": every open next date, overdue first (C6); short vaccine names (C8)', () => {
  const record = (overrides: Partial<HealthRecord> & Pick<HealthRecord, 'id' | 'type' | 'name' | 'date'>): HealthRecord =>
    ({ householdId: 'hh-1', puppyId: 'pup-1', ...overrides });
  const chppiL4 = 'CHPPi / DAPPi + L4 (Eurican / Nobivac / Versican / Canigen)';
  const rage = 'Rage (Eurican LR / Nobivac Rabies / Versiguard / Rabisin)';

  it('lists every record not renewed that has a next date, overdue first, then the soonest', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-15T10:00:00+02:00'));
    try {
      const records = [
        record({ id: 'chppi-1', type: 'vaccination', name: chppiL4, date: '2026-05-01', boosterDate: '2026-06-01' }),
        record({ id: 'chppi-2', type: 'vaccination', name: chppiL4, date: '2026-06-01', boosterDate: '2026-10-20' }),
        record({ id: 'leish', type: 'vaccination', name: 'Leishmaniose (LetiFend / CaniLeish)', date: '2026-05-01', boosterDate: '2027-05-01' }),
        record({ id: 'rage', type: 'vaccination', name: rage, date: '2025-10-01', boosterDate: '2026-10-01' }),
        record({ id: 'dose-1', type: 'deworming', name: 'Credelio Plus', productName: 'Credelio Plus', date: '2026-08-20', boosterDate: '2026-09-20' }),
        record({ id: 'dose-2', type: 'deworming', name: 'Credelio Plus', productName: 'Credelio Plus', date: '2026-09-20', boosterDate: '2026-11-20' }),
        record({ id: 'kc', type: 'vaccination', name: 'Toux de Chenil (Nobivac KC / Bronchi-Shield)', date: '2026-09-01', boosterDate: null }),
      ];

      expect(getNextDue(records).map(({ record: due, urgency }) => [due.id, urgency])).toEqual([
        ['rage', 'overdue'],
        ['chppi-2', 'soon'],
        ['dose-2', 'upToDate'],
        ['leish', 'upToDate'],
      ]);
      expect(getNextDue([])).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('records due the same day come in the same order whatever the input order, so the passport and the dashboard card agree', () => {
    const vaccine = record({ id: 'v4', type: 'vaccination', name: chppiL4, date: '2026-09-21', boosterDate: '2026-10-21' });
    const dose = record({ id: 'd7', type: 'deworming', name: 'Credelio Plus', productName: 'Credelio Plus', date: '2026-09-21', boosterDate: '2026-10-21' });

    expect(getNextDue([dose, vaccine]).map(({ record: due }) => due.id)).toEqual(getNextDue([vaccine, dose]).map(({ record: due }) => due.id));
  });

  it('a protocol vaccine shows its short name; a hand-typed name or a product shows as stored', () => {
    expect(getRecordShortName({ type: 'vaccination', name: chppiL4 }, 'fr')).toBe('CHPPi + L4');
    expect(getRecordShortName({ type: 'vaccination', name: 'CHPPi / DAPPi (sans L4)' }, 'fr')).toBe('CHPPi sans L4');
    expect(getRecordShortName({ type: 'vaccination', name: rage }, 'fr')).toBe('Rage');
    expect(getRecordShortName({ type: 'vaccination', name: 'Parvovirose Précoce (CPV / Vanguard / Nobivac Parvo)' }, 'fr')).toBe('Parvovirose précoce');
    // Only an exact protocol name: 'CHPPi' alone could be either CHPPi vaccine
    expect(getRecordShortName({ type: 'vaccination', name: 'CHPPi + L4 (Rappel 1 - 12 sem)' }, 'fr')).toBe('CHPPi + L4 (Rappel 1 - 12 sem)');
    expect(getRecordShortName({ type: 'deworming', name: 'Credelio Plus', productName: 'Credelio Plus' }, 'fr')).toBe('Credelio Plus');
    expect(getRecordShortName({ type: 'deworming', name: 'Old name', productName: 'Bravecto' }, 'fr')).toBe('Bravecto');
  });

  it('in English, the English short name: never the French "Rage" (a word with another meaning in English)', () => {
    expect(getRecordShortName({ type: 'vaccination', name: rage }, 'en')).toBe('Rabies');
    expect(getRecordShortName({ type: 'vaccination', name: 'Toux de Chenil (Nobivac KC / Bronchi-Shield)' }, 'en')).toBe('Kennel cough');
    expect(getRecordShortName({ type: 'vaccination', name: chppiL4 }, 'en')).toBe('CHPPi + L4');
    expect(getRecordShortName({ type: 'vaccination', name: 'Hand-typed' }, 'en')).toBe('Hand-typed');
  });

  it('a vaccine stored under a former protocol name gets its short name too', () => {
    // The CHPPi + L4 protocol name until 2026-08-12, still stored on older records
    const formerName = 'CHPPi + L4 (Eurican / Nobivac / Versican)';
    expect(getRecordShortName({ type: 'vaccination', name: formerName }, 'fr')).toBe('CHPPi + L4');
    expect(getRecordShortName({ type: 'vaccination', name: formerName }, 'en')).toBe('CHPPi + L4');
  });

  it('every protocol vaccine has a short name in French and in English, with no brand list in parentheses', () => {
    for (const vaccine of getHealthProtocols().vaccines) {
      for (const shortName of [vaccine.shortName, vaccine.shortNameEn]) {
        expect(shortName).toBeTruthy();
        expect(shortName).not.toMatch(/[()]/);
        expect(shortName.length).toBeLessThan(vaccine.name.length);
      }
    }
  });

  // Owner, 2026-11-22: one word per kind of antiparasitic, in the app's language, the same as the "À faire" line and the tag
  it('the product list says what each product is and its schedule, in the app\'s language, with no leftover placeholder', () => {
    const products = getHealthProtocols().antiparasitics;
    const label = (id: string, health: typeof fr.health) => getAntiparasiticLabel(products.find((product) => product.id === id)!, health);
    for (const product of products) {
      expect(getAntiparasiticLabel(product, fr.health)).not.toMatch(/[{}]|undefined/);
      expect(getAntiparasiticLabel(product, en.health)).not.toMatch(/[{}]|undefined/);
    }
    expect(label('bravecto', fr.health)).toBe('Bravecto • antipuces et antitiques • toutes les 12\u00a0semaines');
    expect(label('bravecto', en.health)).toBe('Bravecto • flea and tick treatment • every 12 weeks');
    expect(label('milpro', fr.health)).toBe('Milpro • vermifuge • mensuel avant 6\u00a0mois, puis tous les 3\u00a0mois');
    expect(label('credelio_plus', fr.health)).toBe('Credelio Plus • antiparasitaire tout-en-un • mensuel');
    expect(label('advocate', en.health)).toBe('Advocate (Pipette Spot-on) • dewormer and flea treatment • monthly');
  });
});

describe('a vaccine typed under "Autre…" (C13) takes a protocol\'s rules only from its exact name, never from a brand or a few letters', () => {
  // Made-up puppy born 1 Aug 2026 (9 weeks on 1 Oct); its CHPPi + L4 of 1 Sep was due on 1 Oct, overdue on 15 Oct
  const birthDate = '2026-08-01';
  const record = (id: string, name: string, date: string, boosterDate: string): HealthRecord => (
    { id, householdId: 'hh-001', puppyId: 'pup-1', type: 'vaccination', name, date, boosterDate }
  );
  const overdueCombo = record('combo', 'CHPPi / DAPPi + L4 (Eurican / Nobivac / Versican / Canigen)', '2026-09-01', '2026-10-01');

  it.each(['Eurican Herpes 205', 'Versican Plus Pi', 'Pi', 'CH', 'L', 'a'])('"%s": the generic 12 months, and the overdue CHPPi + L4 stays in "À faire"', (typedName) => {
    expect(calculateNextVaccineBooster('2026-10-01', typedName, birthDate)).toBe('2027-10-01');

    const typed = record('typed', typedName, '2026-10-01', '2027-10-01');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-15T10:00:00+02:00'));
    try {
      expect(getHealthRecordStatus(overdueCombo, [overdueCombo, typed])).toBe('overdue');
      expect(getNextDue([overdueCombo, typed]).map((item) => item.record.id)).toEqual(['combo', 'typed']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a name that is a protocol\'s still takes its rules: an alias, a protocol name (current or former), a brand alone', () => {
    expect(calculateNextVaccineBooster('2026-10-01', 'Nobivac Rabies', birthDate)).toBe('2027-10-01');
    expect(calculateNextVaccineBooster('2026-10-01', 'Rage', birthDate)).toBe('2027-10-01');
    expect(calculateNextVaccineBooster('2026-10-01', 'CHPPi + L4 (Eurican / Nobivac / Versican)', birthDate)).toBe('2026-11-01');
    expect(calculateNextVaccineBooster('2026-10-01', 'Nobivac', birthDate)).toBe('2026-11-01');
    expect(calculateNextVaccineBooster('2026-10-01', 'Toux de chenil', birthDate)).toBe('2027-10-01');
  });
});

// Owner, 2026-11-22: the dog switched from Credelio Plus (worms, fleas and ticks) to Bravecto (fleas and ticks) and gets
// Milpro (worms) 3 months after her last Credelio Plus. Each protection keeps its own next date and its own alert.
describe('antiparasitics renew only what they protect from (Bravecto and Milpro given apart)', () => {
  const dose = (id: string, name: string, date: string, boosterDate: string): HealthRecord =>
    ({ id, householdId: 'hh-1', puppyId: 'pup-1', type: 'deworming', name, productName: name, date, boosterDate });
  const dueLines = (records: HealthRecord[]) => getNextDue(records).map(({ record, protections }) => [record.id, protections]);
  const credelio = dose('credelio', 'Credelio Plus', '2026-09-27', '2026-12-27');
  const bravecto = dose('bravecto', 'Bravecto', '2026-11-19', '2027-02-11');

  it('what each product protects from comes from its category; a product typed under "Autre…" has none', () => {
    expect(getProtections(credelio)).toEqual(['worms', 'fleasTicks']);
    expect(getProtections(bravecto)).toEqual(['fleasTicks']);
    expect(getProtections({ type: 'deworming', name: 'Milpro' })).toEqual(['worms']);
    expect(getProtections({ type: 'deworming', name: 'Milbemax Tab Chiot' })).toEqual(['worms']);
    expect(getProtections({ type: 'deworming', name: 'Seresto' })).toBeNull();
    expect(getProtections({ type: 'vaccination', name: 'Rage' })).toBeNull();
  });

  it('an all-in-one stays due for worms after a flea and tick product, until a wormer is given', () => {
    expect(dueLines([credelio, bravecto])).toEqual([['credelio', ['worms']], ['bravecto', ['fleasTicks']]]);
    expect(dueLines([credelio, bravecto, dose('milpro', 'Milpro', '2026-12-27', '2027-03-27')]))
      .toEqual([['bravecto', ['fleasTicks']], ['milpro', ['worms']]]);
  });

  it('a wormer and a flea and tick product given on different days never hide each other\'s next date', () => {
    const milpro = dose('milpro', 'Milpro', '2026-12-27', '2027-03-27');
    const nextBravecto = dose('bravecto-2', 'Bravecto', '2027-02-11', '2027-05-06');
    expect(dueLines([credelio, bravecto, milpro, nextBravecto])).toEqual([['milpro', ['worms']], ['bravecto-2', ['fleasTicks']]]);
    expect(getHealthRecordStatus(bravecto, [credelio, bravecto, milpro, nextBravecto])).toBe('fulfilled');
  });

  it('Advocate or Stronghold (fleas, no ticks) renews the worm dose only: a Bravecto reminder stays', () => {
    const advocate = dose('advocate', 'Advocate (Pipette Spot-on)', '2026-12-01', '2027-01-01');
    expect(getProtections(advocate)).toEqual(['worms']);
    expect(getProtections({ type: 'deworming', name: 'Stronghold / Stronghold Plus' })).toEqual(['worms']);
    expect(dueLines([credelio, bravecto, advocate])).toEqual([['advocate', ['worms']], ['bravecto', ['fleasTicks']]]);
  });

  it('a later all-in-one renews both a wormer and a flea and tick product', () => {
    const records = [dose('milpro', 'Milpro', '2026-11-22', '2027-02-22'), bravecto, dose('credelio-2', 'Credelio Plus', '2026-12-01', '2027-01-01')];
    expect(dueLines(records)).toEqual([['credelio-2', ['worms', 'fleasTicks']]]);
  });

  it('a product typed under "Autre…" is renewed by a later dose of the same name only, and renews no other', () => {
    const collar = dose('collar', 'Seresto', '2026-10-01', '2027-06-01');
    const records = [bravecto, collar, dose('collar-2', ' seresto ', '2026-12-01', '2027-08-01')];
    expect(getHealthRecordStatus(collar, records)).toBe('fulfilled');
    expect(dueLines([collar, dose('later', 'Credelio Plus', '2026-11-01', '2026-12-01')]))
      .toEqual([['later', ['worms', 'fleasTicks']], ['collar', null]]);
    expect(getHealthRecordStatus(credelio, [credelio, dose('typed', 'Vermifuge maison', '2026-10-10', '2027-01-10')])).not.toBe('fulfilled');
  });

  it('Milpro is a wormer on the age-based schedule: monthly before 6 months, then every 3 months', () => {
    expect(calculateNextAntiparasiticDate('2026-08-22', 'Milpro', '2026-03-27')).toBe('2026-09-22');
    expect(calculateNextAntiparasiticDate('2026-12-27', 'Milpro', '2026-03-27')).toBe('2027-03-27');
  });
});

describe('Vaccine and product names, primary courses (review 2026-12-13)', () => {
  const shot = (id: string, name: string, date: string, boosterDate: string): HealthRecord => ({ id, householdId: 'hh-1', puppyId: 'pup-1', type: 'vaccination', name, date, boosterDate });
  const dose = (id: string, name: string, date: string, boosterDate: string): HealthRecord => ({ id, householdId: 'hh-1', puppyId: 'pup-1', type: 'deworming', name, productName: name, date, boosterDate });
  const atParisTime = (iso: string, check: () => void) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(iso));
    try {
      check();
    } finally {
      vi.useRealTimers();
    }
  };

  it('a typed "Nobivac Pi" (parainfluenza) or "Eurican P" is not a piroplasmosis shot: the Piroplasmose line stays in "À faire"', () => {
    const piro = shot('piro', 'Piroplasmose (Eurican Piro / Nobivac Piro)', '2026-01-15', '2027-01-15');
    atParisTime('2027-03-01T10:00:00+01:00', () => {
      for (const typedName of ['Nobivac Pi', 'Eurican P']) {
        const typed = shot('typed', typedName, '2026-06-01', '2027-06-01');
        expect(getHealthRecordStatus(piro, [piro, typed]), typedName).toBe('overdue');
        expect(getNextDue([piro, typed]).map((item) => item.record.id)).toEqual(['piro', 'typed']);
      }
    });
  });

  it('a single typed word still matches the start of an alias word: "Lepto" is L4, "DHPP" the CHPPi family', () => {
    expect(calculateNextVaccineBooster('2026-07-22', 'Lepto', undefined, [shot('l4', 'L4 (Leptospirose 4 souches)', '2025-07-22', '2026-07-22')])).toBe('2027-07-22');
    expect(calculateNextVaccineBooster('2026-05-22', 'DHPP', '2026-03-22')).toBe('2026-06-22');
  });

  it('a name saying L4 is never a viral-only vaccine: "Vanguard Plus 5 L4" at 18 months is yearly and renews the L4 line', () => {
    const l4 = shot('l4', 'L4 (Leptospirose 4 souches)', '2026-01-15', '2027-01-15');
    expect(calculateNextVaccineBooster('2026-07-22', 'Vanguard Plus 5 L4', '2025-01-22', [l4])).toBe('2027-07-22');
    const typed = shot('typed', 'Vanguard Plus 5 L4', '2026-07-22', '2027-07-22');
    atParisTime('2027-03-01T10:00:00+01:00', () => expect(getHealthRecordStatus(l4, [l4, typed])).toBe('fulfilled'));
  });

  it('a CHPPi-family name that does not say L4 is the viral-only vaccine, whatever its brand, and never renews the L4 line; "L4R" says L4', () => {
    for (const typedName of ['DHPPi', 'CHPPi', 'DAPPi', 'Versican DHPPi', 'Canigen DHPPi', 'Nobivac DHPPi']) {
      expect(findVaccineProtocol(typedName)?.id, typedName).toBe('chppi_sans_l4');
    }
    expect(findVaccineProtocol('Versican Plus DHPPi/L4R')?.id).toBe('chppi_l4');
    expect(findVaccineProtocol('Nobivac')?.id).toBe('chppi_l4'); // a brand alone: CHPPi + L4
    const l4 = shot('l4', 'L4 (Leptospirose 4 souches)', '2026-03-01', '2027-03-01');
    const dhppi = shot('dhppi', 'DHPPi', '2026-07-22', '2029-07-22');
    atParisTime('2026-12-13T10:00:00+01:00', () => expect(getNextDue([l4, dhppi]).map((item) => item.record.id)).toEqual(['l4', 'dhppi']));
  });

  it('L4 or Piroplasmose with no earlier dose: +4 weeks, the primary course\'s 2nd dose; then yearly', () => {
    expect(calculateNextVaccineBooster('2026-09-01', 'L4 (Leptospirose 4 souches)', '2025-01-22')).toBe('2026-09-29');
    expect(calculateNextVaccineBooster('2026-09-01', 'Piroplasmose (Eurican Piro / Nobivac Piro)', '2025-01-22')).toBe('2026-09-29');
    const firstL4 = shot('l4-1', 'L4 (Leptospirose 4 souches)', '2026-09-01', '2026-09-29');
    expect(calculateNextVaccineBooster('2026-09-29', 'L4 (Leptospirose 4 souches)', '2025-01-22', [firstL4])).toBe('2027-09-29');
    // A CHPPi + L4 shot holds L4: an L4 booster after it is yearly
    const combo = shot('combo', 'CHPPi / DAPPi + L4 (Eurican / Nobivac / Versican / Canigen)', '2025-09-01', '2026-09-01');
    expect(calculateNextVaccineBooster('2026-09-01', 'L4 (Leptospirose 4 souches)', '2025-01-22', [combo])).toBe('2027-09-01');
    // Only an earlier dose counts: the same day's, or a later one, does not
    expect(calculateNextVaccineBooster('2026-09-01', 'L4 (Leptospirose 4 souches)', '2025-01-22', [{ ...firstL4, date: '2026-09-01' }])).toBe('2026-09-29');
    // Rabies has no 2-dose primary course
    expect(calculateNextVaccineBooster('2026-09-01', 'Rage', '2025-01-22')).toBe('2027-09-01');
  });

  it('each product named in a protocol entry is that product: "Milprazon", "Drontal Chiot", "Strantel"', () => {
    for (const typedName of ['Milprazon', 'Milprazikan', 'Drontal Chiot', 'Strantel']) {
      expect(getProtections({ type: 'deworming', name: typedName }), typedName).toEqual(['worms']);
    }
    expect(calculateNextAntiparasiticDate('2026-11-01', 'Milprazon', '2026-09-01')).toBe('2026-11-15');
    const drontal = dose('drontal', 'Drontal Chiot', '2026-09-01', '2026-10-01');
    const milpro = dose('milpro', 'Milpro', '2026-10-01', '2026-11-01');
    expect(getHealthRecordStatus(drontal, [drontal, milpro])).toBe('fulfilled');
  });

  it('a brand in an entry\'s name is no product: a "Biocanina pipette antipuces" does not renew a wormer', () => {
    expect(getProtections({ type: 'deworming', name: 'Biocanina pipette antipuces' })).toBeNull();
    const milpro = dose('milpro', 'Milpro', '2026-10-01', '2026-11-01');
    const pipette = dose('pipette', 'Biocanina pipette antipuces', '2026-11-05', '2026-12-05');
    atParisTime('2026-11-10T10:00:00+01:00', () => expect(getHealthRecordStatus(milpro, [milpro, pipette])).toBe('overdue'));
  });

  it('CHPPi names that include lepto say L4: "CHPPiL4", "DHPPiL4", "CHPPiL", "CHPPi + Lepto" are yearly and renew the L4 line', () => {
    for (const typedName of ['CHPPiL4', 'DHPPiL4', 'CHPPiL', 'CHPPi + Lepto']) {
      expect(calculateNextVaccineBooster('2026-07-22', typedName, '2024-01-01'), typedName).toBe('2027-07-22');
    }
    const l4 = shot('l4', 'L4 (Leptospirose 4 souches)', '2026-01-15', '2027-01-15');
    const typed = shot('typed', 'CHPPiL4', '2026-07-22', '2027-07-22');
    atParisTime('2027-03-01T10:00:00+01:00', () => expect(getHealthRecordStatus(l4, [l4, typed])).toBe('fulfilled'));
    // An L4 booster after it is yearly, not a first dose
    expect(calculateNextVaccineBooster('2027-07-22', 'L4 (Leptospirose 4 souches)', '2024-01-01', [typed])).toBe('2028-07-22');
  });

  it('Stronghold Plus is a cat product: the dog list says Stronghold only, and an older "Stronghold / Stronghold Plus" record is still Stronghold', () => {
    const stronghold = getHealthProtocols().antiparasitics.find((product) => product.id === 'stronghold')!;
    expect(stronghold.name).toBe('Stronghold');
    expect(stronghold.activeIngredients).not.toMatch(/sarolaner/i);
    expect(getProtections({ type: 'deworming', name: 'Stronghold / Stronghold Plus' })).toEqual(['worms']);
  });

  it('Advocate and Stronghold suggest +1 month at any age, even under 12 weeks', () => {
    expect(calculateNextAntiparasiticDate('2026-03-02', 'Advocate (Pipette Spot-on)', '2026-01-05')).toBe('2026-04-02');
    expect(calculateNextAntiparasiticDate('2026-08-31', 'Stronghold', '2026-01-05')).toBe('2026-09-30');
  });

  it('a product typed under "Autre…" under 12 weeks suggests +1 month, not +14 days', () => {
    expect(calculateNextAntiparasiticDate('2026-03-02', 'Vermifuge maison', '2026-01-05')).toBe('2026-04-02');
  });

  it('born on 31 August: 28 February is 6 months (adult rules), 27 February still a puppy dose', () => {
    expect(calculateNextVaccineBooster('2026-02-28', 'chppi_l4', '2025-08-31')).toBe('2027-02-28');
    expect(calculateNextVaccineBooster('2026-02-27', 'chppi_l4', '2025-08-31')).toBe('2026-08-31');
    expect(calculateNextAntiparasiticDate('2026-02-28', 'Milpro', '2025-08-31')).toBe('2026-05-28');
    expect(calculateNextAntiparasiticDate('2026-02-27', 'Milpro', '2025-08-31')).toBe('2026-03-27');
  });

  it('an adult dog on combo then L4-alone boosters: only the latest L4 line is listed (an L4 booster renews the combo)', () => {
    const records = [
      shot('combo', 'CHPPi / DAPPi + L4 (Eurican / Nobivac / Versican / Canigen)', '2026-06-01', '2027-06-01'),
      shot('l4-a', 'L4 (Leptospirose 4 souches)', '2027-06-01', '2028-06-01'),
      shot('l4-b', 'L4 (Leptospirose 4 souches)', '2028-06-01', '2029-06-01'),
    ];
    atParisTime('2029-06-01T10:00:00+02:00', () => expect(getNextDue(records).map((item) => [item.record.id, item.urgency])).toEqual([['l4-b', 'soon']]));
  });
});

describe('Withdrawn products (France, checked 2026-12-13)', () => {
  const withdrawn = /eurican lr|bronchi-shield|eurican piro|nobivac piro|canileish/i;

  it('the vaccine picker lists none of them: Eurican LR, Bronchi-Shield, Eurican Piro, Nobivac Piro, CaniLeish', () => {
    for (const vaccine of getHealthProtocols().vaccines) {
      expect(vaccine.name, vaccine.id).not.toMatch(withdrawn);
      expect(vaccine.fullName, vaccine.id).not.toMatch(withdrawn);
    }
  });

  it('a record stored under an old name keeps its vaccine, short name and booster rules', () => {
    const oldNames: Array<[string, string, string]> = [
      ['Rage (Eurican LR / Nobivac Rabies / Versiguard / Rabisin)', 'rage', 'Rage'],
      ['Toux de Chenil (Nobivac KC / Bronchi-Shield)', 'kc', 'Toux de chenil'],
      ['Piroplasmose (Eurican Piro / Nobivac Piro)', 'piroplasmose', 'Piroplasmose'],
      ['Leishmaniose (LetiFend / CaniLeish)', 'leishmaniose', 'Leishmaniose'],
    ];
    for (const [name, id, shortName] of oldNames) {
      expect(findVaccineProtocol(name)?.id, name).toBe(id);
      expect(getRecordShortName({ type: 'vaccination', name, productName: null }, 'fr'), name).toBe(shortName);
    }
    // Typed brand names still resolve
    expect(findVaccineProtocol('CaniLeish')?.id).toBe('leishmaniose');
    expect(findVaccineProtocol('Pirodog')?.id).toBe('piroplasmose');
  });
});

describe('Tapeworm line (ESCCAP GL1, checked 2026-12-13: from 6 months, a tapeworm drug at least every 3 months)', () => {
  const puppy = { id: 'pup-1', birthDate: '2026-03-27' }; // 6 months on 27 Sept
  const dose = (id: string, name: string, date: string, boosterDate: string | null): HealthRecord =>
    ({ id, householdId: 'hh-1', puppyId: puppy.id, type: 'deworming', name, productName: name, date, boosterDate });
  const tapewormLine = (records: HealthRecord[]) => getTapewormDue(records, puppy);

  it('no praziquantel ever (Drontal Chiot, then Credelio Plus): due at 6 months', () => {
    const records = [dose('d1', 'Drontal Chiot (Sirop / Comprimés)', '2026-05-24', '2026-06-24'), dose('d2', 'Credelio Plus', '2026-09-27', '2026-12-27')];
    expect(tapewormLine(records)).toMatchObject({ type: 'deworming', name: '', boosterDate: '2026-09-27' });
    expect(getNextDue(records, puppy).find((item) => item.protections?.includes('tapeworms'))?.protections).toEqual(['tapeworms']);
  });

  it('a Milpro whose own line is open already says when the next wormer is due: no second line', () => {
    expect(tapewormLine([dose('d1', 'Milpro', '2026-10-01', '2027-01-01')])).toBeNull();
  });

  it('a Milpro whose next date the owner pushed out (vet\'s advice): one line, the Milpro\'s, not a second one before it', () => {
    expect(tapewormLine([dose('d1', 'Milpro', '2026-10-01', '2027-03-01')])).toBeNull();
  });

  it('a Milpro whose worm line a Credelio Plus renewed: the tapeworm dose 3 months after the Milpro, on its product', () => {
    const records = [dose('d1', 'Milpro', '2026-10-01', '2027-01-01'), dose('d2', 'Credelio Plus', '2026-11-01', '2026-12-01')];
    expect(tapewormLine(records)).toMatchObject({ name: 'Milpro', date: '2026-10-01', boosterDate: '2027-01-01' });
  });

  it('a puppy Milbemax at 3 months: not before 6 months', () => {
    const records = [dose('d1', 'Milbemax', '2026-06-27', '2026-07-27'), dose('d2', 'Credelio Plus', '2026-07-27', '2026-08-27')];
    expect(tapewormLine(records)?.boosterDate).toBe('2026-09-27');
  });

  it('none without a birth date, without any deworming logged, or when the tapeworm dose\'s next date was emptied', () => {
    expect(getTapewormDue([dose('d1', 'Credelio Plus', '2026-09-27', '2026-10-27')], { id: 'pup-1', birthDate: '' })).toBeNull();
    expect(tapewormLine([])).toBeNull();
    expect(tapewormLine([dose('d1', 'Milpro', '2026-10-01', null)])).toBeNull();
  });

  it('Strantel, Dolpac and Drontal Chien tablets hold praziquantel; Advocate, Stronghold, Simparica Trio and Nexgard Spectra do not', () => {
    for (const product of ['Strantel', 'Dolpac', 'Drontal Chien (Comprimés)']) expect(tapewormLine([dose('d1', product, '2026-10-01', '2027-01-01')]), product).toBeNull();
    for (const product of ['Advocate', 'Stronghold', 'Simparica Trio', 'Nexgard Spectra']) {
      expect(tapewormLine([dose('d1', product, '2026-10-01', '2026-11-01')])?.boosterDate, product).toBe('2026-09-27');
    }
  });
});
