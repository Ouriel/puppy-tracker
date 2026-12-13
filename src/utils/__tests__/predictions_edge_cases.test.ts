/**
 * Edge cases of the pee, poop and meal cards (prediction review of 2026-10-16, items B2-B14, P5-P7).
 * Made-up dogs and logs, Europe/Paris summer time (+02:00).
 */
import { describe, it, expect } from 'vitest';
import { calculateLearnedIntervalMinutes, calculatePredictions } from '../predictions';
import { translatePredictionReason } from '../predictionsTranslation';
import type { Activity, ActivityType, PredictionResult, PuppyProfile, SleepSchedule } from '../../types';
import { act, at, PISTACHE, newestFirst } from './fixtures';

const TIME_ZONE = 'Europe/Paris';
const NIGHT_22_TO_07: SleepSchedule = { bedtimeHour: 22, wakeupHour: 7, bedtimeStr: '22:00', wakeupStr: '07:00' };

const paris = (day: string, clockTime: string) => new Date(`${day}T${clockTime}:00+02:00`);
const logAt = (type: ActivityType, day: string, clockTime: string, extra: Partial<Activity> = {}) =>
  act(type, paris(day, clockTime).toISOString(), extra);

function addDays(day: string, count: number): string {
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, dayOfMonth + count)).toISOString().slice(0, 10);
}

/** `count` consecutive days from `firstDay`. */
const daysFrom = (firstDay: string, count: number) => Array.from({ length: count }, (_unused, index) => addDays(firstDay, index));

/** What the dashboard computes at `day clockTime`: only the logs up to then, newest first. */
function predictAt(logs: Activity[], profile: PuppyProfile, day: string, clockTime: string, schedule?: SleepSchedule): PredictionResult {
  const now = paris(day, clockTime);
  const visible = newestFirst(logs.filter((log) => Date.parse(log.timestamp) <= now.getTime()));
  return calculatePredictions(visible, profile, now, TIME_ZONE, schedule);
}

const twoMonthsOld = { ...PISTACHE, birthDate: '2026-06-15' }; // 2.0 months on 15 Aug
const threeMonthsOld = { ...PISTACHE, birthDate: '2026-06-15' }; // 3.0 months on 15 Sept
const adult = { ...PISTACHE, birthDate: '2024-08-01' };

describe('B2: a night potty between 02:00 and 05:00 is not the bedtime', () => {
  it('2-month puppy whose 02:30 pee is logged every night: bedtime 22:30, break card at 00:30', () => {
    const logs = daysFrom('2026-08-08', 7).flatMap((day) => [
      logAt('pee', day, '07:00'),
      logAt('food', day, '07:30', { quantityGrams: 60 }),
      logAt('pee', day, '10:00'),
      logAt('pee', day, '13:00'),
      logAt('pee', day, '16:00'),
      logAt('pee', day, '19:00'),
      logAt('pee', day, '22:30'),
      logAt('pee', addDays(day, 1), '02:30'),
    ]);

    const result = predictAt(logs, twoMonthsOld, '2026-08-15', '00:30');

    expect(result.sleepSchedule?.bedtimeStr).toBe('22:30');
    expect(result.peeMode).toBe('night_sleep');
    expect(result.peeReason).toBe('Night mode: Young puppy mid-night potty break');
    expect(at(result.nextPeeExpectedAt!)).toBe('2026-08-15 02:30');
  });
});

describe('B3: a 04:xx night potty neither ends the night nor anchors the morning', () => {
  const history = daysFrom('2026-08-12', 3).flatMap((day) => [
    logAt('pee', day, '07:00'),
    logAt('poop', day, '07:10'),
    logAt('pee', day, '10:00'),
    logAt('pee', day, '13:00'),
    logAt('poop', day, '14:00'),
    logAt('pee', day, '16:00'),
    logAt('pee', day, '19:00'),
    logAt('poop', day, '19:30'),
    logAt('pee', day, '21:45'),
  ]);
  const nightPee = logAt('pee', '2026-08-15', '04:10');

  it('04:10 pee, wake-up 07:00: no red card before anyone is up', () => {
    for (const clockTime of ['04:40', '05:20', '06:10', '06:30']) {
      const result = predictAt([...history, nightPee], twoMonthsOld, '2026-08-15', clockTime, NIGHT_22_TO_07);
      expect(result.poopUrgency, `poop at ${clockTime}`).not.toBe('overdue');
      expect(result.peeUrgency, `pee at ${clockTime}`).not.toBe('overdue');
    }
  });

  it('2 h pee gaps, 04:10 pee: the night goes on until 07:00, the pee card is not red from 06:10', () => {
    const twoHourGaps = daysFrom('2026-08-12', 3).flatMap((day) =>
      ['07:00', '09:00', '11:00', '13:00', '15:00', '17:00', '19:00', '21:00'].map((clockTime) => logAt('pee', day, clockTime))
    );
    const result = predictAt([...twoHourGaps, nightPee], twoMonthsOld, '2026-08-15', '06:15', NIGHT_22_TO_07);

    expect(result.peeMode).toBe('night_sleep');
    expect(result.peeUrgency).not.toBe('overdue');
    expect(result.peeReason).toBe('Morning outing (~07:00)');
  });

  it('breakfast logged at 06:30 with no pee since 05:00: the first poop is expected after wake-up, not at 04:20', () => {
    const breakfast = logAt('food', '2026-08-15', '06:30', { quantityGrams: 60 });
    const result = predictAt([...history, nightPee, breakfast], adult, '2026-08-15', '06:40', NIGHT_22_TO_07);

    expect(result.poopUrgency).not.toBe('overdue');
    expect(at(result.nextPoopExpectedAt!)).toBe('2026-08-15 07:10');
  });
});

describe('B4: one night target for the pee card, the break kept until it is logged', () => {
  const pee = logAt('pee', '2026-08-15', '21:10');

  it('2-month puppy, pee at 21:10: the 01:10 break is already shown in the evening', () => {
    const result = predictAt([pee], twoMonthsOld, '2026-08-15', '21:30', NIGHT_22_TO_07);

    expect(result.peeReason).toBe('Night mode: Young puppy mid-night potty break');
    expect(at(result.nextPeeExpectedAt!)).toBe('2026-08-16 01:10');
  });

  it('10 min after the break is due: amber "due now", never red', () => {
    const result = predictAt([pee], twoMonthsOld, '2026-08-16', '01:20', NIGHT_22_TO_07);

    expect(result.peeReason).toBe('Night mode: Young puppy mid-night potty break');
    expect(at(result.nextPeeExpectedAt!)).toBe('2026-08-16 01:20');
    expect(result.peeUrgency).toBe('soon');
  });

  it('31 min after the break is due: still "due now" (amber) until a pee is logged, 05:00 at the latest (owner, 2026-12-13)', () => {
    const result = predictAt([pee], twoMonthsOld, '2026-08-16', '01:41', NIGHT_22_TO_07);

    expect(result.peeReason).toBe('Night mode: Young puppy mid-night potty break');
    expect(at(result.nextPeeExpectedAt!)).toBe('2026-08-16 01:41');
    expect(result.peeUrgency).toBe('soon');
  });

  // A 3-month puppy gets no break: P5 (break under 4 months) stays on hold, see the late walks in P5 below
  it('3-month puppy whose 01:50 break pee is logged: the morning outing, no 2nd break at 05:50', () => {
    const logs = [logAt('pee', '2026-09-14', '21:50'), logAt('pee', '2026-09-15', '01:50')];
    const result = predictAt(logs, threeMonthsOld, '2026-09-15', '02:00', NIGHT_22_TO_07);

    expect(result.peeReason).toBe('Morning outing (~07:00)');
    expect(at(result.nextPeeExpectedAt!)).toBe('2026-09-15 07:00');
  });
});

