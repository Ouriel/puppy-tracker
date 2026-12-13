import type {
  Activity,
  PredictionResult,
  PuppyProfile,
  ScheduleMode,
  FoodScheduleMode,
  SleepSchedule,
  PredictorOptions,
  SinglePredictionResult,
  FoodPredictionResult,
} from '../types';
import {
  parseIsoDate,
  formatLogicalDate,
  formatLocalTime,
  formatMinutesToXhXX,
  getLocalHour,
  getLocalDecimalHour,
  getUserTimezone,
  isSameLogicalDate,
  getOccurrenceOfClockTimeInTimezone,
} from './date';

/**
 * Wrap-aware check: is the given hour within daytime (between wakeup and bedtime)?
 * Correctly handles schedules where bedtime wraps past midnight (e.g., bedtime=1, wakeup=7).
 */
function isDaytimeHour(hour: number, wakeupHour: number, bedtimeHour: number): boolean {
  if (bedtimeHour > wakeupHour) {
    return hour >= wakeupHour && hour < bedtimeHour;
  }
  // Wrapped schedule (e.g., wakeup=7, bedtime=1): daytime = 7..23, 0
  return hour >= wakeupHour || hour < bedtimeHour;
}

function isNighttimeHour(hour: number, wakeupHour: number, bedtimeHour: number): boolean {
  return !isDaytimeHour(hour, wakeupHour, bedtimeHour);
}

/** A log from 05:00 (or wake-up - 3 h if later) ends the night: a 04:xx night potty does not wake the household. */
function endsNight(logDate: Date, sleepSchedule: SleepSchedule, timeZone: string): boolean {
  return isDaytimeHour(getLocalDecimalHour(logDate, timeZone), Math.max(5.0, sleepSchedule.wakeupHour - 3), sleepSchedule.bedtimeHour);
}

function isNightTimeMode(
  now: Date,
  activities: Activity[],
  sleepSchedule: SleepSchedule,
  timeZone?: string
): boolean {
  const tz = timeZone || getUserTimezone();
  const currentHour = getLocalDecimalHour(now, tz);
  const isCurrentlyNight = isNighttimeHour(currentHour, sleepSchedule.wakeupHour, sleepSchedule.bedtimeHour);

  if (!isCurrentlyNight) {
    return false;
  }

  // Find when the current sleep period began
  let lastBedtime = getOccurrenceOfClockTimeInTimezone(now, sleepSchedule.bedtimeHour, tz, 0);
  if (lastBedtime.getTime() > now.getTime()) {
    lastBedtime = getOccurrenceOfClockTimeInTimezone(now, sleepSchedule.bedtimeHour, tz, -1);
  }

  // During sleep hours: check if puppy already woke up early (a log that occurred after bedtime in the waking window)
  const hasAwokenToday = activities.some((activity) => {
    const activityDate = parseIsoDate(activity.timestamp);
    const logTime = activityDate.getTime();
    if (logTime <= lastBedtime.getTime()) return false;
    return endsNight(activityDate, sleepSchedule, tz);
  });

  return !hasAwokenToday;
}

/**
 * Calculates puppy age in weeks and months from birth date.
 */
export function getPuppyAge(
  birthDateIso: string,
  targetDateIso: string | Date = new Date()
): { weeks: number; months: number; text: string } {
  const birth = parseIsoDate(birthDateIso);
  const target = parseIsoDate(targetDateIso);
  const diffMs = Math.max(0, target.getTime() - birth.getTime());
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const weeks = Math.max(0, Math.floor(diffDays / 7));
  const months = (diffDays / 30.4375).toFixed(1);

  if (weeks < 16) {
    return { weeks, months: Number(months), text: `${weeks} weeks old` };
  } else {
    const m = Math.floor(diffDays / 30.4375);
    const w = Math.floor((diffDays % 30.4375) / 7);
    return { weeks, months: Number(months), text: `${m} mo ${w} wk old` };
  }
}

/**
 * Meals per day for the dog's age: 4 under 3 months, 3 under 6 months, then 2.
 * The engine's fallback when a profile has none, and the meals box default for a new dog.
 */
export function getRecommendedMealsPerDay(birthDateIso: string, targetDate: Date = new Date()): number {
  const { months } = getPuppyAge(birthDateIso, targetDate);
  return months < 3 ? 4 : months < 6 ? 3 : 2;
}

/** The dog's meals per day: its profile's, else the count for its age. */
function getTargetMealsPerDay(profile: PuppyProfile, date: Date): number {
  return Math.max(1, profile.targetMealsPerDay || getRecommendedMealsPerDay(profile.birthDate, date));
}

/**
 * Calculates remaining portion grams for the next meal given daily goal and meals logged today.
 * Undefined for a dog with no gram goal (0): its meals are only counted.
 */
export function calculateNextMealPortion(
  dailyGramGoal: number = 200,
  targetMealsPerDay: number = 3,
  loggedGramsToday: number = 0,
  loggedMealsCountToday: number = 0
): number | undefined {
  if (!(dailyGramGoal > 0)) return undefined;
  const goal = dailyGramGoal;
  const targetMeals = targetMealsPerDay || 3;
  const remainingGrams = Math.max(0, goal - loggedGramsToday);
  const remainingMeals = Math.max(1, targetMeals - loggedMealsCountToday);
  const portion = Math.round(remainingGrams / remainingMeals);
  return Number.isNaN(portion) ? Math.round(goal / targetMeals) : portion;
}

/**
 * Today's gram goal counts as reached at 90 % (the meal card's 'Daily goal reached').
 */
export function isDailyGramGoalMet(dailyGramGoal: number, loggedGramsToday: number): boolean {
  return dailyGramGoal > 0 && loggedGramsToday >= dailyGramGoal * 0.9;
}

/**
 * Grams to suggest for the next meal (feed button label and meal box), or undefined once today's goal is reached.
 */
export function suggestNextMealGrams(
  dailyGramGoal: number,
  targetMealsPerDay: number,
  loggedGramsToday: number,
  loggedMealsCountToday: number
): number | undefined {
  if (isDailyGramGoalMet(dailyGramGoal, loggedGramsToday)) return undefined;
  return calculateNextMealPortion(dailyGramGoal, targetMealsPerDay, loggedGramsToday, loggedMealsCountToday);
}

/**
 * Converts kibble grams to cups (110 g per cup), rounded to 2 decimals.
 */
export function gramsToCups(grams: number): number {
  return Math.round((grams / 110) * 100) / 100;
}

/**
 * Calculates the next upcoming occurrence of a decimal clock hour (e.g. 7.61 -> 07:37 AM) strictly after referenceDate.
 */
function getNextOccurrenceOfClockTime(referenceDate: Date, targetHourDecimal: number, timeZone?: string): Date {
  const tz = timeZone || getUserTimezone();
  let candidate = getOccurrenceOfClockTimeInTimezone(referenceDate, targetHourDecimal, tz, 0);
  if (candidate.getTime() <= referenceDate.getTime()) {
    candidate = getOccurrenceOfClockTimeInTimezone(referenceDate, targetHourDecimal, tz, 1);
  }
  return candidate;
}

/**
 * Helper to compute weighted median of a series of minute values with exponential decay weights.
 */
function calculateWeightedMedian(data: { mins: number; weight: number }[], fallbackMins: number): number {
  if (data.length === 0) return fallbackMins;
  const sorted = [...data].sort((first, second) => first.mins - second.mins);
  const totalWeight = sorted.reduce((sum, item) => sum + item.weight, 0);
  const target = totalWeight * 0.5;
  let acc = 0;
  for (const item of sorted) {
    acc += item.weight;
    if (acc >= target) return item.mins;
  }
  return sorted[sorted.length - 1].mins;
}

/**
 * Under this age the pee card offers one mid-night break, and the logged break is not read as the bedtime.
 * ponytail: 2.5 months, not 4 (owner's P5, on hold): older puppies hold 3-4 h, so a pre-bed or late walk 3 h 40 to 4 h 30
 * after the last pee is common; read as the break, it locks the learned bedtime hours early, night after night
 */
const MID_NIGHT_BREAK_MAX_AGE_MONTHS = 2.5;

/**
 * A young puppy's logged night break in one logical day's logs (oldest first): the index of the first pee or poop from
 * midnight to 05:00 that comes 3 h 40 to 4 h 30 after the previous pee, when the card asks for its 4 h break (amber from
 * 20 min before), or -1. Medicine, weight and meal logs neither are nor hide a break.
 * Not before midnight: a 22:00 walk 4 h after an 18:00 one is the household's last walk, and read as the break it made
 * 18:00 the bedtime, which started night mode at 18:05 and asked for that 22:00 "break" again, night after night.
 * Keep it age-gated: older dogs' late walks often look like this.
 * ponytail: a pre-bed walk after midnight in that window reads as the break: the log before it is that day's bedtime
 */
function findNightBreakIndex(oldestFirst: Activity[], timeZone: string): number {
  let lastPee: Date | undefined;
  for (const [index, activity] of oldestFirst.entries()) {
    const logDate = parseIsoDate(activity.timestamp);
    const hour = getLocalHour(logDate, timeZone);
    const gapMinutes = lastPee ? (logDate.getTime() - lastPee.getTime()) / 60_000 : 0;
    const isOuting = activity.type === 'pee' || activity.type === 'poop';
    if (isOuting && hour < 5 && gapMinutes >= 220 && gapMinutes <= 270) return index;
    if (activity.type === 'pee') lastPee = logDate;
  }
  return -1;
}

