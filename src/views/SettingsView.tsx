import React, { useState } from 'react';
import type { PuppyProfile, Caretaker, UserAccount } from '../types';
import { Settings, Dog, Users, Shield, ArrowLeft } from 'lucide-react';
import { PageHeader } from '../components/common/PageHeader';
import { PrivacyPolicyModal } from '../components/PrivacyPolicyModal';
import { TermsOfServiceModal } from '../components/TermsOfServiceModal';
import { PuppiesView } from './PuppiesView';
import { HouseholdView } from './HouseholdView';
import { AdminView } from './AdminView';
import { useI18n } from '../i18n';

interface SettingsViewProps {
  user: UserAccount;
  puppies: PuppyProfile[];
  activePuppyId: string;
  onSelectPuppy: (id: string) => void;
  onAddPuppy: (puppy: PuppyProfile) => Promise<boolean>;
  onUpdatePuppy: (puppy: PuppyProfile) => Promise<boolean>;
  onDeletePuppy: (id: string) => void;
  deletedPuppies: PuppyProfile[];
  onRestorePuppy: (id: string) => void;
  caretakers: Caretaker[];
  onAddCaretaker: (caretaker: Caretaker) => void;
  onUpdateCaretaker: (id: string, updatedFields: Partial<Caretaker>) => void;
  onDeleteCaretaker: (id: string) => void;
  onDeleteMyAccount: () => void;
  onBackToDashboard?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  puppies,
  activePuppyId,
  onSelectPuppy,
  onAddPuppy,
  onUpdatePuppy,
  onDeletePuppy,
  deletedPuppies,
  onRestorePuppy,
  caretakers,
  onAddCaretaker,
  onUpdateCaretaker,
  onDeleteCaretaker,
  onDeleteMyAccount,
  onBackToDashboard,
}) => {
  const { t } = useI18n();
  // The owner is the session whose role is SuperAdmin: the browser never knows the owner's email
  const isSuperAdmin = user.role === 'SuperAdmin';
  // The owner and the household's Admin delete dogs and badges; the server refuses members
  const canDelete = isSuperAdmin || user.role === 'Admin';
  const [selectedTab, setSelectedTab] = useState<'dogs' | 'household' | 'admin'>('dogs');
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [isTermsOpen, setIsTermsOpen] = useState(false);

  return (
    <div className="space-y-4 sm:space-y-6 w-full pb-12">
      {/* Top Navigation Bar */}
      {onBackToDashboard && (
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex items-center gap-1.5 min-h-11 px-3 sm:px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white text-xs font-bold transition-all shadow-sm group"
          >
            <ArrowLeft className="w-4 h-4 text-indigo-400 group-hover:-translate-x-0.5 transition-transform" />
            <span>{t.nav.backToDashboard}</span>
          </button>
        </div>
      )}

      {/* Header Banner */}
      <PageHeader
        level={1}
        icon={Settings}
        title={t.nav.settings}
        subtitle={t.household.manageSettingsSubtitle}
      />

      {/* Full Page Navigation Tabs */}
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 border-b border-slate-800 pb-3">
        <button
          type="button"
          onClick={() => setSelectedTab('dogs')}
          aria-pressed={selectedTab === 'dogs'}
          className={`flex items-center justify-center sm:justify-start gap-2 min-h-11 px-3 sm:px-4 rounded-xl font-bold text-xs transition-all ${
            selectedTab === 'dogs'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
              : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800'
          }`}
        >
          <Dog className="w-4 h-4 text-indigo-400 shrink-0" />
          <span className="truncate">{t.settings.dogProfiles} ({puppies.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSelectedTab('household')}
          aria-pressed={selectedTab === 'household'}
          className={`flex items-center justify-center sm:justify-start gap-2 min-h-11 px-3 sm:px-4 rounded-xl font-bold text-xs transition-all ${
            selectedTab === 'household'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
              : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800'
          }`}
        >
          <Users className="w-4 h-4 text-purple-400 shrink-0" />
          <span className="truncate">{t.settings.householdMembers} ({caretakers.length})</span>
        </button>

        {isSuperAdmin && (
          <button
            type="button"
            onClick={() => setSelectedTab('admin')}
            aria-pressed={selectedTab === 'admin'}
            className={`col-span-2 sm:col-span-1 flex items-center justify-center sm:justify-start gap-2 min-h-11 px-3 sm:px-4 rounded-xl font-bold text-xs transition-all ${
              selectedTab === 'admin'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800'
            }`}
          >
            <Shield className="w-4 h-4 text-red-400 shrink-0" />
            <span className="truncate">{t.settings.superAdminPanel}</span>
          </button>
        )}
      </div>

      {/* Tab Panels */}
      <div className="pt-2">
        {selectedTab === 'dogs' && (
          <PuppiesView
            puppies={puppies}
            activePuppyId={activePuppyId}
            onSelectPuppy={onSelectPuppy}
            onAddPuppy={onAddPuppy}
            onUpdatePuppy={onUpdatePuppy}
            onDeletePuppy={onDeletePuppy}
            canDelete={canDelete}
            deletedPuppies={deletedPuppies}
            onRestorePuppy={onRestorePuppy}
          />
        )}

        {selectedTab === 'household' && (
          <HouseholdView
            caretakers={caretakers}
            user={user}
            onAddCaretaker={onAddCaretaker}
            onUpdateCaretaker={onUpdateCaretaker}
            onDeleteCaretaker={onDeleteCaretaker}
            onDeleteMyAccount={onDeleteMyAccount}
          />
        )}

        {selectedTab === 'admin' && isSuperAdmin && (
          <AdminView currentUserEmail={user.email} caretakers={caretakers} onAddCaretaker={onAddCaretaker} />
        )}
      </div>

      {/* The lock screen's legal links, once signed in too: the same translated popups */}
      <div className="flex items-center justify-center gap-4 text-xs text-slate-400 font-medium">
        <a
          href="/privacy"
          onClick={(event) => {
            event.preventDefault();
            setIsPrivacyOpen(true);
          }}
          className="min-h-11 inline-flex items-center underline underline-offset-2 hover:text-indigo-300"
        >
          {t.auth.privacyPolicy}
        </a>
        <span aria-hidden="true">•</span>
        <a
          href="/terms"
          onClick={(event) => {
            event.preventDefault();
            setIsTermsOpen(true);
          }}
          className="min-h-11 inline-flex items-center underline underline-offset-2 hover:text-indigo-300"
        >
          {t.auth.termsOfService}
        </a>
      </div>
      <PrivacyPolicyModal isOpen={isPrivacyOpen} onClose={() => setIsPrivacyOpen(false)} />
      <TermsOfServiceModal isOpen={isTermsOpen} onClose={() => setIsTermsOpen(false)} />
    </div>
  );
};