describe('P5: one mid-night break a night, before 05:00, under 2.5 months', () => {
  const BREAK = 'Night mode: Young puppy mid-night potty break';

  it('break logged at 00:40 (pre-bed pee 20:40): the morning outing next, no 2nd break at 04:40, also after 04:00', () => {
    const logs = [logAt('pee', '2026-08-15', '20:40'), logAt('pee', '2026-08-16', '00:40')];

    for (const clockTime of ['00:50', '04:10']) {
      const result = predictAt(logs, twoMonthsOld, '2026-08-16', clockTime, NIGHT_22_TO_07);
      expect(result.peeReason, clockTime).toBe('Morning outing (~07:00)');
      expect(at(result.nextPeeExpectedAt!), clockTime).toBe('2026-08-16 07:00');
    }
  });

  it('break logged as a poop at 00:39 then a pee at 00:40: still one break', () => {
    const logs = [logAt('pee', '2026-08-15', '20:40'), logAt('poop', '2026-08-16', '00:39'), logAt('pee', '2026-08-16', '00:40')];
    const result = predictAt(logs, twoMonthsOld, '2026-08-16', '00:50', NIGHT_22_TO_07);

    expect(result.peeReason).toBe('Morning outing (~07:00)');
  });

  it.each([
    ['a late poop at 23:00', logAt('poop', '2026-08-15', '23:00')],
    ['a medicine at 23:30', logAt('medication', '2026-08-15', '23:30')],
    ['a weigh-in at 23:30', logAt('weight', '2026-08-15', '23:30', { weightKg: 3 })],
  ])('%s between the pre-bed pee (20:40) and the 00:40 break: still one break', (_name, between) => {
    const logs = [logAt('pee', '2026-08-15', '20:40'), between, logAt('pee', '2026-08-16', '00:40')];
    const result = predictAt(logs, twoMonthsOld, '2026-08-16', '00:50', NIGHT_22_TO_07);

    expect(result.peeReason).toBe('Morning outing (~07:00)');
  });

  // A break is after midnight: a pee before it, 4 h after a 19:45 one, is the household's last walk (owner, 2026-12-13)
  it.each(['23:25', '23:45'])('an early night: a pee at %s (pre-bed pee 19:45) is the last walk: the break comes 4 h after it', (lastWalk) => {
    const earlyNight: SleepSchedule = { bedtimeHour: 19.75, wakeupHour: 7, bedtimeStr: '19:45', wakeupStr: '07:00' };
    const logs = [logAt('pee', '2026-08-15', '19:45'), logAt('pee', '2026-08-15', lastWalk)];
    const result = predictAt(logs, twoMonthsOld, '2026-08-15', '23:55', earlyNight);

    expect(result.peeReason).toBe('Night mode: Young puppy mid-night potty break');
    expect(at(result.nextPeeExpectedAt!)).toBe(`2026-08-16 0${Number(lastWalk.slice(0, 2)) - 20}:${lastWalk.slice(3)}`);
  });

  // The card asks for the break from 3 h 40 after the last pee (amber) to 4 h 30 (its 30 min 'due now')
  it.each([
    ['3 h 40', '21:00', true],
    ['4 h 30', '20:10', true],
    ['3 h 35', '21:05', false],
    ['4 h 35', '20:05', false],
  ])('a pee at 00:40, %s after the one at %s, is the break: %s', (_gap, previousPee, isBreak) => {
    const logs = [logAt('pee', '2026-08-15', previousPee), logAt('pee', '2026-08-16', '00:40')];
    const result = predictAt(logs, twoMonthsOld, '2026-08-16', '00:50', NIGHT_22_TO_07);

    expect(result.peeReason).toBe(isBreak ? 'Morning outing (~07:00)' : BREAK);
    expect(at(result.nextPeeExpectedAt!)).toBe(isBreak ? '2026-08-16 07:00' : '2026-08-16 04:40');
  });

  it('a pee at 21:30, 4 h after the last one, is not a break (before 22:00): the break follows at 01:30', () => {
    const logs = [logAt('pee', '2026-08-15', '17:30'), logAt('pee', '2026-08-15', '21:30')];
    const result = predictAt(logs, twoMonthsOld, '2026-08-15', '22:10', NIGHT_22_TO_07);

    expect(result.peeReason).toBe(BREAK);
    expect(at(result.nextPeeExpectedAt!)).toBe('2026-08-16 01:30');
  });

  it('a pee 8 h after the last one (an evening without pee logs, the pre-bed walk at 22:30) is not the break', () => {
    const logs = [
      logAt('pee', '2026-08-15', '14:30'),
      logAt('food', '2026-08-15', '19:00', { quantityGrams: 80 }),
      logAt('poop', '2026-08-15', '20:30'),
      logAt('pee', '2026-08-15', '22:30'),
    ];
    const result = predictAt(logs, twoMonthsOld, '2026-08-15', '23:00', NIGHT_22_TO_07);

    expect(result.peeReason).toBe(BREAK);
    expect(at(result.nextPeeExpectedAt!)).toBe('2026-08-16 02:30');
  });

  it('a late walk 1 h 30 after the last pee (00:30) is not the break: the break follows at 04:30', () => {
    const logs = [logAt('pee', '2026-08-15', '23:00'), logAt('pee', '2026-08-16', '00:30')];
    const result = predictAt(logs, twoMonthsOld, '2026-08-16', '00:40', NIGHT_22_TO_07);

    expect(result.peeReason).toBe(BREAK);
    expect(at(result.nextPeeExpectedAt!)).toBe('2026-08-16 04:30');
  });

  it('last pee at 01:10 (a late walk): no break at 05:10, the morning outing', () => {
    const logs = [logAt('pee', '2026-08-15', '23:30'), logAt('pee', '2026-08-16', '01:10')];
    const result = predictAt(logs, twoMonthsOld, '2026-08-16', '01:20', NIGHT_22_TO_07);

    expect(result.peeReason).toBe('Morning outing (~07:00)');
  });

  it('break due 04:50: "due now" at 04:55, the morning outing from 05:00', () => {
    const logs = [logAt('pee', '2026-08-15', '23:00'), logAt('pee', '2026-08-16', '00:50')];

    const dueNow = predictAt(logs, twoMonthsOld, '2026-08-16', '04:55', NIGHT_22_TO_07);
    expect(dueNow.peeReason).toBe(BREAK);
    expect(dueNow.peeUrgency).toBe('soon');

    const after = predictAt(logs, twoMonthsOld, '2026-08-16', '05:05', NIGHT_22_TO_07);
    expect(after.peeReason).toBe('Morning outing (~07:00)');
  });

  // Nightly routine of a family that logs the break 4 h after a 21:00 pre-bed pee; `extra` adds logs to each night
  const nightlyBreaks = (firstDay: string, count: number, extra: (day: string) => Activity[] = () => []) => daysFrom(firstDay, count).flatMap((day) => [
    logAt('pee', day, '07:00'),
    logAt('poop', day, '07:10'),
    logAt('food', day, '07:30', { quantityGrams: 60 }),
    logAt('pee', day, '10:00'),
    logAt('pee', day, '13:00'),
    logAt('pee', day, '16:00'),
    logAt('pee', day, '19:00'),
    logAt('poop', day, '19:10'),
    logAt('pee', day, '21:00'),
    logAt('pee', addDays(day, 1), '01:00'),
    ...extra(day),
  ]);

  it('breaks logged at 01:00 every night are not the bedtime: bedtime 21:00, tonight\'s break at 01:00', () => {
    const logs = nightlyBreaks('2026-08-08', 8);
    const result = predictAt(logs, twoMonthsOld, '2026-08-15', '23:00');

    expect(result.sleepSchedule?.bedtimeStr).toBe('21:00');
    expect(result.peeMode).toBe('night_sleep');
    expect(result.peeReason).toBe(BREAK);
    expect(at(result.nextPeeExpectedAt!)).toBe('2026-08-16 01:00');
  });

  it.each([
    ['a poop 5 min after the break pee', (day: string) => [logAt('poop', addDays(day, 1), '01:05')], '21:00'],
    ['an evening medicine at 23:30', (day: string) => [logAt('medication', day, '23:30')], '23:30'],
  ])('breaks logged at 01:00 with %s: the bedtime is the evening\'s last log', (_name, extra, bedtime) => {
    const result = predictAt(nightlyBreaks('2026-08-08', 8, extra), twoMonthsOld, '2026-08-15', '18:00');

    expect(result.sleepSchedule?.bedtimeStr).toBe(bedtime);
  });

  it('a medicine logged 4 h after the pre-bed pee (00:40) is not a break: the family was up, the bedtime is 00:40', () => {
    const logs = daysFrom('2026-08-08', 8).flatMap((day) => [
      ...['07:00', '10:00', '13:00', '16:00', '19:00', '20:40'].map((clockTime) => logAt('pee', day, clockTime)),
      logAt('medication', addDays(day, 1), '00:40'),
    ]);

    expect(predictAt(logs, twoMonthsOld, '2026-08-15', '18:00').sleepSchedule?.bedtimeStr).toBe('00:40');
  });

  it('pees at 19:45 and 23:45 every night: the 23:45 one is the last walk, so the bedtime (a break is after midnight)', () => {
    const logs = daysFrom('2026-08-08', 8).flatMap((day) => [
      logAt('pee', day, '07:00'),
      logAt('food', day, '07:30', { quantityGrams: 60 }),
      logAt('pee', day, '10:00'),
      logAt('pee', day, '13:00'),
      logAt('pee', day, '16:00'),
      logAt('pee', day, '19:45'),
      logAt('pee', day, '23:45'),
    ]);
    const result = predictAt(logs, twoMonthsOld, '2026-08-15', '21:00');

    expect(result.sleepSchedule?.bedtimeStr).toBe('23:45');
    // Before the last walk, the day's interval, not night mode
    expect(result.peeMode).not.toBe('night_sleep');
  });

  it('a pre-bed walk at 22:30, 3 h 30 after the last log, is the bedtime, not a break', () => {
    const logs = daysFrom('2026-08-08', 8).flatMap((day) => [
      logAt('pee', day, '07:00'),
      logAt('pee', day, '10:00'),
      logAt('pee', day, '13:00'),
      logAt('pee', day, '16:00'),
      logAt('pee', day, '19:00'),
      logAt('pee', day, '22:30'),
    ]);
    const result = predictAt(logs, twoMonthsOld, '2026-08-15', '23:00');

    expect(result.sleepSchedule?.bedtimeStr).toBe('22:30');
    expect(result.peeReason).toBe(BREAK);
  });

  // A late family: pees 2 h 30 apart, the last walk at 00:20, 2 h 20 after the 22:00 pee
  const lateWalks = (firstDay: string, count: number) => daysFrom(firstDay, count).flatMap((day) => [
    ...['07:00', '09:30', '12:00', '14:30', '17:00', '19:30', '22:00'].map((clockTime) => logAt('pee', day, clockTime)),
    logAt('poop', day, '07:10'),
    logAt('poop', day, '19:10'),
    ...['07:30', '12:30', '18:30'].map((clockTime) => logAt('food', day, clockTime, { quantityGrams: 80 })),
    logAt('pee', addDays(day, 1), '00:20'),
  ]);

  it('a 2-month puppy\'s last walk at 00:20, 2 h 20 after the last pee, stays the bedtime', () => {
    const result = predictAt(lateWalks('2026-08-08', 8), twoMonthsOld, '2026-08-15', '22:30');

    expect(result.sleepSchedule?.bedtimeStr).toBe('00:20');
    expect(result.peeMode).not.toBe('night_sleep');
    expect(result.foodMode).not.toBe('night_sleep');
  });

  it('a 3-month puppy\'s 01:00 log after a 4 h gap stays a late walk, the bedtime (late walks look like breaks)', () => {
    const threeMonthsInAugust = { ...PISTACHE, birthDate: '2026-05-15' }; // 3.0 months on 15 Aug
    const result = predictAt(nightlyBreaks('2026-08-08', 8), threeMonthsInAugust, '2026-08-15', '21:30');

    expect(result.sleepSchedule?.bedtimeStr).toBe('01:00');
    expect(result.peeMode).not.toBe('night_sleep');
    expect(result.foodMode).not.toBe('night_sleep');
  });

  /** Replays the night from `from` to 07:00 every 5 min; the family logs each break the card asks for at its first amber tick. */
  function followTheCard(logs: Activity[], profile: PuppyProfile, from: string) {
    const breaks: string[] = [];
    const red: string[] = [];
    for (let now = new Date(from); at(now) < '2026-08-16 07:00'; now = new Date(now.getTime() + 5 * 60_000)) {
      const result = calculatePredictions(newestFirst(logs.filter((log) => Date.parse(log.timestamp) <= now.getTime())), profile, now, TIME_ZONE);
      for (const [card, urgency, reason] of [['pee', result.peeUrgency, result.peeReason], ['poop', result.poopUrgency, result.poopReason], ['meal', result.foodUrgency, result.foodReason]]) {
        if (urgency === 'overdue') red.push(`${at(now)} ${card}: ${reason}`);
      }
      if (result.peeReason === BREAK && result.peeUrgency !== 'safe') {
        logs.push(act('pee', now.toISOString()));
        breaks.push(at(now));
      }
    }
    return { breaks, red };
  }

  it('a family that logs every break the card asks for: one break, no red card before wake-up', () => {
    const tonight = paris('2026-08-15', '21:30');
    const logs = nightlyBreaks('2026-08-08', 8).filter((log) => Date.parse(log.timestamp) < tonight.getTime());

    expect(followTheCard(logs, twoMonthsOld, tonight.toISOString())).toEqual({ breaks: ['2026-08-16 00:40'], red: [] });
  });

  it('a late family that follows the card: its 00:20 walk is the bedtime, then one break at 04:00 (amber), no red', () => {
    const tonight = paris('2026-08-15', '21:00');
    const lastWalk = paris('2026-08-16', '00:20');
    const logs = lateWalks('2026-08-08', 8).filter((log) => Date.parse(log.timestamp) < tonight.getTime() || (log.type === 'pee' && Date.parse(log.timestamp) <= lastWalk.getTime()));

    expect(followTheCard(logs, twoMonthsOld, tonight.toISOString())).toEqual({ breaks: ['2026-08-16 04:00'], red: [] });
  });

  it('under 2.5 months: a 2.4-month puppy, pee at 21:10, gets the 01:10 break', () => {
    const almostTwoAndAHalf = { ...PISTACHE, birthDate: '2026-07-04' }; // 2.4 months on 15 Sept
    const result = predictAt([logAt('pee', '2026-09-15', '21:10')], almostTwoAndAHalf, '2026-09-15', '21:30', NIGHT_22_TO_07);

    expect(result.peeReason).toBe(BREAK);
    expect(at(result.nextPeeExpectedAt!)).toBe('2026-09-16 01:10');
  });

  it('from 2.5 months: no break, the morning outing', () => {
    const twoAndAHalf = { ...PISTACHE, birthDate: '2026-06-30' }; // 2.5 months on 15 Sept
    const result = predictAt([logAt('pee', '2026-09-15', '21:10')], twoAndAHalf, '2026-09-15', '21:30', NIGHT_22_TO_07);

    expect(result.peeReason).toBe('Morning outing (~07:00)');
  });

  it('a puppy just past 2.5 months: the breaks it logged under 2.5 months are still not the bedtime', () => {
    const justPast = { ...PISTACHE, birthDate: '2026-05-30' }; // 2.3 months on 8 Aug, 2.5 from 13 Aug
    const result = predictAt(nightlyBreaks('2026-08-08', 8), justPast, '2026-08-15', '23:00');

    expect(result.sleepSchedule?.bedtimeStr).toBe('21:00');
    expect(result.peeReason).toBe('Morning outing (~07:00)');
    expect(result.peeUrgency).not.toBe('overdue');
  });
});