/**
 * Learns puppy's exact night sleep schedule (bedtime & morning wakeup) dynamically from activity logs.
 * Uses Exponential Time-Decay Weighted Medians across daily first and last activities.
 * With `birthDate`, a night break logged while the dog was under MID_NIGHT_BREAK_MAX_AGE_MONTHS is not the bedtime.
 */
export function detectSleepSchedule(
  activities: Activity[],
  timeZone?: string,
  birthDate?: string
): SleepSchedule {
  const defaultSchedule: SleepSchedule = { bedtimeHour: 22, wakeupHour: 7, bedtimeStr: '22:00', wakeupStr: '07:00' };

  const tz = timeZone || getUserTimezone();
  const maxLogTime = activities.reduce((max, activity) => Math.max(max, parseIsoDate(activity.timestamp).getTime()), 0);
  const nowTime = maxLogTime > 0 ? maxLogTime : Date.now();
  const fourteenDaysAgo = new Date(nowTime - 14 * 24 * 60 * 60 * 1000);
  const recentActivities = activities.filter((activity) => parseIsoDate(activity.timestamp) >= fourteenDaysAgo);
  const targetLogs = recentActivities.length >= 5 ? recentActivities : activities;

  if (targetLogs.length < 5) return defaultSchedule;

  const byDate: Record<string, Activity[]> = {};

  targetLogs.forEach((activity) => {
    const dateStr = formatLogicalDate(parseIsoDate(activity.timestamp), tz);
    if (!byDate[dateStr]) byDate[dateStr] = [];
    byDate[dateStr].push(activity);
  });

  // One evening of logs would set the whole schedule (wake-up at 19:00): keep the default until 3 days have 2+ logs
  if (Object.values(byDate).filter((logs) => logs.length >= 2).length < 3) return defaultSchedule;

  const morningData: { mins: number; weight: number }[] = [];
  const eveningData: { mins: number; weight: number }[] = [];

  Object.values(byDate).forEach((dayActivities) => {
    if (dayActivities.length >= 2) {
      const sortedActivities = [...dayActivities].sort((first, second) => parseIsoDate(first.timestamp).getTime() - parseIsoDate(second.timestamp).getTime());
      const sortedLogs = sortedActivities.map((activity) => parseIsoDate(activity.timestamp));
      // First activity of the day after 05:00 AM (filters out mid-night potty breaks)
      const firstMorning = sortedLogs.find((logTime) => getLocalHour(logTime, tz) >= 5) || sortedLogs[0];
      // A log between 02:00 and 05:00 is a night potty, not the day's bedtime; on a day the dog was a young puppy so is its
      // night break (and what follows it). Not for older dogs: their late walk often falls in the break window.
      const isYoungPuppy = birthDate !== undefined && getPuppyAge(birthDate, sortedLogs[0]).months < MID_NIGHT_BREAK_MAX_AGE_MONTHS;
      const nightBreak = isYoungPuppy ? findNightBreakIndex(sortedActivities, tz) : -1;
      const eveningLogs = nightBreak === -1 ? sortedLogs : sortedLogs.slice(0, nightBreak);
      const last = eveningLogs.findLast((log) => { const hour = getLocalHour(log, tz); return hour < 2 || hour >= 5; }) ?? sortedLogs[sortedLogs.length - 1];

      const firstM = Math.round(getLocalDecimalHour(firstMorning, tz) * 60);
      const lastHour = getLocalDecimalHour(last, tz);

      // Exponential time decay (7-day time constant, half-life about 5 days, so a full week sets the schedule smoothly)
      const daysAgo = Math.max(0, (nowTime - last.getTime()) / (1000 * 60 * 60 * 24));
      const weight = Math.exp(-daysAgo / 7);

      morningData.push({ mins: firstM, weight });

      // Only consider last activity as bedtime candidate if it occurred in the evening/night
      if (lastHour >= 18 || lastHour < 5) {
        let lastM = Math.round(lastHour * 60);
        if (lastM < 12 * 60) {
          lastM += 24 * 60;
        }
        eveningData.push({ mins: lastM, weight });
      }
    }
  });

  const avgWakeMins = calculateWeightedMedian(morningData, 7 * 60);
  const rawBedMins = calculateWeightedMedian(eveningData, 22 * 60);
  const avgBedMins = rawBedMins % (24 * 60);

  const wakeupHour = avgWakeMins / 60;
  const bedtimeHour = avgBedMins / 60;

  const wH = Math.floor(avgWakeMins / 60);
  const wM = Math.round(avgWakeMins % 60);
  const bH = Math.floor(avgBedMins / 60);
  const bM = Math.round(avgBedMins % 60);

  const wakeupStr = `${String(wH).padStart(2, '0')}:${String(wM).padStart(2, '0')}`;
  const bedtimeStr = `${String(bH).padStart(2, '0')}:${String(bM).padStart(2, '0')}`;

  return { bedtimeHour, wakeupHour, bedtimeStr, wakeupStr };
}

/**
 * The dog's first poop of the day, in minutes after its first pee from 05:00 (the weighted median over the days with
 * both); 10 min until there is one. Most dogs poop on the morning walk, but one that poops once a day in the evening
 * gets its evening time: capped at 2.5 h, it got 10 min and a red "first poop" card all day.
 */
export function calculateMorningSequenceOffsets(
  activities: Activity[],
  timeZone?: string
): { morningPoopOffsetMins: number } {
  const defaultOffsets = { morningPoopOffsetMins: 10 };
  const tz = timeZone || getUserTimezone();

  const maxLogTime = activities.reduce((max, activity) => Math.max(max, parseIsoDate(activity.timestamp).getTime()), 0);
  const nowTime = maxLogTime > 0 ? maxLogTime : Date.now();
  const thirtyDaysAgo = new Date(nowTime - 30 * 24 * 60 * 60 * 1000);
  const recentActivities = activities.filter((activity) => parseIsoDate(activity.timestamp) >= thirtyDaysAgo);

  const byDate: Record<string, Activity[]> = {};
  recentActivities.forEach((activity) => {
    const d = parseIsoDate(activity.timestamp);
    const dateStr = formatLogicalDate(d, tz);
    if (!byDate[dateStr]) byDate[dateStr] = [];
    byDate[dateStr].push(activity);
  });

  const poopOffsets: { mins: number; weight: number }[] = [];

  Object.values(byDate).forEach((dayLogs) => {
    const sorted = [...dayLogs].sort(
      (first, second) => parseIsoDate(first.timestamp).getTime() - parseIsoDate(second.timestamp).getTime()
    );

    const firstPee = sorted.find((activity) => activity.type === 'pee' && getLocalHour(parseIsoDate(activity.timestamp), tz) >= 5);
    if (!firstPee) return;

    const firstPeeTime = parseIsoDate(firstPee.timestamp).getTime();
    const daysAgo = Math.max(0, (nowTime - firstPeeTime) / (1000 * 60 * 60 * 24));
    const weight = Math.exp(-daysAgo / 7);

    const firstPoop = sorted.find((activity) => activity.type === 'poop');
    if (firstPoop) {
      const firstPoopTime = parseIsoDate(firstPoop.timestamp).getTime();
      const diffMins = Math.round((firstPoopTime - firstPeeTime) / 60000);
      if (diffMins >= -30) {
        poopOffsets.push({ mins: Math.max(0, diffMins), weight });
      }
    }
  });

  const morningPoopOffsetMins = Math.round(calculateWeightedMedian(poopOffsets, defaultOffsets.morningPoopOffsetMins));

  return { morningPoopOffsetMins };
}

/**
 * The dog's usual time of each meal of the day, in minutes after midnight (a meal after midnight counts past 24 h):
 * `targetMeals` entries, meal 1 first. A meal's number is its order in the day, as on the meal card. Learned with the
 * same 7-day decay as the other schedules from the finished days (a day ends at 04:00; today once all its meals are
 * logged) with exactly `targetMeals` meals: the weighted median of each meal's time. When there is no such day, or the
 * days usually have more meals (the meals per day were just cut, as a growing puppy goes from 4 to 3 to 2, so an old
 * day with one log missing is no model), the first and last meals come from the days with 2 or more meals, else from
 * the waking day: wake-up and 2.5 h before bedtime (vets: the last meal 2-3 h before bed); the meals between sit evenly.
 */
