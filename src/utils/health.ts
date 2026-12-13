import healthProtocols from '../data/healthProtocols.json';
import { containsWords } from '../data/breedsCatalog';
import type { HealthRecord, PuppyProfile } from '../types';
import type { TranslationKeys } from '../i18n/types';
import { getPuppyAge } from './predictions';
import { formatLocalDate } from './date';

export interface HealthProtocolData {
  // shortName / shortNameEn: display only (the stored `name` stays the renewal key); formerNames: earlier protocol names still
  // stored on older records, for the short name only; fullName: the picker's brand list
  vaccines: Array<{
    id: string; name: string; shortName: string; shortNameEn: string; formerNames?: string[]; fullName: string; defaultBoosterMonths: number; description: string; aliases?: string[];
  }>;
  antiparasitics: Array<{
    id: string;
    name: string;
    category: string;
    minAgeWeeks: number;
    minWeightKg: number;
    intervalMonths?: number;
    intervalWeeks?: number;
    intervalMonthsPuppy?: number;
    intervalMonthsAdult?: number;
    frequencyType: string;
    activeIngredients: string;
  }>;
}

export function getHealthProtocols(): HealthProtocolData {
  return {
    ...healthProtocols,
    vaccines: [...healthProtocols.vaccines].sort((first, second) =>
      first.fullName.localeCompare(second.fullName, 'fr', { sensitivity: 'base' })
    ),
    antiparasitics: [...healthProtocols.antiparasitics].sort((first, second) =>
      first.name.localeCompare(second.name, 'fr', { sensitivity: 'base' })
    ),
  } as HealthProtocolData;
}

// A brand makes many vaccines ('Eurican Herpes 205', 'Versican Plus Pi'): alone it means CHPPi + L4, within a longer name nothing
const BRAND_ALIASES = new Set(['eurican', 'nobivac', 'versican', 'canigen']);

/**
 * Protocol vaccine for a record name: by id, exact alias, words of a protocol name, then partial alias.
 * Partial alias: the longest matching alias wins ('chppi sans l4' is CHPPi sans L4, not the first 'chppi'),
 * short aliases (r, l4, kc) only match as whole words ('Herpès' is not a rabies shot), and a bare brand never does.
 * A name saying L4 (the whole word, without "sans") is never the without-L4 vaccine: 'Nobivac DHPPi + L4' is CHPPi + L4,
 * though the without-L4 alias 'nobivac dhppi' is longer than 'dhppi'.
 * A name typed under "Autre…" matching none of them is a vaccine of its own: 12 months, its own renewal key.
 */
export function findVaccineProtocol(vaccineType: string) {
  const typeLower = vaccineType.toLowerCase();
  const matchesPartially = (alias: string) => {
    const aliasLower = alias.toLowerCase();
    if (BRAND_ALIASES.has(aliasLower)) return false;
    if (aliasLower.length < 3) return containsWords(typeLower, aliasLower);
    return typeLower.includes(aliasLower) || (typeLower.length >= 3 && /^[\p{L}\p{N}]+$/u.test(typeLower) && aliasLower.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(typeLower)));
  };
  // 'L4' starting a word ('DHPPi/L4R'), an L right after the CHPPi stem ('CHPPiL4', 'DHPPiL'), or 'lepto'; never 'sans L4'
  const saysL4 = /(^|[^\p{L}\p{N}])l4|(chppi|dhppi|dappi|chpp|dhpp|dapp)l|lepto/u.test(typeLower) && !containsWords(typeLower, 'sans');
  const bestPartialMatch = healthProtocols.vaccines
    .filter((vaccine) => !(saysL4 && (vaccine.id === 'chppi_sans_l4' || vaccine.id === 'vanguard_cpv')))
    .flatMap((vaccine) => (vaccine.aliases ?? []).filter(matchesPartially).map((alias) => ({ vaccine, aliasLength: alias.length })))
    .sort((first, second) => second.aliasLength - first.aliasLength)[0];
  const resolved = (
    healthProtocols.vaccines.find((vaccine) => vaccine.id === typeLower) ||
    healthProtocols.vaccines.find((vaccine) => vaccine.aliases && vaccine.aliases.some((alias) => alias.toLowerCase() === typeLower)) ||
    (typeLower.length >= 3 && healthProtocols.vaccines.find((vaccine) => containsWords(vaccine.name.toLowerCase(), typeLower))) ||
    bestPartialMatch?.vaccine
  );
  return resolved?.id === 'chppi_l4' && !saysL4 && !BRAND_ALIASES.has(typeLower)
    ? healthProtocols.vaccines.find((vaccine) => vaccine.id === 'chppi_sans_l4')
    : resolved;
}