describe('B10: an evening meal does not move the pee card into the night', () => {
  // A 3-month puppy (always post-meal eligible) whose daytime pees are 4 h apart
  const history = daysFrom('2026-09-08', 7).flatMap((day) => ['07:00', '11:00', '15:00', '19:00'].map((clockTime) => logAt('pee', day, clockTime)));
  const today = ['07:00', '11:00', '15:00'].map((clockTime) => logAt('pee', '2026-09-15', clockTime));

  const cases: [string, Activity[], Activity, string][] = [
    ['pee 20:30, meal 20:45 (peed just before eating)', [logAt('pee', '2026-09-15', '20:30')], logAt('food', '2026-09-15', '20:45', { quantityGrams: 60 }), '21:30'],
    ['pee 20:05, meal 20:40 (post-meal reminder over)', [logAt('pee', '2026-09-15', '20:05')], logAt('food', '2026-09-15', '20:40', { quantityGrams: 60 }), '21:45'],
  ];

  it.each(cases)('%s: same pee card as without the meal', (_name, pee, meal, clockTime) => {
    const withoutMeal = predictAt([...history, ...today, ...pee], threeMonthsOld, '2026-09-15', clockTime, NIGHT_22_TO_07);
    const withMeal = predictAt([...history, ...today, ...pee, meal], threeMonthsOld, '2026-09-15', clockTime, NIGHT_22_TO_07);

    expect(withMeal.peeReason).toBe(withoutMeal.peeReason);
    expect(withMeal.nextPeeExpectedAt).toEqual(withoutMeal.nextPeeExpectedAt);
    expect(withMeal.peeUrgency).toBe(withoutMeal.peeUrgency);
  });
});