export function detectMealSchedule(
  activities: Activity[],
  targetMeals: number,
  sleepSchedule: SleepSchedule,
  timeZone?: string,
  now: Date = new Date()
): number[] {
  const tz = timeZone || getUserTimezone();
  const mealCount = Math.max(1, targetMeals);
  const maxLogTime = activities.reduce((max, activity) => Math.max(max, parseIsoDate(activity.timestamp).getTime()), 0);
  const nowTime = maxLogTime > 0 ? maxLogTime : now.getTime();
  const windowStart = nowTime - 30 * 24 * 60 * 60 * 1000;
  const today = formatLogicalDate(now, tz);

  const mealsByDay = new Map<string, Date[]>();
  for (const activity of activities) {
    const date = parseIsoDate(activity.timestamp);
    const day = formatLogicalDate(date, tz);
    if (activity.type !== 'food' || date.getTime() < windowStart || day > today) continue;
    mealsByDay.set(day, [...(mealsByDay.get(day) ?? []), date]);
  }
  const days = [...mealsByDay]
    .filter(([day, dates]) => day < today || dates.length >= mealCount)
    .map(([, dates]) => dates.sort((dateA, dateB) => dateA.getTime() - dateB.getTime()).map((date) => {
      const hour = getLocalDecimalHour(date, tz);
      const daysAgo = Math.max(0, (nowTime - date.getTime()) / (1000 * 60 * 60 * 24));
      return { mins: Math.round((hour < 4 ? hour + 24 : hour) * 60), weight: Math.exp(-daysAgo / 7) };
    }));
  const medianOf = (meals: { mins: number; weight: number }[]) => Math.round(calculateWeightedMedian(meals, 0));

  const completeDays = days.filter((meals) => meals.length === mealCount);
  const usualMealsPerDay = medianOf(days.map((meals) => ({ mins: meals.length, weight: meals[0].weight })));
  if (completeDays.length > 0 && usualMealsPerDay <= mealCount) {
    return Array.from({ length: mealCount }, (_unused, index) => medianOf(completeDays.map((meals) => meals[index])));
  }

  const severalMealDays = days.filter((meals) => meals.length >= 2);
  const wakeupMins = Math.round(sleepSchedule.wakeupHour * 60);
  const bedtimeHour = sleepSchedule.bedtimeHour < sleepSchedule.wakeupHour ? sleepSchedule.bedtimeHour + 24 : sleepSchedule.bedtimeHour;
  const firstMins = severalMealDays.length > 0 ? medianOf(severalMealDays.map((meals) => meals[0])) : wakeupMins;
  const lastMins = severalMealDays.length > 0
    ? medianOf(severalMealDays.map((meals) => meals[meals.length - 1]))
    : Math.max(wakeupMins, Math.round(bedtimeHour * 60 - 150));
  return Array.from({ length: mealCount }, (_unused, index) =>
    mealCount === 1 ? firstMins : Math.round(firstMins + ((lastMins - firstMins) * index) / (mealCount - 1))
  );
}

/**
 * Highest learned daytime pee interval: a healthy adult dog holds 6-8 h in the day, and a puppy
 * (age in months + 1) h below that. Overnight holding is handled by night mode, which has no such cap.
 */
const PEE_INTERVAL_CEILING_HOURS = 8;

/**
 * A same-day pee gap over twice the dog's ceiling, or over 12 h, means logs are missing, not a hold: an 8-week puppy (2 h 54
 * ceiling) does not hold 8 h awake, and no healthy dog stays awake 12 h without a pee.
 */
const MAX_DAYTIME_PEE_GAP_MINUTES = 12 * 60;

/** The highest learned daytime pee interval for a dog of this age, in minutes: (age in months + 1) h, at most 8 h. */
function getPeeCeilingMinutes(ageMonths?: number): number {
  return Math.min((ageMonths ?? Infinity) + 1, PEE_INTERVAL_CEILING_HOURS) * 60;
}

/**
 * The learned wake-up is a median, so about half the days start before it: their first gap still counts from 1 h 30
 * before it, never before 05:00 (the night, as for the night break and the sleep schedule).
 */
const WAKING_HOURS_SLACK_HOURS = 1.5;

/**
 * A daytime hold between two pees: 45 min (less is the same walk) to twice the age ceiling and at most 12 h, on the same
 * logical day, in waking hours. `ageMonths`: the dog's age now; without it, an adult's.
 */
export function isDaytimePeeGap(previous: Date, current: Date, sleepSchedule: SleepSchedule, timeZone?: string, ageMonths?: number): boolean {
  const gapMinutes = (current.getTime() - previous.getTime()) / 60000;
  const maxGapMinutes = Math.min(2 * getPeeCeilingMinutes(ageMonths), MAX_DAYTIME_PEE_GAP_MINUTES);
  if (gapMinutes < 45 || gapMinutes > maxGapMinutes || !isSameLogicalDate(previous, current, timeZone)) return false;
  const dayStart = Math.min(sleepSchedule.wakeupHour, Math.max(sleepSchedule.wakeupHour - WAKING_HOURS_SLACK_HOURS, 5));
  return isDaytimeHour(getLocalDecimalHour(previous, timeZone), dayStart, sleepSchedule.bedtimeHour)
    && isDaytimeHour(getLocalDecimalHour(current, timeZone), dayStart, sleepSchedule.bedtimeHour);
}

/** The longest daytime hold between two pees in the last 14 days (the days the cards read), in minutes, or null. */
export function getLongestDaytimePeeHoldMinutes(
  activities: Activity[],
  sleepSchedule: SleepSchedule,
  now: Date = new Date(),
  timeZone?: string,
  ageMonths?: number
): number | null {
  const pees = activities
    .filter((activity) => activity.type === 'pee')
    .map((activity) => parseIsoDate(activity.timestamp))
    .filter((date) => date.getTime() <= now.getTime() && date.getTime() >= now.getTime() - 14 * 24 * 60 * 60 * 1000)
    .sort((first, second) => first.getTime() - second.getTime());
  let longest: number | null = null;
  for (let index = 1; index < pees.length; index++) {
    if (isDaytimePeeGap(pees[index - 1], pees[index], sleepSchedule, timeZone, ageMonths)) {
      longest = Math.max(longest ?? 0, Math.round((pees[index].getTime() - pees[index - 1].getTime()) / 60000));
    }
  }
  return longest;
}

/**
 * Calculates adaptive average daytime interval between activities using exponential time decay
 * (prioritizing recent days as puppy grows) and computes dynamic ± delta tolerances via semi-IQR.
 * `ageMonths` (the dog's age now) sets the pee ceiling; without it, the adult PEE_INTERVAL_CEILING_HOURS.
 */
export function calculateLearnedIntervalMinutes(
  activities: Activity[],
  type: 'pee' | 'poop',
  fallbackMinutes: number,
  sleepSchedule: SleepSchedule = { bedtimeHour: 22, wakeupHour: 7, bedtimeStr: '22:00', wakeupStr: '07:00' },
  timeZone?: string,
  ageMonths?: number
): { intervalMins: number; deltaMins: number; sampleCount: number; isLearned: boolean; lowerQuartileMins: number } {
  const maxLogTime = activities.reduce((max, activity) => Math.max(max, parseIsoDate(activity.timestamp).getTime()), 0);
  const nowTime = maxLogTime > 0 ? maxLogTime : Date.now();
  const thirtyDaysAgo = new Date(nowTime - 30 * 24 * 60 * 60 * 1000);
  const recentActivities = activities.filter((activity) => parseIsoDate(activity.timestamp) >= thirtyDaysAgo);
  const targetActivities = recentActivities.length >= 5 ? recentActivities : activities;

  const sortedLogs = [...targetActivities]
    .filter((activity) => activity.type === type)
    .sort((activityA, activityB) => parseIsoDate(activityA.timestamp).getTime() - parseIsoDate(activityB.timestamp).getTime());

  const defaultDelta = type === 'pee' ? 20 : 25;

  if (sortedLogs.length < 2) {
    return { intervalMins: fallbackMinutes, deltaMins: defaultDelta, sampleCount: sortedLogs.length, isLearned: false, lowerQuartileMins: fallbackMinutes };
  }

  // Pee: daytime holds (isDaytimePeeGap). Poop: gaps within one day (it ends at 04:00) from 90 min (less is the same walk):
  // the night's gap is twice the day's (Balma: 16h36 and 8h07), and their mix fits neither.
  const intervals: { diffMinutes: number; weight: number }[] = [];

  for (let i = 1; i < sortedLogs.length; i++) {
    const prevTime = parseIsoDate(sortedLogs[i - 1].timestamp);
    const currTime = parseIsoDate(sortedLogs[i].timestamp);
    const diffMinutes = (currTime.getTime() - prevTime.getTime()) / (1000 * 60);
    const isUsable = type === 'pee'
      ? isDaytimePeeGap(prevTime, currTime, sleepSchedule, timeZone, ageMonths)
      : diffMinutes >= 90 && isSameLogicalDate(prevTime, currTime, timeZone);

    if (isUsable) {
      // Exponential time decay: 10-day time constant (half-life about 7 days) tracks growth without getting hijacked by short vacations
      const daysAgo = Math.max(0, (nowTime - currTime.getTime()) / (1000 * 60 * 60 * 24));
      intervals.push({ diffMinutes, weight: Math.exp(-daysAgo / 10) });
    }
  }

  // "Learned" from 3 usable gaps: one or two (a new dog's first day) give the age default, not a learned ~1 h
  if (intervals.length < 3) {
    return { intervalMins: fallbackMinutes, deltaMins: defaultDelta, sampleCount: intervals.length, isLearned: false, lowerQuartileMins: fallbackMinutes };
  }

  intervals.sort((itemA, itemB) => itemA.diffMinutes - itemB.diffMinutes);
  const totalWeight = intervals.reduce((sum, item) => sum + item.weight, 0);

  const getWeightedPercentile = (percentile: number): number => {
    const targetWeight = totalWeight * percentile;
    let accumulated = 0;
    for (const item of intervals) {
      accumulated += item.weight;
      if (accumulated >= targetWeight) return item.diffMinutes;
    }
    return intervals[intervals.length - 1].diffMinutes;
  };

  const p25 = getWeightedPercentile(0.25);
  // For pee, 70th percentile captures true biological bladder capacity by filtering out short opportunistic walks.
  // For poop, the median: when the day's next poop comes.
  const targetPercentile = type === 'pee' ? 0.70 : 0.50;
  const learnedMinutes = Math.round(getWeightedPercentile(targetPercentile));
  const p75 = getWeightedPercentile(0.75);

  // Semi-IQR for dynamic ± delta margin
  const rawDelta = Math.round((p75 - p25) / 2);
  const minDelta = type === 'pee' ? 15 : 30;
  const maxDelta = type === 'pee' ? 45 : 90;
  const deltaMins = Math.max(minDelta, Math.min(rawDelta, maxDelta));

  const minInterval = type === 'pee' ? 30 : 180;
  const maxInterval = type === 'pee' ? getPeeCeilingMinutes(ageMonths) : 1440;

  return {
    intervalMins: Math.max(minInterval, Math.min(learnedMinutes, maxInterval)),
    deltaMins,
    sampleCount: intervals.length,
    isLearned: true,
    // The short gaps' end (25th percentile): the soonest the next void usually comes
    lowerQuartileMins: Math.round(p25),
  };
}

