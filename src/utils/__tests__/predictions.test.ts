import { describe, it, expect } from 'vitest';
import {
  getPuppyAge,
  detectSleepSchedule,
  calculateLearnedIntervalMinutes,
  calculateLearnedPostMealDelayMinutes,
  calculateMorningSequenceOffsets,
  shouldApplyPostMealOverride,
  predictNextPee,
  predictNextPoop,
  predictNextFood,
  calculatePredictions,
  getLongestDaytimePeeHoldMinutes,
} from '../predictions';
import { getLocalHour } from '../date';
import type { Activity, PuppyProfile } from '../../types';
import { act, at, PISTACHE, newestFirst } from './fixtures';

describe('predictions utility — comprehensive test suite', () => {
  const mockProfile: PuppyProfile = {
    id: 'pup-1',
    name: 'Pistache',
    breed: 'English Cocker Spaniel',
    birthDate: '2026-04-03',
    weightKg: 7.8,
    targetMealsPerDay: 3,
    dailyFoodGramGoal: 240,
  };

  /**
   * Helper to format deterministic ISO strings for Europe/Paris (UTC+2 in August), or for another `utcOffset`
   */
  function makeParisIso(day: number, hour: number, minute: number = 0, utcOffset: string = '+02:00'): string {
    const dStr = String(day).padStart(2, '0');
    const hStr = String(hour).padStart(2, '0');
    const mStr = String(minute).padStart(2, '0');
    return `2026-08-${dStr}T${hStr}:${mStr}:00${utcOffset}`;
  }

  /**
   * Helper to generate a realistic 7-day multi-day activity dataset (modeled after real puppy logs),
   * on the local wall clock of `utcOffset`
   */
  function generateRealisticMultiDayDataset(utcOffset: string = '+02:00'): Activity[] {
    const activities: Activity[] = [];

    for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
      const dayNum = 8 + dayOffset;

      // Breakfast 07:00 AM
      activities.push({ id: `f1-${dayOffset}`, puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(dayNum, 7, 0, utcOffset), quantityGrams: 80, loggedBy: 'Sam' });

      // First-morning pee 07:15 AM
      activities.push({ id: `p1-${dayOffset}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(dayNum, 7, 15, utcOffset), loggedBy: 'Sam' });

      // Morning post-breakfast poop 07:45 AM
      activities.push({ id: `po1-${dayOffset}`, puppyId: 'pup-1', type: 'poop', timestamp: makeParisIso(dayNum, 7, 45, utcOffset), loggedBy: 'Sam' });

      // Mid-morning pee 10:00 AM
      activities.push({ id: `p2-${dayOffset}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(dayNum, 10, 0, utcOffset), loggedBy: 'Sam' });

      // Lunch 12:00 PM
      activities.push({ id: `f2-${dayOffset}`, puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(dayNum, 12, 0, utcOffset), quantityGrams: 80, loggedBy: 'Sam' });

      // Post-lunch pee 12:20 PM
      activities.push({ id: `p3-${dayOffset}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(dayNum, 12, 20, utcOffset), loggedBy: 'Sam' });

      // Afternoon pee 15:30 PM
      activities.push({ id: `p4-${dayOffset}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(dayNum, 15, 30, utcOffset), loggedBy: 'Sam' });

      // Dinner 19:00 PM
      activities.push({ id: `f3-${dayOffset}`, puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(dayNum, 19, 0, utcOffset), quantityGrams: 80, loggedBy: 'Sam' });

      // Post-dinner poop 19:35 PM
      activities.push({ id: `po2-${dayOffset}`, puppyId: 'pup-1', type: 'poop', timestamp: makeParisIso(dayNum, 19, 35, utcOffset), loggedBy: 'Sam' });

      // Bedtime pee 22:30 PM
      activities.push({ id: `p5-${dayOffset}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(dayNum, 22, 30, utcOffset), loggedBy: 'Sam' });
    }

    // Newest first, like the API (orderBy timestamp desc)
    return activities.reverse();
  }

  // 1. getPuppyAge
  describe('getPuppyAge', () => {
    it('calculates puppy age in weeks for puppies under 16 weeks', () => {
      expect(getPuppyAge('2026-06-08', '2026-08-08')).toEqual({ weeks: 8, months: 2, text: '8 weeks old' });
    });

    it('calculates puppy age in months and weeks for puppies over 16 weeks', () => {
      expect(getPuppyAge('2026-01-08', '2026-08-08')).toEqual({ weeks: 30, months: 7, text: '6 mo 4 wk old' });
    });

    it('handles future birth dates safely by returning 0 weeks', () => {
      expect(getPuppyAge('2099-01-08', '2026-08-08')).toEqual({ weeks: 0, months: 0, text: '0 weeks old' });
    });
  });

  // 3. detectSleepSchedule
  describe('detectSleepSchedule', () => {
    it('detects typical night sleep schedule from realistic activity logs', () => {
      const dataset = generateRealisticMultiDayDataset();
      const schedule = detectSleepSchedule(dataset, 'Europe/Paris');
      // Bedtime = the daily 22:30 pee; wakeup = the first log of the day (07:00 breakfast)
      expect(schedule).toEqual({ bedtimeHour: 22.5, wakeupHour: 7, bedtimeStr: '22:30', wakeupStr: '07:00' });
    });

    it('falls back to default schedule (22:00 - 07:00) when activity count is less than 5', () => {
      const dataset: Activity[] = [
        { id: '1', puppyId: 'pup-1', type: 'pee', timestamp: '2026-08-16T10:00:00.000Z', loggedBy: 'Sam' },
      ];
      const schedule = detectSleepSchedule(dataset, 'Europe/Paris');
      expect(schedule.bedtimeHour).toBe(22);
      expect(schedule.wakeupHour).toBe(7);
    });
  });

  // 4. calculateLearnedIntervalMinutes
  describe('calculateLearnedIntervalMinutes', () => {
    it('learns the 70th-percentile daytime pee interval, excluding the overnight gap and the interval ending at bedtime', () => {
      const dataset = generateRealisticMultiDayDataset();
      const schedule = detectSleepSchedule(dataset, 'Europe/Paris');
      const result = calculateLearnedIntervalMinutes(dataset, 'pee', 180, schedule, 'Europe/Paris');

      // 3 samples a day x 7 days (07:15→10:00, 10:00→12:20, 12:20→15:30); 70th percentile = 190 min
      expect(result).toMatchObject({ intervalMins: 190, sampleCount: 21, isLearned: true });
    });

    it('falls back to default interval when insufficient daytime samples exist', () => {
      const result = calculateLearnedIntervalMinutes([], 'pee', 120);
      expect(result.isLearned).toBe(false);
      expect(result.intervalMins).toBe(120);
      expect(result.sampleCount).toBe(0);
    });

    const utcSchedule = { bedtimeHour: 22, wakeupHour: 7, bedtimeStr: '22:00', wakeupStr: '07:00' };
    const logsAt = (type: 'pee' | 'poop', isoTimes: string[]) => newestFirst(isoTimes.map((isoTime) => act(type, isoTime)));

    const peesEveryDay = (clockTimes: string[]) =>
      logsAt('pee', ['15', '16', '17'].flatMap((day) => clockTimes.map((time) => `2026-08-${day}T${time}:00Z`)));

    it('caps the learned pee interval at (age in months + 1) h: a 6.7-month dog with 375-min gaps learns 375', () => {
      // 07:30 → 13:45 → 20:00 for 3 days: six 375-min daytime gaps; the ceiling is 7.7 h (462 min)
      const pees = peesEveryDay(['07:30', '13:45', '20:00']);

      expect(calculateLearnedIntervalMinutes(pees, 'pee', 240, utcSchedule, 'UTC', 6.7)).toMatchObject({ intervalMins: 375, sampleCount: 6, isLearned: true });
    });

    it('caps a 2-month dog with 200-min gaps at 180 min (2 + 1 h)', () => {
      // 07:40 → 11:00 → 14:20 → 17:40 for 3 days: nine 200-min daytime gaps
      const pees = peesEveryDay(['07:40', '11:00', '14:20', '17:40']);

      expect(calculateLearnedIntervalMinutes(pees, 'pee', 120, utcSchedule, 'UTC', 2)).toMatchObject({ intervalMins: 180, sampleCount: 9, isLearned: true });

      // predictNextPee caps with the dog's age on `now`: 2.0 months on 17 Aug, so the 17:40 pee is due at 20:40
      const twoMonthOld = { ...mockProfile, birthDate: '2026-06-17' };
      const prediction = predictNextPee(pees, twoMonthOld, new Date('2026-08-17T18:00:00Z'), { timeZone: 'UTC', sleepSchedule: utcSchedule });
      expect(prediction.standardExpectedAt?.toISOString()).toBe('2026-08-17T20:40:00.000Z');
    });

    it('never learns a pee interval above 8 h, even for a 12-month dog (13 h by age)', () => {
      // 07:30 → 16:00 for 3 days: three 510-min daytime gaps, counted, and capped at the 8 h ceiling
      const pees = peesEveryDay(['07:30', '16:00']);

      expect(calculateLearnedIntervalMinutes(pees, 'pee', 240, utcSchedule, 'UTC', 12)).toMatchObject({ intervalMins: 480, sampleCount: 3, isLearned: true });
    });

    it('counts daytime gaps over 8 h: a dog holding 8 h 20 learns the 8 h ceiling, not her shorter gaps', () => {
      // Balma, 13 Dec 2026: 09:30 → 17:50 (500 min) → 23:00 (310 min, ends at bedtime, left out) for 3 days
      const pees = peesEveryDay(['09:30', '17:50', '23:00']);
      const schedule = { bedtimeHour: 23, wakeupHour: 9.5, bedtimeStr: '23:00', wakeupStr: '09:30' };

      expect(calculateLearnedIntervalMinutes(pees, 'pee', 240, schedule, 'UTC', 8.6)).toMatchObject({ intervalMins: 480, sampleCount: 3, isLearned: true });
    });

    it('drops a gap over twice the age ceiling: a 3-month puppy does not hold 9 h awake, a pee was not logged', () => {
      // 07:30 → 10:30 → 13:30 → 22:30: two 180-min gaps a day, and a 540-min gap over 2 x 4 h, for 3 days
      const pees = peesEveryDay(['07:30', '10:30', '13:30', '22:30']);
      const schedule = { bedtimeHour: 23, wakeupHour: 7.5, bedtimeStr: '23:00', wakeupStr: '07:30' };

      expect(calculateLearnedIntervalMinutes(pees, 'pee', 180, schedule, 'UTC', 3)).toMatchObject({ intervalMins: 180, sampleCount: 6, isLearned: true });
    });

    it('counts the gap from a first pee up to 1 h 30 before the learned wake-up (a median: half the days start earlier)', () => {
      // Wake-up 09:30; first pees at 08:15, then 15:15 (420 min) and 18:15 (180 min), for 3 days
      const pees = peesEveryDay(['08:15', '15:15', '18:15']);
      const schedule = { bedtimeHour: 23, wakeupHour: 9.5, bedtimeStr: '23:00', wakeupStr: '09:30' };

      expect(calculateLearnedIntervalMinutes(pees, 'pee', 240, schedule, 'UTC', 8.6)).toMatchObject({ intervalMins: 420, sampleCount: 6, isLearned: true });
    });

    it('still leaves out a night pee from 04:00, more than 1 h 30 before the learned wake-up', () => {
      // Wake-up 07:00: 04:30 is a night break, so 04:30 → 07:15 is not a daytime gap; 07:15 → 10:15 → 13:15 are
      const pees = peesEveryDay(['04:30', '07:15', '10:15', '13:15']);

      expect(calculateLearnedIntervalMinutes(pees, 'pee', 120, utcSchedule, 'UTC', 3)).toMatchObject({ intervalMins: 180, sampleCount: 6, isLearned: true });
    });

    it('leaves out a young puppy\'s 04:40 night break with a 06:00 wake-up: daytime never starts before 05:00', () => {
      // Wake-up 06:00 (slack would reach 04:30): 04:40 → 07:30 is the night; 07:30 → 09:30 → 11:30 are daytime gaps
      const pees = peesEveryDay(['04:40', '07:30', '09:30', '11:30']);
      const schedule = { bedtimeHour: 22, wakeupHour: 6, bedtimeStr: '22:00', wakeupStr: '06:00' };

      expect(calculateLearnedIntervalMinutes(pees, 'pee', 120, schedule, 'UTC', 1.9)).toMatchObject({ intervalMins: 120, sampleCount: 6, isLearned: true });
    });

    it('gives the longest daytime hold of the last 14 days, overnight gaps and older days left out', () => {
      const pees = logsAt('pee', [
        '2026-08-01T09:00:00Z', '2026-08-01T19:00:00Z', // 10 h, more than 14 days before 17 Aug
        '2026-08-16T08:00:00Z', '2026-08-16T16:17:00Z', '2026-08-16T21:00:00Z', // 8 h 17, 4 h 43
        '2026-08-17T08:30:00Z', '2026-08-17T15:00:00Z', // 10 h 30 overnight, then 6 h 30
      ]);
      const now = new Date('2026-08-17T16:00:00Z');

      expect(getLongestDaytimePeeHoldMinutes(pees, utcSchedule, now, 'UTC', 8.6)).toBe(497);
      expect(getLongestDaytimePeeHoldMinutes(pees.slice(0, 1), utcSchedule, now, 'UTC', 8.6)).toBeNull();
    });

    it('raises a learned poop interval below 180 min to 180 min', () => {
      const poops = logsAt('poop', ['08:00', '10:00', '12:00', '14:00'].map((time) => `2026-08-17T${time}:00Z`));

      expect(calculateLearnedIntervalMinutes(poops, 'poop', 360, utcSchedule, 'UTC')).toMatchObject({ intervalMins: 180, sampleCount: 3, isLearned: true });
    });

    it('drops pee gaps under 45 min and poop gaps under 90 min (second void on the same walk)', () => {
      // 35-min pee gaps and 75-min poop gaps are dropped; only the 3 gaps between walks are learned (3 needed)
      const pees = logsAt('pee', ['08:00', '08:35', '12:00', '12:35', '16:00', '16:35', '20:00', '20:35'].map((time) => `2026-08-17T${time}:00Z`));
      const poops = logsAt('poop', ['05:00', '06:15', '10:00', '11:15', '15:00', '16:15', '20:00', '21:15'].map((time) => `2026-08-17T${time}:00Z`));

      expect(calculateLearnedIntervalMinutes(pees, 'pee', 240, utcSchedule, 'UTC')).toMatchObject({ intervalMins: 205, sampleCount: 3, isLearned: true });
      expect(calculateLearnedIntervalMinutes(poops, 'poop', 360, utcSchedule, 'UTC')).toMatchObject({ intervalMins: 225, sampleCount: 3, isLearned: true });
    });

    it('learns poop gaps within one day only: the night gap is no daytime interval', () => {
      // Two poops a day, 07:30 and 15:30 (8 h), then a 16 h night: the 3 same-day gaps learn 8 h, not 12 h
      const poops = logsAt('poop', ['15', '16', '17'].flatMap((day) => [`2026-08-${day}T07:30:00Z`, `2026-08-${day}T15:30:00Z`]));

      expect(calculateLearnedIntervalMinutes(poops, 'poop', 360, utcSchedule, 'UTC')).toMatchObject({ intervalMins: 480, sampleCount: 3, isLearned: true });
    });
  });

  // 5. calculatePredictions — Detailed Case Testing
  describe('calculatePredictions', () => {
    const dataset = generateRealisticMultiDayDataset();

    // 5.1 Pee Predictions
    describe('Pee Predictions', () => {
      it('predicts daytime baseline pee interval when no recent food trigger is active', () => {
        const referenceTime = new Date('2026-08-14T14:00:00+02:00'); // Aug 14, 14:00 PM Paris
        const predictions = calculatePredictions(dataset, mockProfile, referenceTime, 'Europe/Paris');

        expect(predictions.peeMode).toBe('daytime_baseline');
        // 12:20 pee + learned 2h45
        expect(at(predictions.nextPeeExpectedAt!)).toBe('2026-08-14 15:05');
        expect(predictions.peeReason).toContain('Learned average');
      });

      it('triggers immediate post-meal pee override when food is logged after last pee (within 60 minutes)', () => {
        const referenceTime = new Date('2026-08-14T12:10:00+02:00'); // 10 min after lunch at 12:00 Paris
        // The 12:20 pee is still in the future, so the 12:00 lunch comes after the last pee (10:00)
        const predictions = calculatePredictions(dataset, mockProfile, referenceTime, 'Europe/Paris');
        expect(predictions.peeMode).toBe('post_meal_override');
        expect(predictions.peeReason).toContain('Post-meal potty break');
        // Lunch + learned 15 min post-meal delay
        expect(at(predictions.nextPeeExpectedAt!)).toBe('2026-08-14 12:15');
      });

      describe('post-meal pee window (learned 15 min delay + 40 min) after the 12:00 lunch, with no pee since 10:00', () => {
        // Without the 12:20 pee, the 12:00 lunch is after the last pee (10:00)
        const noPeeAfterLunch = dataset.filter((activity) => activity.id !== 'p3-6');

        it('keeps the post-meal pee override inside the window (12:30, and 12:55 at its edge)', () => {
          for (const clockTime of ['12:30', '12:55']) {
            const predictions = calculatePredictions(noPeeAfterLunch, mockProfile, new Date(`2026-08-14T${clockTime}:00+02:00`), 'Europe/Paris');

            expect(predictions.peeMode).toBe('post_meal_override');
            expect(at(predictions.nextPeeExpectedAt!)).toBe('2026-08-14 12:15');
          }
        });

        it('expires the post-meal pee override one minute past the window (12:56)', () => {
          const predictions = calculatePredictions(noPeeAfterLunch, mockProfile, new Date('2026-08-14T12:56:00+02:00'), 'Europe/Paris');

          expect(predictions.peeMode).toBe('daytime_baseline');
          expect(at(predictions.nextPeeExpectedAt!)).toBe('2026-08-14 13:10');
        });

        it('expires the post-meal pee override after the window (13:15) and reverts to the daytime baseline', () => {
          const predictions = calculatePredictions(noPeeAfterLunch, mockProfile, new Date('2026-08-14T13:15:00+02:00'), 'Europe/Paris');

          expect(predictions.peeMode).toBe('daytime_baseline');
          expect(predictions.peeReason).not.toMatch(/post-meal/i);
          // 10:00 pee + learned 3h10
          expect(at(predictions.nextPeeExpectedAt!)).toBe('2026-08-14 13:10');
        });
      });

      it('enters night mode and predicts morning wakeup during sleep hours (e.g. 02:00 AM)', () => {
        const referenceTime = new Date('2026-08-15T02:00:00+02:00'); // 02:00 AM night Paris
        const predictions = calculatePredictions(dataset, mockProfile, referenceTime, 'Europe/Paris');

        expect(predictions.peeMode).toBe('night_sleep');
        expect(predictions.peeReason).toContain('Morning outing');
        expect(predictions.peeUrgency).toBe('safe');
      });

      it('shows the morning outing as soon in the last 20 min before wake-up (08:25), still in night mode', () => {
        const activities = [act('pee', '2026-08-16T23:00:00+02:00')];
        const schedule = { bedtimeHour: 23.5, wakeupHour: 8 + 25 / 60, bedtimeStr: '23:30', wakeupStr: '08:25' };

        const at0810 = calculatePredictions(activities, PISTACHE, new Date('2026-08-17T08:10:00+02:00'), 'Europe/Paris', schedule);
        expect(at0810.peeMode).toBe('night_sleep');
        expect(at(at0810.nextPeeExpectedAt!)).toBe('2026-08-17 08:25');
        expect(at0810.peeUrgency).toBe('soon');

        const at0730 = calculatePredictions(activities, PISTACHE, new Date('2026-08-17T07:30:00+02:00'), 'Europe/Paris', schedule);
        expect(at0730.peeMode).toBe('night_sleep');
        expect(at0730.peeUrgency).toBe('safe');
      });

      it('includes mid-night break for young puppies under 2.5 months during night mode', () => {
        const youngProfile: PuppyProfile = { ...mockProfile, birthDate: '2026-07-08' }; // ~5 weeks old
        const nightTime = new Date('2026-08-15T00:30:00+02:00'); // 00:30 AM night Paris

        const youngDataset: Activity[] = [
          { id: '1', puppyId: 'pup-1', type: 'pee', timestamp: '2026-08-14T23:00:00+02:00', loggedBy: 'Sam' },
        ];

        const predictions = calculatePredictions(youngDataset, youngProfile, nightTime, 'Europe/Paris');
        expect(predictions.peeMode).toBe('night_sleep');
        expect(predictions.peeReason).toContain('Young puppy mid-night potty break');
      });

      it('still schedules the mid-night break just under the 2.5-month cutoff (2.2 months old)', () => {
        const predictions = calculatePredictions(
          [act('pee', '2026-08-17T22:00:00Z')],
          { ...PISTACHE, birthDate: '2026-06-11' },
          new Date('2026-08-17T23:00:00Z'),
          'UTC'
        );

        expect(predictions.peeMode).toBe('night_sleep');
        expect(predictions.peeReason).toBe('Night mode: Young puppy mid-night potty break');
        // 22:00 pee + 4 h
        expect(predictions.nextPeeExpectedAt!.toISOString()).toBe('2026-08-18T02:00:00.000Z');
      });

      it('keeps a pee from the same day (08:00, less than 18 h before the 22:00 bedtime) due past bedtime instead of rolling to the morning', () => {
        const predictions = calculatePredictions([act('pee', '2026-08-17T08:00:00Z')], PISTACHE, new Date('2026-08-17T22:30:00Z'), 'UTC');

        // 08:00 + 4 h standard interval, still owed tonight
        expect(predictions.peeMode).toBe('daytime_baseline');
        expect(predictions.nextPeeExpectedAt!.toISOString()).toBe('2026-08-17T12:00:00.000Z');
        expect(predictions.peeUrgency).toBe('overdue');
      });

      it('keeps daytime mode past bedtime until the pre-bed pee is logged, then switches to night mode', () => {
        const referenceTime = new Date('2026-08-14T22:45:00+02:00'); // 22:45 PM Paris (bedtime is 22:30)

        const withoutPreBedPee = calculatePredictions(
          dataset.filter((activity) => activity.id !== 'p5-6'),
          mockProfile,
          referenceTime,
          'Europe/Paris'
        );
        expect(withoutPreBedPee.peeMode).toBe('daytime_baseline');
        expect(withoutPreBedPee.peeUrgency).toBe('overdue');
        // 15:30 pee + learned 3h10
        expect(at(withoutPreBedPee.nextPeeExpectedAt!)).toBe('2026-08-14 18:40');

        const withPreBedPee = calculatePredictions(dataset, mockProfile, referenceTime, 'Europe/Paris');
        expect(withPreBedPee.peeMode).toBe('night_sleep');
        expect(at(withPreBedPee.nextPeeExpectedAt!)).toBe('2026-08-15 07:00');
      });

      it('applies the post-meal pee trigger only below 5 months when no post-meal history is learned', () => {
        const referenceTime = new Date('2026-08-14T12:10:00+02:00');
        const activities = [act('pee', '2026-08-14T10:00:00+02:00'), act('food', '2026-08-14T12:00:00+02:00')];

        // 4.9 months old: 12:00 lunch + 20 min age fallback
        const underFiveMonths = calculatePredictions(activities, { ...PISTACHE, birthDate: '2026-03-17' }, referenceTime, 'Europe/Paris');
        expect(underFiveMonths.peeMode).toBe('post_meal_override');
        expect(at(underFiveMonths.nextPeeExpectedAt!)).toBe('2026-08-14 12:20');

        // 5.2 months old: 10:00 pee + 4h standard interval
        const overFiveMonths = calculatePredictions(activities, { ...PISTACHE, birthDate: '2026-03-08' }, referenceTime, 'Europe/Paris');
        expect(overFiveMonths.peeMode).toBe('daytime_baseline');
        expect(at(overFiveMonths.nextPeeExpectedAt!)).toBe('2026-08-14 14:00');
      });
    });

    // 5.2 Poop Predictions
    describe('Poop Predictions', () => {
      it('predicts gastrocolic post-meal poop break when food is logged after last poop (within 90 minutes)', () => {
        const referenceTime = new Date('2026-08-14T12:20:00+02:00'); // 12:20 PM Paris
        const simplePostMealDataset: Activity[] = [
          { id: '1', puppyId: 'pup-1', type: 'poop', timestamp: '2026-08-14T08:00:00+02:00', loggedBy: 'Sam' },
          { id: '2', puppyId: 'pup-1', type: 'food', timestamp: '2026-08-14T12:00:00+02:00', loggedBy: 'Sam' },
        ];

        const predictions = calculatePredictions(simplePostMealDataset, mockProfile, referenceTime, 'Europe/Paris');
        expect(predictions.poopMode).toBe('post_meal_override');
        expect(predictions.poopReason).toContain('Post-meal poop break');
      });

      it('ends the hard-stool pause at 05:35 (21:11 + 8.4 h): at 10:00 the 07:10 morning outing is overdue (R3)', () => {
        const referenceTime = new Date('2026-08-15T10:00:00+02:00'); // Aug 15, 10:00 AM Paris

        const constipationDataset: Activity[] = [
          { id: '1', puppyId: 'pup-1', type: 'poop', timestamp: '2026-08-14T21:11:00+02:00', stoolConsistency: 'hard', loggedBy: 'Sam' },
          { id: '2', puppyId: 'pup-1', type: 'food', timestamp: '2026-08-15T08:00:00+02:00', loggedBy: 'Sam' },
        ];

        const predictions = calculatePredictions(constipationDataset, mockProfile, referenceTime, 'Europe/Paris');
        // Pause = max(1.4 x 6 h fallback interval, 8 h) = 8.4 h; then the default 07:00 wake-up + 10 min
        expect(predictions.poopReason).toBe('First poop of the day (~07:10)');
        expect(at(predictions.nextPoopExpectedAt!)).toBe('2026-08-15 07:10');
        expect(predictions.poopUrgency).toBe('overdue');
      });

      it('keeps the badge safe during the pause, even 14 min before it ends in the night (R3)', () => {
        const predictions = calculatePredictions(
          [act('poop', '2026-08-17T22:00:00+02:00', { stoolConsistency: 'hard' })],
          PISTACHE,
          new Date('2026-08-18T06:10:00+02:00'),
          'Europe/Paris',
          { bedtimeHour: 22.5, wakeupHour: 7.5, bedtimeStr: '22:30', wakeupStr: '07:30' }
        );

        // 22:00 + 8.4 h = 06:24
        expect(predictions.poopReason).toBe('Digestive recovery: pause after hard stool');
        expect(at(predictions.nextPoopExpectedAt!)).toBe('2026-08-18 06:24');
        expect(predictions.poopUrgency).toBe('safe');
      });

      it('reads a hard stool from the consistency only, not from words in the notes (R3)', () => {
        const predictions = calculatePredictions(
          [act('poop', '2026-08-17T08:00:00Z', { stoolConsistency: 'normal', notes: 'grande promenade au parc' })],
          PISTACHE,
          new Date('2026-08-17T10:00:00Z'),
          'UTC'
        );

        // 08:00 + 6 h standard interval, no recovery pause
        expect(predictions.poopReason).toBe('Standard digestive interval (~6h)');
        expect(predictions.nextPoopExpectedAt!.toISOString()).toBe('2026-08-17T14:00:00.000Z');
      });

      it('pauses at least 8 h after a hard stool when 1.4 x the learned interval is shorter', () => {
        const poops = newestFirst([
          act('poop', '2026-08-17T06:00:00Z'),
          act('poop', '2026-08-17T10:00:00Z'),
          act('poop', '2026-08-17T14:00:00Z'),
          act('poop', '2026-08-17T18:00:00Z', { stoolConsistency: 'hard' }),
        ]);

        const predictions = calculatePredictions(poops, PISTACHE, new Date('2026-08-17T19:00:00Z'), 'UTC');

        // Learned 240 min x 1.4 = 336 min is below the 480-min floor: 18:00 + 8 h
        expect(predictions.poopReason).toBe('Digestive recovery: pause after hard stool');
        expect(predictions.nextPoopExpectedAt!.toISOString()).toBe('2026-08-18T02:00:00.000Z');
        expect(predictions.poopUrgency).toBe('safe');
      });

      it('goes back to the standard interval, with its urgency, once the hard-stool pause is over (17 h later)', () => {
        const lateBedtime = { bedtimeHour: 23.5, wakeupHour: 6, bedtimeStr: '23:30', wakeupStr: '06:00' };

        // 05:00 hard stool, 17 h before 22:00
        const predictions = calculatePredictions(
          [act('poop', '2026-08-17T05:00:00Z', { stoolConsistency: 'hard' })],
          PISTACHE,
          new Date('2026-08-17T22:00:00Z'),
          'UTC',
          lateBedtime
        );

        expect(predictions.poopReason).toBe('Standard digestive interval (~6h)');
        // The standard time never lands before the pause ends (05:00 + 8.4 h)
        expect(predictions.nextPoopExpectedAt!.toISOString()).toBe('2026-08-17T13:24:00.000Z');
        expect(predictions.poopUrgency).toBe('overdue');
      });

      it('hands over from the hard-stool pause to "due now", not to "overdue by hours"', () => {
        const dayOnly = { bedtimeHour: 23.5, wakeupHour: 6, bedtimeStr: '23:30', wakeupStr: '06:00' };
        const hardStool = [act('poop', '2026-08-17T08:00:00Z', { stoolConsistency: 'hard' })];
        const predictAt = (isoTime: string) => calculatePredictions(hardStool, PISTACHE, new Date(isoTime), 'UTC', dayOnly);

        // Pause ends at 08:00 + max(1.4 x 6 h, 8 h) = 16:24
        const lastMinuteOfPause = predictAt('2026-08-17T16:23:00Z');
        expect(lastMinuteOfPause.poopReason).toBe('Digestive recovery: pause after hard stool');
        expect(lastMinuteOfPause.poopUrgency).toBe('safe');

        const pauseOver = predictAt('2026-08-17T16:24:00Z');
        expect(pauseOver.nextPoopExpectedAt!.toISOString()).toBe('2026-08-17T16:24:00.000Z');
        expect(pauseOver.poopUrgency).toBe('overdue');
      });

      it('keeps the pre-bed poop only until bedtime + 1 h, not bedtime + half the interval', () => {
        // A poop every 11 h, the last at 14:48: the standard 01:48 is before bedtime (22:51) + 5.5 h
        // (3 of the gaps fall within one day, the day ending at 04:00)
        const poops = newestFirst(
          ['2026-08-16T07:48', '2026-08-16T18:48', '2026-08-17T05:48', '2026-08-17T16:48', '2026-08-18T03:48', '2026-08-18T14:48'].map((time) => act('poop', `${time}:00+02:00`))
        );
        const schedule = { bedtimeHour: 22.85, wakeupHour: 8.62, bedtimeStr: '22:51', wakeupStr: '08:37' };

        const beforeBedtimePlusOneHour = calculatePredictions(poops, PISTACHE, new Date('2026-08-18T23:30:00+02:00'), 'Europe/Paris', schedule);
        expect(beforeBedtimePlusOneHour.poopMode).toBe('daytime_baseline');
        expect(beforeBedtimePlusOneHour.poopReason).toBe('Learned average: ~11h digestive interval');
        expect(at(beforeBedtimePlusOneHour.nextPoopExpectedAt!)).toBe('2026-08-19 01:48');
        expect(beforeBedtimePlusOneHour.poopUrgency).toBe('safe');

        const deepNight = calculatePredictions(poops, PISTACHE, new Date('2026-08-19T02:00:00+02:00'), 'Europe/Paris', schedule);
        expect(deepNight.poopMode).toBe('night_sleep');
        expect(deepNight.poopReason).toBe('Morning outing (~08:47)');
        expect(deepNight.poopUrgency).toBe('safe');
      });

      it('enters night sleep mode for poop during overnight hours', () => {
        const referenceTime = new Date('2026-08-15T01:30:00+02:00'); // 01:30 AM night Paris
        const predictions = calculatePredictions(dataset, mockProfile, referenceTime, 'Europe/Paris');

        expect(predictions.poopMode).toBe('night_sleep');
        expect(predictions.poopReason).toMatch(/morning outing/i);
      });

      it('applies the post-meal poop trigger only below 5 months when no post-meal history is learned', () => {
        const referenceTime = new Date('2026-08-14T12:20:00+02:00');
        const activities = [act('poop', '2026-08-14T08:00:00+02:00'), act('food', '2026-08-14T12:00:00+02:00')];

        // 4.9 months old: 12:00 lunch + 35 min age fallback
        const underFiveMonths = calculatePredictions(activities, { ...PISTACHE, birthDate: '2026-03-17' }, referenceTime, 'Europe/Paris');
        expect(underFiveMonths.poopMode).toBe('post_meal_override');
        expect(at(underFiveMonths.nextPoopExpectedAt!)).toBe('2026-08-14 12:35');

        // 5.2 months old: 08:00 poop + 6h standard interval
        const overFiveMonths = calculatePredictions(activities, { ...PISTACHE, birthDate: '2026-03-08' }, referenceTime, 'Europe/Paris');
        expect(overFiveMonths.poopMode).toBe('daytime_baseline');
        expect(at(overFiveMonths.nextPoopExpectedAt!)).toBe('2026-08-14 14:00');
      });

      it('treats unpooped morning stool as overdue when post-meal override window has elapsed, symmetric with pee', () => {
        const youngProfile: PuppyProfile = { ...mockProfile, birthDate: '2026-06-08' };
        const olderProfile: PuppyProfile = { ...mockProfile, birthDate: '2026-01-08' };

        const referenceTime = new Date('2026-08-14T14:00:00+02:00');

        const activities: Activity[] = [
          { id: '1', puppyId: 'pup-1', type: 'poop', timestamp: '2026-08-13T19:00:00+02:00', loggedBy: 'Sam' },
          { id: '2', puppyId: 'pup-1', type: 'food', timestamp: '2026-08-14T12:00:00+02:00', loggedBy: 'Sam' },
        ];

        const predYoung = calculatePredictions(activities, youngProfile, referenceTime, 'Europe/Paris');
        const predOlder = calculatePredictions(activities, olderProfile, referenceTime, 'Europe/Paris');

        // At 14:00 (2h post meal), post-meal window elapsed and puppy has not pooped since yesterday 19:00:
        // Morning poop is overdue (anchored to morning wakeup ~07:00), not pushed into future
        expect(predYoung.poopMode).toBe('daytime_baseline');
        expect(getLocalHour(predYoung.nextPoopExpectedAt!, 'Europe/Paris')).toBe(7);
        expect(predYoung.poopUrgency).toBe('overdue');
        expect(predOlder.poopMode).toBe('daytime_baseline');
        expect(getLocalHour(predOlder.nextPoopExpectedAt!, 'Europe/Paris')).toBe(7);
        expect(predOlder.poopUrgency).toBe('overdue');
      });
    });

    // 5.3 Food Predictions
    describe('Food Predictions', () => {
      it('calculates vet recommended target meals per day based on age (4 for <3mo, 3 for 3-6mo, 2 for >6mo)', () => {
        const pup2mo: PuppyProfile = { ...mockProfile, birthDate: '2026-06-08', targetMealsPerDay: 0 };
        const pup4mo: PuppyProfile = { ...mockProfile, birthDate: '2026-04-08', targetMealsPerDay: 0 };
        const pup8mo: PuppyProfile = { ...mockProfile, birthDate: '2025-12-08', targetMealsPerDay: 0 };

        const refTime = new Date('2026-08-14T10:00:00+02:00');

        const p2 = calculatePredictions([], pup2mo, refTime, 'Europe/Paris');
        const p4 = calculatePredictions([], pup4mo, refTime, 'Europe/Paris');
        const p8 = calculatePredictions([], pup8mo, refTime, 'Europe/Paris');

        expect(p2.foodReason).toContain('Meal 1 of 4');
        expect(p4.foodReason).toContain('Meal 1 of 3');
        expect(p8.foodReason).toContain('Meal 1 of 2');
      });

      it('schedules breakfast 15 min after the wake-up pee when no meal is logged today, overdue at 08:15', () => {
        const referenceTime = new Date('2026-08-14T08:15:00+02:00'); // 08:15 AM Paris
        const noMealsToday = dataset.filter((activity) => !activity.id.startsWith('f') || !activity.id.endsWith('-6'));

        const predictions = calculatePredictions(noMealsToday, mockProfile, referenceTime, 'Europe/Paris');
        expect(predictions.foodMode).toBe('daytime_schedule');
        // Learned breakfast is 07:00, but the 07:15 wake-up pee pushes it to 07:30
        expect(predictions.foodReason).toBe('Breakfast (~07:30, Meal 1 of 3)');
        expect(predictions.foodUrgency).toBe('overdue');
      });

      it('expects the next meal at its learned time when partial meals have been logged today', () => {
        const referenceTime = new Date('2026-08-14T10:00:00+02:00'); // 10:00 AM Paris, only the 07:00 breakfast is logged today

        const predictions = calculatePredictions(dataset, mockProfile, referenceTime, 'Europe/Paris');
        expect(predictions.foodMode).toBe('daytime_schedule');
        // The learned 12:00 lunch, not the middle of the time left until bedtime
        expect(predictions.foodReason).toBe('Meal 2 of 3 (~12:00)');
        expect(at(predictions.nextFoodExpectedAt!)).toBe('2026-08-14 12:00');
      });

      it('flags breakfast as soon within 15 min of it (07:03 for the 07:15 breakfast, 15 min after the 07:00 pee)', () => {
        const predictions = calculatePredictions([act('pee', '2026-08-17T07:00:00Z')], PISTACHE, new Date('2026-08-17T07:03:00Z'), 'UTC');

        expect(predictions.nextFoodExpectedAt!.toISOString()).toBe('2026-08-17T07:15:00.000Z');
        expect(predictions.foodUrgency).toBe('soon');
      });

      it('without meal history, expects the last of 2 meals 2.5 h before the 22:00 bedtime, not halfway from breakfast', () => {
        const predictions = calculatePredictions(
          [act('food', '2026-08-17T08:00:00Z')],
          { ...PISTACHE, targetMealsPerDay: 2 },
          new Date('2026-08-17T09:00:00Z'),
          'UTC'
        );

        // Usual 07:00 and 19:30; breakfast an hour late: 12.5 h x (22:00 - 08:00) / (22:00 - 07:00) later
        expect(predictions.foodReason).toBe('Meal 2 of 2 (~19:40)');
        expect(predictions.nextFoodExpectedAt!.toISOString()).toBe('2026-08-17T19:40:00.000Z');

        // The missed meal stops at bedtime: at 23:00 (bedtime + 1 h) the card shows tomorrow's breakfast
        const pastBedtime = calculatePredictions(
          [act('food', '2026-08-17T08:00:00Z')],
          { ...PISTACHE, targetMealsPerDay: 2 },
          new Date('2026-08-17T23:00:00Z'),
          'UTC'
        );
        expect(pastBedtime.foodMode).toBe('night_sleep');
        expect(pastBedtime.foodReason).toBe('Breakfast (~07:00, Meal 1 of 2)'); // wake-up: today is not complete
        expect(pastBedtime.nextFoodExpectedAt!.toISOString()).toBe('2026-08-18T07:00:00.000Z');
        expect(pastBedtime.foodUrgency).toBe('safe');
      });

      it('keeps meal 2 safe at 15:30 after a 09:45 breakfast (bedtime 23:30): due ~21:16, about 2 h before bedtime', () => {
        const predictions = calculatePredictions(
          [act('food', '2026-08-17T09:45:00+02:00', { quantityGrams: 100 })],
          { ...PISTACHE, targetMealsPerDay: 2, dailyFoodGramGoal: 200 },
          new Date('2026-08-17T15:30:00+02:00'),
          'Europe/Paris',
          { bedtimeHour: 23.5, wakeupHour: 8, bedtimeStr: '23:30', wakeupStr: '08:00' }
        );

        // Usual 08:00 and 21:00 (bedtime - 2.5 h); breakfast 1 h 45 late shortens the 13 h gap a little
        expect(predictions.foodReason).toBe('Meal 2 of 2 (~21:16)');
        expect(at(predictions.nextFoodExpectedAt!)).toBe('2026-08-17 21:16');
        expect(predictions.foodUrgency).toBe('safe');
      });

      it('never shows the remaining portion as overdue: 85 g + 80 g of 200 g is soon and due now at 21:30', () => {
        const predictions = calculatePredictions(
          newestFirst([
            act('food', '2026-08-17T09:00:00+02:00', { quantityGrams: 85 }),
            act('food', '2026-08-17T15:00:00+02:00', { quantityGrams: 80 }),
          ]),
          { ...PISTACHE, targetMealsPerDay: 2, dailyFoodGramGoal: 200 },
          new Date('2026-08-17T21:30:00+02:00'),
          'Europe/Paris',
          { bedtimeHour: 23.5, wakeupHour: 8, bedtimeStr: '23:30', wakeupStr: '08:00' }
        );

        // 15:00 + (23:30 - 15:00) / 2 = 19:15 is past at 21:30, so the card shows it due now (no 'overdue by' countdown)
        expect(predictions.foodReason).toBe('Remaining portion (spaced ~4.3h)');
        expect(at(predictions.nextFoodExpectedAt!)).toBe('2026-08-17 21:30');
        expect(predictions.foodUrgency).toBe('soon');
        expect(predictions.portionGrams).toBe(35);
      });

      it('drops the remaining portion within 2 h of bedtime: tomorrow\'s breakfast (vets: the last meal a couple of hours before bed)', () => {
        const meals = newestFirst([
          act('food', '2026-08-17T10:50:00+02:00', { quantityGrams: 70 }),
          act('food', '2026-08-17T19:30:00+02:00', { quantityGrams: 80 }),
        ]);
        const profile = { ...PISTACHE, targetMealsPerDay: 2, dailyFoodGramGoal: 200 };
        const schedule = { bedtimeHour: 23 + 17 / 60, wakeupHour: 9.5, bedtimeStr: '23:17', wakeupStr: '09:30' };

        // 19:30 + 2.5 h = 22:00, after 23:17 - 2 h: no extra meal tonight, the card shows tomorrow's first meal
        const predictions = calculatePredictions(meals, profile, new Date('2026-08-17T20:00:00+02:00'), 'Europe/Paris', schedule);
        expect(predictions.foodReason).toBe('Breakfast (~10:50, Meal 1 of 2)');
        expect(at(predictions.nextFoodExpectedAt!)).toBe('2026-08-18 10:50');
        expect(predictions.foodUrgency).toBe('safe');
      });

      it('flags goal reached once 90% of the daily gram goal is logged', () => {
        const referenceTime = new Date('2026-08-14T19:30:00+02:00'); // 19:30 PM Paris after dinner
        const predictions = calculatePredictions(dataset, mockProfile, referenceTime, 'Europe/Paris');

        expect(predictions.foodMode).toBe('goal_reached');
        expect(predictions.foodUrgency).toBe('safe');
        expect(predictions.foodReason).toContain('Daily goal reached');
      });

      it('with no daily gram goal, flags goal reached once the target meal count is logged', () => {
        const noGramGoal: PuppyProfile = { ...mockProfile, dailyFoodGramGoal: 0 };

        // 2 of 3 meals logged at 13:00
        const twoMeals = calculatePredictions(dataset, noGramGoal, new Date('2026-08-14T13:00:00+02:00'), 'Europe/Paris');
        expect(twoMeals.foodMode).toBe('daytime_schedule');
        expect(twoMeals.portionGrams).toBeUndefined();

        // 3 of 3 meals logged at 19:30: the reason counts meals, not grams
        const threeMeals = calculatePredictions(dataset, noGramGoal, new Date('2026-08-14T19:30:00+02:00'), 'Europe/Paris');
        expect(threeMeals.foodMode).toBe('goal_reached');
        expect(threeMeals.foodReason).toBe('Daily goal reached (3 meals)');
        expect(threeMeals.portionGrams).toBeUndefined();
      });

      it('with no daily gram goal and 1 meal a day, the reason says "1 meal"', () => {
        const oneMealADay: PuppyProfile = { ...mockProfile, dailyFoodGramGoal: 0, targetMealsPerDay: 1 };
        const predictions = calculatePredictions(
          [act('food', '2026-08-17T08:00:00+02:00')], oneMealADay, new Date('2026-08-17T12:00:00+02:00'), 'Europe/Paris'
        );
        expect(predictions.foodMode).toBe('goal_reached');
        expect(predictions.foodReason).toBe('Daily goal reached (1 meal)');
      });

      it('enters night sleep mode for food during overnight hours', () => {
        const referenceTime = new Date('2026-08-15T02:00:00+02:00'); // 02:00 AM Paris
        const predictions = calculatePredictions(dataset, mockProfile, referenceTime, 'Europe/Paris');

        expect(predictions.foodMode).toBe('night_sleep');
        expect(predictions.foodUrgency).toBe('safe');
      });

      describe('meals count on the logical day (04:00 cutoff), like the timeline and the Feed button (R7)', () => {
        const twoMealPlan: PuppyProfile = { ...PISTACHE, targetMealsPerDay: 2, dailyFoodGramGoal: 200 };
        const schedule = { bedtimeHour: 22.5, wakeupHour: 7.5, bedtimeStr: '22:30', wakeupStr: '07:30' };

        it('counts a 00:20 top-up in the previous day: at 08:00 the next meal is breakfast with the standard 100 g', () => {
          const activities = newestFirst([
            act('food', '2026-08-19T09:00:00+02:00', { quantityGrams: 100 }),
            act('food', '2026-08-19T18:00:00+02:00', { quantityGrams: 60 }),
            act('food', '2026-08-20T00:20:00+02:00', { quantityGrams: 60 }),
          ]);

          const predictions = calculatePredictions(activities, twoMealPlan, new Date('2026-08-20T08:00:00+02:00'), 'Europe/Paris', schedule);

          expect(predictions.foodMode).toBe('daytime_schedule');
          expect(predictions.foodReason).toBe('Breakfast (~09:00, Meal 1 of 2)');
          expect(at(predictions.nextFoodExpectedAt!)).toBe('2026-08-20 09:00');
          expect(predictions.foodUrgency).toBe('safe');
          expect(predictions.portionGrams).toBe(100);
        });

        it('does not add a 01:40 meal to the next day: one 100 g breakfast at 15:00 is not the daily goal', () => {
          const activities = newestFirst([
            act('food', '2026-08-19T09:00:00+02:00', { quantityGrams: 100 }),
            act('food', '2026-08-20T01:40:00+02:00', { quantityGrams: 150 }),
            act('food', '2026-08-20T09:30:00+02:00', { quantityGrams: 100 }),
          ]);

          const predictions = calculatePredictions(activities, twoMealPlan, new Date('2026-08-20T15:00:00+02:00'), 'Europe/Paris', schedule);

          expect(predictions.foodMode).toBe('daytime_schedule');
          expect(predictions.foodReason).toContain('Meal 2 of 2');
          expect(predictions.portionGrams).toBe(100);
        });

        it('keeps a missed meal until bedtime + 1 h only: at 23:55 (bedtime 22:30) it is night mode, safe', () => {
          const predictions = calculatePredictions(
            [act('food', '2026-08-20T09:00:00+02:00', { quantityGrams: 100 })],
            twoMealPlan,
            new Date('2026-08-20T23:55:00+02:00'),
            'Europe/Paris',
            schedule
          );

          expect(predictions.foodMode).toBe('night_sleep');
          expect(predictions.foodUrgency).toBe('safe');
          expect(predictions.foodReason).toBe('Breakfast (~07:30, Meal 1 of 2)');
          expect(at(predictions.nextFoodExpectedAt!)).toBe('2026-08-21 07:30');
        });
      });
    });

    // 5.4 Cross-Timezone Robustness
    describe('Cross-Timezone Robustness', () => {
      it('evaluates identical local predictions for the same local routine in any IANA timezone', () => {
        const zones: Array<[string, string]> = [
          ['Europe/Paris', '+02:00'],
          ['America/New_York', '-04:00'],
          ['Pacific/Honolulu', '-10:00'],
        ];

        for (const [timeZone, utcOffset] of zones) {
          const localRoutine = generateRealisticMultiDayDataset(utcOffset);
          const afternoon = calculatePredictions(localRoutine, mockProfile, new Date(makeParisIso(14, 14, 0, utcOffset)), timeZone);
          const night = calculatePredictions(localRoutine, mockProfile, new Date(makeParisIso(15, 2, 0, utcOffset)), timeZone);

          expect(afternoon.peeMode).toBe('daytime_baseline');
          expect(at(afternoon.nextPeeExpectedAt!, timeZone)).toBe('2026-08-14 15:05');
          expect(night.peeMode).toBe('night_sleep');
          expect(at(night.nextPeeExpectedAt!, timeZone)).toBe('2026-08-15 07:00');
        }
      });

      it('keeps the 07:00 morning outing on the wall clock across the DST fall-back night', () => {
        // 2026-10-25: Paris goes from UTC+2 to UTC+1 at 03:00; 02:30+01:00 is after the change
        const predictions = calculatePredictions(
          [act('pee', '2026-10-24T22:00:00+02:00')],
          PISTACHE,
          new Date('2026-10-25T02:30:00+01:00'),
          'Europe/Paris'
        );

        expect(predictions.peeMode).toBe('night_sleep');
        expect(predictions.nextPeeExpectedAt!.toISOString()).toBe('2026-10-25T06:00:00.000Z'); // 07:00 UTC+1
      });

      it('at 23:30 the night before the spring-forward change, predicts the next morning on 28 Mar, not 29 Mar (R11)', () => {
        // 2027-03-28: Paris goes from UTC+1 to UTC+2 at 02:00, so that night is 23 h long
        const predictions = calculatePredictions(
          newestFirst([act('poop', '2027-03-27T21:00:00+01:00'), act('pee', '2027-03-27T22:30:00+01:00')]),
          PISTACHE,
          new Date('2027-03-27T23:30:00+01:00'),
          'Europe/Paris',
          { bedtimeHour: 22.5, wakeupHour: 7, bedtimeStr: '22:30', wakeupStr: '07:00' }
        );

        expect([predictions.peeMode, predictions.poopMode, predictions.foodMode]).toEqual(['night_sleep', 'night_sleep', 'night_sleep']);
        // 07:00 wake-up, + default 10-min poop offset, breakfast at wake-up (no meal logged), all on the upcoming morning
        expect(at(predictions.nextPeeExpectedAt!)).toBe('2027-03-28 07:00');
        expect(at(predictions.nextPoopExpectedAt!)).toBe('2027-03-28 07:10');
        expect(at(predictions.nextFoodExpectedAt!)).toBe('2027-03-28 07:00');
      });
    });
  });

  // 6. Regression Bug Fixes (Bugs 1 - 5)
  describe('Regression Bug Fixes', () => {
    it('Bug 1: early morning potty before estimated wakeup overrides Night Mode', () => {
      // Reference time: 07:15 AM today Paris. Wakeup schedule is 07:37 AM.
      // A pee log occurred at 07:05 AM today.
      const refTime = new Date('2026-08-20T07:15:00+02:00');
      const activities: Activity[] = [
        { id: '1', puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(20, 7, 5), loggedBy: 'Sam' },
      ];

      const predictions = calculatePredictions(
        activities,
        mockProfile,
        refTime,
        'Europe/Paris',
        { bedtimeHour: 22, wakeupHour: 7.61, bedtimeStr: '22:00', wakeupStr: '07:37' }
      );

      expect(predictions.peeMode).toBe('daytime_baseline');
      expect(predictions.peeReason).toBe('Standard bladder interval (~4h)');
      expect(at(predictions.nextPeeExpectedAt!)).toBe('2026-08-20 11:05');
    });

    it('Bug 2: late evening potty (e.g. 21:22 PM) predicts wakeup TOMORROW morning (+10h) and urgency is safe', () => {
      // Reference time: 21:22 PM today Paris. Bedtime is 21:30 PM. Wakeup is 07:37 AM.
      const refTime = new Date('2026-08-20T21:22:00+02:00');
      const activities: Activity[] = [
        { id: '1', puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(20, 21, 18), loggedBy: 'Sam' },
      ];

      const predictions = calculatePredictions(
        activities,
        mockProfile,
        refTime,
        'Europe/Paris',
        { bedtimeHour: 21.5, wakeupHour: 7.61, bedtimeStr: '21:30', wakeupStr: '07:37' }
      );

      expect(predictions.peeUrgency).toBe('safe');
      expect(predictions.peeMode).toBe('daytime_baseline'); // still before the 21:30 bedtime
      // Target wakeup must be tomorrow at 07:37 AM
      expect(at(predictions.nextPeeExpectedAt!)).toBe('2026-08-21 07:37');
    });

    it('Bug 4: feeding 3 small 40g meals (totaling 120g / 240g goal) does NOT trigger goal_reached', () => {
      const refTime = new Date('2026-08-20T15:00:00+02:00'); // 15:00 PM afternoon Paris
      const smallMeals: Activity[] = [
        { id: '1', puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(20, 7, 0), quantityGrams: 40, loggedBy: 'Sam' },
        { id: '2', puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(20, 11, 0), quantityGrams: 40, loggedBy: 'Sam' },
        { id: '3', puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(20, 14, 0), quantityGrams: 40, loggedBy: 'Sam' },
      ];

      const predictions = calculatePredictions(
        smallMeals,
        mockProfile,
        refTime,
        'Europe/Paris',
        { bedtimeHour: 22, wakeupHour: 7, bedtimeStr: '22:00', wakeupStr: '07:00' }
      );

      // Should still be in daytime schedule because 120g is only 50% of the 240g goal
      expect(predictions.foodMode).toBe('daytime_schedule');
      expect(predictions.foodReason).toContain('Remaining portion');
    });

    it('Bug 5: detectSleepSchedule moves bedtime to 23:00 after 5 recent late nights that follow 9 nights at 21:00', () => {
      const earlyNights: Activity[] = [];
      for (let dayIndex = 0; dayIndex < 9; dayIndex++) {
        earlyNights.push(act('pee', makeParisIso(8 + dayIndex, 7, 0)), act('pee', makeParisIso(8 + dayIndex, 21, 0)));
      }
      const lateNights: Activity[] = [];
      for (let dayIndex = 0; dayIndex < 5; dayIndex++) {
        lateNights.push(act('pee', makeParisIso(17 + dayIndex, 7, 0)), act('pee', makeParisIso(17 + dayIndex, 23, 0)));
      }

      expect(detectSleepSchedule(newestFirst(earlyNights), 'Europe/Paris').bedtimeStr).toBe('21:00');
      expect(detectSleepSchedule(newestFirst([...earlyNights, ...lateNights]), 'Europe/Paris').bedtimeStr).toBe('23:00');
    });

    // R10: the schedules were learned from every log, so a future-dated typo set their "now". A next-year log
    // empties the 30-day meal and morning-sequence windows (breakfast falls back to 07:30, morning poop to wake-up
    // + 10 min); a year 2062 log also underflows every decay weight to 0, so bedtime becomes the earliest one (21:00).
    it.each([
      ['next year', '2027-08-21T08:00:00+02:00'],
      ['2062 for 2026', '2062-08-21T08:00:00+02:00'],
    ])('R10: a food log dated %s moves neither breakfast, bedtime nor the morning poop', (_label, typoTimestamp) => {
      // 9 nights at 21:00 then 5 at 23:00 (as in Bug 5); wake-up pee 07:45, breakfast 08:00, poop 08:20
      const routine: Activity[] = [];
      for (let dayIndex = 0; dayIndex < 14; dayIndex++) {
        const day = 8 + dayIndex;
        routine.push(
          act('pee', makeParisIso(day, 7, 45)),
          act('food', makeParisIso(day, 8, 0), { quantityGrams: 80 }),
          act('poop', makeParisIso(day, 8, 20)),
          act('food', makeParisIso(day, 12, 30), { quantityGrams: 80 }),
          act('food', makeParisIso(day, 18, 30), { quantityGrams: 80 }),
          act('pee', makeParisIso(day, dayIndex < 9 ? 21 : 23, 0)),
        );
      }
      const withTypo = newestFirst([...routine, act('food', typoTimestamp, { quantityGrams: 80 })]);
      const refTime = new Date('2026-08-22T07:00:00+02:00');

      const clean = calculatePredictions(newestFirst(routine), mockProfile, refTime, 'Europe/Paris');
      expect(clean.sleepSchedule?.bedtimeStr).toBe('23:00');
      expect(clean.mealSchedule?.[0]).toBe(8 * 60);
      expect(at(clean.nextFoodExpectedAt!)).toBe('2026-08-22 08:00');
      expect(at(clean.nextPoopExpectedAt!)).toBe('2026-08-22 08:20');

      expect(calculatePredictions(withTypo, mockProfile, refTime, 'Europe/Paris')).toEqual(clean);
      // Called directly, predictNextPoop learns its morning offset from the past logs only
      const poopResult = predictNextPoop(withTypo, mockProfile, refTime, { timeZone: 'Europe/Paris', sleepSchedule: clean.sleepSchedule });
      expect(poopResult.nextExpectedAt).toEqual(clean.nextPoopExpectedAt);
    });
  });

  // 7. Decoupled Predictors & Empirical Morning Sequence Tests
  describe('Poop on walks and the usual count (Balma-like days)', () => {
    // A 10-month dog walked at 09:30, 16:30 and 22:30: she poops on the morning and afternoon walks
    const adult = { ...PISTACHE, birthDate: '2025-10-10', targetMealsPerDay: 2 };
    const schedule = { bedtimeHour: 22.5, wakeupHour: 9.5, bedtimeStr: '22:30', wakeupStr: '09:30' };
    const walkDay = (day: string) => [
      act('pee', `${day}T09:30:00+02:00`), act('poop', `${day}T09:35:00+02:00`),
      act('pee', `${day}T16:30:00+02:00`), act('poop', `${day}T16:35:00+02:00`),
      act('pee', `${day}T22:30:00+02:00`),
    ];
    const history = ['2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13'].flatMap(walkDay);
    const predictAt = (today: Activity[], time: string) =>
      calculatePredictions(newestFirst([...history, ...today]), adult, new Date(`2026-08-14T${time}:00+02:00`), 'Europe/Paris', schedule);
    const morning = [act('pee', '2026-08-14T09:30:00+02:00'), act('poop', '2026-08-14T09:35:00+02:00')];

    it('expects the next poop on the next walk, the pee card\'s', () => {
      const pred = predictAt(morning, '10:00');

      expect(pred.poopReason).toBe('Next walk (~16:30)');
      expect(at(pred.nextPoopExpectedAt!)).toBe(at(pred.nextPeeExpectedAt!));
    });

    it('moves to the walk after when a walk passes without a poop', () => {
      const pred = predictAt([...morning, act('pee', '2026-08-14T16:30:00+02:00')], '17:00');

      // The pee card keeps the time the dog can hold (23:30); the poop comes with the last walk, at bedtime at the latest
      expect(pred.peeReason).toBe('Learned average: ~7h bladder interval');
      expect(pred.poopReason).toBe('Next walk (~22:30)');
    });

    it('keeps a late walk amber on the poop card: the pee card turns red', () => {
      const pred = predictAt(morning, '17:00');

      expect(pred.peeUrgency).toBe('overdue');
      expect(pred.poopUrgency).toBe('soon');
    });

    it('follows the walks from an early wake-up too, before the learned 09:30', () => {
      const early = [act('pee', '2026-08-14T07:00:00+02:00'), act('poop', '2026-08-14T07:05:00+02:00')];

      // Tonight's bedtime is the bound at 07:30 as at 09:31: the card does not jump when the learned wake-up passes
      for (const time of ['07:30', '09:31']) expect(predictAt(early, time).poopReason).toBe('Next walk (~14:00)');
    });

    it('counts two poops on the same walk once toward the usual count', () => {
      const pred = predictAt([...morning, act('poop', '2026-08-14T09:55:00+02:00')], '10:00');

      expect(pred.poopReason).toBe('Next walk (~16:30)');
    });

    it('points at the morning outing once the day\'s usual 2 poops are done', () => {
      const pred = predictAt([...morning, act('pee', '2026-08-14T16:30:00+02:00'), act('poop', '2026-08-14T16:35:00+02:00')], '17:00');

      expect(pred.poopReason).toBe('Morning outing (~09:35)');
      expect(at(pred.nextPoopExpectedAt!)).toBe('2026-08-15 09:35');
      expect(pred.poopUrgency).toBe('safe');
    });

    it('a late walk is due now on the poop card, never a past time', () => {
      const pred = predictAt(morning, '17:00');

      expect(pred.poopReason).toBe('Next walk (~16:30)');
      expect(at(pred.nextPoopExpectedAt!)).toBe('2026-08-14 17:00');
      expect(pred.poopUrgency).toBe('soon');
    });

    it('after tonight\'s last walk without a poop: the morning outing, not a red card until bedtime', () => {
      const pred = predictAt([...morning, act('pee', '2026-08-14T16:30:00+02:00'), act('pee', '2026-08-14T22:00:00+02:00')], '22:10');

      expect(pred.poopReason).toBe('Morning outing (~09:35)');
      expect(at(pred.nextPoopExpectedAt!)).toBe('2026-08-15 09:35');
      expect(pred.poopUrgency).toBe('safe');
    });

    it('a dog up before its learned wake-up that has done its usual poops: tomorrow\'s morning outing, not today\'s', () => {
      const early = [
        act('pee', '2026-08-14T06:30:00+02:00'), act('poop', '2026-08-14T06:35:00+02:00'),
        act('pee', '2026-08-14T08:30:00+02:00'), act('poop', '2026-08-14T08:35:00+02:00'),
      ];
      const pred = predictAt(early, '09:10');

      expect(pred.poopReason).toBe('Morning outing (~09:35)');
      expect(at(pred.nextPoopExpectedAt!)).toBe('2026-08-15 09:35');
      expect(pred.poopUrgency).toBe('safe');
    });

    it('a dog with no pee logs gets no walk target: the same-day interval', () => {
      const poopsOnly = ['2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13']
        .flatMap((day) => [act('poop', `${day}T09:35:00+02:00`), act('poop', `${day}T16:35:00+02:00`)]);
      const pred = calculatePredictions(newestFirst([...poopsOnly, act('poop', '2026-08-14T09:35:00+02:00')]), adult, new Date('2026-08-14T10:00:00+02:00'), 'Europe/Paris', schedule);

      expect(pred.poopReason).toBe('Learned average: ~7h digestive interval');
      expect(at(pred.nextPoopExpectedAt!)).toBe('2026-08-14 16:35');
    });

    it('under 5 poops in the 14 days the walk rule is off', () => {
      const twoDays = ['2026-08-12', '2026-08-13'].flatMap((day) => [act('pee', `${day}T09:30:00+02:00`), act('poop', `${day}T09:35:00+02:00`), act('pee', `${day}T16:30:00+02:00`)]);
      const pred = calculatePredictions(newestFirst([...twoDays, ...morning]), adult, new Date('2026-08-14T10:00:00+02:00'), 'Europe/Paris', schedule);

      expect(pred.poopReason).toBe('Standard digestive interval (~6h)');
      expect(at(pred.nextPoopExpectedAt!)).toBe('2026-08-14 15:35');
    });

    it('learns the usual count from 3 finished days: with 2, the day\'s 2nd poop does not end the day', () => {
      const twoDays = ['2026-08-12', '2026-08-13'].flatMap(walkDay);
      const today = [...morning, act('pee', '2026-08-14T16:30:00+02:00'), act('poop', '2026-08-14T16:35:00+02:00')];
      const pred = calculatePredictions(newestFirst([...twoDays, ...today]), adult, new Date('2026-08-14T17:00:00+02:00'), 'Europe/Paris', schedule);

      expect(pred.poopReason).toBe('Learned average: ~7h digestive interval');
      expect(at(pred.nextPoopExpectedAt!)).toBe('2026-08-14 23:35');
    });

    it('a dog that poops once a day: after it, tomorrow\'s morning outing', () => {
      const onceADay = ['2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13'].flatMap((day) => [
        act('pee', `${day}T09:30:00+02:00`), act('poop', `${day}T09:35:00+02:00`), act('pee', `${day}T16:30:00+02:00`), act('pee', `${day}T22:30:00+02:00`),
      ]);
      const pred = calculatePredictions(newestFirst([...onceADay, ...morning]), adult, new Date('2026-08-14T10:00:00+02:00'), 'Europe/Paris', schedule);

      expect(pred.poopReason).toBe('Morning outing (~09:35)');
      expect(at(pred.nextPoopExpectedAt!)).toBe('2026-08-15 09:35');
      expect(pred.poopUrgency).toBe('safe');
    });

    it('a puppy that poops 4 times a day: the 3rd poop keeps the same-day interval, the 4th ends the day', () => {
      const fourADay = (day: string) => ['07:05', '10:35', '14:05', '17:35'].map((time) => act('poop', `${day}T${time}:00+02:00`));
      const logs = ['2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13'].flatMap(fourADay);
      const today = fourADay('2026-08-14');
      const predict = (time: string, upTo: number) =>
        calculatePredictions(newestFirst([...logs, ...today.slice(0, upTo)]), PISTACHE, new Date(`2026-08-14T${time}:00+02:00`), 'Europe/Paris', schedule);

      const afterThird = predict('14:30', 3);
      expect(afterThird.poopReason).toBe('Learned average: ~3h30 digestive interval');
      expect(at(afterThird.nextPoopExpectedAt!)).toBe('2026-08-14 17:35');
      const afterFourth = predict('18:00', 4);
      expect(afterFourth.poopReason).toMatch(/^Morning outing/);
      expect(at(afterFourth.nextPoopExpectedAt!).slice(0, 10)).toBe('2026-08-15');
    });

    it('a diarrhoea stool on a walk: hourly checks, not the next walk', () => {
      const pred = predictAt([act('pee', '2026-08-14T09:30:00+02:00'), act('poop', '2026-08-14T09:35:00+02:00', { stoolConsistency: 'diarrhea' })], '10:00');

      expect(pred.poopReason).toBe('Digestive alert: frequent checks recommended');
      expect(at(pred.nextPoopExpectedAt!)).toBe('2026-08-14 10:35');
      expect(pred.poopUrgency).toBe('soon');
    });

    it('a hard stool on a walk: the pause (1.4 x 7 h), not the next walk', () => {
      const pred = predictAt([act('pee', '2026-08-14T09:30:00+02:00'), act('poop', '2026-08-14T09:35:00+02:00', { stoolConsistency: 'hard' })], '16:00');

      expect(pred.poopReason).toBe('Digestive recovery: pause after hard stool');
      expect(at(pred.nextPoopExpectedAt!)).toBe('2026-08-14 19:23');
      expect(pred.poopUrgency).toBe('safe');
    });
  });

  describe('Decoupled Predictors & Empirical Morning Sequence', () => {
    it('predictNextPee executes independently and matches the calculatePredictions pee fields', () => {
      const dataset = generateRealisticMultiDayDataset();
      const refTime = new Date('2026-08-14T14:00:00+02:00');
      const peeResult = predictNextPee(dataset, mockProfile, refTime, { timeZone: 'Europe/Paris' });
      const facade = calculatePredictions(dataset, mockProfile, refTime, 'Europe/Paris');

      expect(peeResult).toEqual({
        nextExpectedAt: facade.nextPeeExpectedAt,
        standardExpectedAt: facade.standardPeeExpectedAt,
        deltaMins: facade.peeDeltaMins,
        mode: facade.peeMode,
        urgency: facade.peeUrgency,
        reason: facade.peeReason,
      });
      expect(peeResult.mode).toBe('daytime_baseline');
      expect(at(peeResult.nextExpectedAt!)).toBe('2026-08-14 15:05');
      expect(peeResult.deltaMins).toBe(25);
      expect(peeResult.urgency).toBe('safe');
    });

    it('predictNextPoop executes independently: 07:45 poop + learned 11h50 same-day interval, not the 15:05 walk before it', () => {
      const dataset = generateRealisticMultiDayDataset();
      const refTime = new Date('2026-08-14T14:00:00+02:00');
      const poopResult = predictNextPoop(dataset, mockProfile, refTime, { timeZone: 'Europe/Paris' });

      // The dog poops on its walks, but its short gaps between poops end after the 15:05 walk
      expect(poopResult.mode).toBe('daytime_baseline');
      expect(poopResult.reason).toBe('Learned average: ~11h50 digestive interval');
      expect(at(poopResult.nextExpectedAt!)).toBe('2026-08-14 19:35');
      expect(poopResult.deltaMins).toBe(30);
    });

    it('predictNextFood executes independently: third meal of 80 g at the learned 19:00 dinner', () => {
      const dataset = generateRealisticMultiDayDataset();
      const refTime = new Date('2026-08-14T14:00:00+02:00');
      const foodResult = predictNextFood(dataset, mockProfile, refTime, { timeZone: 'Europe/Paris' });

      expect(foodResult.mode).toBe('daytime_schedule');
      expect(foodResult.reason).toBe('Meal 3 of 3 (~19:00)');
      expect(at(foodResult.nextExpectedAt!)).toBe('2026-08-14 19:00');
      expect(foodResult.portionGrams).toBe(80);
    });

    it('calculateMorningSequenceOffsets learns the morning poop offset from historical morning logs', () => {
      const activities: Activity[] = [];
      // 5 days of data: Pee at 07:00, Poop at 07:07 (+7m), Breakfast at 07:18 (+18m)
      for (let d = 0; d < 5; d++) {
        activities.push({ id: `p-${d}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(17 + d, 7, 0), loggedBy: 'Sam' });
        activities.push({ id: `po-${d}`, puppyId: 'pup-1', type: 'poop', timestamp: makeParisIso(17 + d, 7, 7), loggedBy: 'Sam' });
        activities.push({ id: `f-${d}`, puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(17 + d, 7, 18), quantityGrams: 80, loggedBy: 'Sam' });
      }

      const offsets = calculateMorningSequenceOffsets(activities, 'Europe/Paris');
      expect(offsets).toEqual({ morningPoopOffsetMins: 7 });
    });

    it('calculateMorningSequenceOffsets falls back to 10 min without a morning poop', () => {
      expect(calculateMorningSequenceOffsets([], 'Europe/Paris')).toEqual({ morningPoopOffsetMins: 10 });
      expect(calculateMorningSequenceOffsets([act('pee', makeParisIso(17, 7, 0))], 'Europe/Paris')).toEqual({ morningPoopOffsetMins: 10 });
    });

    it('at 02:00 in night mode, predicts the morning sequence pee <= poop <= food from the wake-up time and learned offsets', () => {
      const activities: Activity[] = [];
      for (let d = 0; d < 5; d++) {
        activities.push({ id: `p-${d}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(17 + d, 7, 20), loggedBy: 'Sam' });
        activities.push({ id: `po-${d}`, puppyId: 'pup-1', type: 'poop', timestamp: makeParisIso(17 + d, 7, 28), loggedBy: 'Sam' });
        activities.push({ id: `f-${d}`, puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(17 + d, 7, 42), quantityGrams: 80, loggedBy: 'Sam' });
        activities.push(act('food', makeParisIso(17 + d, 12, 30)), act('food', makeParisIso(17 + d, 18, 45)));
        // Evening poop and bedtime pee, so the poop interval is learned under 24 h and bedtime is 22:00
        activities.push(act('poop', makeParisIso(17 + d, 18, 30)), act('pee', makeParisIso(17 + d, 22, 0)));
      }

      const nightRefTime = new Date('2026-08-22T02:00:00+02:00'); // 02:00 AM Paris
      const predictions = calculatePredictions(newestFirst(activities), mockProfile, nightRefTime, 'Europe/Paris');

      expect([predictions.peeMode, predictions.poopMode, predictions.foodMode]).toEqual(['night_sleep', 'night_sleep', 'night_sleep']);
      // The 18:30 poop + learned interval lands at 05:32, in the night...
      expect(at(predictions.standardPoopExpectedAt!)).toBe('2026-08-22 05:32');
      // ...so pee, poop and breakfast follow the 07:20 wake-up on the upcoming morning (Aug 22), NOT the next day (+29 hours):
      // wake-up, + learned 8-min pee → poop offset, learned 07:42 breakfast
      expect(at(predictions.nextPeeExpectedAt!)).toBe('2026-08-22 07:20');
      expect(at(predictions.nextPoopExpectedAt!)).toBe('2026-08-22 07:28');
      expect(predictions.poopReason).toBe('Morning outing (~07:28)');
      expect(at(predictions.nextFoodExpectedAt!)).toBe('2026-08-22 07:42');
    });

    it('predicts next upcoming breakfast accurately at 00:20 AM without adding an extra 24 hours', () => {
      const activities: Activity[] = [
        { id: 'f-1', puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(25, 8, 0), quantityGrams: 80, loggedBy: 'Sam' },
        { id: 'f-2', puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(25, 13, 0), quantityGrams: 80, loggedBy: 'Sam' },
        { id: 'f-3', puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(25, 19, 0), quantityGrams: 80, loggedBy: 'Sam' },
      ];

      // Current time is 00:20 AM on Aug 26, 2026 Paris
      const refTime = new Date('2026-08-26T00:20:00+02:00');
      const sleepSchedule = { bedtimeHour: 22.5, wakeupHour: 7.5, bedtimeStr: '22:30', wakeupStr: '07:30' };
      const foodPrediction = predictNextFood(activities, mockProfile, refTime, { sleepSchedule, timeZone: 'Europe/Paris' });

      expect(foodPrediction.mode).toBe('night_sleep');
      // The learned 08:00 breakfast on Aug 26 (same day morning, ~7.7h away), NOT Aug 27 (+31h)
      expect(at(foodPrediction.nextExpectedAt!)).toBe('2026-08-26 08:00');
    });

    it('factors in pre-bedtime waking retention intervals spanning across midnight (e.g. 21:30 to 00:30)', () => {
      const activities: Activity[] = [];
      // 5 days of data where puppy pees at 21:30 and has a final pre-bedtime outing at 00:30 (3h gap across midnight)
      for (let d = 0; d < 5; d++) {
        activities.push({ id: `p-eve-${d}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(17 + d, 21, 30), loggedBy: 'Sam' });
        activities.push({ id: `p-mid-${d}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(18 + d, 0, 30), loggedBy: 'Sam' });
      }

      const sleepSchedule = { bedtimeHour: 1, wakeupHour: 7, bedtimeStr: '01:00', wakeupStr: '07:00' };
      const learned = calculateLearnedIntervalMinutes(activities, 'pee', 120, sleepSchedule, 'Europe/Paris');

      expect(learned.isLearned).toBe(true);
      expect(learned.sampleCount).toBe(5); // one 21:30 → 00:30 interval per night
      expect(learned.intervalMins).toBe(180); // 3 hours (180 mins) exactly
    });

    it('accurately learns ~4h30m waking pee intervals for 5x/day routine with post-midnight bedtime (00:48 AM)', () => {
      const activities: Activity[] = [];
      // 5 days of realistic 5x/day routine: 07:50, 12:15, 17:15, 22:15, 00:40
      for (let d = 0; d < 5; d++) {
        activities.push({ id: `p-1-${d}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(17 + d, 7, 50), loggedBy: 'Sam' });
        activities.push({ id: `p-2-${d}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(17 + d, 12, 15), loggedBy: 'Sam' });
        activities.push({ id: `p-3-${d}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(17 + d, 17, 15), loggedBy: 'Sam' });
        activities.push({ id: `p-4-${d}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(17 + d, 22, 15), loggedBy: 'Sam' });
        activities.push({ id: `p-5-${d}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(18 + d, 0, 40), loggedBy: 'Sam' });
      }

      const sleepSchedule = { bedtimeHour: 0.8, wakeupHour: 7.6, bedtimeStr: '00:48', wakeupStr: '07:37' };
      const learned = calculateLearnedIntervalMinutes(activities, 'pee', 120, sleepSchedule, 'Europe/Paris');

      expect(learned.isLearned).toBe(true);
      // 4 daytime gaps a day x 5 days; the four 00:40 → 07:50 overnight gaps are not daytime samples (NEW-1)
      expect(learned.sampleCount).toBe(20);
      // 70th percentile of 265 / 300 / 300 / 145 min gaps: 300 min, NOT compressed to 3h28m
      expect(learned.intervalMins).toBe(300);
    });

    it('calculates proper meal intervals when bedtime wraps past midnight', () => {
      const activities: Activity[] = [
        { id: 'f-1', puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(17, 12, 0), quantityGrams: 80, loggedBy: 'Sam' },
        { id: 'f-2', puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(17, 18, 0), quantityGrams: 80, loggedBy: 'Sam' },
      ];

      const refTime = new Date('2026-08-17T18:15:00+02:00');
      const sleepSchedule = { bedtimeHour: 1, wakeupHour: 7, bedtimeStr: '01:00', wakeupStr: '07:00' };
      const foodPrediction = predictNextFood(activities, mockProfile, refTime, { sleepSchedule, timeZone: 'Europe/Paris' });

      expect(foodPrediction.mode).toBe('daytime_schedule');
      // No meal history: usual 07:00, 14:45, 22:30 (01:00 bedtime - 2.5 h); the late lunch shortens the gap, same evening
      expect(foodPrediction.reason).toBe('Meal 3 of 3 (~23:17)');
      expect(at(foodPrediction.nextExpectedAt!)).toBe('2026-08-17 23:17');
    });

    it('accurately learns ~9h45m digestive intervals for 2x/day pooping patterns without 8h cutoff suppression', () => {
      const activities: Activity[] = [];
      // 5 days of data: morning poop at 07:30, evening poop at 17:15 (585 min / 9h45m gap)
      for (let d = 0; d < 5; d++) {
        activities.push({ id: `po-m-${d}`, puppyId: 'pup-1', type: 'poop', timestamp: makeParisIso(17 + d, 7, 30), loggedBy: 'Sam' });
        activities.push({ id: `po-e-${d}`, puppyId: 'pup-1', type: 'poop', timestamp: makeParisIso(17 + d, 17, 15), loggedBy: 'Sam' });
      }

      const sleepSchedule = { bedtimeHour: 22, wakeupHour: 7, bedtimeStr: '22:00', wakeupStr: '07:00' };
      const learned = calculateLearnedIntervalMinutes(activities, 'poop', 300, sleepSchedule, 'Europe/Paris');

      expect(learned.isLearned).toBe(true);
      // 5 daytime gaps (585 min); the 4 overnight gaps (855 min) are not read
      expect(learned.sampleCount).toBe(5);
      // Learned interval is 585 mins (9h45m), NOT compressed to <5h
      expect(learned.intervalMins).toBe(585);
    });

    it('correctly marks breakfast as overdue during morning hours (e.g. 09:30 AM) when no breakfast is logged', () => {
      const activities: Activity[] = [
        // Yesterday's activities
        { id: 'f-prev', puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(16, 19, 0), quantityGrams: 100, loggedBy: 'Sam' },
        // Wakeup activity recorded this morning at 07:15 AM
        { id: 'p-today', puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(17, 7, 15), loggedBy: 'Sam' },
      ];

      // Current time is 09:30 AM on Aug 17, 2026 Paris
      const refTime = new Date('2026-08-17T09:30:00+02:00');
      const sleepSchedule = { bedtimeHour: 22, wakeupHour: 7, bedtimeStr: '22:00', wakeupStr: '07:00' };
      const foodPrediction = predictNextFood(activities, mockProfile, refTime, { sleepSchedule, timeZone: 'Europe/Paris' });

      expect(foodPrediction.mode).toBe('daytime_schedule');
      expect(foodPrediction.urgency).toBe('overdue');
      expect(foodPrediction.reason).toContain('Breakfast');
      // Next expected is this morning (07:15 wake-up pee + 15 min), NOT tomorrow morning (+21h)
      expect(at(foodPrediction.nextExpectedAt!)).toBe('2026-08-17 07:30');
    });

    it('learns custom post-meal pee delay from historical meal-to-pee sequences', () => {
      const activities: Activity[] = [];
      // 5 consecutive days of meals with post-meal pees occurring at ~25 min
      for (let d = 0; d < 5; d++) {
        activities.push({ id: `food-${d}`, puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(17 + d, 12, 0), loggedBy: 'Sam' });
        activities.push({ id: `pee-${d}`, puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(17 + d, 12, 25), loggedBy: 'Sam' });
      }

      const learned = calculateLearnedPostMealDelayMinutes(activities, 'pee', 20);
      expect(learned.isLearned).toBe(true);
      expect(learned.sampleCount).toBe(5);
      expect(learned.delayMins).toBe(25);
    });

    it('falls back to age baseline when fewer than 3 post-meal sequences exist', () => {
      const activities: Activity[] = [
        { id: 'f-1', puppyId: 'pup-1', type: 'food', timestamp: makeParisIso(17, 12, 0), loggedBy: 'Sam' },
        { id: 'p-1', puppyId: 'pup-1', type: 'pee', timestamp: makeParisIso(17, 12, 25), loggedBy: 'Sam' },
      ];

      const learned = calculateLearnedPostMealDelayMinutes(activities, 'pee', 20);
      expect(learned.isLearned).toBe(false);
      expect(learned.sampleCount).toBe(1);
      expect(learned.delayMins).toBe(20);
    });

    it('recognizes pre-meal pee break (<= 30m before eating) and maintains daytime baseline', () => {
      const preMealPee = new Date('2026-08-17T11:45:00Z'); // 15m before meal
      const meal = new Date('2026-08-17T12:00:00Z');
      const now = new Date('2026-08-17T12:15:00Z'); // 15m after meal

      const activities: Activity[] = [
        { id: '1', puppyId: 'pup-1', type: 'pee', timestamp: preMealPee.toISOString(), loggedBy: 'Sam' },
        { id: '2', puppyId: 'pup-1', type: 'food', timestamp: meal.toISOString(), loggedBy: 'Sam' },
      ];

      const pred = predictNextPee(activities, mockProfile, now, { timeZone: 'UTC' });
      expect(pred.mode).toBe('daytime_baseline');
      expect(pred.reason).toMatch(/Learned average|bladder interval/);

      // 25 min before the meal is still a pre-meal pee: 11:35 + 4 h standard interval
      const twentyFiveMinutesBefore = predictNextPee(
        newestFirst([act('pee', '2026-08-17T11:35:00Z'), act('food', '2026-08-17T12:00:00Z')]),
        mockProfile,
        new Date('2026-08-17T12:10:00Z'),
        { timeZone: 'UTC' }
      );
      expect(twentyFiveMinutesBefore.mode).toBe('daytime_baseline');
      expect(twentyFiveMinutesBefore.nextExpectedAt!.toISOString()).toBe('2026-08-17T15:35:00.000Z');
    });

    it('triggers post-meal pee override when pee was NOT recent (> 30m before eating)', () => {
      const pastPee = new Date('2026-08-17T10:30:00Z'); // 90m before meal
      const meal = new Date('2026-08-17T12:00:00Z');
      const now = new Date('2026-08-17T12:15:00Z'); // 15m after meal

      const activities: Activity[] = [
        { id: '1', puppyId: 'pup-1', type: 'pee', timestamp: pastPee.toISOString(), loggedBy: 'Sam' },
        { id: '2', puppyId: 'pup-1', type: 'food', timestamp: meal.toISOString(), loggedBy: 'Sam' },
      ];

      const pred = predictNextPee(activities, mockProfile, now, { timeZone: 'UTC' });
      expect(pred.mode).toBe('post_meal_override');
      expect(pred.reason).toContain('Post-meal potty break');
    });

    it('overrides night sleep mode when last poop is diarrhea during night hours', () => {
      const nightTime = new Date('2026-08-17T02:00:00Z'); // 2:00 AM (night)
      const recentDiarrhea = new Date('2026-08-17T01:30:00Z'); // 30m ago

      const activities: Activity[] = [
        {
          id: 'poop-diarrhea-night',
          puppyId: 'pup-1',
          type: 'poop',
          timestamp: recentDiarrhea.toISOString(),
          stoolConsistency: 'diarrhea',
          loggedBy: 'Sam',
        },
      ];

      const pred = predictNextPoop(activities, mockProfile, nightTime, { timeZone: 'UTC' });
      // Should NOT be 'night_sleep'
      expect(pred.mode).toBe('daytime_baseline');
      expect(pred.reason).toContain('Digestive alert');
      expect(pred.nextExpectedAt).toBeDefined();
      // Should be 60m after the diarrhea stool (02:30 UTC)
      expect(pred.nextExpectedAt?.toISOString()).toBe(new Date(recentDiarrhea.getTime() + 60 * 60 * 1000).toISOString());
    });
  });

  // 6. Age-Graduated Gastrocolic Maturation Tests
  describe('Age-Graduated Gastrocolic Maturation Model', () => {
    it('always enables post-meal override for young puppies under 3.5 months (< 14 weeks)', () => {
      // 2 months old
      expect(shouldApplyPostMealOverride(2.0, { isLearned: false, postMealRatio: 0 })).toBe(true);
      expect(shouldApplyPostMealOverride(3.0, { isLearned: true, postMealRatio: 0.15 })).toBe(true);
    });

    it('requires at least 40% post-meal potty ratio for transition puppies (3.5 to 5 months)', () => {
      // 4 months old
      expect(shouldApplyPostMealOverride(4.0, { isLearned: true, postMealRatio: 0.45 })).toBe(true);
      expect(shouldApplyPostMealOverride(4.0, { isLearned: true, postMealRatio: 0.40 })).toBe(true);
      expect(shouldApplyPostMealOverride(4.0, { isLearned: true, postMealRatio: 0.35 })).toBe(false);
      expect(shouldApplyPostMealOverride(4.0, { isLearned: true, postMealRatio: 0.20 })).toBe(false);
      // If unlearned (< 3 samples), give benefit of doubt during transition
      expect(shouldApplyPostMealOverride(4.0, { isLearned: false, postMealRatio: 0 })).toBe(true);
    });

    it('assumes voluntary cortical control for adolescent/adult dogs (>= 5 months)', () => {
      // 5.5 months old (like Pistache at 20.5 weeks)
      expect(shouldApplyPostMealOverride(5.5, { isLearned: true, postMealRatio: 0.24 })).toBe(false);
      expect(shouldApplyPostMealOverride(5.5, { isLearned: false, postMealRatio: 0 })).toBe(false);
      // Only true if statistically proven habit (>= 50%); 45% is enough below 5 months but not here
      expect(shouldApplyPostMealOverride(5.5, { isLearned: true, postMealRatio: 0.45 })).toBe(false);
      expect(shouldApplyPostMealOverride(5.5, { isLearned: true, postMealRatio: 0.50 })).toBe(true);
      expect(shouldApplyPostMealOverride(5.5, { isLearned: true, postMealRatio: 0.60 })).toBe(true);
    });

    it('calculates accurate postMealRatio in calculateLearnedPostMealDelayMinutes', () => {
      const activities: Activity[] = [
        // Meal 1 followed by pee in 15m
        { id: '1', puppyId: 'pup-1', type: 'food', timestamp: '2026-08-26T07:00:00Z', loggedBy: 'Sam' },
        { id: '2', puppyId: 'pup-1', type: 'pee', timestamp: '2026-08-26T07:15:00Z', loggedBy: 'Sam' },
        // Meal 2 NOT followed by pee for 3 hours
        { id: '3', puppyId: 'pup-1', type: 'food', timestamp: '2026-08-26T11:00:00Z', loggedBy: 'Sam' },
        { id: '4', puppyId: 'pup-1', type: 'pee', timestamp: '2026-08-26T14:00:00Z', loggedBy: 'Sam' },
      ];

      const result = calculateLearnedPostMealDelayMinutes(activities, 'pee', 20);
      expect(result.postMealRatio).toBe(0.5); // 1 out of 2 meals within window
    });

    it('prevents false post-meal pee alarms for a 4.8-month-old puppy whose learned post-meal ratio is below 40% (Pistache scenario)', () => {
      const adolescentProfile: PuppyProfile = {
        ...mockProfile,
        birthDate: '2026-04-03', // 4.8 months old on 2026-08-26
      };

      const now = new Date('2026-08-26T08:15:00+02:00'); // 15 mins after breakfast
      // Dataset with 4 meals where potty consistently happens 2-3 hours later (ratio < 40%)
      const activities: Activity[] = [
        { id: 'p1', puppyId: 'pup-1', type: 'pee', timestamp: '2026-08-25T07:15:00+02:00', loggedBy: 'Sam' },
        { id: 'f1', puppyId: 'pup-1', type: 'food', timestamp: '2026-08-25T08:00:00+02:00', loggedBy: 'Sam' },
        { id: 'p2', puppyId: 'pup-1', type: 'pee', timestamp: '2026-08-25T11:30:00+02:00', loggedBy: 'Sam' },

        { id: 'f2', puppyId: 'pup-1', type: 'food', timestamp: '2026-08-25T13:00:00+02:00', loggedBy: 'Sam' },
        { id: 'p3', puppyId: 'pup-1', type: 'pee', timestamp: '2026-08-25T16:30:00+02:00', loggedBy: 'Sam' },

        { id: 'f3', puppyId: 'pup-1', type: 'food', timestamp: '2026-08-25T19:30:00+02:00', loggedBy: 'Sam' },
        { id: 'p4', puppyId: 'pup-1', type: 'pee', timestamp: '2026-08-25T22:30:00+02:00', loggedBy: 'Sam' },

        // Today morning (pee was at 06:00 AM, 2 hours before 08:00 AM breakfast)
        { id: 'p5', puppyId: 'pup-1', type: 'pee', timestamp: '2026-08-26T06:00:00+02:00', loggedBy: 'Sam' },
        { id: 'f4', puppyId: 'pup-1', type: 'food', timestamp: '2026-08-26T08:00:00+02:00', loggedBy: 'Sam' },
      ];

      const pred = predictNextPee(activities, adolescentProfile, now, { timeZone: 'Europe/Paris' });
      // Should NOT force post_meal_override (~20m)
      expect(pred.mode).toBe('daytime_baseline');
      expect(pred.reason).toMatch(/Learned average|bladder interval/);
      // 06:00 pee + the 4 h age default: its 2 daytime gaps are not learned yet (3 needed)
      expect(at(pred.nextExpectedAt!)).toBe('2026-08-26 10:00');
    });

    it('triggers post-meal pee override for an 8-week-old young puppy after eating', () => {
      const youngPuppyProfile: PuppyProfile = {
        ...mockProfile,
        birthDate: '2026-07-01', // 8 weeks old on 2026-08-26
      };

      const now = new Date('2026-08-26T08:10:00+02:00'); // 10 mins after eating
      const activities: Activity[] = [
        { id: 'p1', puppyId: 'pup-1', type: 'pee', timestamp: '2026-08-26T07:00:00+02:00', loggedBy: 'Sam' },
        { id: 'f1', puppyId: 'pup-1', type: 'food', timestamp: '2026-08-26T08:00:00+02:00', loggedBy: 'Sam' },
      ];

      const pred = predictNextPee(activities, youngPuppyProfile, now, { timeZone: 'Europe/Paris' });
      expect(pred.mode).toBe('post_meal_override');
      expect(pred.reason).toContain('Post-meal potty break');
    });
  });

  // 6. Morning Wake-Up Potty Predictions (Overnight Sleep Transition)
  describe('Morning Wake-Up Potty Predictions', () => {
    it('predicts the morning wake-up poop (07:34 wake-up pee + 30 min) instead of the middle-of-night standard time when the last poop was the previous evening (Screenshot bug fix)', () => {
      // The last poop is yesterday evening at 17:38 PM (the 19:35 one is removed), and the wake-up pee is at 07:34 AM today
      const dataset = newestFirst([
        ...generateRealisticMultiDayDataset().filter((activity) => activity.id !== 'po2-6'),
        act('poop', '2026-08-14T17:38:00+02:00'),
        act('pee', '2026-08-15T07:34:00+02:00'),
      ]);

      const now = new Date('2026-08-15T07:34:00+02:00');
      const predictions = calculatePredictions(dataset, mockProfile, now, 'Europe/Paris');

      // 17:38 + learned 11h50 lands in the middle of the night...
      expect(at(predictions.standardPoopExpectedAt!)).toBe('2026-08-15 05:28');
      // ...so the prediction is the morning outing instead (learned 30 min pee → poop offset)
      expect(predictions.nextPoopExpectedAt).not.toBeNull();
      expect(at(predictions.nextPoopExpectedAt!)).toBe('2026-08-15 08:04');
      expect(predictions.poopMode).toBe('daytime_baseline');
      expect(predictions.poopUrgency).toBe('soon');
      expect(predictions.poopReason).toBe('First poop of the day (~08:04)');
    });

    it('predicts morning wake-up pee (~07:00 AM) instead of middle-of-night (02:00 AM) before first pee is logged today', () => {
      const dataset = generateRealisticMultiDayDataset();
      // Last pee was bedtime 22:30 PM on Aug 14
      const now = new Date('2026-08-15T07:15:00+02:00'); // Morning Aug 15, no pees logged yet today
      const predictions = calculatePredictions(dataset, mockProfile, now, 'Europe/Paris');

      // Pee prediction should target morning wakeup (07:00 AM), NOT 02:00/03:30 AM
      expect(at(predictions.nextPeeExpectedAt!)).toBe('2026-08-15 07:00');
      expect(predictions.peeMode).toBe('daytime_baseline');
      expect(predictions.peeUrgency).toBe('overdue');
      expect(predictions.peeReason).toContain('First pee of the day');
    });

    // Newest first, as production feeds them. The wake-up pee is 07:00: the 04:30 night potty is before 05:00,
    // and the 02:30 one belongs to the previous logical day (which ends at 04:00).
    const morningPees = [
      act('pee', '2026-08-14T10:00:00+02:00'),
      act('pee', '2026-08-14T07:00:00+02:00'),
      act('pee', '2026-08-14T04:30:00+02:00'),
      act('pee', '2026-08-14T02:30:00+02:00'),
      act('pee', '2026-08-13T22:00:00+02:00'),
      act('poop', '2026-08-13T19:30:00+02:00'),
      act('food', '2026-08-13T19:00:00+02:00', { quantityGrams: 80 }),
    ];

    it('anchors the morning poop and breakfast on the wake-up pee, not the latest pee or a night potty (R2)', () => {
      const predictions = calculatePredictions(morningPees, PISTACHE, new Date('2026-08-14T10:05:00+02:00'), 'Europe/Paris');

      expect(at(predictions.nextPoopExpectedAt!)).toBe('2026-08-14 07:10');
      expect(predictions.poopMode).toBe('daytime_baseline');
      expect(predictions.poopReason).toBe('First poop of the day (~07:10)');
      expect(predictions.poopUrgency).toBe('overdue');
      expect(at(predictions.nextFoodExpectedAt!)).toBe('2026-08-14 07:15'); // 07:00 wake-up pee + 15 min
      expect(predictions.foodMode).toBe('daytime_schedule');
      expect(predictions.foodReason).toBe('Breakfast (~07:15, Meal 1 of 3)');
      expect(predictions.foodUrgency).toBe('overdue');
    });

    it('returns the same predictions whatever the order of the activity list', () => {
      const generated = generateRealisticMultiDayDataset();
      const scenarios: Array<[Activity[], string]> = [
        [morningPees, '2026-08-14T10:05:00+02:00'],
        ...['2026-08-14T07:20:00+02:00', '2026-08-14T13:00:00+02:00', '2026-08-14T23:30:00+02:00', '2026-08-15T07:40:00+02:00'].map(
          (referenceIso): [Activity[], string] => [generated, referenceIso]
        ),
        // Two pees before the first poop and meal of a new day
        [[act('pee', '2026-08-15T09:00:00+02:00'), act('pee', '2026-08-15T07:00:00+02:00'), ...generated], '2026-08-15T09:10:00+02:00'],
        // Two pees inside one post-meal window, then a new meal
        [
          [
            act('food', '2026-08-15T12:00:00+02:00', { quantityGrams: 80 }),
            act('pee', '2026-08-15T07:40:00+02:00'),
            act('pee', '2026-08-15T07:10:00+02:00'),
            act('food', '2026-08-15T07:00:00+02:00', { quantityGrams: 80 }),
            ...generated,
          ],
          '2026-08-15T12:05:00+02:00',
        ],
      ];

      for (const [activities, referenceIso] of scenarios) {
        const referenceTime = new Date(referenceIso);
        const reversed = calculatePredictions([...activities].reverse(), PISTACHE, referenceTime, 'Europe/Paris');
        expect(reversed).toEqual(calculatePredictions(activities, PISTACHE, referenceTime, 'Europe/Paris'));
      }
    });
  });

  // Dropped or deferred in Phase 3a after the 30-day real-data replay (.agents/plans/2026-10-13-remediation-plan.md)
  describe('dropped or deferred engine changes', () => {
    it.todo('R1: bedtime from the longest evening gap (dropped: 1-3 h too early on real data; night-pee bedtime moves to Phase 8 / INV-1)');
    it.todo('R4: next = min(standard, post-meal) (dropped: post-meal mode is off for the only dog in production)');
    it.todo('R5: night ends at wake-up - 2 h with a morning anchor (deferred: no real-data effect, risks a safe card for a dog up early)');
    it.todo('R8: morning poop falls back to the wake clock without morning-poop samples (dropped: does not fix mornings without a poop)');
    it.todo('learned lunch/dinner slots for the next meal (dropped: less accurate than removing the 5.5 h spacing cap)');
  });
});