describe('B5: the hard-stool pause ends due at its end, with its own reason', () => {
  it('adult, hard stool at 19:00: just after the pause, the card points to the pause end', () => {
    const history = daysFrom('2026-09-08', 6).flatMap((day) => [
      logAt('pee', day, '07:35'),
      logAt('poop', day, '08:00'),
      logAt('pee', day, '12:00'),
      logAt('pee', day, '17:00'),
      logAt('poop', day, '20:00'),
      logAt('pee', day, '22:00'),
    ]);
    const logs = [
      ...history,
      logAt('pee', '2026-09-14', '07:35'),
      logAt('poop', '2026-09-14', '08:00'),
      logAt('poop', '2026-09-14', '19:00', { stoolConsistency: 'hard' }),
      logAt('pee', '2026-09-15', '07:35'),
    ];
    const duringPause = predictAt(logs, adult, '2026-09-15', '09:00', NIGHT_22_TO_07);
    const pauseEnd = duringPause.standardPoopExpectedAt!;
    expect(duringPause.poopReason).toBe('Digestive recovery: pause after hard stool');

    const now = new Date(pauseEnd.getTime() + 2 * 60_000);
    const result = calculatePredictions(newestFirst(logs), adult, now, TIME_ZONE, NIGHT_22_TO_07);

    expect(result.nextPoopExpectedAt).toEqual(pauseEnd);
    expect(result.poopReason).toBe('Digestive recovery: pause after hard stool');
  });
});

describe('B7: breakfast is never expected before wake-up', () => {
  const lateRiser: SleepSchedule = { bedtimeHour: 22, wakeupHour: 8.5, bedtimeStr: '22:00', wakeupStr: '08:30' };
  const logs = [logAt('pee', '2026-09-14', '21:30')];

  it('wake-up 08:30, breakfast 07:30 (default): at 07:31 breakfast is due at 08:30 today, not tomorrow', () => {
    const result = predictAt(logs, adult, '2026-09-15', '07:31', lateRiser);

    expect(at(result.nextFoodExpectedAt!)).toBe('2026-09-15 08:30');
  });

  it('at 08:31 with nothing logged since: overdue since 08:30', () => {
    const result = predictAt(logs, adult, '2026-09-15', '08:31', lateRiser);

    expect(at(result.nextFoodExpectedAt!)).toBe('2026-09-15 08:30');
    expect(result.foodUrgency).toBe('overdue');
  });

  it('goal reached: tomorrow\'s breakfast at wake-up, 08:30, not at today\'s 07:45', () => {
    const noGramGoal = { ...adult, targetMealsPerDay: 2, dailyFoodGramGoal: 0 };
    const meals = [logAt('food', '2026-09-15', '07:45'), logAt('food', '2026-09-15', '15:00')];
    const result = predictAt([...logs, ...meals], noGramGoal, '2026-09-15', '20:00', lateRiser);

    expect(result.foodMode).toBe('goal_reached');
    expect(at(result.nextFoodExpectedAt!)).toBe('2026-09-16 08:30');
  });
});