/**
 * Evaluates whether a puppy is eligible for post-meal potty override
 * based on its age and its own post-meal logs.
 */
export function shouldApplyPostMealOverride(
  ageMonths: number,
  learnedPostMeal: { isLearned: boolean; postMealRatio: number; foodCount?: number }
): boolean {
  if (ageMonths < 3.5) return true;
  const foodCount = learnedPostMeal.foodCount ?? (learnedPostMeal.isLearned ? 3 : 0);
  const threshold = ageMonths < 5.0 ? 0.40 : 0.50;
  if (foodCount >= 3) {
    return learnedPostMeal.postMealRatio >= threshold;
  }
  return ageMonths < 5.0;
}

/**
 * Learns puppy's post-meal potty interval (minutes between a food log and subsequent pee/poop).
 * Uses exponential recency weighting and semi-IQR tolerance, falling back to age baselines when < 3 samples exist.
 */
export function calculateLearnedPostMealDelayMinutes(
  activities: Activity[],
  pottyType: 'pee' | 'poop',
  fallbackMinutes: number,
  fallbackDeltaMinutes: number = pottyType === 'pee' ? 10 : 15
): { delayMins: number; deltaMins: number; sampleCount: number; foodCount: number; postMealRatio: number; isLearned: boolean } {
  const maxLogTime = activities.reduce((max, activity) => Math.max(max, parseIsoDate(activity.timestamp).getTime()), 0);
  const nowTime = maxLogTime > 0 ? maxLogTime : Date.now();
  const thirtyDaysAgo = new Date(nowTime - 30 * 24 * 60 * 60 * 1000);
  const recentActivities = activities.filter((activity) => parseIsoDate(activity.timestamp) >= thirtyDaysAgo);

  const sortedActivities = [...recentActivities].sort(
    (first, second) => parseIsoDate(first.timestamp).getTime() - parseIsoDate(second.timestamp).getTime()
  );

  const foodLogs = sortedActivities.filter((activity) => activity.type === 'food');
  const pottyLogs = sortedActivities.filter((activity) => activity.type === pottyType);

  const minDelay = pottyType === 'pee' ? 5 : 10;
  const maxDelay = pottyType === 'pee' ? 60 : 150;
  const defaultDelta = fallbackDeltaMinutes;

  const samples: { diffMinutes: number; weight: number }[] = [];

  for (const food of foodLogs) {
    const foodTime = parseIsoDate(food.timestamp).getTime();
    // Find earliest subsequent potty event within the plausible window
    const subsequentPotty = pottyLogs.find((potty) => {
      const pTime = parseIsoDate(potty.timestamp).getTime();
      return pTime - foodTime >= minDelay * 60 * 1000 && pTime - foodTime <= maxDelay * 60 * 1000;
    });

    if (subsequentPotty) {
      const pTime = parseIsoDate(subsequentPotty.timestamp).getTime();
      const diffMins = Math.round((pTime - foodTime) / 60000);
      if (diffMins >= minDelay && diffMins <= maxDelay) {
        const daysAgo = Math.max(0, (nowTime - foodTime) / (1000 * 60 * 60 * 24));
        const weight = Math.exp(-daysAgo / 7);
        samples.push({ diffMinutes: diffMins, weight });
      }
    }
  }

  const postMealRatio = foodLogs.length > 0 ? samples.length / foodLogs.length : 0;

  if (samples.length < 3) {
    return { delayMins: fallbackMinutes, deltaMins: defaultDelta, sampleCount: samples.length, foodCount: foodLogs.length, postMealRatio, isLearned: false };
  }

  const delayMins = Math.round(
    calculateWeightedMedian(
      samples.map((sample) => ({ mins: sample.diffMinutes, weight: sample.weight })),
      fallbackMinutes
    )
  );

  // Semi-IQR for dynamic tolerance (weighted percentiles, consistent with weighted median)
  const sortedSamples = [...samples].sort((first, second) => first.diffMinutes - second.diffMinutes);
  const totalSampleWeight = sortedSamples.reduce((sum, item) => sum + item.weight, 0);
  const getWeightedPctl = (percentile: number): number => {
    const target = totalSampleWeight * percentile;
    let acc = 0;
    for (const item of sortedSamples) {
      acc += item.weight;
      if (acc >= target) return item.diffMinutes;
    }
    return sortedSamples[sortedSamples.length - 1].diffMinutes;
  };
  const q1 = getWeightedPctl(0.25);
  const q3 = getWeightedPctl(0.75);
  const semiIqr = Math.round(Math.max(5, Math.min(25, (q3 - q1) / 2 || defaultDelta)));

  return { delayMins, deltaMins: semiIqr, sampleCount: samples.length, foodCount: foodLogs.length, postMealRatio, isLearned: true };
}

/**
 * Resolves the relevant bedtime anchor for the current day/night cycle.
 * Correctly handles standard (bedtime > wakeup) and midnight-wrapping (bedtime < wakeup) schedules.
 */
function getRelevantBedtime(now: Date, sleepSchedule: SleepSchedule, timeZone: string): Date {
  const currentHour = getLocalDecimalHour(now, timeZone);
  const isWrapped = sleepSchedule.bedtimeHour < sleepSchedule.wakeupHour;

  if (isWrapped) {
    // Wrapping schedule (e.g. bedtime 00:30, wakeup 07:30)
    // During waking day (>= 07:30): bedtime is tonight past midnight (+1 calendar day)
    // During night (< 07:30): bedtime was tonight at 00:30 (0 calendar day)
    return getOccurrenceOfClockTimeInTimezone(now, sleepSchedule.bedtimeHour, timeZone, currentHour >= sleepSchedule.wakeupHour ? 1 : 0);
  }

  // Standard schedule (e.g. bedtime 22:49, wakeup 08:38)
  // During night before wakeup (< 08:38): bedtime started yesterday (-1 calendar day)
  // During waking day / evening (>= 08:38): bedtime is tonight (0 calendar day)
  return getOccurrenceOfClockTimeInTimezone(now, sleepSchedule.bedtimeHour, timeZone, currentHour < sleepSchedule.wakeupHour ? -1 : 0);
}

/**
 * Determines whether tonight's pre-bed potty outing must be preserved based on the puppy's learned interval.
 * Returns true until bedtime + windowMins if the voiding urge is at least 50% mature at bedtime (T_exp <= bedtime + interval / 2).
 */
function shouldPreservePreBedPotty(
  lastLogTime: number,
  intervalMins: number,
  windowMins: number,
  now: Date,
  sleepSchedule: SleepSchedule,
  timeZone: string
): boolean {
  const bedtime = getRelevantBedtime(now, sleepSchedule, timeZone);

  // Pre-bed preservation only applies during waking evening or the immediate bedtime transition window
  if (now.getTime() > bedtime.getTime() + windowMins * 60 * 1000) return false;

  const standardExpectedTime = lastLogTime + intervalMins * 60 * 1000;
  const isFromToday = lastLogTime >= bedtime.getTime() - 18 * 60 * 60 * 1000;
  const expiresBeforeSleep = standardExpectedTime <= bedtime.getTime() + (intervalMins / 2) * 60 * 1000;

  return isFromToday && expiresBeforeSleep;
}

/**
 * Checks if a target time falls into deep sleep hours (past bedtime + interval/2 and before wakeup).
 */
function isDeepNightTime(
  targetTime: Date,
  intervalMins: number,
  sleepSchedule: SleepSchedule,
  timeZone: string,
  now?: Date
): boolean {
  if (now && targetTime.getTime() <= now.getTime()) return false;
  const targetHour = getLocalDecimalHour(targetTime, timeZone);
  if (!isNighttimeHour(targetHour, sleepSchedule.wakeupHour, sleepSchedule.bedtimeHour)) return false;
  const bedtime = getRelevantBedtime(targetTime, sleepSchedule, timeZone);
  // That night's bedtime already passed and night mode is over (the household is up): no roll-over to the morning
  if (now && bedtime.getTime() <= now.getTime()) return false;
  return targetTime.getTime() > bedtime.getTime() + (intervalMins / 2) * 60 * 1000;
}

