import React, { useEffect, useState } from 'react';
import type { Activity, ActivityType, PottyLocation, StoolConsistency } from '../types';
import { Droplet, Utensils, Scale, Pill, X, Calendar, FileText, TreePine, AlertTriangle } from 'lucide-react';
import { PoopIcon } from './common/PoopIcon';
import { Modal } from '@heroui/react';
import { useI18n } from '../i18n';
import { getLocalDatetimeString } from '../utils/date';
import { buildQuickLogActivity, getQuickLogFormErrors, type QuickLogFormError } from '../utils/activityPayloads';
import type { GrowthProfile, UnifiedWeightEntry } from '../utils/weight';
import { WeightHint } from './common/WeightHint';
import { holdUpdate } from '../registerServiceWorker';
import { getProductTreatment } from '../utils/health';

interface QuickLogModalProps {
  isOpen: boolean;
  initialType?: ActivityType;
  activityToEdit?: Activity;
  defaultMealPortionGrams?: number;
  // The dog's daily gram goal; 0 (no gram goal): a meal may be saved without grams
  dailyFoodGramGoal?: number;
  // Shown as a hint under the weight box, which always starts empty
  lastWeighIn?: UnifiedWeightEntry;
  // An edited weigh-in: the weigh-ins either side of it, the typed weight is checked against them
  weighInNeighbours?: UnifiedWeightEntry[];
  // The dog, for the weight check along its growth curve
  profile?: GrowthProfile;
  onClose: () => void;
  /**
   * Resolves to whether the form may close (saved), else it stays open with what was typed.
   * `id`: one per open form, so Save again after an answer lost on the way never stores the log twice.
   */
  onSave: (activity: Omit<Activity, 'id'>, options: { id: string }) => Promise<boolean>;
  currentUser: string;
  // A treatment named like an antiparasitic ('Milpro'): its hint's button closes the form and opens the health passport
  onOpenHealthPassport?: () => void;
}

/** Text shown in a grams / weight box: empty when there is no value, never '0'. */
const toInputText = (value?: number) => (value ? String(value) : '');

const inputErrorClass = 'mt-1.5 text-xs font-semibold text-red-400';

// The box of each field the form checks: Save moves the focus to the first one wrong
const FIELD_INPUT_IDS: Record<QuickLogFormError['field'], string> = {
  quantityGrams: 'quicklog-quantity-grams',
  weightKg: 'quicklog-weight-kg',
  medicationName: 'quicklog-medication-name',
  timestamp: 'quicklog-timestamp',
};