describe('B9: the sleep schedule is learned from 3 days with 2 or more logs', () => {
  it('a family starting in the evening (5 logs 19:00-22:30): next morning still 22:00 / 07:00', () => {
    const firstEvening = [
      logAt('pee', '2026-09-14', '19:00'),
      logAt('food', '2026-09-14', '20:00', { quantityGrams: 60 }),
      logAt('pee', '2026-09-14', '21:00'),
      logAt('poop', '2026-09-14', '22:00'),
      logAt('pee', '2026-09-14', '22:30'),
    ];
    const result = predictAt(firstEvening, adult, '2026-09-15', '08:00');

    expect(result.sleepSchedule).toEqual(NIGHT_22_TO_07);
  });
});

describe('B8: the cards read the last 14 days only', () => {
  it('logs 15 to 29 days old change nothing', () => {
    const recent = daysFrom('2026-09-02', 14).flatMap((day) => [
      logAt('pee', day, '07:00'),
      logAt('poop', day, '07:15'),
      logAt('food', day, '07:30', { quantityGrams: 80 }),
      logAt('pee', day, '11:00'),
      logAt('food', day, '12:30', { quantityGrams: 80 }),
      logAt('pee', day, '15:00'),
      logAt('poop', day, '18:00'),
      logAt('food', day, '19:00', { quantityGrams: 80 }),
      logAt('pee', day, '22:00'),
    ]);
    const older = daysFrom('2026-08-18', 14).flatMap((day) => [
      ...['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00'].map((clockTime) => logAt('pee', day, clockTime)),
      logAt('poop', day, '09:00'),
      logAt('poop', day, '12:00'),
      logAt('food', day, '05:30', { quantityGrams: 50 }),
      logAt('food', day, '10:30', { quantityGrams: 50 }),
    ]);

    const withoutOlder = predictAt(recent, PISTACHE, '2026-09-15', '15:30');
    const withOlder = predictAt([...recent, ...older], PISTACHE, '2026-09-15', '15:30');

    expect(withOlder).toEqual(withoutOlder);
  });
});

describe('B6 / P3: the diarrhoea alert comes from the stool choice only, steady amber', () => {
  const history = daysFrom('2026-09-11', 4).flatMap((day) => [
    logAt('pee', day, '07:00'),
    logAt('poop', day, '07:15'),
    logAt('pee', day, '12:00'),
    logAt('poop', day, '18:00'),
    logAt('pee', day, '21:30'),
  ]);
  const poopAt10 = (extra: Partial<Activity>) => [...history, logAt('pee', '2026-09-15', '07:00'), logAt('poop', '2026-09-15', '10:00', extra)];

  it('a note "pas liquide" on a normal stool starts no alert', () => {
    const result = predictAt(poopAt10({ stoolConsistency: 'normal', notes: 'pas liquide' }), adult, '2026-09-15', '10:30', NIGHT_22_TO_07);
    expect(result.poopReason).not.toMatch(/^Digestive alert/);
  });

  it('a legacy "soft" stool starts no alert', () => {
    const result = predictAt(poopAt10({ stoolConsistency: 'soft' }), adult, '2026-09-15', '10:30', NIGHT_22_TO_07);
    expect(result.poopReason).not.toMatch(/^Digestive alert/);
  });

  it('a legacy "runny" stool still starts the alert', () => {
    const result = predictAt(poopAt10({ stoolConsistency: 'runny' }), adult, '2026-09-15', '10:30', NIGHT_22_TO_07);
    expect(result.poopReason).toBe('Digestive alert: frequent checks recommended');
  });

  it('diarrhoea at 10:00: hourly checks, amber at :15, :45 and on the hour, never red', () => {
    const logs = poopAt10({ stoolConsistency: 'diarrhea' });
    for (const [clockTime, due] of [['10:15', '11:00'], ['10:45', '11:00'], ['11:00', '11:00'], ['11:15', '12:00']]) {
      const result = predictAt(logs, adult, '2026-09-15', clockTime, NIGHT_22_TO_07);
      expect(result.poopReason, clockTime).toBe('Digestive alert: frequent checks recommended');
      expect(at(result.nextPoopExpectedAt!), clockTime).toBe(`2026-09-15 ${due}`);
      expect(result.poopUrgency, clockTime).toBe('soon');
    }
  });

  it('diarrhoea at 01:30: the checks keep running at night, amber', () => {
    const logs = [...history, logAt('poop', '2026-09-15', '01:30', { stoolConsistency: 'diarrhea' })];
    const result = predictAt(logs, adult, '2026-09-15', '01:40', NIGHT_22_TO_07);

    expect(result.poopMode).toBe('daytime_baseline');
    expect(at(result.nextPoopExpectedAt!)).toBe('2026-09-15 02:30');
    expect(result.poopUrgency).toBe('soon');
  });
});

describe('B11: decimal grams are rounded', () => {
  it('3 meals of 52.5 g: "Daily goal reached (158g)", in French too', () => {
    const profile = { ...adult, targetMealsPerDay: 3, dailyFoodGramGoal: 160 };
    const meals = ['08:00', '12:00', '18:00'].map((clockTime) => logAt('food', '2026-09-15', clockTime, { quantityGrams: 52.5 }));
    const result = predictAt(meals, profile, '2026-09-15', '19:00', NIGHT_22_TO_07);

    expect(result.foodReason).toBe('Daily goal reached (158g)');
    expect(translatePredictionReason(result.foodReason, 'fr')).toBe('Objectif du jour atteint (158\u00a0g)');
  });
});

describe('B12: meal spacing with a bedtime after midnight', () => {
  it('bedtime 00:30 and a meal at 00:10: the next one before bedtime, not half a day later', () => {
    const afterMidnight: SleepSchedule = { bedtimeHour: 0.5, wakeupHour: 7.5, bedtimeStr: '00:30', wakeupStr: '07:30' };
    const profile = { ...adult, targetMealsPerDay: 4, dailyFoodGramGoal: 400 };
    const meals = [
      logAt('food', '2026-09-14', '08:00', { quantityGrams: 80 }),
      logAt('food', '2026-09-14', '13:00', { quantityGrams: 80 }),
      logAt('food', '2026-09-15', '00:10', { quantityGrams: 80 }),
    ];
    const result = predictAt(meals, profile, '2026-09-15', '00:20', afterMidnight);

    // The usual gap shortened to the 20 min left before bedtime; night mode takes over at 00:30
    expect(result.foodReason).toBe('Meal 4 of 4 (~00:23)');
  });
});