/**
 * Wake-up pee of `now`'s logical day: the earliest pee at or after 05:00, if any.
 * Same rule as calculateMorningSequenceOffsets, so a night potty does not anchor the morning.
 * `newestFirst` must be sorted newest first.
 */
function findFirstMorningPee(newestFirst: Activity[], now: Date, timeZone: string): Activity | undefined {
  const peesToday = newestFirst.filter(
    (activity) => activity.type === 'pee' && isSameLogicalDate(parseIsoDate(activity.timestamp), now, timeZone)
  );
  return peesToday.findLast((activity) => getLocalHour(parseIsoDate(activity.timestamp), timeZone) >= 5);
}

/**
 * Predicts the next expected Pee event using the decoupled Pee Pipeline.
 */
export function predictNextPee(
  activities: Activity[],
  profile: PuppyProfile,
  now: Date = new Date(),
  options?: PredictorOptions
): SinglePredictionResult {
  const tz = options?.timeZone || getUserTimezone();
  const sleepSchedule = options?.sleepSchedule || detectSleepSchedule(activities, tz, profile.birthDate);

  const maxAllowedTime = now.getTime() + 60 * 1000;
  const past = activities.filter((activity) => parseIsoDate(activity.timestamp).getTime() <= maxAllowedTime);
  const sorted = [...past].sort((first, second) => parseIsoDate(second.timestamp).getTime() - parseIsoDate(first.timestamp).getTime());

  const lastPee = sorted.find((activity) => activity.type === 'pee');
  const lastFood = sorted.find((activity) => activity.type === 'food');

  const { months } = getPuppyAge(profile.birthDate, now);
  const baseBladderHours = Math.max(1, Math.min(months, 4));
  const fallbackPeeIntervalMins = baseBladderHours * 60;
  const learnedPee = calculateLearnedIntervalMinutes(past, 'pee', fallbackPeeIntervalMins, sleepSchedule, tz, months);

  const ageFallbackPeeDelay = months < 3 ? 15 : months < 6 ? 20 : 30;
  const ageFallbackPeeDelta = months < 3 ? 8 : months < 6 ? 10 : 15;
  const learnedPostMealPee = calculateLearnedPostMealDelayMinutes(past, 'pee', ageFallbackPeeDelay, ageFallbackPeeDelta);
  const postMealPeeDelay = learnedPostMealPee.delayMins;

  if (!lastPee) {
    return {
      nextExpectedAt: null,
      standardExpectedAt: null,
      deltaMins: learnedPee.deltaMins,
      mode: 'daytime_baseline',
      urgency: 'safe',
      reason: 'No pee recorded yet',
    };
  }

  const lastPeeDate = parseIsoDate(lastPee.timestamp);
  const lastPeeTime = lastPeeDate.getTime();
  const standardExpectedAt = new Date(lastPeeTime + learnedPee.intervalMins * 60 * 1000);

  const foodTime = lastFood ? parseIsoDate(lastFood.timestamp).getTime() : 0;
  const isAfterMeal = shouldApplyPostMealOverride(months, learnedPostMealPee) && lastFood !== undefined && foodTime > lastPeeTime;
  const minsBetweenPeeAndMeal = Math.round((foodTime - lastPeeTime) / 60000);
  const minsSinceMeal = Math.round((now.getTime() - foodTime) / 60000);
  // If puppy emptied bladder shortly before meal (<= 30m before eating on a walk)
  const peedRightBeforeMeal = minsBetweenPeeAndMeal <= 30;
  const isPostMealReminder = isAfterMeal && !peedRightBeforeMeal && minsSinceMeal <= postMealPeeDelay + 40;

  const isNightTime = isNightTimeMode(now, sorted, sleepSchedule, tz);
  const isDeepNight = isDeepNightTime(standardExpectedAt, learnedPee.intervalMins, sleepSchedule, tz, now);
  // The pee pre-bed outing ends at bedtime + half the interval, at most 90 min: half a long interval would keep an overdue card until about bedtime + 4 h.
  // It lasts until the dog's hold time at least, so the card reaches the time it shows (a 01:02 pee is not dropped at 00:38).
  // A post-meal reminder keeps the uncapped bedtime + half the interval.
  const holdAfterBedtimeMins = (standardExpectedAt.getTime() - getRelevantBedtime(now, sleepSchedule, tz).getTime()) / 60000;
  const preBedWindowMins = Math.max(Math.min(learnedPee.intervalMins / 2, 90), holdAfterBedtimeMins);
  const preservePreBedWithoutMeal = shouldPreservePreBedPotty(lastPeeTime, learnedPee.intervalMins, preBedWindowMins, now, sleepSchedule, tz);
  const preservePreBed = isPostMealReminder
    ? shouldPreservePreBedPotty(lastPeeTime, learnedPee.intervalMins, learnedPee.intervalMins / 2, now, sleepSchedule, tz)
    : preservePreBedWithoutMeal;

  let nextExpectedAt: Date = standardExpectedAt;
  let mode: ScheduleMode = 'daytime_baseline';
  let reason = '';
  let baselineExpectedAt = standardExpectedAt;
  const wakeH = Math.floor(sleepSchedule.wakeupHour);
  const wakeM = Math.round((sleepSchedule.wakeupHour - wakeH) * 60);
  const wakeupStr = sleepSchedule.wakeupStr || `${String(wakeH).padStart(2, '0')}:${String(wakeM).padStart(2, '0')}`;

  const todayPees = past.filter((activity) => activity.type === 'pee' && isSameLogicalDate(parseIsoDate(activity.timestamp), now, tz));

  // Night target, at night and for an evening pee due in the deep night: a young puppy gets one break, 4 h after its last
  // pee, kept as 'due now' until a pee is logged, and only before 05:00 and 45 min before wake-up (a log from 05:00 would
  // end the night); otherwise, and once a pee is logged at or after the night's break (as the sleep schedule reads it), the
  // next wake-up. A missed break stays due: a puppy last logged at 19:00 still needs it at 02:00, not a calm 07:00.
  const nextWakeup = getNextOccurrenceOfClockTime(now, sleepSchedule.wakeupHour, tz);
  const breakDeadline = Math.min(nextWakeup.getTime() - 45 * 60 * 1000, getOccurrenceOfClockTimeInTimezone(nextWakeup, 5, tz, 0).getTime());
  const midNightPeeTime = lastPeeTime + 4 * 60 * 60 * 1000;
  const breakTarget = Math.max(midNightPeeTime, now.getTime());
  const lastPeeDayLogs = past
    .filter((activity) => isSameLogicalDate(parseIsoDate(activity.timestamp), lastPeeDate, tz))
    .sort((first, second) => parseIsoDate(first.timestamp).getTime() - parseIsoDate(second.timestamp).getTime());
  const nightBreakIndex = findNightBreakIndex(lastPeeDayLogs, tz);
  // The break is the last pee or before it, or a poop after it (a break logged as a poop)
  const isBreakLogged = nightBreakIndex !== -1;
  const isMidNightBreak = months < MID_NIGHT_BREAK_MAX_AGE_MONTHS
    && !isBreakLogged
    && breakTarget < breakDeadline;
  const nightTarget = isMidNightBreak ? new Date(breakTarget) : nextWakeup;
  const nightReason = isMidNightBreak ? 'Night mode: Young puppy mid-night potty break' : `Morning outing (~${wakeupStr})`;

  const todayWakeup = getOccurrenceOfClockTimeInTimezone(now, sleepSchedule.wakeupHour, tz, 0);
  // Today's first pee is still to come: none logged today, or only a night potty (from 04:00, logged while the night was
  // still on) whose interval ran out while the household slept (a 04:10 pee made the wake-up card 51 min overdue).
  // Pees from 05:00 mean the household is up: their interval runs as usual.
  const isFirstPeeDue = !isNightTime && (todayPees.length === 0
    || (now >= todayWakeup && !endsNight(lastPeeDate, sleepSchedule, tz) && standardExpectedAt < todayWakeup));

  // The card without the meal; a post-meal reminder then replaces it and keeps its time as the baseline line
  if (isNightTime && !preservePreBedWithoutMeal) {
    mode = 'night_sleep';
    nextExpectedAt = nightTarget;
    reason = nightReason;
  } else if (isFirstPeeDue) {
    // New day has started, puppy woke up after overnight sleep and hasn't peed yet today
    mode = 'daytime_baseline';
    nextExpectedAt = todayWakeup;
    reason = `First pee of the day (~${wakeupStr})`;
  } else {
    mode = 'daytime_baseline';
    if (isDeepNight && !preservePreBedWithoutMeal) {
      nextExpectedAt = nightTarget;
      reason = nightReason;
    } else {
      // The time the dog can hold: last pee + its interval, after bedtime too (owner, 2026-12-13: no bedtime target)
      nextExpectedAt = standardExpectedAt;
      reason = learnedPee.isLearned
        ? `Learned average: ~${formatMinutesToXhXX(learnedPee.intervalMins)} bladder interval`
        : `Standard bladder interval (~${formatMinutesToXhXX(learnedPee.intervalMins)})`;
    }
  }
  // Not at night (the post-meal reminder keeps a pre-bed window up to bedtime + half the interval) nor before today's first pee
  if (isPostMealReminder && !(isNightTime && !preservePreBed) && !isFirstPeeDue) {
    baselineExpectedAt = nextExpectedAt;
    mode = 'post_meal_override';
    nextExpectedAt = new Date(foodTime + postMealPeeDelay * 60 * 1000);
    reason = `Post-meal potty break (~${postMealPeeDelay}m after food)`;
  }

  const diffMins = (nextExpectedAt.getTime() - now.getTime()) / 60000;
  let urgency: 'safe' | 'soon' | 'overdue' = 'safe';
  // Night targets (morning outing, young-puppy mid-night break) show soon in their last 20 min, never overdue,
  // at night and for an evening pee due in the deep night alike
  if (diffMins <= 0 && nextExpectedAt !== nightTarget) urgency = 'overdue';
  else if (diffMins <= 20) urgency = 'soon';

  const deltaMins = mode === 'post_meal_override' ? learnedPostMealPee.deltaMins : learnedPee.deltaMins;

  return {
    nextExpectedAt,
    standardExpectedAt: baselineExpectedAt,
    deltaMins,
    mode,
    urgency,
    reason,
  };
}

