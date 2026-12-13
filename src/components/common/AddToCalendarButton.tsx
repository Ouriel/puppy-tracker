import React from 'react';
import { CalendarPlus } from 'lucide-react';
import type { HealthRecord } from '../../types';
import { getDueTreatment, getRecordShortName, type HealthUrgency, type Protection } from '../../utils/health';
import { buildGoogleCalendarUrl, downloadDueDateIcs, isAndroid } from '../../utils/calendar';
import { useI18n } from '../../i18n';
import { formatShortDate } from '../../utils/date';

interface AddToCalendarButtonProps {
  record: HealthRecord;
  status: HealthUrgency;
  dogName: string;
  protections?: Protection[] | null; // an antiparasitic's protections still due: the event's title ('vermifuge')
}

/**
 * One event on the record's next date: Google Calendar's new-event page on Android (in a new tab, so the app stays open),
 * else a one-event .ics download. Nothing when it has none, a later dose renewed it, or it is overdue (no reminder could fire).
 */
export const AddToCalendarButton: React.FC<AddToCalendarButtonProps> = ({ record, status, dogName, protections }) => {
  const { t, lang } = useI18n();
  const { boosterDate } = record;

  if (!boosterDate || status === 'fulfilled' || status === 'overdue') return null;
  // Named after its row, like the row's pencil: 'Ajouter au calendrier : Credelio Plus du 10 sept.'; a tapeworm line before
  // any tapeworm dose has no product: 'Ajouter au calendrier : Vermifuge ténias'
  const shortName = getRecordShortName(record, lang);
  const rowName = shortName || !protections?.length
    ? t.health.recordOn.replace('{name}', shortName).replace('{date}', formatShortDate(record.date, lang))
    : t.health.treatments[getDueTreatment(protections)];

  return (
    <button
      type="button"
      onClick={() => {
        const dueRecord = { ...record, boosterDate };
        if (isAndroid()) window.open(buildGoogleCalendarUrl(dueRecord, dogName, t, lang, protections), '_blank', 'noopener');
        else downloadDueDateIcs(dueRecord, dogName, t, lang, protections);
      }}
      aria-label={`${t.health.addToCalendar}${t.common.colon} ${rowName}`}
      title={t.health.addToCalendar}
      className="p-2 min-h-11 min-w-11 flex items-center justify-center text-slate-400 hover:text-teal-300 hover:bg-slate-800 rounded-lg border border-slate-800 bg-slate-950 transition-colors shrink-0"
    >
      <CalendarPlus className="w-3.5 h-3.5" />
    </button>
  );
};