describe('P7: a missed meal stops at bedtime', () => {
  const meals = [logAt('food', '2026-09-15', '07:30', { quantityGrams: 80 }), logAt('food', '2026-09-15', '12:30', { quantityGrams: 80 })];

  it('before bedtime the missed meal is on the card', () => {
    const result = predictAt(meals, PISTACHE, '2026-09-15', '21:50', NIGHT_22_TO_07);
    expect(result.foodReason).toMatch(/^Meal 3 of 3/);
  });

  it('30 min after bedtime: tomorrow\'s breakfast', () => {
    const result = predictAt(meals, PISTACHE, '2026-09-15', '22:30', NIGHT_22_TO_07);

    expect(result.foodMode).toBe('night_sleep');
    expect(result.foodReason).toBe('Breakfast (~07:00, Meal 1 of 3)'); // wake-up: today is not complete
  });
});

describe('B14: the new-day reasons say "first of the day"', () => {
  it('no pee or poop since 04:00 at 07:30: "First pee of the day" and "First poop of the day", in French too', () => {
    const history = daysFrom('2026-09-12', 3).flatMap((day) => [
      logAt('pee', day, '07:00'),
      logAt('poop', day, '07:10'),
      logAt('pee', day, '12:00'),
      logAt('poop', day, '18:00'),
      logAt('pee', day, '21:30'),
    ]);
    const result = predictAt([...history, logAt('food', '2026-09-15', '07:20', { quantityGrams: 80 })], adult, '2026-09-15', '07:30', NIGHT_22_TO_07);

    expect(result.peeReason).toBe('First pee of the day (~07:00)');
    expect(result.poopReason).toBe('First poop of the day (~07:10)');
    expect(translatePredictionReason(result.peeReason, 'fr')).toBe('Premier pipi du jour (~07:00)');
    expect(translatePredictionReason(result.poopReason, 'fr')).toBe('Premier caca du jour (~07:10)');
  });
});

describe('P6: "Learned average" after 3 usable gaps', () => {
  const day = '2026-09-15';

  it('a 3-month puppy\'s first two pees an hour apart: the age default (~3h), not a red "Learned average: ~1h"', () => {
    const logs = [logAt('pee', day, '08:00'), logAt('pee', day, '09:00')];
    const result = predictAt(logs, threeMonthsOld, day, '10:05', NIGHT_22_TO_07);

    expect(result.peeReason).toBe('Standard bladder interval (~3h)');
    expect(at(result.nextPeeExpectedAt!)).toBe(`${day} 12:00`);
    expect(result.peeUrgency).toBe('safe');
  });

  it.each([
    ['pee', ['08:00', '10:00', '12:00', '14:00'], 240, 120],
    ['poop', ['08:00', '12:00', '16:00', '20:00'], 360, 240],
  ] as const)('%s: 2 usable gaps keep the default, the 3rd is learned', (type, clockTimes, fallbackMinutes, gapMinutes) => {
    const threeGaps = clockTimes.map((clockTime) => logAt(type, day, clockTime));
    const twoGaps = threeGaps.slice(0, 3);

    expect(calculateLearnedIntervalMinutes(twoGaps, type, fallbackMinutes, NIGHT_22_TO_07, TIME_ZONE, 4))
      .toMatchObject({ intervalMins: fallbackMinutes, sampleCount: 2, isLearned: false });
    expect(calculateLearnedIntervalMinutes(threeGaps, type, fallbackMinutes, NIGHT_22_TO_07, TIME_ZONE, 4))
      .toMatchObject({ intervalMins: gapMinutes, sampleCount: 3, isLearned: true });
  });
});