/** The logs of the 14 days up to `now`, the window the cards read. */
function lastTwoWeeks(activities: Activity[], now: Date): Activity[] {
  return activities.filter((activity) => parseIsoDate(activity.timestamp).getTime() >= now.getTime() - 14 * 24 * 60 * 60 * 1000);
}

/** Poop outings among these logs: poops under 90 min after the last counted one are the same walk (as for the interval). */
function countPoopOutings(activities: Activity[]): number {
  const times = activities
    .filter((activity) => activity.type === 'poop')
    .map((activity) => parseIsoDate(activity.timestamp).getTime())
    .sort((first, second) => first - second);
  let count = 0;
  let lastCounted = -Infinity;
  for (const time of times) {
    if (time - lastCounted >= 90 * 60 * 1000) {
      count++;
      lastCounted = time;
    }
  }
  return count;
}

/**
 * Poops on the dog's usual day: the median count of outings with a poop over the finished days with any log (a day ends
 * at 04:00), or null under 3 such days. Adults usually poop 1-3 times a day and puppies more (AKC, PetMD), so each dog
 * keeps its own count.
 */
function getUsualDailyPoopCount(activities: Activity[], now: Date, timeZone: string): number | null {
  const today = formatLogicalDate(now, timeZone);
  const logsByDay = new Map<string, Activity[]>();
  for (const activity of lastTwoWeeks(activities, now)) {
    const day = formatLogicalDate(parseIsoDate(activity.timestamp), timeZone);
    if (day !== today) logsByDay.set(day, [...(logsByDay.get(day) ?? []), activity]);
  }
  if (logsByDay.size < 3) return null;
  const counts = [...logsByDay.values()].map(countPoopOutings).sort((first, second) => first - second);
  return Math.max(1, counts[Math.floor(counts.length / 2)]);
}

/** Whether the dog poops on its walks: most of its poops (from 5) logged within 30 min of a pee (Balma: 24 of 26). */
function isPoopOnWalks(activities: Activity[], now: Date): boolean {
  const recent = lastTwoWeeks(activities, now);
  const peeTimes = recent.filter((activity) => activity.type === 'pee').map((activity) => parseIsoDate(activity.timestamp).getTime());
  const poopTimes = recent.filter((activity) => activity.type === 'poop').map((activity) => parseIsoDate(activity.timestamp).getTime());
  if (poopTimes.length < 5) return false;
  const onWalk = poopTimes.filter((poopTime) => peeTimes.some((peeTime) => Math.abs(peeTime - poopTime) <= 30 * 60 * 1000));
  return onWalk.length / poopTimes.length >= 0.5;
}

/** Tomorrow's first poop: the morning outing, or the dog's own later time (a dog that poops in the evening). */
function firstPoopReason(target: Date, timeZone: string): string {
  const time = formatLocalTime(target, timeZone);
  const hour = getLocalHour(target, timeZone);
  return hour >= 5 && hour < 12 ? `Morning outing (~${time})` : `First poop of the day (~${time})`;
}

/**
 * Predicts the next expected Poop event using the decoupled Poop Pipeline.
 */