/** The same day N months later on the calendar (UTC dates, no clock change), capped at the month's last day: 31 Jan + 1 month = 28 Feb. */
function addMonths(isoDate: string, months: number): string {
  const [year, month, day] = isoDate.slice(0, 10).split('-').map(Number);
  const lastDayOfTargetMonth = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDayOfTargetMonth))).toISOString().slice(0, 10);
}

export function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

const PUPPY_SERIES_VACCINES = ['chppi_l4', 'chppi_sans_l4', 'vanguard_cpv'];

/**
 * Vaccines whose first dose starts a primary course of 2 doses 4 weeks apart (Nobivac L4 label; Pirodog: 3 to 4 weeks),
 * with the vaccines that count as an earlier dose (CHPPi + L4 holds L4). Without an earlier dose: +4 weeks, then yearly.
 */
const PRIMARY_COURSE_VACCINES: Record<string, string[]> = {
  l4: ['l4', 'chppi_l4'],
  piroplasmose: ['piroplasmose'],
};

/**
 * Suggested booster date, from the dog's age on the injection day (owner decision 2026-10-14, French practice):
 * - CHPPi family: a puppy dose before 16 weeks -> +1 month; a dose from 16 weeks to before 6 months (calendar) -> the
 *   1st birthday; a dose at 6 months or later (e.g. the annual booster given early) is not a puppy dose (owner decision
 *   2026-10-15): yearly, except parvo alone (Vanguard CPV) every 3 years from the 1-year booster (12 months). CHPPi sans L4
 *   stays yearly: its parainfluenza lasts a year, and the L4 booster brings the dog to the vet every year anyway (owner, 2026-12-13).
 * - L4 and Piroplasmose with no earlier dose in `earlierRecords`: +4 weeks, the primary course's 2nd dose.
 * - Other vaccines: their `defaultBoosterMonths` (12 when unknown).
 * With no birth date, a CHPPi-family dose gets +12 months.
 */
export function calculateNextVaccineBooster(injectionDate: string, vaccineType: string, birthDate?: string, earlierRecords: HealthStatusRecord[] = []): string {
  const matched = findVaccineProtocol(vaccineType);
  const earlierDoseKeys = matched && PRIMARY_COURSE_VACCINES[matched.id];
  const hasEarlierDose = earlierRecords.some((record) => record.type === 'vaccination' && record.date.slice(0, 10) < injectionDate.slice(0, 10) && earlierDoseKeys?.includes(getRenewalKey(record)));
  if (earlierDoseKeys && !hasEarlierDose) return addDays(injectionDate, 28);
  if (!matched || !PUPPY_SERIES_VACCINES.includes(matched.id)) return addMonths(injectionDate, matched?.defaultBoosterMonths ?? 12);

  const ageOnInjectionDay = birthDate ? getPuppyAge(birthDate, injectionDate) : undefined;
  if (ageOnInjectionDay && ageOnInjectionDay.weeks < 16) return addMonths(injectionDate, 1);
  if (birthDate && injectionDate.slice(0, 10) < addMonths(birthDate, 6)) return addMonths(birthDate, 12);

  const isParvoOnly = matched.id === 'vanguard_cpv';
  return addMonths(injectionDate, isParvoOnly && !!birthDate && injectionDate.slice(0, 10) >= addMonths(birthDate, 12) ? 36 : 12);
}

export type HealthRecordDateError = 'dateRequired' | 'dateInFuture' | 'boosterBeforeDate';

/** The first date rule a vaccine or deworming form breaks: a date, not after today, and a next date (optional) not before it. */
export function getHealthRecordDateError(date: string, boosterDate: string, today: string = formatLocalDate()): HealthRecordDateError | null {
  if (!date) return 'dateRequired';
  if (date > today) return 'dateInFuture';
  if (boosterDate && boosterDate < date) return 'boosterBeforeDate';
  return null;
}

/** Translated by StatusBadge. */
export type HealthUrgency = 'overdue' | 'soon' | 'upToDate' | 'fulfilled';

type HealthStatusRecord = Pick<HealthRecord, 'type' | 'name' | 'date' | 'boosterDate'>;

/**
 * What a vaccine renews. `type` only says vaccination or deworming, so a vaccine is identified by its `name`
 * resolved to the protocol vaccine (the same match as its booster date), else the name itself.
 */
function getRenewalKey(record: HealthStatusRecord): string {
  return findVaccineProtocol(record.name)?.id ?? record.name.trim().toLowerCase();
}