describe('Post-meal poop and pee cards (review 2026-12-13)', () => {
  const puppy = { ...PISTACHE, birthDate: '2026-06-01' };

  it('no poop yet today and a meal: a puppy under 3.5 months gets the post-meal poop break, then the first poop of the day', () => {
    const logs = newestFirst([act('poop', '2026-08-13T19:00:00+02:00'), act('pee', '2026-08-14T07:00:00+02:00'), act('food', '2026-08-14T07:30:00+02:00')]);
    const during = calculatePredictions(logs, puppy, new Date('2026-08-14T07:40:00+02:00'), 'Europe/Paris');
    expect(during.poopMode).toBe('post_meal_override');
    expect(during.poopReason).toBe('Post-meal poop break (~20m after food)');
    expect(at(during.nextPoopExpectedAt!)).toBe('2026-08-14 07:50');
    // The "Without meal" line: the first poop of the day
    expect(at(during.standardPoopExpectedAt!)).toBe('2026-08-14 07:10');
    const after = calculatePredictions(logs, puppy, new Date('2026-08-14T08:36:00+02:00'), 'Europe/Paris');
    expect(after.poopReason).toBe('First poop of the day (~07:10)');
    expect(after.poopUrgency).toBe('overdue');
  });

  it('the post-meal poop card\'s "Without meal" time is the card without the meal', () => {
    const day = (date: string) => [
      act('pee', `${date}T07:00:00+02:00`), act('poop', `${date}T07:10:00+02:00`),
      act('pee', `${date}T13:00:00+02:00`), act('poop', `${date}T13:00:00+02:00`), act('pee', `${date}T21:30:00+02:00`),
    ];
    const logs = ['2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14'].flatMap(day).filter((log) => log.timestamp < '2026-08-14T14');
    const now = new Date('2026-08-14T18:05:00+02:00');
    const withoutMeal = calculatePredictions(newestFirst(logs), puppy, now, 'Europe/Paris');
    expect(withoutMeal.poopReason).toBe('Morning outing (~07:10)');
    const withMeal = calculatePredictions(newestFirst([...logs, act('food', '2026-08-14T18:00:00+02:00')]), puppy, now, 'Europe/Paris');
    expect(withMeal.poopMode).toBe('post_meal_override');
    expect(withMeal.standardPoopExpectedAt).toEqual(withoutMeal.nextPoopExpectedAt);
  });

  it('a poop within 30 min before the meal: no post-meal poop reminder', () => {
    const logs = newestFirst([act('pee', '2026-08-14T07:00:00+02:00'), act('poop', '2026-08-14T11:40:00+02:00'), act('food', '2026-08-14T12:00:00+02:00')]);
    const pred = calculatePredictions(logs, puppy, new Date('2026-08-14T12:10:00+02:00'), 'Europe/Paris');
    expect(pred.poopMode).toBe('daytime_baseline');
    expect(pred.poopReason).toBe('Standard digestive interval (~6h)');
    expect(at(pred.nextPoopExpectedAt!)).toBe('2026-08-14 17:40');
  });

  it('a learned poop interval past due is red', () => {
    const poops = newestFirst(['2026-08-12', '2026-08-13', '2026-08-14'].flatMap((day) => ['08:00', '12:00', '16:00'].map((time) => act('poop', `${day}T${time}:00+02:00`))).filter((log) => log.timestamp < '2026-08-14T13'));
    const pred = calculatePredictions(poops, PISTACHE, new Date('2026-08-14T16:30:00+02:00'), 'Europe/Paris');
    expect(pred.poopReason).toBe('Learned average: ~4h digestive interval');
    expect(at(pred.nextPoopExpectedAt!)).toBe('2026-08-14 16:00');
    expect(pred.poopUrgency).toBe('overdue');
  });

  it('a pee logged within 5 min of the meal does not hide the post-meal pee 20 min later', () => {
    const meals = ['2026-08-10', '2026-08-11', '2026-08-12'].flatMap((day) => ['08:00', '13:00', '19:00'].map((clockTime) => Date.parse(`${day}T${clockTime}:00+02:00`)));
    const logs = meals.flatMap((mealTime) => [
      act('food', new Date(mealTime).toISOString(), { quantityGrams: 60 }),
      act('pee', new Date(mealTime + 2 * 60_000).toISOString()),
      act('pee', new Date(mealTime + 20 * 60_000).toISOString()),
    ]);
    const learned = calculateLearnedPostMealDelayMinutes(logs, 'pee', 20, 10);
    expect(learned).toMatchObject({ delayMins: 20, sampleCount: 9, postMealRatio: 1 });
    expect(shouldApplyPostMealOverride(4, learned)).toBe(true);
  });
});