export function predictNextPoop(
  activities: Activity[],
  profile: PuppyProfile,
  now: Date = new Date(),
  options?: PredictorOptions
): SinglePredictionResult {
  const tz = options?.timeZone || getUserTimezone();
  const sleepSchedule = options?.sleepSchedule || detectSleepSchedule(activities, tz, profile.birthDate);

  const maxAllowedTime = now.getTime() + 60 * 1000;
  const past = activities.filter((activity) => parseIsoDate(activity.timestamp).getTime() <= maxAllowedTime);
  const sorted = [...past].sort((first, second) => parseIsoDate(second.timestamp).getTime() - parseIsoDate(first.timestamp).getTime());
  const offsets = calculateMorningSequenceOffsets(past, tz);

  const lastPoop = sorted.find((activity) => activity.type === 'poop');
  const lastFood = sorted.find((activity) => activity.type === 'food');

  const { months } = getPuppyAge(profile.birthDate, now);
  const learnedPoop = calculateLearnedIntervalMinutes(past, 'poop', 360, sleepSchedule, tz);

  const ageFallbackPoopDelay = months < 3 ? 20 : months < 6 ? 35 : 50;
  const ageFallbackPoopDelta = months < 3 ? 10 : months < 6 ? 15 : 20;
  const learnedPostMealPoop = calculateLearnedPostMealDelayMinutes(past, 'poop', ageFallbackPoopDelay, ageFallbackPoopDelta);
  const postMealPoopDelay = learnedPostMealPoop.delayMins;

  if (!lastPoop) {
    return {
      nextExpectedAt: null,
      standardExpectedAt: null,
      deltaMins: learnedPoop.deltaMins,
      mode: 'daytime_baseline',
      urgency: 'safe',
      reason: 'No poop recorded yet',
    };
  }

  const lastPoopDate = parseIsoDate(lastPoop.timestamp);
  const lastPoopTime = lastPoopDate.getTime();
  // Hard stool: pause for max(1.4 x the interval, 8 h); the badge stays safe until the pause ends,
  // and the standard time never lands before it (no "overdue by hours" when the pause ends)
  const isHardStool = lastPoop.stoolConsistency === 'hard';
  const recoveryEnd = lastPoopTime + Math.max(learnedPoop.intervalMins * 1.4, 480) * 60 * 1000;
  const isInRecovery = isHardStool && now.getTime() < recoveryEnd;
  let standardExpectedAt = new Date(isHardStool ? recoveryEnd : lastPoopTime + learnedPoop.intervalMins * 60 * 1000);

  const todayPoops = past.filter((activity) => activity.type === 'poop' && isSameLogicalDate(parseIsoDate(activity.timestamp), now, tz));

  const isNightTime = isNightTimeMode(now, sorted, sleepSchedule, tz);
  const isDeepNight = isDeepNightTime(standardExpectedAt, learnedPoop.intervalMins, sleepSchedule, tz, now);
  // Unlike pee, the poop pre-bed outing ends at bedtime + 1 h: half its long interval would run until about 04:00
  const preservePreBed = shouldPreservePreBedPotty(lastPoopTime, learnedPoop.intervalMins, 60, now, sleepSchedule, tz);

  // Diarrhoea alert from the stool choice only (legacy 'runny' shows as Diarrhoea): notes and legacy 'soft' do not start it
  const hoursSinceLastPoop = (now.getTime() - lastPoopTime) / (1000 * 60 * 60);
  const isDigestiveAlert = (lastPoop.stoolConsistency === 'diarrhea' || lastPoop.stoolConsistency === 'runny') && hoursSinceLastPoop < 12;

  let nextExpectedAt: Date = standardExpectedAt;
  let mode: ScheduleMode = 'daytime_baseline';
  let reason = '';
  let isWalkTarget = false;
  let walkDeltaMins = learnedPoop.deltaMins;

  if (isDigestiveAlert) {
    mode = 'daytime_baseline';
    // Smooth 60-minute rolling window: always target lastPoop + next 60m boundary
    const elapsedMins = (now.getTime() - lastPoopTime) / (60 * 1000);
    const nextBoundaryMins = Math.ceil(Math.max(elapsedMins, 1) / 60) * 60;
    nextExpectedAt = new Date(lastPoopTime + nextBoundaryMins * 60 * 1000);
    reason = 'Digestive alert: frequent checks recommended';
  } else if (isInRecovery) {
    mode = 'daytime_baseline';
    nextExpectedAt = new Date(recoveryEnd);
    reason = 'Digestive recovery: pause after hard stool';
  } else if (isNightTime && !preservePreBed) {
    mode = 'night_sleep';
    const targetWakeup = getNextOccurrenceOfClockTime(now, sleepSchedule.wakeupHour, tz);
    nextExpectedAt = new Date(targetWakeup.getTime() + offsets.morningPoopOffsetMins * 60 * 1000);
    reason = firstPoopReason(nextExpectedAt, tz);
  } else if (todayPoops.length === 0 && !isNightTime) {
    // New day has started, puppy woke up after overnight sleep and has not pooped yet today
    const todayMealsSorted = past
      .filter((activity) => activity.type === 'food' && isSameLogicalDate(parseIsoDate(activity.timestamp), now, tz))
      .sort((first, second) => parseIsoDate(first.timestamp).getTime() - parseIsoDate(second.timestamp).getTime());

    const firstMorningPee = findFirstMorningPee(sorted, now, tz);
    const morningAnchor = firstMorningPee
      ? parseIsoDate(firstMorningPee.timestamp)
      : getOccurrenceOfClockTimeInTimezone(now, sleepSchedule.wakeupHour, tz, 0);

    const todayMorningPoop = new Date(morningAnchor.getTime() + offsets.morningPoopOffsetMins * 60 * 1000);
    const targetTimeStr = formatLocalTime(todayMorningPoop, tz);

    let postMealOverride = false;
    if (todayMealsSorted.length > 0) {
      const latestMeal = todayMealsSorted[todayMealsSorted.length - 1];
      const foodTime = parseIsoDate(latestMeal.timestamp).getTime();
      const minsSinceMeal = Math.round((now.getTime() - foodTime) / 60000);

      if (shouldApplyPostMealOverride(months, learnedPostMealPoop) && minsSinceMeal <= postMealPoopDelay + 45) {
        postMealOverride = true;
        standardExpectedAt = new Date(Math.max(todayMorningPoop.getTime(), isHardStool ? recoveryEnd : 0));
        mode = 'post_meal_override';
        nextExpectedAt = new Date(foodTime + postMealPoopDelay * 60 * 1000);
        reason = `Post-meal poop break (~${postMealPoopDelay}m after food)`;
      }
    }

    if (!postMealOverride) {
      mode = 'daytime_baseline';
      nextExpectedAt = todayMorningPoop;
      reason = `First poop of the day (~${targetTimeStr})`;
    }
  } else {
    mode = 'daytime_baseline';
    const usualCount = getUsualDailyPoopCount(past, now, tz);
    // A dog that poops on its walks poops on the next one (the pee card's; a walk without a poop moves it to the one after),
    // once its short gaps between poops are over: not before the 25th percentile less the margin, never on the walk it
    // just pooped on (90 min), nor after tonight's last walk. Its median is no clock: Balma's gaps are 7 h or 14 h.
    const walk = isPoopOnWalks(past, now) ? predictNextPee(past, profile, now, { ...options, timeZone: tz, sleepSchedule }) : null;
    const earliestWalkMins = Math.max(90, learnedPoop.lowerQuartileMins - learnedPoop.deltaMins);
    // Tonight's bedtime: the first after today's 04:00, also for a dog up before its learned wake-up
    const todayStart = getOccurrenceOfClockTimeInTimezone(now, 4, tz, getLocalHour(now, tz) < 4 ? -1 : 0);
    const tonightBedtime = getNextOccurrenceOfClockTime(todayStart, sleepSchedule.bedtimeHour, tz);
    // The pee card's time is when the dog can hold until; the last walk is at bedtime at the latest (once past, due now)
    const isPeeHoldTime = walk?.nextExpectedAt != null && walk.nextExpectedAt.getTime() === walk.standardExpectedAt?.getTime();
    const nextWalk = walk?.nextExpectedAt && isPeeHoldTime && walk.nextExpectedAt.getTime() > tonightBedtime.getTime()
      ? new Date(Math.min(walk.nextExpectedAt.getTime(), Math.max(tonightBedtime.getTime(), now.getTime())))
      : walk?.nextExpectedAt ?? null;
    const isNextWalkDue = nextWalk !== null
      && nextWalk.getTime() >= lastPoopTime + earliestWalkMins * 60 * 1000
      && nextWalk.getTime() <= tonightBedtime.getTime() + 60 * 60 * 1000;
    // A dog that poops on its walks whose next walk is after tonight's last one (the pee card already points to the morning)
    const isLastWalkDone = nextWalk !== null && nextWalk.getTime() > tonightBedtime.getTime() + 60 * 60 * 1000;
    if ((usualCount !== null && countPoopOutings(todayPoops) >= usualCount) || (isDeepNight && !preservePreBed && !isNextWalkDue) || isLastWalkDone) {
      // The day's usual poops are done, the next is due in the night, or tonight's walks are over: the morning outing
      const nextWakeup = getNextOccurrenceOfClockTime(tonightBedtime, sleepSchedule.wakeupHour, tz);
      nextExpectedAt = new Date(nextWakeup.getTime() + offsets.morningPoopOffsetMins * 60 * 1000);
      reason = firstPoopReason(nextExpectedAt, tz);
    } else if (isNextWalkDue && nextWalk && walk) {
      isWalkTarget = true;
      walkDeltaMins = walk.deltaMins;
      // A walk running late is due now, never a past time: the poop card stays amber (see the urgency below)
      nextExpectedAt = new Date(Math.max(nextWalk.getTime(), now.getTime()));
      reason = `Next walk (~${formatLocalTime(nextWalk, tz)})`;
    } else {
      nextExpectedAt = standardExpectedAt;
      reason = learnedPoop.isLearned
        ? `Learned average: ~${formatMinutesToXhXX(learnedPoop.intervalMins)} digestive interval`
        : 'Standard digestive interval (~6h)';
    }
    if (shouldApplyPostMealOverride(months, learnedPostMealPoop) && lastFood && parseIsoDate(lastFood.timestamp).getTime() > lastPoopTime) {
      const foodTime = parseIsoDate(lastFood.timestamp).getTime();
      const minsBetweenPoopAndMeal = Math.round((foodTime - lastPoopTime) / 60000);
      const minsSinceMeal = Math.round((now.getTime() - foodTime) / 60000);

      // If puppy emptied bowels right before eating (<= 30m before meal on a walk)
      const poopedRightBeforeMeal = minsBetweenPoopAndMeal <= 30;

      if (!poopedRightBeforeMeal && minsSinceMeal <= postMealPoopDelay + 45) {
        standardExpectedAt = nextExpectedAt;
        isWalkTarget = false;
        mode = 'post_meal_override';
        nextExpectedAt = new Date(foodTime + postMealPoopDelay * 60 * 1000);
        reason = `Post-meal poop break (~${postMealPoopDelay}m after food)`;
      }
    }

  }

  // After a hard stool no card points before the pause end: the morning or post-meal times would read "overdue by hours"
  if (isHardStool && nextExpectedAt.getTime() < recoveryEnd) {
    isWalkTarget = false;
    mode = 'daytime_baseline';
    nextExpectedAt = new Date(recoveryEnd);
    reason = 'Digestive recovery: pause after hard stool';
  }

  const diffMins = (nextExpectedAt.getTime() - now.getTime()) / 60000;
  let urgency: 'safe' | 'soon' | 'overdue' = 'safe';
  if (mode !== 'night_sleep' && !isInRecovery) {
    // A walk running late is the pee card's red: the poop stays amber (vets worry after 24-36 h without one, not hours)
    if (diffMins <= 0 && !isWalkTarget) urgency = 'overdue';
    else if (diffMins <= 30) urgency = 'soon';
  }
  // Hourly checks after diarrhoea: a steady amber badge for the 12 h, night included, never red on the hour
  if (isDigestiveAlert) urgency = 'soon';

  // A walk's margin is the pee card's: the poop comes with the walk
  const deltaMins = mode === 'post_meal_override' ? learnedPostMealPoop.deltaMins : isWalkTarget ? walkDeltaMins : learnedPoop.deltaMins;

  return {
    nextExpectedAt,
    standardExpectedAt,
    deltaMins,
    mode,
    urgency,
    reason,
  };
}

/**
 * Predicts the next expected Food event using the decoupled Feeding Schedule Pipeline.
 */