describe('Pee card states (review 2026-12-13)', () => {
  // Owner, 2026-12-13: the card is the time the dog can hold ("she can still wait"), not bedtime
  it('a pee due after bedtime keeps the dog\'s time: calm, amber 20 min before, red after it, morning from bedtime + 1 h 30', () => {
    const logs = [logAt('pee', '2026-08-15', '19:00')]; // adult: 19:00 + 4 h = 23:00, past the 22:00 bedtime
    for (const clock of ['21:00', '22:10', '22:39']) {
      const calm = predictAt(logs, adult, '2026-08-15', clock, NIGHT_22_TO_07);
      expect([calm.peeReason, at(calm.nextPeeExpectedAt!), calm.peeUrgency], clock).toEqual(['Standard bladder interval (~4h)', '2026-08-15 23:00', 'safe']);
    }
    expect(predictAt(logs, adult, '2026-08-15', '22:45', NIGHT_22_TO_07).peeUrgency).toBe('soon');
    expect(predictAt(logs, adult, '2026-08-15', '23:05', NIGHT_22_TO_07).peeUrgency).toBe('overdue');
    const asleep = predictAt(logs, adult, '2026-08-15', '23:31', NIGHT_22_TO_07);
    expect([asleep.peeReason, asleep.peeUrgency]).toEqual(['Morning outing (~07:00)', 'safe']);
  });

  it('"First pee of the day" is calm, then amber 20 min before the wake-up, when the family is up early', () => {
    const logs = [logAt('pee', '2026-08-14', '21:45'), logAt('food', '2026-08-15', '06:30', { quantityGrams: 60 })];
    const calm = predictAt(logs, adult, '2026-08-15', '06:35', NIGHT_22_TO_07);
    expect([calm.peeMode, calm.peeReason, calm.peeUrgency]).toEqual(['daytime_baseline', 'First pee of the day (~07:00)', 'safe']);
    expect(predictAt(logs, adult, '2026-08-15', '06:45', NIGHT_22_TO_07).peeUrgency).toBe('soon');
  });

  it('"Post-meal potty break" is calm while its learned 30 min delay is more than 20 min away', () => {
    const fourMonths = { ...PISTACHE, birthDate: '2026-04-15' };
    const learnedDays = daysFrom('2026-08-12', 3).flatMap((day) => [logAt('food', day, '12:00', { quantityGrams: 60 }), logAt('pee', day, '12:30')]);
    const today = [logAt('pee', '2026-08-15', '11:00'), logAt('food', '2026-08-15', '12:00', { quantityGrams: 60 })];
    const result = predictAt([...learnedDays, ...today], fourMonths, '2026-08-15', '12:05', NIGHT_22_TO_07);
    expect([result.peeMode, result.peeUrgency, result.peeReason]).toEqual(['post_meal_override', 'safe', 'Post-meal potty break (~30m after food)']);
  });

  it('a young puppy\'s break must come 45 min before a 05:30 wake-up: 04:44 yes, 04:46 no', () => {
    const earlyRiser: SleepSchedule = { bedtimeHour: 21, wakeupHour: 5.5, bedtimeStr: '21:00', wakeupStr: '05:30' };
    const lateWalk = (clockTime: string) => [logAt('pee', '2026-08-15', '23:30'), logAt('pee', '2026-08-16', clockTime)];
    const inTime = predictAt(lateWalk('00:44'), twoMonthsOld, '2026-08-16', '01:00', earlyRiser);
    expect([inTime.peeReason, at(inTime.nextPeeExpectedAt!)]).toEqual(['Night mode: Young puppy mid-night potty break', '2026-08-16 04:44']);
    const tooLate = predictAt(lateWalk('00:46'), twoMonthsOld, '2026-08-16', '01:00', earlyRiser);
    expect([tooLate.peeReason, at(tooLate.nextPeeExpectedAt!)]).toEqual(['Morning outing (~05:30)', '2026-08-16 05:30']);
  });

  it('a pee dated 2 h ahead is ignored by the pee card; one 30 s ahead counts', () => {
    const now = paris('2026-08-15', '10:00');
    const logs = [logAt('pee', '2026-08-15', '09:00')];
    const typo = act('pee', new Date(now.getTime() + 2 * 60 * 60_000).toISOString());
    const justAhead = act('pee', new Date(now.getTime() + 30_000).toISOString());
    expect(at(calculatePredictions([typo, ...logs], adult, now, TIME_ZONE, NIGHT_22_TO_07).nextPeeExpectedAt!)).toBe('2026-08-15 13:00');
    expect(at(calculatePredictions([justAhead, ...logs], adult, now, TIME_ZONE, NIGHT_22_TO_07).nextPeeExpectedAt!)).toBe('2026-08-15 14:00');
  });

  it('the age default is 1 h per month, at least 1 h and at most 4 h', () => {
    const threeWeeks = { ...PISTACHE, birthDate: '2026-07-25' };
    for (const [profile, expected] of [[threeWeeks, '~1h'], [twoMonthsOld, '~2h'], [adult, '~4h']] as const) {
      expect(predictAt([logAt('pee', '2026-08-15', '10:00')], profile, '2026-08-15', '10:05', NIGHT_22_TO_07).peeReason).toBe(`Standard bladder interval (${expected})`);
    }
  });

  it('up before the wake-up (a 05:15 pee ends the night): the 06:45 pee stays at 06:45, not a "Morning outing (~07:00)" that turns red at 06:45', () => {
    const sixWeeks = { ...PISTACHE, birthDate: '2026-06-30' };
    const logs = [logAt('pee', '2026-08-14', '21:45'), logAt('pee', '2026-08-15', '05:15')];
    const result = predictAt(logs, sixWeeks, '2026-08-15', '05:20', NIGHT_22_TO_07);
    expect([result.peeMode, result.peeReason, at(result.nextPeeExpectedAt!)]).toEqual(['daytime_baseline', 'Standard bladder interval (~1h30)', '2026-08-15 06:45']);
  });

  it('a 01:30 bedtime on both DST nights: the 4 h hold counts real hours (03:00 when the clocks go forward at 02:00; 02:00, before they go back at 03:00)', () => {
    const lateNight: SleepSchedule = { bedtimeHour: 1.5, wakeupHour: 8.5, bedtimeStr: '01:30', wakeupStr: '08:30' };
    const spring = calculatePredictions([act('pee', '2026-03-28T22:00:00+01:00')], adult, new Date('2026-03-28T23:00:00+01:00'), TIME_ZONE, lateNight);
    expect([spring.peeMode, at(spring.nextPeeExpectedAt!)]).toEqual(['daytime_baseline', '2026-03-29 03:00']);
    const autumn = calculatePredictions([act('pee', '2026-10-24T22:00:00+02:00')], adult, new Date('2026-10-24T23:00:00+02:00'), TIME_ZONE, lateNight);
    expect([autumn.peeMode, at(autumn.nextPeeExpectedAt!)]).toEqual(['daytime_baseline', '2026-10-25 02:00']);
    // The 01:30 bedtime resolves on the right side of the switch: the card goes to the morning at bedtime + 1 h 30 in real
    // time (04:00 summer time in spring, 02:00 winter time in autumn)
    const springAsleep = calculatePredictions([act('pee', '2026-03-28T22:00:00+01:00')], adult, new Date('2026-03-29T04:05:00+02:00'), TIME_ZONE, lateNight);
    expect([springAsleep.peeMode, springAsleep.peeReason]).toEqual(['night_sleep', 'Morning outing (~08:30)']);
    const autumnAsleep = calculatePredictions([act('pee', '2026-10-24T22:00:00+02:00')], adult, new Date('2026-10-25T02:30:00+01:00'), TIME_ZONE, lateNight);
    expect([autumnAsleep.peeMode, autumnAsleep.peeReason]).toEqual(['night_sleep', 'Morning outing (~08:30)']);
  });

  it('a 03:30 pee after the clocks go back belongs to the evening before: at 07:01 "First pee of the day"', () => {
    const logs = [act('pee', '2026-10-24T21:00:00+02:00'), act('pee', '2026-10-25T03:30:00+01:00')];
    const result = calculatePredictions(logs, { ...PISTACHE, birthDate: '2026-08-25' }, new Date('2026-10-25T07:01:00+01:00'), TIME_ZONE, NIGHT_22_TO_07);
    expect(result.peeReason).toBe('First pee of the day (~07:00)');
  });
});

it('the post-meal pee card\'s baseline is the card without the meal: the morning outing here, not last pee + interval', () => {
  const logs = [logAt('pee', '2026-09-15', '21:00')]; // 21:00 + 3 h = 00:00, past bedtime + half the interval (23:30)
  const withoutMeal = predictAt(logs, threeMonthsOld, '2026-09-15', '21:45', NIGHT_22_TO_07);
  expect([withoutMeal.peeReason, at(withoutMeal.nextPeeExpectedAt!)]).toEqual(['Morning outing (~07:00)', '2026-09-16 07:00']);
  const withMeal = predictAt([...logs, logAt('food', '2026-09-15', '21:40', { quantityGrams: 60 })], threeMonthsOld, '2026-09-15', '21:45', NIGHT_22_TO_07);
  expect(withMeal.peeMode).toBe('post_meal_override');
  expect(withMeal.standardPeeExpectedAt).toEqual(withoutMeal.nextPeeExpectedAt);
});