export const QuickLogModal: React.FC<QuickLogModalProps> = ({
  isOpen,
  initialType = 'pee',
  activityToEdit,
  defaultMealPortionGrams,
  dailyFoodGramGoal,
  lastWeighIn,
  weighInNeighbours,
  profile,
  onClose,
  onSave,
  currentUser,
  onOpenHealthPassport,
}) => {
  const { t } = useI18n();

  const isEditMode = !!activityToEdit;

  const [type, setType] = useState<ActivityType>(
    activityToEdit?.type || initialType
  );
  const [timestamp, setTimestamp] = useState<string>(
    activityToEdit?.timestamp
      ? getLocalDatetimeString(new Date(activityToEdit.timestamp))
      : getLocalDatetimeString(new Date())
  );
  const [pottyLocation, setPottyLocation] = useState<PottyLocation>(
    activityToEdit?.pottyLocation || 'outside'
  );
  const [stoolConsistency, setStoolConsistency] = useState<StoolConsistency>(
    activityToEdit?.stoolConsistency || 'normal'
  );
  // Raw text typed in the grams and weight boxes, parsed at submit ('10,4' -> 10.4).
  const [quantityGrams, setQuantityGrams] = useState<string>(
    toInputText(activityToEdit ? activityToEdit.quantityGrams : defaultMealPortionGrams)
  );
  const [weightKg, setWeightKg] = useState<string>(toInputText(activityToEdit?.weightKg));
  const [medicationName, setMedicationName] = useState<string>(
    activityToEdit?.medicationName || ''
  );
  const [notes, setNotes] = useState<string>(activityToEdit?.notes || '');
  const [formErrors, setFormErrors] = useState<QuickLogFormError[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isSaveFailed, setIsSaveFailed] = useState(false);
  const [clientId] = useState(() => `act-${crypto.randomUUID()}`);

  // New log: the signed-in user; edit: who logged it. The server sets it either way.
  const loggedBy = activityToEdit?.loggedBy || currentUser;

  // What is typed lives only here: an app update waits until the form is closed
  useEffect(() => (isOpen ? holdUpdate() : undefined), [isOpen]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const form = {
      puppyId: activityToEdit?.puppyId || '',
      type,
      localTimestamp: timestamp,
      loggedBy,
      notes,
      pottyLocation,
      stoolConsistency,
      quantityGrams,
      weightKg,
      medicationName,
      dailyFoodGramGoal,
    };
    // Checked before closing: once closed, a value the server refuses is lost. Every error shows at once.
    const errors = getQuickLogFormErrors(form);
    setFormErrors(errors);
    if (errors.length > 0) {
      document.getElementById(FIELD_INPUT_IDS[errors[0].field])?.focus();
      return;
    }

    setIsSaving(true);
    setIsSaveFailed(false);
    const activity = buildQuickLogActivity(form);
    // The box shows minutes only: while it shows the stored minute, keep the stored seconds (two logs in a minute keep their order)
    if (activityToEdit && timestamp === getLocalDatetimeString(new Date(activityToEdit.timestamp))) {
      activity.timestamp = activityToEdit.timestamp;
    }
    const isSaved = await onSave(activity, { id: clientId });
    setIsSaving(false);
    if (isSaved) onClose();
    else setIsSaveFailed(true);
  };

  const errorFor = (field: QuickLogFormError['field']) => {
    const error = formErrors.find((item) => item.field === field);
    return error ? t.potty[error.messageKey] : null;
  };
  // A box being corrected drops its own error; the others stay until Save checks again
  const clearError = (field: QuickLogFormError['field']) => setFormErrors((previous) => previous.filter((error) => error.field !== field));
  const gramsError = errorFor('quantityGrams');
  const weightError = errorFor('weightKg');
  const medicationError = errorFor('medicationName');
  const timestampError = errorFor('timestamp');

  const activityTypes: { type: ActivityType; label: string; icon: React.ReactNode; color: string }[] = [
    { type: 'pee', label: t.potty.pee, icon: <Droplet className="w-5 h-5" />, color: 'text-sky-400' },
    { type: 'poop', label: t.potty.poop, icon: <PoopIcon className="w-5 h-5" />, color: 'text-amber-400' },
    { type: 'food', label: t.potty.food, icon: <Utensils className="w-5 h-5" />, color: 'text-purple-400' },
    { type: 'weight', label: t.potty.weight, icon: <Scale className="w-5 h-5" />, color: 'text-pink-400' },
    { type: 'medication', label: t.potty.medication, icon: <Pill className="w-5 h-5" />, color: 'text-teal-400' },
  ];

  const currentTypeConfig = activityTypes.find((item) => item.type === type) || activityTypes[0];

  return (
    <Modal isOpen={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <Modal.Backdrop className="bg-slate-950/80 backdrop-blur-sm">
        {/* Top, not bottom: pinned to the bottom, the form jumped down when the phone keyboard closed */}
        <Modal.Container size="lg" scroll="inside" placement="top">
          <Modal.Dialog className="bg-slate-900 border border-slate-800 text-slate-100 shadow-2xl rounded-2xl max-w-lg w-full overflow-hidden p-0">
            {/* Header: stays in place while the body scrolls */}
            <Modal.Header className="flex-row items-center justify-between p-5 border-b border-slate-800/80 bg-slate-900/60">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-indigo-600/20 text-indigo-400 rounded-xl border border-indigo-500/30">
                  {currentTypeConfig.icon}
                </div>
                <div>
                  <Modal.Heading className="text-base font-extrabold text-white">
                    {isEditMode ? t.potty.editActivity : t.potty.logActivity}
                  </Modal.Heading>
                  <p className="text-xs text-slate-400">
                    {isEditMode ? t.potty.editCareEvent : t.potty.recordCareEvent}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="min-h-11 min-w-11 flex items-center justify-center text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors"
                aria-label={t.potty.close}
              >
                <X className="w-5 h-5" />
              </button>
            </Modal.Header>

            {/* Body: the only part that scrolls, so Save stays reachable on a short phone */}
            <Modal.Body className="m-0 p-4 sm:p-6">
              <form id="quicklog-form" onSubmit={handleSubmit} noValidate className="space-y-5">
                {/* Activity Type Segmented Selector */}
                <div>
                  <label id="quicklog-type-label" className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2.5">
                    {t.potty.activityType}
                  </label>
                  <div 
                    className="flex flex-wrap sm:grid sm:grid-cols-5 gap-2" 
                    role="radiogroup"
                    aria-labelledby="quicklog-type-label"
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                        event.preventDefault();
                        const idx = activityTypes.findIndex((item) => item.type === type);
                        const next = activityTypes[(idx + 1) % activityTypes.length];
                        setType(next.type);
                        const nextBtn = event.currentTarget.querySelectorAll('[role="radio"]')[((idx + 1) % activityTypes.length)] as HTMLElement;
                        nextBtn?.focus();
                      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                        event.preventDefault();
                        const idx = activityTypes.findIndex((item) => item.type === type);
                        const prevIdx = (idx - 1 + activityTypes.length) % activityTypes.length;
                        const prev = activityTypes[prevIdx];
                        setType(prev.type);
                        const prevBtn = event.currentTarget.querySelectorAll('[role="radio"]')[prevIdx] as HTMLElement;
                        prevBtn?.focus();
                      }
                    }}
                  >
                    {activityTypes.map((item) => {
                      const isSelected = type === item.type;
                      return (
                        <button
                          key={item.type}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          tabIndex={isSelected ? 0 : -1}
                          onClick={() => setType(item.type)}
                          className={`flex-1 min-w-[28%] sm:min-w-0 flex flex-col items-center justify-center p-2.5 sm:p-3 rounded-xl border transition-all duration-150 ${
                            isSelected
                              ? 'bg-indigo-600 border-indigo-500 text-white shadow-lg ring-2 ring-indigo-400/40 font-bold'
                              : 'bg-slate-950/80 border-slate-800/80 text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                          }`}
                        >
                          <span className={isSelected ? 'text-white' : item.color}>{item.icon}</span>
                          <span className="mt-1.5 text-xs font-medium whitespace-nowrap text-center">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Location & Consistency Selection (Pee & Poop) */}
                {(type === 'pee' || type === 'poop') && (
                  <div className="space-y-4 pt-1">
                    <div>
                      <label id="quicklog-location-label" className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2">
                        {t.potty.location}
                      </label>
                      <div 
                        className="grid grid-cols-2 gap-3" 
                        role="radiogroup"
                        aria-labelledby="quicklog-location-label"
                        onKeyDown={(event) => {
                          if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                            event.preventDefault();
                            const nextLoc = pottyLocation === 'outside' ? 'indoor_accident' : 'outside';
                            setPottyLocation(nextLoc);
                            const idx = nextLoc === 'outside' ? 0 : 1;
                            (event.currentTarget.querySelectorAll('[role="radio"]')[idx] as HTMLElement)?.focus();
                          }
                        }}
                      >
                        <button
                          type="button"
                          role="radio"
                          aria-checked={pottyLocation === 'outside'}
                          tabIndex={pottyLocation === 'outside' ? 0 : -1}
                          onClick={() => setPottyLocation('outside')}
                          className={`flex items-center justify-center gap-2 py-3 px-4 rounded-xl border font-bold text-xs transition-all ${
                            pottyLocation === 'outside'
                              ? 'bg-emerald-700 border-emerald-500 text-white shadow-md ring-2 ring-emerald-400/30'
                              : 'bg-slate-950 border-slate-800 text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          <TreePine className="w-4 h-4 shrink-0" />
                          <span>{t.potty.outside}</span>
                        </button>

                        <button
                          type="button"
                          role="radio"
                          aria-checked={pottyLocation === 'indoor_accident'}
                          tabIndex={pottyLocation === 'indoor_accident' ? 0 : -1}
                          onClick={() => setPottyLocation('indoor_accident')}
                          className={`flex items-center justify-center gap-2 py-3 px-4 rounded-xl border font-bold text-xs transition-all ${
                            pottyLocation === 'indoor_accident'
                              ? 'bg-red-950 border-red-700 text-red-300 shadow-md ring-2 ring-red-500/30'
                              : 'bg-slate-950 border-slate-800 text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span>{t.potty.accident}</span>
                        </button>
                      </div>
                    </div>

                    {/* Stool Consistency Segmented Pills (Poop only: Hard, Normal, Diarrhea) */}
                    {type === 'poop' && (
                      <div>
                        <label id="quicklog-stool-label" className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2">
                          {t.potty.stoolConsistency}
                        </label>
                        <div 
                          className="grid grid-cols-3 gap-2" 
                          role="radiogroup"
                          aria-labelledby="quicklog-stool-label"
                          onKeyDown={(event) => {
                            const options: StoolConsistency[] = ['hard', 'normal', 'diarrhea'];
                            const idx = options.indexOf(stoolConsistency);
                            if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                              event.preventDefault();
                              const nextIdx = (idx + 1) % options.length;
                              setStoolConsistency(options[nextIdx]);
                              (event.currentTarget.querySelectorAll('[role="radio"]')[nextIdx] as HTMLElement)?.focus();
                            } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                              event.preventDefault();
                              const prevIdx = (idx - 1 + options.length) % options.length;
                              setStoolConsistency(options[prevIdx]);
                              (event.currentTarget.querySelectorAll('[role="radio"]')[prevIdx] as HTMLElement)?.focus();
                            }
                          }}
                        >
                          {(['hard', 'normal', 'diarrhea'] as StoolConsistency[]).map((consistency) => {
                            const isSelected = stoolConsistency === consistency;
                            return (
                              <button
                                key={consistency}
                                type="button"
                                role="radio"
                                aria-checked={isSelected}
                                tabIndex={isSelected ? 0 : -1}
                                onClick={() => setStoolConsistency(consistency)}
                                className={`py-2.5 px-2 rounded-xl text-xs font-bold border transition-all text-center ${
                                  isSelected
                                    ? 'bg-indigo-600 border-indigo-500 text-white shadow ring-2 ring-indigo-400/40'
                                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800'
                                }`}
                              >
                                {t.potty[consistency as keyof typeof t.potty] || consistency}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Food Quantity Input */}
                {type === 'food' && (
                  <div className="pt-1">
                    <label htmlFor="quicklog-quantity-grams" className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                      {t.potty.quantity} <span className="normal-case">(g)</span>
                    </label>
                    <input
                      id="quicklog-quantity-grams"
                      type="text"
                      inputMode="decimal"
                      className="w-full bg-slate-950 border border-slate-800 text-slate-100 rounded-xl px-3.5 py-2.5 text-sm focus:border-indigo-500 focus-visible:ring-2 focus-visible:ring-indigo-400 outline-hidden transition-colors"
                      value={quantityGrams}
                      aria-invalid={gramsError ? true : undefined}
                      aria-describedby={gramsError ? 'quicklog-quantity-grams-error' : undefined}
                      onFocus={(event) => event.target.select()}
                      onChange={(event) => {
                        setQuantityGrams(event.target.value);
                        clearError('quantityGrams');
                      }}
                    />
                    {gramsError && <p id="quicklog-quantity-grams-error" role="alert" className={inputErrorClass}>{gramsError}</p>}
                  </div>
                )}

                {/* Weight Input */}
                {type === 'weight' && (
                  <div className="pt-1">
                    <label htmlFor="quicklog-weight-kg" className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                      {t.potty.weight} <span className="normal-case">({t.units.kg})</span>
                    </label>
                    <input
                      id="quicklog-weight-kg"
                      type="text"
                      inputMode="decimal"
                      className="w-full bg-slate-950 border border-slate-800 text-slate-100 rounded-xl px-3.5 py-2.5 text-sm focus:border-indigo-500 focus-visible:ring-2 focus-visible:ring-indigo-400 outline-hidden transition-colors"
                      value={weightKg}
                      aria-invalid={weightError ? true : undefined}
                      aria-describedby={weightError ? 'quicklog-weight-kg-error' : undefined}
                      onFocus={(event) => event.target.select()}
                      onChange={(event) => {
                        setWeightKg(event.target.value);
                        clearError('weightKg');
                      }}
                    />
                    {weightError && <p id="quicklog-weight-kg-error" role="alert" className={inputErrorClass}>{weightError}</p>}
                    <WeightHint lastWeighIn={lastWeighIn} neighbours={weighInNeighbours} typedText={weightKg} typedAt={timestamp} profile={profile} />
                  </div>
                )}

                {/* Medication Input */}
                {type === 'medication' && (
                  <div className="pt-1">
                    <label htmlFor="quicklog-medication-name" className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                      {t.potty.medication}
                    </label>
                    <input
                      id="quicklog-medication-name"
                      type="text"
                      maxLength={80}
                      className="w-full bg-slate-950 border border-slate-800 text-slate-100 rounded-xl px-3.5 py-2.5 text-sm focus:border-indigo-500 focus-visible:ring-2 focus-visible:ring-indigo-400 outline-hidden transition-colors"
                      value={medicationName}
                      aria-invalid={medicationError ? true : undefined}
                      aria-describedby={medicationError ? 'quicklog-medication-name-error' : undefined}
                      onChange={(event) => {
                        setMedicationName(event.target.value);
                        clearError('medicationName');
                      }}
                    />
                    {medicationError && <p id="quicklog-medication-name-error" role="alert" className={inputErrorClass}>{medicationError}</p>}
                    {/* Logged here, an antiparasitic gets no next date and leaves its "À faire" line due: the passport schedules it */}
                    {getProductTreatment({ type: 'deworming', name: medicationName }) && (
                      <div className="mt-1.5 text-xs text-slate-400">
                        <p>{t.health.logInPassport}</p>
                        {onOpenHealthPassport && (
                          <button type="button" onClick={onOpenHealthPassport} className="min-h-11 font-semibold text-indigo-300 hover:text-indigo-200 underline">
                            {t.nav.carnetDeSante}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Date & Time Input (Full Width, System Native Picker) */}
                <div className="pt-1">
                  <label htmlFor="quicklog-timestamp" className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-indigo-400" />
                    <span>{t.potty.dateAndTime}</span>
                  </label>
                  <input
                    id="quicklog-timestamp"
                    type="datetime-local"
                    className="w-full bg-slate-950 border border-slate-800 text-slate-100 rounded-xl px-3.5 py-2.5 text-xs focus:border-indigo-500 focus-visible:ring-2 focus-visible:ring-indigo-400 outline-hidden transition-colors cursor-pointer hover:bg-slate-900"
                    value={timestamp}
                    aria-invalid={timestampError ? true : undefined}
                    aria-describedby={timestampError ? 'quicklog-timestamp-error' : undefined}
                    onChange={(event) => {
                      setTimestamp(event.target.value);
                      clearError('timestamp');
                    }}
                  />
                  {timestampError && <p id="quicklog-timestamp-error" role="alert" className={inputErrorClass}>{timestampError}</p>}
                </div>

                {/* Notes Input */}
                <div>
                  <label htmlFor="quicklog-notes" className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-indigo-400" />
                    <span>{t.potty.notes}</span>
                  </label>
                  <input
                    id="quicklog-notes"
                    type="text"
                    maxLength={2000}
                    className="w-full bg-slate-950 border border-slate-800 text-slate-100 rounded-xl px-3.5 py-2.5 text-xs focus:border-indigo-500 focus-visible:ring-2 focus-visible:ring-indigo-400 outline-hidden transition-colors"
                    placeholder={t.potty.notesPlaceholder}
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                  />
                </div>

                <p id="quicklog-logged-by" className="text-xs text-slate-400">
                  {t.potty.loggedBy.replace('{name}', loggedBy)}
                </p>
                {isSaveFailed && <p role="alert" className={inputErrorClass}>{t.potty.saveFailed}</p>}
              </form>
            </Modal.Body>

            {/* Footer Actions */}
            <Modal.Footer className="mt-0 gap-3 p-5 border-t border-slate-800/80 bg-slate-900/60">
              <button
                type="button"
                onClick={onClose}
                className="min-h-11 px-4 rounded-xl border border-slate-800 text-slate-300 font-bold text-xs hover:bg-slate-800 hover:text-white transition-colors"
              >
                {t.potty.cancel}
              </button>
              <button
                type="submit"
                form="quicklog-form"
                disabled={isSaving}
                aria-busy={isSaving || undefined}
                className="min-h-11 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-lg shadow-indigo-600/30 transition-all disabled:opacity-60"
              >
                {isSaving ? t.potty.saving : isEditMode ? t.potty.saveChanges : t.potty.saveLog}
              </button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
};