/**
 * What an antiparasitic protects from: worms, fleas and ticks, or both (an all-in-one such as Credelio Plus).
 * 'tapeworms' is only the tapeworm line's (getTapewormDue): products are matched on worms, fleas and ticks.
 */
export type Protection = 'worms' | 'fleasTicks' | 'tapeworms';

/**
 * What a product renews, by its category. Advocate and Stronghold (`worms_fleas`) kill fleas but not ticks (neither label
 * claims ticks): they renew the worm dose only, so a flea and tick reminder (Bravecto) stays.
 */
const PROTECTIONS_BY_CATEGORY: Record<string, Protection[]> = {
  all_in_one: ['worms', 'fleasTicks'],
  dewormer_only: ['worms'],
  flea_tick_only: ['fleasTicks'],
  worms_fleas: ['worms'],
};

/** The one word for a kind of antiparasitic, everywhere: the "À faire" line, the tag, the product list, the calendar. */
export type Treatment = keyof TranslationKeys['health']['treatments'];

const TREATMENT_BY_CATEGORY: Record<string, Treatment> = {
  all_in_one: 'allInOne',
  dewormer_only: 'worms',
  flea_tick_only: 'fleasTicks',
  worms_fleas: 'wormsFleas',
};

// Brands in an entry's name, not products: 'Biocanina pipette antipuces' is no Strantel
const ANTIPARASITIC_BRANDS = new Set(['biocanina', 'clément thékan']);

/** The product list's entry for a stored or typed product name ('Milbemax Tab Chiot' is Milbemax, 'Milprazon' one of its products), if any. */
function findAntiparasitic(productName: string) {
  const nameLower = productName.toLowerCase();
  return healthProtocols.antiparasitics.find((protocol) =>
    nameLower.includes(protocol.name.toLowerCase()) || nameLower.includes(protocol.id)
    || protocol.name.replace(/\s*\(.*?\)/g, '').split(' / ').map((part) => part.trim().toLowerCase())
      .some((part) => !ANTIPARASITIC_BRANDS.has(part) && nameLower.includes(part))
  );
}

/** What an antiparasitic dose protects from, by its product; null for a vaccine or a product typed under "Autre…". */
export function getProtections(record: Pick<HealthRecord, 'type' | 'name'>): Protection[] | null {
  if (record.type !== 'deworming') return null;
  const product = findAntiparasitic(record.name);
  return (product && PROTECTIONS_BY_CATEGORY[product.category]) ?? null;
}

/**
 * The protections of an antiparasitic dose that no later dose covers. A dose only renews what it protects from, so a
 * wormer (Milpro) and a flea and tick product (Bravecto) given on different days each keep their own next date.
 * null for a vaccine or a product typed under "Autre…".
 */
export function getOpenProtections(record: HealthStatusRecord, allRecords: HealthStatusRecord[]): Protection[] | null {
  const protections = getProtections(record);
  if (!protections) return null;
  const laterDoses = allRecords.filter((other) => other.type === 'deworming' && isLater(other, record));
  return protections.filter((protection) => !laterDoses.some((other) => getProtections(other)?.includes(protection)));
}

/** What kind of antiparasitic a dose is ('Vermifuge', 'Tout-en-un'), from its product; null for a vaccine or "Autre…". */
export function getProductTreatment(record: Pick<HealthRecord, 'type' | 'name'>): Treatment | null {
  if (record.type !== 'deworming') return null;
  const product = findAntiparasitic(record.name);
  return (product && TREATMENT_BY_CATEGORY[product.category]) ?? null;
}

/** The treatment still due: the worm dose, the flea and tick one, or both (an all-in-one's). Never called with none. */
export function getDueTreatment(protections: Protection[]): Treatment {
  if (protections.length > 1) return 'allInOne';
  return protections[0];
}

/** The product list's line, in the app's language: 'Milpro • vermifuge • mensuel avant 6 mois, puis tous les 3 mois'. */
export function getAntiparasiticLabel(product: HealthProtocolData['antiparasitics'][number], health: TranslationKeys['health']): string {
  const schedule = product.intervalWeeks ? health.scheduleEveryWeeks.replace('{weeks}', String(product.intervalWeeks))
    : product.intervalMonths === 1 ? health.scheduleMonthly
    : product.intervalMonths ? health.scheduleEveryMonths.replace('{months}', String(product.intervalMonths))
    : health.scheduleAgeBased;
  return [product.name, health.treatmentsInline[TREATMENT_BY_CATEGORY[product.category]], schedule].join(' • ');
}

function isLater(other: HealthStatusRecord, record: HealthStatusRecord): boolean {
  return new Date(other.date).getTime() > new Date(record.date).getTime();
}