export function predictNextFood(
  activities: Activity[],
  profile: PuppyProfile,
  now: Date = new Date(),
  options?: PredictorOptions
): FoodPredictionResult {
  const tz = options?.timeZone || getUserTimezone();
  const sleepSchedule = options?.sleepSchedule || detectSleepSchedule(activities, tz, profile.birthDate);

  const maxAllowedTime = now.getTime() + 60 * 1000;
  const past = activities.filter((activity) => parseIsoDate(activity.timestamp).getTime() <= maxAllowedTime);
  const sorted = [...past].sort((first, second) => parseIsoDate(second.timestamp).getTime() - parseIsoDate(first.timestamp).getTime());

  const targetMeals = getTargetMealsPerDay(profile, now);

  const todayMeals = past.filter(
    (activity) => activity.type === 'food' && isSameLogicalDate(parseIsoDate(activity.timestamp), now, tz)
  );
  const todayGramTotal = Math.round(todayMeals.reduce((sum, meal) => sum + (meal.quantityGrams || 0), 0));
  const isGramGoalMet = isDailyGramGoalMet(profile.dailyFoodGramGoal, todayGramTotal);
  const isGoalReached = isGramGoalMet || (profile.dailyFoodGramGoal === 0 && todayMeals.length >= targetMeals);

  const isNightTime = isNightTimeMode(now, sorted, sleepSchedule, tz);
  const mealSchedule = options?.mealSchedule?.length === targetMeals
    ? options.mealSchedule
    : detectMealSchedule(past, targetMeals, sleepSchedule, tz, now);

  // Today's scheduled breakfast time (for daytime schedule)
  const scheduledBfastToday = getOccurrenceOfClockTimeInTimezone(now, mealSchedule[0] / 60, tz, 0);

  const firstMorningPee = findFirstMorningPee(sorted, now, tz);
  // Breakfast comes after the morning pee, or after wake-up while no morning pee is logged
  const minBfastAfterWalk = firstMorningPee
    ? new Date(parseIsoDate(firstMorningPee.timestamp).getTime() + 15 * 60 * 1000)
    : getOccurrenceOfClockTimeInTimezone(now, sleepSchedule.wakeupHour, tz, 0);

  const todayBreakfast = scheduledBfastToday.getTime() >= minBfastAfterWalk.getTime()
    ? scheduledBfastToday
    : minBfastAfterWalk;
  const todayBfastStr = formatLocalTime(todayBreakfast, tz);

  // Next breakfast (night sleep or goal reached): the breakfast time on the next wake-up's day, never before that wake-up
  const nextWakeup = getNextOccurrenceOfClockTime(now, sleepSchedule.wakeupHour, tz);
  const nextBreakfast = new Date(Math.max(
    nextWakeup.getTime(),
    getOccurrenceOfClockTimeInTimezone(nextWakeup, mealSchedule[0] / 60, tz, 0).getTime()
  ));
  const nextBfastStr = formatLocalTime(nextBreakfast, tz);
  let nextExpectedAt: Date = todayBreakfast;
  let mode: FoodScheduleMode = 'daytime_schedule';
  let urgency: 'safe' | 'soon' | 'overdue' = 'safe';
  let reason = '';

  // A missed meal stops at bedtime: night mode shows tomorrow's breakfast
  if (isNightTime) {
    mode = 'night_sleep';
    nextExpectedAt = nextBreakfast;
    reason = `Breakfast (~${nextBfastStr}, Meal 1 of ${targetMeals})`;
  } else if (isGoalReached) {
    mode = 'goal_reached';
    nextExpectedAt = nextBreakfast;
    reason = profile.dailyFoodGramGoal > 0
      ? `Daily goal reached (${todayGramTotal}g)`
      : `Daily goal reached (${todayMeals.length} meal${todayMeals.length === 1 ? '' : 's'})`;
  } else if (todayMeals.length === 0) {
    nextExpectedAt = todayBreakfast;
    const minsUntilBreakfast = (todayBreakfast.getTime() - now.getTime()) / 60000;
    if (minsUntilBreakfast <= 0) {
      urgency = 'overdue';
    } else if (minsUntilBreakfast <= 15) {
      urgency = 'soon';
    } else {
      urgency = 'safe';
    }
    reason = `Breakfast (~${todayBfastStr}, Meal 1 of ${targetMeals})`;
  } else {
    // Spaced daytime schedule for remaining meals
    const lastMealToday = todayMeals.reduce((latest, curr) =>
      parseIsoDate(curr.timestamp).getTime() > parseIsoDate(latest.timestamp).getTime() ? curr : latest
    , todayMeals[0]);
    const lastMealTime = parseIsoDate(lastMealToday.timestamp).getTime();

    const remainingMealsCount = targetMeals - todayMeals.length;
    const effectiveBedtime = sleepSchedule.bedtimeHour < sleepSchedule.wakeupHour
      ? sleepSchedule.bedtimeHour + 24
      : sleepSchedule.bedtimeHour;
    // A meal after midnight belongs to the evening before (04:00 day): 00:10 is hour 24.17, not 0.17
    const lastMealClockHour = getLocalDecimalHour(new Date(lastMealTime), tz);
    const lastMealHour = lastMealClockHour < 4 ? lastMealClockHour + 24 : lastMealClockHour;

    const bedtime = lastMealTime + (effectiveBedtime - lastMealHour) * 60 * 60 * 1000;

    // An extra 'Remaining portion' meal is a reminder: due now at the latest, never overdue
    const isExtraPortion = remainingMealsCount <= 0;
    const idealIntervalHours = Math.max(2.5, Math.max(1, effectiveBedtime - lastMealHour) / 2);
    const extraPortionAt = Math.max(lastMealTime + idealIntervalHours * 60 * 60 * 1000, now.getTime());
    if (isExtraPortion && extraPortionAt > bedtime - 2 * 60 * 60 * 1000) {
      // Too close to bed (vets: the last meal at least a couple of hours before bedtime): tomorrow's first meal
      nextExpectedAt = nextBreakfast;
      reason = `Breakfast (~${nextBfastStr}, Meal 1 of ${targetMeals})`;
    } else if (isExtraPortion) {
      nextExpectedAt = new Date(extraPortionAt);
      reason = `Remaining portion (spaced ~${idealIntervalHours.toFixed(1)}h)`;
    } else {
      // Today's occurrence of a usual meal time (the day ends at 04:00: a time past 24 h falls on the next date)
      const usualTimeToday = (mins: number) => getOccurrenceOfClockTimeInTimezone(
        now, (mins / 60) % 24, tz, (getLocalHour(now, tz) < 4 ? -1 : 0) + (mins >= 24 * 60 ? 1 : 0)
      ).getTime();
      const eatenUsual = usualTimeToday(mealSchedule[todayMeals.length - 1]);
      const nextUsual = usualTimeToday(mealSchedule[todayMeals.length]);
      // The next meal's usual time, or after a late meal the usual gap, shortened as much as the time left until
      // bedtime: a late breakfast does not bring lunch right after it, and a late day still fits before bedtime
      const timeLeftShare = bedtime > eatenUsual
        ? Math.min(1, Math.max(0, (bedtime - lastMealTime) / (bedtime - eatenUsual)))
        : 1;
      nextExpectedAt = new Date(Math.max(nextUsual, lastMealTime + (nextUsual - eatenUsual) * timeLeftShare));
      reason = `Meal ${todayMeals.length + 1} of ${targetMeals} (~${formatLocalTime(nextExpectedAt, tz)})`;
    }
    const minsUntil = (nextExpectedAt.getTime() - now.getTime()) / 60000;

    if (minsUntil <= 0 && !isExtraPortion) urgency = 'overdue';
    else if (minsUntil <= 30) urgency = 'soon';
  }

  // ponytail: no UI reads portionGrams (App and PredictorWidget call calculateNextMealPortion themselves); kept only
  // because tests pin it on the engine's logical-day meal count (0 g after midnight once the day's goal is eaten).
  // Remove it from FoodPredictionResult/PredictionResult and its tests in the Phase 8 refactor.
  const portionGrams = calculateNextMealPortion(
    profile.dailyFoodGramGoal,
    targetMeals,
    todayGramTotal,
    todayMeals.length
  );

  return {
    nextExpectedAt,
    deltaMins: 30,
    mode,
    urgency,
    reason,
    portionGrams,
  };
}

/**
 * R10: the logs at most 1 minute after `now`. A future-dated log (typo) would become the schedules' "now"
 * and empty their learning windows; the dashboard's today totals use the same rule.
 */
export function excludeFutureLogs(activities: Activity[], now: Date): Activity[] {
  const maxAllowedTime = now.getTime() + 60 * 1000;
  return activities.filter((activity) => parseIsoDate(activity.timestamp).getTime() <= maxAllowedTime);
}

/**
 * Composite Facade: Advanced Predictive Potty & Feeding Schedules with Night Sleep Detection & Timezone Awareness.
 * Wraps predictNextPee, predictNextPoop, and predictNextFood for complete backwards compatibility.
 */
export function calculatePredictions(
  activities: Activity[],
  profile: PuppyProfile,
  referenceTime?: Date,
  timeZone?: string,
  customSleepSchedule?: SleepSchedule
): PredictionResult {
  const now = referenceTime || new Date();
  const tz = timeZone || getUserTimezone();
  // The last 14 days only, what the app loads at start: "Load more" in the history must not change the cards
  const past = excludeFutureLogs(activities, now).filter(
    (activity) => parseIsoDate(activity.timestamp).getTime() >= now.getTime() - 14 * 24 * 60 * 60 * 1000
  );
  const sleepSchedule = customSleepSchedule || detectSleepSchedule(past, tz, profile.birthDate);
  const mealSchedule = detectMealSchedule(past, getTargetMealsPerDay(profile, now), sleepSchedule, tz, now);
  const options: PredictorOptions = {
    timeZone: tz,
    sleepSchedule,
    mealSchedule,
  };

  const peeResult = predictNextPee(past, profile, now, options);
  const poopResult = predictNextPoop(past, profile, now, options);
  const foodResult = predictNextFood(past, profile, now, options);

  return {
    nextPeeExpectedAt: peeResult.nextExpectedAt,
    standardPeeExpectedAt: peeResult.standardExpectedAt,
    peeDeltaMins: peeResult.deltaMins,
    peeMode: peeResult.mode,
    peeUrgency: peeResult.urgency,
    peeReason: peeResult.reason,

    nextPoopExpectedAt: poopResult.nextExpectedAt,
    standardPoopExpectedAt: poopResult.standardExpectedAt,
    poopDeltaMins: poopResult.deltaMins,
    poopMode: poopResult.mode,
    poopUrgency: poopResult.urgency,
    poopReason: poopResult.reason,

    nextFoodExpectedAt: foodResult.nextExpectedAt,
    foodDeltaMins: foodResult.deltaMins,
    foodMode: foodResult.mode,
    foodUrgency: foodResult.urgency,
    foodReason: foodResult.reason,

    sleepSchedule,
    mealSchedule,
    portionGrams: foodResult.portionGrams,
  };
}
