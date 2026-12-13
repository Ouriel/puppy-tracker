import React, { useState } from 'react';
import type { PuppyProfile } from '../types';
import { Dog, Plus, Trash2, Pencil, Utensils, Calendar, RotateCcw, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { formatBreedName, DOG_BREEDS } from '../data/breedsCatalog';
import { BREEDS_WITH_TYPED_ADULT_WEIGHT, NEW_DOG_FORM, buildDogPayload, dogFormFromProfile, validateDogForm, type DogForm, type DogFormError } from '../utils/dogForm';
import { formatLocalDate, formatShortDate } from '../utils/date';
import { getRecommendedMealsPerDay } from '../utils/predictions';
import { formatGrams, formatKg, getExpectedAdultWeight } from '../utils/weight';
import { Card, Button, Input, Select, ListBox, ListBoxItem, Chip } from '@heroui/react';
import { ConfirmationModal } from '../components/common/ConfirmationModal';
import { PageHeader } from '../components/common/PageHeader';

const inputErrorClass = 'mt-1.5 text-xs font-semibold text-red-400';

// The box each error is about, focused when it is the first one left
const FIELD_IDS: Record<DogFormError['field'], string> = {
  name: 'dog-name',
  breed: 'dog-breed',
  expectedAdultWeightKg: 'dog-adult-weight',
  birthDate: 'dog-birth-date',
  dailyFoodGramGoal: 'dog-food-goal',
  targetMealsPerDay: 'dog-meals-per-day',
};

interface PuppiesViewProps {
  puppies: PuppyProfile[];
  activePuppyId: string;
  onSelectPuppy: (id: string) => void;
  onAddPuppy: (puppy: PuppyProfile) => Promise<boolean>;
  onUpdatePuppy: (puppy: PuppyProfile) => Promise<boolean>;
  onDeletePuppy: (id: string) => void;
  canDelete: boolean; // the owner or the household's Admin: the server refuses a member's delete
  deletedPuppies: PuppyProfile[]; // only the owner and the household's Admin get any from the server
  onRestorePuppy: (id: string) => void;
}

const DogGenderAndWeightFields: React.FC<{
  breed: string;
  gender?: 'female' | 'male';
  expectedWeightKg: string;
  weightError: string | null;
  onChange: (patch: { gender?: 'female' | 'male'; expectedAdultWeightKg?: string }) => void;
  t: ReturnType<typeof useI18n>['t'];
}> = ({ breed, gender, expectedWeightKg, weightError, onChange, t }) => {
  const { lang } = useI18n();
  const isCustomOrMixed = BREEDS_WITH_TYPED_ADULT_WEIGHT.includes(breed);

  const standardWeight = getExpectedAdultWeight(breed, gender);

  return (
    <>
      <div>
        <label className="block text-xs font-semibold text-slate-400 mb-1">{t.puppies.sex}</label>
        <div className="grid grid-cols-2 gap-2">
          {(['female', 'male'] as const).map((sex) => (
            <button
              key={sex}
              type="button"
              aria-pressed={gender === sex}
              onClick={() => onChange({ gender: gender === sex ? undefined : sex })}
              className={`min-h-11 px-3 rounded-xl text-xs font-bold border transition-colors flex items-center justify-center gap-1.5 ${
                gender === sex
                  ? sex === 'female'
                    ? 'bg-pink-950/60 border-pink-500 text-pink-300 ring-2 ring-pink-500/20'
                    : 'bg-blue-950/60 border-blue-500 text-blue-300 ring-2 ring-blue-500/20'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>{sex === 'female' ? '♀' : '♂'}</span>
              <span>{sex === 'female' ? t.puppies.female : t.puppies.male}</span>
            </button>
          ))}
        </div>
        {!isCustomOrMixed && breed && (
          <p className="text-xs text-slate-400 mt-1.5 flex items-center gap-1">
            <span>{t.puppies.standardAdultWeight}{t.common.colon}</span>
            <span className="font-semibold text-slate-200">~{formatKg(standardWeight, lang)}</span>
          </p>
        )}
      </div>

      {isCustomOrMixed && (
        <div>
          <label htmlFor="dog-adult-weight" className="block text-xs font-semibold text-slate-400 mb-1">
            {t.puppies.expectedAdultWeight} (kg)
          </label>
          {/* Text, not a number box: a French keyboard types "8,5", which Chromium read as 85 and Safari as nothing */}
          <Input
            id="dog-adult-weight"
            type="text"
            inputMode="decimal"
            placeholder={t.puppies.adultWeightPlaceholder}
            className="bg-slate-950 border-slate-800 text-slate-100"
            value={expectedWeightKg}
            onChange={(event) => onChange({ expectedAdultWeightKg: event.target.value })}
            aria-invalid={weightError ? true : undefined}
            aria-describedby={weightError ? 'dog-adult-weight-error' : undefined}
          />
          {weightError && <p id="dog-adult-weight-error" role="alert" className={inputErrorClass}>{weightError}</p>}
          <p className="text-xs text-slate-400 mt-1">{t.puppies.expectedWeightHint}</p>
        </div>
      )}
    </>
  );
};

export const PuppiesView: React.FC<PuppiesViewProps> = ({
  puppies,
  activePuppyId,
  onSelectPuppy,
  onAddPuppy,
  onUpdatePuppy,
  onDeletePuppy,
  canDelete,
  deletedPuppies,
  onRestorePuppy,
}) => {
  const { t, lang } = useI18n();
  // No dog yet (the first day): the add form is open at once
  const [isAdding, setIsAdding] = useState(puppies.length === 0);
  const [editingPuppy, setEditingPuppy] = useState<PuppyProfile | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{id: string; type: string} | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [formData, setFormData] = useState<DogForm>(NEW_DOG_FORM);
  // Errors show from the first Save on, then follow what is typed (a fixed box loses its error at once)
  const [hasTriedSave, setHasTriedSave] = useState(false);

  const resetForm = () => {
    setFormData(NEW_DOG_FORM);
    setHasTriedSave(false);
    setIsAdding(false);
    setEditingPuppy(null);
  };

  // Always blank, even when pressed while a dog is being edited
  const handleStartAdd = () => {
    setFormData(NEW_DOG_FORM);
    setHasTriedSave(false);
    setEditingPuppy(null);
    setIsAdding(true);
  };

  const handleStartEdit = (puppy: PuppyProfile) => {
    setIsAdding(false);
    setEditingPuppy(puppy);
    setFormData(dogFormFromProfile(puppy));
    setHasTriedSave(false);
  };

  // A new dog's meals per day follow its age (4 / 3 / 2, as the engine assumes), still editable; a stored dog keeps its own.
  const handleBirthDateChange = (birthDate: string) => {
    setFormData((previous) => ({
      ...previous,
      birthDate,
      ...(isAdding && birthDate ? { targetMealsPerDay: String(getRecommendedMealsPerDay(birthDate)) } : {}),
    }));
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    // Checked before sending, so a refusal never costs what was typed; every error at once, the focus on the first
    const errors = validateDogForm(formData, formatLocalDate());
    setHasTriedSave(true);
    if (errors.length > 0) {
      document.getElementById(FIELD_IDS[errors[0].field])?.focus();
      return;
    }

    const puppyData = buildDogPayload(formData, editingPuppy ?? undefined);
    setIsSaving(true);
    const isSaved = editingPuppy
      ? await onUpdatePuppy({ ...editingPuppy, ...puppyData })
      : await onAddPuppy({ id: `pup-${Date.now()}`, ...puppyData });
    setIsSaving(false);
    // Refused by the server: keep the form open with what was typed (the toast says why)
    if (isSaved) resetForm();
  };

  const formErrors = hasTriedSave ? validateDogForm(formData, formatLocalDate()) : [];
  const errorFor = (field: DogFormError['field']) => {
    const error = formErrors.find((item) => item.field === field);
    return error ? t.puppies[error.messageKey] : null;
  };
  const nameError = errorFor('name');
  const breedError = errorFor('breed');
  const adultWeightError = errorFor('expectedAdultWeightKg');
  const birthDateError = errorFor('birthDate');
  const goalError = errorFor('dailyFoodGramGoal');
  const mealsError = errorFor('targetMealsPerDay');
  const mealsText = (count: number) => `${count} ${count === 1 ? t.puppies.meal : t.puppies.meals}`;

  // The add and edit forms show the same fields (only one form is open at a time).
  const formFields = (
    <>
      <div>
        <label htmlFor="dog-name" className="block text-xs font-semibold text-slate-400 mb-1">{t.puppies.dogName}</label>
        <Input
          id="dog-name"
          type="text"
          placeholder={t.puppies.namePlaceholder}
          className="bg-slate-950 border-slate-800 text-slate-100"
          maxLength={80}
          value={formData.name}
          onChange={(event) => setFormData((previous) => ({ ...previous, name: event.target.value }))}
          required
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? 'dog-name-error' : undefined}
        />
        {nameError && <p id="dog-name-error" role="alert" className={inputErrorClass}>{nameError}</p>}
      </div>

      <div>
        <label className="block text-xs font-semibold text-slate-400 mb-1">{t.puppies.breed}</label>
        <Select
          value={formData.breed || null}
          onChange={(value) => setFormData((previous) => ({ ...previous, breed: (value as string | null) ?? '' }))}
          placeholder={t.puppies.chooseBreed}
          aria-label={t.puppies.breed}
          isInvalid={!!breedError}
          aria-describedby={breedError ? 'dog-breed-error' : undefined}
        >
          <Select.Trigger id={FIELD_IDS.breed} className="bg-slate-950 border-slate-800 text-slate-100">
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover className="bg-slate-900 border-slate-800 text-slate-100 max-h-60 overflow-y-auto">
            <ListBox>
              {DOG_BREEDS.map((breedOption) => (
                <ListBoxItem key={breedOption} id={breedOption} textValue={formatBreedName(breedOption, lang)}>
                  {formatBreedName(breedOption, lang)}
                </ListBoxItem>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>

        {formData.breed === 'Other' && (
          <Input
            id="dog-custom-breed"
            type="text"
            placeholder={t.puppies.specifyCustomBreed}
            maxLength={80}
            value={formData.customBreed}
            onChange={(event) => setFormData((previous) => ({ ...previous, customBreed: event.target.value }))}
            className="mt-2 bg-slate-950 border-slate-800 text-slate-100"
          />
        )}
        {breedError && <p id="dog-breed-error" role="alert" className={inputErrorClass}>{breedError}</p>}
      </div>

      <DogGenderAndWeightFields
        breed={formData.breed}
        gender={formData.gender}
        expectedWeightKg={formData.expectedAdultWeightKg}
        weightError={adultWeightError}
        onChange={(patch) => setFormData((previous) => ({ ...previous, ...patch }))}
        t={t}
      />

      <div>
        <label htmlFor="dog-birth-date" className="block text-xs font-semibold text-slate-400 mb-1">{t.puppies.birthDate}</label>
        <Input
          id="dog-birth-date"
          type="date"
          className="bg-slate-950 border-slate-800 text-slate-100"
          max={formatLocalDate()}
          value={formData.birthDate}
          onChange={(event) => handleBirthDateChange(event.target.value)}
          required
          aria-invalid={birthDateError ? true : undefined}
          aria-describedby={birthDateError ? 'dog-birth-date-error' : undefined}
        />
        {birthDateError && <p id="dog-birth-date-error" role="alert" className={inputErrorClass}>{birthDateError}</p>}
      </div>

      <div>
        <label htmlFor="dog-food-goal" className="block text-xs font-semibold text-slate-400 mb-1">{t.puppies.foodGramGoal}</label>
        {formData.hasGramGoal && (
          <Input
            id="dog-food-goal"
            type="number"
            inputMode="numeric"
            min="10"
            max="2000"
            className="bg-slate-950 border-slate-800 text-slate-100"
            value={formData.dailyFoodGramGoal}
            onChange={(event) => setFormData((previous) => ({ ...previous, dailyFoodGramGoal: event.target.value }))}
            aria-invalid={goalError ? true : undefined}
            aria-describedby={goalError ? 'dog-food-goal-error' : undefined}
          />
        )}
        <label className="mt-1.5 flex items-center gap-2 text-xs text-slate-300">
          <input
            id="dog-no-gram-goal"
            type="checkbox"
            className="accent-indigo-500"
            checked={!formData.hasGramGoal}
            onChange={(event) => setFormData((previous) => ({ ...previous, hasGramGoal: !event.target.checked }))}
          />
          {t.puppies.noGramGoal}
        </label>
        {goalError && <p id="dog-food-goal-error" role="alert" className={inputErrorClass}>{goalError}</p>}
      </div>

      <div>
        <label htmlFor="dog-meals-per-day" className="block text-xs font-semibold text-slate-400 mb-1">{t.dashboard.targetMealsPerDay}</label>
        <Input
          id="dog-meals-per-day"
          type="number"
          min="1"
          max="6"
          className="bg-slate-950 border-slate-800 text-slate-100"
          inputMode="numeric"
          value={formData.targetMealsPerDay}
          onChange={(event) => setFormData((previous) => ({ ...previous, targetMealsPerDay: event.target.value }))}
          aria-invalid={mealsError ? true : undefined}
          aria-describedby={mealsError ? 'dog-meals-per-day-error' : undefined}
        />
        {mealsError && <p id="dog-meals-per-day-error" role="alert" className={inputErrorClass}>{mealsError}</p>}
      </div>

      <div>
        <label htmlFor="dog-notes" className="block text-xs font-semibold text-slate-400 mb-1">{t.potty.notes}</label>
        <Input
          id="dog-notes"
          type="text"
          placeholder={t.puppies.notesPlaceholder}
          className="bg-slate-950 border-slate-800 text-slate-100"
          maxLength={2000}
          value={formData.notes}
          onChange={(event) => setFormData((previous) => ({ ...previous, notes: event.target.value }))}
        />
      </div>
    </>
  );

  return (
    <div className="space-y-6 w-full">
      {/* Header */}
      <PageHeader
        icon={Dog}
        title={t.puppies.title}
        subtitle={t.puppies.subtitle}
        action={
          <Button
            variant="primary"
            size="sm"
            onPress={isAdding ? resetForm : handleStartAdd}
            className="min-h-11 font-bold text-xs shadow-sm"
          >
            {isAdding ? <X className="w-4 h-4 mr-1 inline" /> : <Plus className="w-4 h-4 mr-1 inline" />}
            {isAdding ? t.potty.cancel : t.puppies.addDog}
          </Button>
        }
      />

      {/* Add Dog Form */}
      {isAdding && (
        <Card className="bg-slate-900 border-slate-800 text-slate-100">
          <form onSubmit={handleSubmit} noValidate>
            <Card.Header className="p-4 sm:p-6 pb-0">
              <Card.Title className="text-white font-bold text-sm sm:text-base">{t.puppies.registerNewDog}</Card.Title>
            </Card.Header>
            <Card.Content className="p-4 sm:p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {formFields}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  variant="tertiary"
                  onPress={resetForm}
                  className="min-h-11"
                >
                  {t.potty.cancel}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  isDisabled={isSaving}
                  className="min-h-11"
                >
                  {t.puppies.savePuppyProfile}
                </Button>
              </div>
            </Card.Content>
          </form>
        </Card>
      )}

      {/* Puppies Grid */}
      {puppies.length === 0 ? (
        // The add form, open at once with no dog, replaces this card
        !isAdding && (
          <Card className="bg-slate-900 border-slate-800 border-dashed p-10 text-center text-slate-100">
            <Card.Content className="space-y-3">
              <Dog className="w-12 h-12 text-slate-600 mx-auto" />
              <h3 className="text-base font-bold text-slate-200">
                {t.puppies.noDogsInHousehold}
              </h3>
              <p className="text-xs text-slate-400 max-w-sm mx-auto">
                {t.puppies.clickAddDogAbove}
              </p>
            </Card.Content>
          </Card>
        )
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {puppies.map((puppy) => {
            const isActive = puppy.id === activePuppyId;
            const isEditingThis = editingPuppy?.id === puppy.id;

            if (isEditingThis) {
              return (
                <Card key={puppy.id} className="bg-slate-900 border-indigo-500/80 text-slate-100 ring-2 ring-indigo-500/20">
                  <Card.Content className="p-5 space-y-4">
                    <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                      <h3 className="text-sm font-bold text-white flex items-center gap-2">
                        <Pencil className="w-4 h-4 text-indigo-400" />
                        <span>{t.puppies.editProfileTitle.replace('{name}', puppy.name)}</span>
                      </h3>
                    </div>

                    <form onSubmit={handleSubmit} noValidate className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {formFields}
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-2">
                        <Button
                          size="sm"
                          type="button"
                          onPress={resetForm}
                          className="min-h-11 bg-slate-950 border border-slate-800 text-slate-300 font-bold"
                        >
                          {t.potty.cancel}
                        </Button>
                        <Button
                          size="sm"
                          type="submit"
                          variant="primary"
                          isDisabled={isSaving}
                          className="min-h-11"
                        >
                          {t.puppies.updateProfile}
                        </Button>
                      </div>
                    </form>
                  </Card.Content>
                </Card>
              );
            }

            return (
              <Card
                key={puppy.id}
                className={`bg-slate-900 border-slate-800 text-slate-100 ${
                  isActive ? 'border-indigo-500/80 ring-2 ring-indigo-500/20' : ''
                }`}
              >
                <Card.Content className="p-3.5 sm:p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {puppy.avatarUrl ? (
                        <img
                          src={puppy.avatarUrl}
                          alt={puppy.name}
                          className="w-12 h-12 sm:w-14 sm:h-14 rounded-full object-cover ring-2 ring-indigo-500/50 shadow shrink-0"
                        />
                      ) : (
                        // No photo: the dog's initial (the cocker mascot looked like every dog's photo)
                        <div
                          id={`dog-avatar-${puppy.id}`}
                          aria-hidden="true"
                          className="w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center bg-gradient-to-br from-indigo-500 to-purple-600 text-white text-lg font-black ring-2 ring-indigo-500/50 shadow shrink-0"
                        >
                          {puppy.name.charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-base sm:text-lg font-bold text-white truncate">{puppy.name}</h3>
                          {puppy.gender && (
                            <span className={`text-xs font-bold ${puppy.gender === 'female' ? 'text-pink-400' : 'text-blue-400'}`}>
                              {puppy.gender === 'female' ? '♀' : '♂'}
                            </span>
                          )}
                          {isActive && (
                            <Chip color="success" variant="soft" size="sm">
                              {t.puppies.active}
                            </Chip>
                          )}
                        </div>
                        <p className="text-xs text-slate-400 truncate">{formatBreedName(puppy.breed, lang)}</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-1.5 pt-2 sm:pt-0 border-t border-slate-800/60 sm:border-t-0 shrink-0">
                      {!isActive && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onPress={() => onSelectPuppy(puppy.id)}
                          className="min-h-11 font-bold text-xs"
                        >
                          {t.puppies.select}
                        </Button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleStartEdit(puppy)}
                        aria-label={t.common.editItem.replace('{item}', puppy.name)}
                        className="p-2 min-h-11 min-w-11 flex items-center justify-center text-slate-400 hover:text-indigo-300 hover:bg-slate-800 rounded-xl border border-slate-800 bg-slate-950 transition-colors"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>

                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete({ id: puppy.id, type: 'dog' })}
                          aria-label={t.common.deleteItem.replace('{item}', puppy.name)}
                          className="p-2 min-h-11 min-w-11 flex items-center justify-center text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded-xl border border-slate-800 bg-slate-950 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-slate-950/60 p-2.5 sm:p-3 rounded-xl border border-slate-800">
                    <div className="flex items-center gap-2">
                      <Utensils className="w-4 h-4 text-purple-400 shrink-0" />
                      <div>
                        <div className="text-xs text-slate-400 font-semibold">
                          {puppy.dailyFoodGramGoal > 0 ? t.puppies.foodGramGoal : t.puppies.mealsPerDay}
                        </div>
                        <div className="font-bold text-slate-200">
                          {puppy.dailyFoodGramGoal > 0
                            ? `${formatGrams(puppy.dailyFoodGramGoal, lang)} (${mealsText(puppy.targetMealsPerDay || 3)})`
                            : mealsText(puppy.targetMealsPerDay || 3)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-indigo-400 shrink-0" />
                      <div>
                        <div className="text-xs text-slate-400 font-semibold">{t.puppies.birthDate}</div>
                        <div className="font-bold text-slate-200">{puppy.birthDate ? formatShortDate(puppy.birthDate, lang) : t.puppies.unknownDate}</div>
                      </div>
                    </div>
                  </div>

                  {puppy.notes && (
                    <p className="text-xs text-slate-400 italic break-words">{puppy.notes}</p>
                  )}
                </Card.Content>
              </Card>
            );
          })}
        </div>
      )}

      {/* Deleted dogs: hidden for everyone, with their logs and records kept; the owner or the Admin restores one here */}
      {deletedPuppies.length > 0 && (
        <Card className="bg-slate-900 border-slate-800 text-slate-100">
          <Card.Content className="p-3.5 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-300 flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-slate-500" />
              {t.puppies.deletedDogs}
            </h3>
            <ul className="space-y-2">
              {deletedPuppies.map((puppy) => (
                <li key={puppy.id} className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-slate-800 bg-slate-950/60">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-200 truncate">{puppy.name}</p>
                    <p className="text-xs text-slate-400 truncate">{formatBreedName(puppy.breed, lang)}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`${t.puppies.restoreDog} ${puppy.name}`}
                    onPress={() => onRestorePuppy(puppy.id)}
                    className="min-h-11 font-bold text-xs shrink-0"
                  >
                    <RotateCcw className="w-4 h-4 mr-1 inline" />
                    {t.puppies.restoreDog}
                  </Button>
                </li>
              ))}
            </ul>
          </Card.Content>
        </Card>
      )}

      <ConfirmationModal
        isOpen={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (confirmDelete) onDeletePuppy(confirmDelete.id);
        }}
        title={t.puppies.deleteDogTitle}
        message={t.puppies.deleteDogMessage}
      />
    </div>
  );
};
