import { describe, it, expect } from 'vitest';
import { calculatePredictions, detectMealSchedule } from '../predictions';
import type { Activity, SleepSchedule } from '../../types';
import { PISTACHE, act, at, newestFirst } from './fixtures';

const TIME_ZONE = 'Europe/Paris';
const NIGHT_22_TO_07: SleepSchedule = { bedtimeHour: 22, wakeupHour: 7, bedtimeStr: '22:00', wakeupStr: '07:00' };

const clocks = (schedule: number[]) =>
  schedule.map((mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`);

/** One meal at each Paris clock time, on each day from 1 Sept 2026 for `days` days. */
function mealDays(clockTimes: string[], days: number): Activity[] {
  return Array.from({ length: days }, (_unused, dayIndex) => `2026-09-${String(dayIndex + 1).padStart(2, '0')}`).flatMap(
    (date) => clockTimes.map((clockTime) => act('food', `${date}T${clockTime}:00+02:00`, { quantityGrams: 50 }))
  );
}

describe('meal times learned by rank, for any number of meals a day', () => {
  it('2 meals a day (real logs, 4 to 9 Nov 2026): meal 2 at the usual dinner, not halfway to bedtime (15:49)', () => {
    const logs = newestFirst([
      act('food', '2026-11-04T08:18:00Z'), act('food', '2026-11-04T20:23:00Z'),
      act('food', '2026-11-05T15:00:00Z'),
      act('food', '2026-11-06T08:20:00Z'), act('food', '2026-11-06T18:45:00Z'),
      act('food', '2026-11-07T08:47:00Z'), act('food', '2026-11-07T19:16:00Z'),
      act('food', '2026-11-08T09:38:00Z'), act('food', '2026-11-08T17:01:00Z'),
      act('food', '2026-11-09T08:45:00Z', { quantityGrams: 110 }),
    ]);
    const balma = { ...PISTACHE, birthDate: '2026-03-27', targetMealsPerDay: 2, dailyFoodGramGoal: 200 };
    const sleep: SleepSchedule = { bedtimeHour: 21.9, wakeupHour: 9, bedtimeStr: '21:54', wakeupStr: '09:00' };

    const predictions = calculatePredictions(logs, balma, new Date('2026-11-09T12:00:00+01:00'), TIME_ZONE, sleep);

    expect(clocks(predictions.mealSchedule!)).toEqual(['09:47', '19:45']); // finished days only
    expect(predictions.foodReason).toBe('Meal 2 of 2 (~19:45)');
    expect(at(predictions.nextFoodExpectedAt!)).toBe('2026-11-09 19:45');
    expect(predictions.foodUrgency).toBe('safe');
  });

  it('4 meals a day: each meal by its rank in the day, wherever it falls on the clock', () => {
    const history = mealDays(['06:30', '10:30', '14:30', '18:30'], 7);

    expect(clocks(detectMealSchedule(history, 4, NIGHT_22_TO_07, TIME_ZONE, new Date('2026-09-08T05:00:00+02:00'))))
      .toEqual(['06:30', '10:30', '14:30', '18:30']);

    const afterBreakfast = calculatePredictions(
      newestFirst([...history, act('food', '2026-09-08T06:30:00+02:00', { quantityGrams: 50 })]),
      { ...PISTACHE, targetMealsPerDay: 4, dailyFoodGramGoal: 200 },
      new Date('2026-09-08T07:00:00+02:00'),
      TIME_ZONE,
      NIGHT_22_TO_07
    );
    expect(afterBreakfast.foodReason).toBe('Meal 2 of 4 (~10:30)');
  });

  it('a late breakfast shortens the usual gaps as much as the time left until bedtime', () => {
    const history = mealDays(['06:30', '10:30', '14:30', '18:30'], 7);
    const profile = { ...PISTACHE, targetMealsPerDay: 4, dailyFoodGramGoal: 200 };
    const lateBreakfast = act('food', '2026-09-08T09:30:00+02:00', { quantityGrams: 50 });

    // 09:30 + 4 h x (22:00 - 09:30) / (22:00 - 06:30) = 12:43, not 10:30 an hour after breakfast
    const meal2 = calculatePredictions(newestFirst([...history, lateBreakfast]), profile, new Date('2026-09-08T10:00:00+02:00'), TIME_ZONE, NIGHT_22_TO_07);
    expect(meal2.foodReason).toBe('Meal 2 of 4 (~12:43)');

    // 15:30 + 4 h x (22:00 - 15:30) / (22:00 - 14:30) = 18:58, still 3 h before bedtime
    const meal4 = calculatePredictions(
      newestFirst([...history, lateBreakfast, act('food', '2026-09-08T12:30:00+02:00'), act('food', '2026-09-08T15:30:00+02:00')]),
      profile,
      new Date('2026-09-08T16:00:00+02:00'),
      TIME_ZONE,
      NIGHT_22_TO_07
    );
    expect(meal4.foodReason).toBe('Meal 4 of 4 (~18:58)');
  });

  it('a very late meal keeps the next one before bedtime, never right after it or the next morning', () => {
    const history = mealDays(['08:00', '18:00'], 7);
    const profile = { ...PISTACHE, targetMealsPerDay: 2, dailyFoodGramGoal: 200 };
    const predictAfter = (clockTime: string) => calculatePredictions(
      newestFirst([...history, act('food', `2026-09-08T${clockTime}:00+02:00`, { quantityGrams: 100 })]),
      profile,
      new Date(`2026-09-08T${clockTime}:00+02:00`),
      TIME_ZONE,
      NIGHT_22_TO_07
    );

    // Breakfast at 17:50: 10 h x (22:00 - 17:50) / (22:00 - 08:00), not 18:00 ten minutes later
    expect(predictAfter('17:50').foodReason).toBe('Meal 2 of 2 (~20:48)');
    // Breakfast at 19:00, after the usual dinner: 21:08, not 05:00 the next morning
    expect(predictAfter('19:00').foodReason).toBe('Meal 2 of 2 (~21:08)');
  });

  it('days with a meal not logged never move the usual times: dinner never moves to lunch', () => {
    const complete = mealDays(['07:30', '12:30', '18:30'], 3);
    const dinnerNotLogged = ['04', '05', '06', '07'].flatMap((day) =>
      ['07:30', '12:00'].map((clockTime) => act('food', `2026-09-${day}T${clockTime}:00+02:00`))
    );

    expect(clocks(detectMealSchedule([...complete, ...dinnerNotLogged], 3, NIGHT_22_TO_07, TIME_ZONE, new Date('2026-09-08T05:00:00+02:00'))))
      .toEqual(['07:30', '12:30', '18:30']);
  });

  it('recent days with breakfast not logged keep breakfast at its usual time, due and overdue in the morning', () => {
    const complete = mealDays(['08:00', '13:00', '19:00'], 3);
    const breakfastNotLogged = ['04', '05', '06', '07'].flatMap((day) =>
      ['13:00', '19:00'].map((clockTime) => act('food', `2026-09-${day}T${clockTime}:00+02:00`))
    );
    const morning = calculatePredictions(
      newestFirst([...complete, ...breakfastNotLogged]),
      { ...PISTACHE, targetMealsPerDay: 3, dailyFoodGramGoal: 240 },
      new Date('2026-09-08T08:30:00+02:00'),
      TIME_ZONE,
      NIGHT_22_TO_07
    );

    expect(clocks(morning.mealSchedule!)).toEqual(['08:00', '13:00', '19:00']);
    expect(morning.foodReason).toBe('Breakfast (~08:00, Meal 1 of 3)');
    expect(morning.foodUrgency).toBe('overdue');
  });

  it('recent days with a meal not logged never bring the next meal minutes after breakfast', () => {
    const complete = mealDays(['07:00', '10:30', '14:00', '18:00'], 7);
    const lunchNotLogged = ['08', '09', '10', '11'].flatMap((day) =>
      ['10:00', '14:00', '18:30'].map((clockTime) => act('food', `2026-09-${day}T${clockTime}:00+02:00`))
    );
    const afterBreakfast = calculatePredictions(
      newestFirst([...complete, ...lunchNotLogged, act('food', '2026-09-12T10:00:00+02:00')]),
      { ...PISTACHE, targetMealsPerDay: 4, dailyFoodGramGoal: 240 },
      new Date('2026-09-12T10:05:00+02:00'),
      TIME_ZONE,
      NIGHT_22_TO_07
    );

    // Usual 07:00 / 10:30; breakfast 3 h late: 10:00 + 3.5 h x (22:00 - 10:00) / (22:00 - 07:00)
    expect(afterBreakfast.foodReason).toBe('Meal 2 of 4 (~12:48)');
    expect(afterBreakfast.foodUrgency).toBe('safe');
  });

  it('with no complete day, the first and last meals of the logged days set the schedule (late breakfast, new meal count)', () => {
    const lunchNeverLogged = mealDays(['10:30', '19:00'], 7);
    const profile = { ...PISTACHE, targetMealsPerDay: 3, dailyFoodGramGoal: 240 };

    expect(clocks(detectMealSchedule(lunchNeverLogged, 3, NIGHT_22_TO_07, TIME_ZONE, new Date('2026-09-08T05:00:00+02:00'))))
      .toEqual(['10:30', '14:45', '19:00']);
    const morning = calculatePredictions(newestFirst(lunchNeverLogged), profile, new Date('2026-09-08T09:00:00+02:00'), TIME_ZONE, NIGHT_22_TO_07);
    expect(morning.foodReason).toBe('Breakfast (~10:30, Meal 1 of 3)');
    expect(morning.foodUrgency).toBe('safe');

    // Going from 2 meals (12:00, 20:00) to 3: the new meal goes between them
    const early: SleepSchedule = { bedtimeHour: 22, wakeupHour: 6, bedtimeStr: '22:00', wakeupStr: '06:00' };
    expect(clocks(detectMealSchedule(mealDays(['12:00', '20:00'], 7), 3, early, TIME_ZONE, new Date('2026-09-08T05:00:00+02:00'))))
      .toEqual(['12:00', '16:00', '20:00']);
  });

  it('old and recent days that disagree keep the meals in order: the next meal is never due before the last one', () => {
    // Complete days 10 days ago (07:30, 12:30, 18:30), then 5 recent days with breakfast at 13:30 and lunch not logged
    const oldDays = ['2026-08-27', '2026-08-28', '2026-08-29'].flatMap((date) =>
      ['07:30', '12:30', '18:30'].map((clockTime) => act('food', `${date}T${clockTime}:00+02:00`))
    );
    const recentDays = mealDays(['13:30', '19:00'], 5);
    const logs = [...oldDays, ...recentDays];

    const schedule = detectMealSchedule(logs, 3, NIGHT_22_TO_07, TIME_ZONE, new Date('2026-09-06T05:00:00+02:00'));
    expect(schedule).toEqual([...schedule].sort((minsA, minsB) => minsA - minsB));

    const afterBreakfast = calculatePredictions(
      newestFirst([...logs, act('food', '2026-09-06T13:45:00+02:00')]),
      { ...PISTACHE, targetMealsPerDay: 3, dailyFoodGramGoal: 240 },
      new Date('2026-09-06T13:46:00+02:00'),
      TIME_ZONE,
      NIGHT_22_TO_07
    );
    expect(afterBreakfast.nextFoodExpectedAt!.getTime()).toBeGreaterThan(new Date('2026-09-06T13:46:00+02:00').getTime());
    expect(afterBreakfast.foodUrgency).not.toBe('overdue');
  });

  it('one meal a day: an evening chew logged as food does not move the meal to the evening', () => {
    const mealAndChew = mealDays(['08:00', '20:00'], 7);

    expect(clocks(detectMealSchedule(mealAndChew, 1, NIGHT_22_TO_07, TIME_ZONE, new Date('2026-09-08T05:00:00+02:00')))).toEqual(['08:00']);
  });

  it("today's meals are learned only once the day is complete: a late breakfast is not learned as dinner", () => {
    const yesterday = mealDays(['08:00', '18:00'], 1);
    const lateBreakfast = act('food', '2026-09-02T15:00:00+02:00');

    expect(clocks(detectMealSchedule([...yesterday, lateBreakfast], 2, NIGHT_22_TO_07, TIME_ZONE, new Date('2026-09-02T15:30:00+02:00'))))
      .toEqual(['08:00', '18:00']);
  });

  it('cutting the meals per day (4 to 3, 3 to 2): an old day with one log missing is not taken as the new routine', () => {
    const now = new Date('2026-09-15T05:00:00+02:00');
    // 14 days of 3 meals, dinner not logged on one of them: that day has exactly 2 meals
    const threeMeals = mealDays(['08:00', '13:00', '19:00'], 14).filter((log) => log.timestamp !== '2026-09-05T19:00:00+02:00');
    expect(clocks(detectMealSchedule(threeMeals, 2, NIGHT_22_TO_07, TIME_ZONE, now))).toEqual(['08:00', '19:00']);

    const fourMeals = mealDays(['07:00', '11:00', '15:00', '19:00'], 14).filter((log) => log.timestamp !== '2026-09-05T19:00:00+02:00');
    expect(clocks(detectMealSchedule(fourMeals, 3, NIGHT_22_TO_07, TIME_ZONE, now))).toEqual(['07:00', '13:00', '19:00']);
  });

  it('going from 3 meals to 2 keeps the usual breakfast and dinner', () => {
    const threeMealDays = mealDays(['08:00', '13:00', '19:00'], 7);

    expect(clocks(detectMealSchedule(threeMealDays, 2, NIGHT_22_TO_07, TIME_ZONE, new Date('2026-09-08T05:00:00+02:00'))))
      .toEqual(['08:00', '19:00']);
  });

  it('days with one meal logged are not read: one meal could be any of them', () => {
    const now = new Date('2026-09-08T05:00:00+02:00');

    // The waking day: 07:00 (wake-up) and 19:30 (bedtime - 2.5 h)
    expect(clocks(detectMealSchedule(mealDays(['18:30'], 5), 2, NIGHT_22_TO_07, TIME_ZONE, now))).toEqual(['07:00', '19:30']);
    expect(clocks(detectMealSchedule(mealDays(['08:15'], 5), 2, NIGHT_22_TO_07, TIME_ZONE, now))).toEqual(['07:00', '19:30']);
  });

  it('without meal logs: from wake-up to 2.5 h before bedtime, evenly', () => {
    expect(clocks(detectMealSchedule([], 4, NIGHT_22_TO_07, TIME_ZONE))).toEqual(['07:00', '11:10', '15:20', '19:30']);
    expect(clocks(detectMealSchedule([], 2, NIGHT_22_TO_07, TIME_ZONE))).toEqual(['07:00', '19:30']);
  });
});

describe('meal card urgencies and remaining portions (review 2026-12-13)', () => {
  it('the next meal turns amber 30 min before its usual time and red once it is past', () => {
    const routine = mealDays(['08:00', '12:30', '18:30'], 5);
    const today = [act('food', '2026-09-06T08:00:00+02:00', { quantityGrams: 80 })];
    const predictAt = (time: string) => calculatePredictions(newestFirst([...routine, ...today]), PISTACHE, new Date(`2026-09-06T${time}:00+02:00`), TIME_ZONE, NIGHT_22_TO_07);
    expect(predictAt('11:59').foodUrgency).toBe('safe');
    expect(predictAt('12:00').foodUrgency).toBe('soon');
    const late = predictAt('12:31');
    expect(late.foodReason).toBe('Meal 2 of 3 (~12:30)');
    expect(late.foodUrgency).toBe('overdue');
  });

  it('a split breakfast counts as two meals: the rest of the grams come as a remaining portion, calm until it is near', () => {
    const pred = calculatePredictions(
      newestFirst([act('food', '2026-09-06T08:00:00+02:00', { quantityGrams: 50 }), act('food', '2026-09-06T08:20:00+02:00', { quantityGrams: 50 })]),
      { ...PISTACHE, targetMealsPerDay: 2, dailyFoodGramGoal: 200 }, new Date('2026-09-06T10:00:00+02:00'), TIME_ZONE, NIGHT_22_TO_07);
    expect(pred.foodReason).toBe('Remaining portion (spaced ~6.8h)'); // 08:20 + (22:00 - 08:20) / 2
    expect(at(pred.nextFoodExpectedAt!)).toBe('2026-09-06 15:10');
    expect(pred.foodUrgency).toBe('safe');
    expect(pred.portionGrams).toBe(100);
  });

  it('one meal a day short of the gram goal: a remaining portion', () => {
    const pred = calculatePredictions([act('food', '2026-09-06T08:00:00+02:00', { quantityGrams: 100 })],
      { ...PISTACHE, targetMealsPerDay: 1, dailyFoodGramGoal: 200 }, new Date('2026-09-06T09:00:00+02:00'), TIME_ZONE, NIGHT_22_TO_07);
    expect(pred.foodReason).toBe('Remaining portion (spaced ~7.0h)');
    expect(at(pred.nextFoodExpectedAt!)).toBe('2026-09-06 15:00');
  });

  it('4 meals eaten by 18:30 with 80 % of the grams: no portion that close to bed; with 90 %: goal reached', () => {
    const four = (grams: number) => ['07:00', '11:00', '15:00', '18:00'].map((time) => act('food', `2026-09-06T${time}:00+02:00`, { quantityGrams: grams }));
    const profile = { ...PISTACHE, targetMealsPerDay: 4, dailyFoodGramGoal: 200 };
    const now = new Date('2026-09-06T18:30:00+02:00');
    expect(calculatePredictions(newestFirst(four(40)), profile, now, TIME_ZONE, NIGHT_22_TO_07).foodReason).toBe('Breakfast (~07:00, Meal 1 of 4)');
    expect(calculatePredictions(newestFirst(four(45)), profile, now, TIME_ZONE, NIGHT_22_TO_07).foodReason).toBe('Daily goal reached (180g)');
  });
});