/**
 * Renewed: an antiparasitic once later doses cover all it protects from; a product typed under "Autre…" (the app can't
 * know what it covers) by a later dose of the same name only. A vaccine by a later record of the same vaccine, or of one
 * that covers it: a same-day or later record of another vaccine (e.g. Rage given with CHPPi) does not renew it.
 */
function isRenewed(record: HealthStatusRecord, allRecords: HealthStatusRecord[]): boolean {
  if (record.type === 'deworming') {
    const openProtections = getOpenProtections(record, allRecords);
    if (openProtections) return openProtections.length === 0;
    const name = record.name.trim().toLowerCase();
    return allRecords.some((other) => other.type === 'deworming' && isLater(other, record) && other.name.trim().toLowerCase() === name);
  }
  const renewalKey = getRenewalKey(record);
  return allRecords.some((other) => {
    if (other.type === 'deworming' || !isLater(other, record)) return false;
    const otherKey = getRenewalKey(other);
    return (
      otherKey === renewalKey ||
      (VACCINE_COVERS[otherKey]?.includes(renewalKey) ?? false) ||
      (VACCINE_RENEWED_BY[renewalKey]?.includes(otherKey) ?? false)
    );
  });
}

/**
 * Vaccines that also renew narrower ones they contain: CHPPi + L4 holds the CHPPi valences (parvo included)
 * and L4; CHPPi sans L4 holds parvo. To be confirmed by the owner's vet.
 */
const VACCINE_COVERS: Record<string, string[]> = {
  chppi_l4: ['chppi_sans_l4', 'l4', 'vanguard_cpv'],
  chppi_sans_l4: ['vanguard_cpv'],
};

/**
 * Narrower vaccines that also renew a combo because they set its booster date: L4 drives the yearly CHPPi + L4
 * recall (see calculateNextVaccineBooster), so an L4-only booster renews it (adult schedule: combo, then L4 alone).
 */
const VACCINE_RENEWED_BY: Record<string, string[]> = {
  chppi_l4: ['l4'],
};

/** Evaluates health record booster status (fulfilled, overdue, due soon, or up-to-date); fulfilled: see isRenewed. */
export function getHealthRecordStatus(record: HealthStatusRecord, allRecords: HealthStatusRecord[]): HealthUrgency {
  if (!record.boosterDate) return 'upToDate';
  if (isRenewed(record, allRecords)) return 'fulfilled';
  return getUrgencyByDate(record.boosterDate);
}

function getUrgencyByDate(dueDate: string): HealthUrgency {
  // Calendar dates on this device: a dose due today is due all day, not overdue from midnight UTC
  const daysUntilDue = (Date.parse(dueDate.slice(0, 10)) - Date.parse(formatLocalDate())) / (1000 * 60 * 60 * 24);
  if (daysUntilDue < 0) return 'overdue';
  if (daysUntilDue <= 14) return 'soon';
  return 'upToDate';
}

/** The tapeworm line: a due line of its own, not a stored record ("Done" opens the deworming form on its product). */
const TAPEWORM_DUE_ID = 'tapeworms-due';
export const isTapewormDue = (recordId: string | null) => recordId?.startsWith(TAPEWORM_DUE_ID) ?? false;

/** Whether a dose holds a tapeworm drug: praziquantel (Milpro, Milbemax, Strantel, Dolpac). Credelio Plus, Nexgard Spectra,
 * Simparica Trio, Advocate, Stronghold and the puppy Drontal have none. */
function hasTapewormDrug(record: Pick<HealthRecord, 'type' | 'name'>): boolean {
  return record.type === 'deworming' && /praziquantel/i.test(findAntiparasitic(record.name)?.activeIngredients ?? '');
}

/**
 * The tapeworm dose due, as a record-shaped line (isTapewormDue): puppies are dewormed against roundworms, and from
 * 6 months a dog whose risk is unknown gets a tapeworm drug at least every 3 months (ESCCAP GL1: "at least 4 times a
 * year"; checked 2026-12-13). Due 3 months after the last dose with one, never before 6 months of age. null with no birth
 * date or no deworming logged (the household does not track them here), when that dose's next date was emptied (the
 * owner's choice: no date is made up for it), or while its own line is still open and due by then (it already says when
 * the next wormer is due).
 */