describe('Owner follow-ups (2026-12-13): night potties, early bedtimes, missed breaks, evening poops', () => {
  const everyTwoHours = (days: string[]) => days.flatMap((day) => ['07:00', '09:00', '11:00', '13:00', '15:00', '17:00', '19:00', '21:00'].map((clock) => logAt('pee', day, clock)));
  const twoMonthsOn = (day: string) => ({ ...PISTACHE, birthDate: addDays(day, -61) });

  it('a night pee at 04:10 leaves the wake-up card on the morning pee, as one at 03:50 does, not 51 min overdue', () => {
    const history = everyTwoHours(daysFrom('2026-08-12', 3));
    for (const nightPee of ['03:50', '04:10']) {
      const result = predictAt([...history, logAt('pee', '2026-08-15', nightPee)], twoMonthsOn('2026-08-15'), '2026-08-15', '07:01', NIGHT_22_TO_07);
      expect([result.peeReason, at(result.nextPeeExpectedAt!)], nightPee).toEqual(['First pee of the day (~07:00)', '2026-08-15 07:00']);
    }
    // Once the household is up and logs the morning pee, the interval runs from it
    const logs = [...history, logAt('pee', '2026-08-15', '04:10'), logAt('pee', '2026-08-15', '07:05')];
    expect(at(predictAt(logs, twoMonthsOn('2026-08-15'), '2026-08-15', '07:10', NIGHT_22_TO_07).nextPeeExpectedAt!)).toBe('2026-08-15 09:05');
  });

  it('a young puppy walked at 18:00 and 22:00 every day: bedtime 22:00, the 22:00 walk is the last one, not a night break', () => {
    const logs = daysFrom('2026-08-08', 8).flatMap((day) => ['07:00', '09:00', '11:00', '13:00', '15:00', '18:00', '22:00'].map((clock) => logAt('pee', day, clock)));
    const puppy = twoMonthsOn('2026-08-15');

    expect(predictAt(logs, puppy, '2026-08-15', '20:00').sleepSchedule?.bedtimeStr).toBe('22:00');
    // Not night mode at 20:00: the card asks for the walk, not a 22:00 "break" (night mode from 18:05 locked the 18:00 bedtime)
    expect(predictAt(logs, puppy, '2026-08-15', '20:00').peeMode).toBe('daytime_baseline');
    // After the 22:00 walk: one break, 4 h later
    const afterLastWalk = predictAt(logs, puppy, '2026-08-15', '22:05');
    expect([afterLastWalk.peeReason, at(afterLastWalk.nextPeeExpectedAt!)]).toEqual(['Night mode: Young puppy mid-night potty break', '2026-08-16 02:00']);
  });

  it('a young puppy not logged since 19:00 keeps its break "due now" (amber) until 05:00, not a calm 07:00 twelve hours on', () => {
    const logs = [logAt('pee', '2026-08-15', '17:00'), logAt('pee', '2026-08-15', '19:00')];
    const puppy = twoMonthsOn('2026-08-15');
    for (const [day, clock] of [['2026-08-15', '23:31'], ['2026-08-16', '02:00'], ['2026-08-16', '04:59']] as const) {
      const result = predictAt(logs, puppy, day, clock, NIGHT_22_TO_07);
      expect([result.peeReason, at(result.nextPeeExpectedAt!), result.peeUrgency], clock).toEqual(['Night mode: Young puppy mid-night potty break', `${day} ${clock}`, 'soon']);
    }
    const atFive = predictAt(logs, puppy, '2026-08-16', '05:01', NIGHT_22_TO_07);
    expect([atFive.peeReason, at(atFive.nextPeeExpectedAt!)]).toEqual(['Morning outing (~07:00)', '2026-08-16 07:00']);
  });

  it('a young puppy whose night break was logged as a poop only: the card moves to the morning, not "due now" until 05:00', () => {
    const logs = [logAt('pee', '2026-08-15', '19:00'), logAt('pee', '2026-08-15', '23:00')];
    const puppy = twoMonthsOn('2026-08-15');
    expect(predictAt(logs, puppy, '2026-08-16', '03:10', NIGHT_22_TO_07).peeReason).toBe('Night mode: Young puppy mid-night potty break');
    const afterPoopBreak = predictAt([...logs, logAt('poop', '2026-08-16', '03:05')], puppy, '2026-08-16', '03:10', NIGHT_22_TO_07);
    expect([afterPoopBreak.peeReason, at(afterPoopBreak.nextPeeExpectedAt!)]).toEqual(['Morning outing (~07:00)', '2026-08-16 07:00']);
  });

  it('a household up early (pees at 05:10 and 05:50, wake-up 08:00): the interval runs from 05:50, no "first pee" at 08:00', () => {
    const wakeAtEight: SleepSchedule = { bedtimeHour: 22, wakeupHour: 8, bedtimeStr: '22:00', wakeupStr: '08:00' };
    const logs = [...everyTwoHours(daysFrom('2026-08-12', 3)), logAt('pee', '2026-08-15', '05:10'), logAt('pee', '2026-08-15', '05:50')];
    const before = predictAt(logs, twoMonthsOn('2026-08-15'), '2026-08-15', '07:59', wakeAtEight);
    const after = predictAt(logs, twoMonthsOn('2026-08-15'), '2026-08-15', '08:01', wakeAtEight);
    expect(after.peeReason).not.toMatch(/^First pee of the day/);
    expect([at(after.nextPeeExpectedAt!), after.peeUrgency]).toEqual([at(before.nextPeeExpectedAt!), 'overdue']);
  });

  it('an adult that poops once a day at 00:25: its card says "First poop of the day", not "Morning outing", at 01:30', () => {
    const adultDog = { ...PISTACHE, birthDate: '2025-06-10', targetMealsPerDay: 2 };
    const logs = daysFrom('2026-08-10', 5).flatMap((date) => [
      logAt('pee', date, '07:00'), logAt('pee', date, '12:00'), logAt('pee', date, '18:00'),
      logAt('pee', addDays(date, 1), '00:20'), logAt('poop', addDays(date, 1), '00:25'),
    ]);
    const result = predictAt(logs, adultDog, '2026-08-15', '01:30');
    expect(result.poopReason).toMatch(/^First poop of the day \(~00:2\d\)$/);
  });

  it('an adult that poops once a day at about 18:00: the card waits for its usual time, never red all day', () => {
    const adultDog = { ...PISTACHE, birthDate: '2025-06-10', targetMealsPerDay: 2 };
    const day = (date: string) => [logAt('pee', date, '07:00'), logAt('pee', date, '12:00'), logAt('pee', date, '18:00'), logAt('poop', date, '18:05'), logAt('pee', date, '22:00')];
    const logs = [...daysFrom('2026-08-10', 4).flatMap(day), logAt('pee', '2026-08-14', '07:00'), logAt('pee', '2026-08-14', '12:00')];
    for (const clock of ['08:00', '12:30']) {
      const result = predictAt(logs, adultDog, '2026-08-14', clock);
      expect([result.poopReason, at(result.nextPoopExpectedAt!), result.poopUrgency], clock).toEqual(['First poop of the day (~18:05)', '2026-08-14 18:05', 'safe']);
    }
    // After its poop, tomorrow's: still its own time, not a "morning outing" at 18:05
    const afterPoop = predictAt([...logs, logAt('pee', '2026-08-14', '18:00'), logAt('poop', '2026-08-14', '18:05')], adultDog, '2026-08-14', '18:30');
    expect([afterPoop.poopReason, at(afterPoop.nextPoopExpectedAt!)]).toEqual(['First poop of the day (~18:05)', '2026-08-15 18:05']);
  });
});