export function getTapewormDue(records: HealthRecord[], puppy: Pick<PuppyProfile, 'id' | 'birthDate'>): HealthRecord | null {
  if (Number.isNaN(Date.parse(puppy.birthDate ?? '')) || !records.some((record) => record.type === 'deworming')) return null;
  const lastDose = records.filter(hasTapewormDrug).sort((first, second) => second.date.localeCompare(first.date))[0];
  const startDate = addMonths(puppy.birthDate, 6);
  const dueDate = lastDose && addMonths(lastDose.date, 3) > startDate ? addMonths(lastDose.date, 3) : startDate;
  if (lastDose && !lastDose.boosterDate) return null;
  if (lastDose?.boosterDate && lastDose.boosterDate.slice(0, 10) <= dueDate && getHealthRecordStatus(lastDose, records) !== 'fulfilled') return null;
  return {
    id: `${TAPEWORM_DUE_ID}-${puppy.id}`, // one per dog: the calendar event's UID
    householdId: lastDose?.householdId ?? '',
    puppyId: puppy.id,
    type: 'deworming',
    name: lastDose?.productName || lastDose?.name || '',
    date: lastDose?.date ?? startDate,
    boosterDate: dueDate,
  };
}

/**
 * The name shown on screen: a protocol vaccine's short name in the app's language ("CHPPi + L4", "Rage" / "Rabies"), else the
 * name as stored. Exact names only (a current or former protocol name): a hand-typed "CHPPi + L4 (Rappel 1)" keeps its words.
 */
export function getRecordShortName(record: Pick<HealthRecord, 'type' | 'name' | 'productName'>, lang: 'en' | 'fr'): string {
  if (record.type === 'deworming') return record.productName || record.name;
  const vaccine = healthProtocols.vaccines.find((protocol) => protocol.name === record.name || protocol.formerNames?.includes(record.name));
  if (!vaccine) return record.name;
  return lang === 'en' ? vaccine.shortNameEn : vaccine.shortName;
}

/** A vaccine's sticker as typed: 'Nobivac DHPPi+L4 · lot B456', 'lot B456', or '' ("lot" in English and French alike). */
export function formatProductAndLot(record: Pick<HealthRecord, 'productName' | 'batchNumber'>): string {
  return [record.productName?.trim(), record.batchNumber?.trim() && `lot ${record.batchNumber.trim()}`].filter(Boolean).join(' · ');
}

/**
 * "À faire": every record no later one renews that has a next date, with its status and, for an antiparasitic, what it
 * still protects from (its line's label); overdue first, then the soonest.
 */
export function getNextDue(records: HealthRecord[], puppy?: Pick<PuppyProfile, 'id' | 'birthDate'>): Array<{ record: HealthRecord; urgency: HealthUrgency; protections: Protection[] | null }> {
  const tapewormDue = puppy ? getTapewormDue(records, puppy) : null;
  return records
    .filter((record) => record.boosterDate)
    .map((record) => ({ record, urgency: getHealthRecordStatus(record, records), protections: getOpenProtections(record, records) }))
    .filter((item) => item.urgency !== 'fulfilled')
    .concat(tapewormDue ? [{ record: tapewormDue, urgency: getUrgencyByDate(tapewormDue.boosterDate!), protections: ['tapeworms'] }] : [])
    // Same day: by id, so every caller gets the same order whatever the order it passes
    .sort((first, second) => first.record.boosterDate!.localeCompare(second.record.boosterDate!) || first.record.id.localeCompare(second.record.id));
}

/**
 * Suggested next antiparasitic date, from the JSON protocol dataset:
 * - Products with an `intervalMonths` (Credelio Plus, Nexgard Spectra, Simparica Trio monthly) or an `intervalWeeks` (Bravecto, 12): that interval.
 * - Age-based wormers (Milbemax / Drontal / Panacur...), from the dog's age on the dose day (ESCCAP, as the app's guide says):
 *   every 2 weeks until 12 weeks, monthly until 6 months, then every 3 months.
 * - Unknown product: monthly until 6 months, then every 3 months. With no birth date, the puppy interval.
 */
export function calculateNextAntiparasiticDate(lastDate: string, productName: string, birthDate?: string): string {
  const matched = findAntiparasitic(productName);
  if (matched?.intervalMonths) return addMonths(lastDate, matched.intervalMonths);
  if (matched?.intervalWeeks) return addDays(lastDate, matched.intervalWeeks * 7);

  const ageOnDoseDay = birthDate ? getPuppyAge(birthDate, lastDate) : undefined;
  if (matched?.frequencyType === 'esccap_age_based' && ageOnDoseDay && ageOnDoseDay.weeks < 12) return addDays(lastDate, 14);
  if (!birthDate || lastDate.slice(0, 10) < addMonths(birthDate, 6)) return addMonths(lastDate, matched?.intervalMonthsPuppy ?? 1);
  return addMonths(lastDate, matched?.intervalMonthsAdult ?? 3);
}
