/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { AlertCircle, X } from 'lucide-react';
import { TicketTracker } from './components/TicketTracker';
import { VoiceRecorderDesk } from './components/VoiceRecorderDesk';
import { auth, googleProvider } from './firebase';
import {
  createVoiceGrievance,
  ensureUserProfile,
  subscribeToUserGrievances,
  updateUserLanguagePreference,
} from './lib/grievanceService';
import {
  GrievanceRecord,
  SUPPORTED_LANGUAGES,
  SupportedLanguage,
  VoiceAnalysisResult,
} from './types/grievance';

const DEPARTMENT_ROUTING_GUIDE = [
  {
    category: 'Water & Drainage',
    department: 'Jal Board & Stormwater Wing',
    examples: 'Burst pipes, low pressure, sewer overflow, open manholes',
  },
  {
    category: 'Streetlights & Power',
    department: 'Municipal Electrical Distribution',
    examples: 'Dark streets, flickering poles, exposed wires, transformer fault',
  },
  {
    category: 'Roads & Potholes',
    department: 'Public Works Department (PWD)',
    examples: 'Deep potholes, broken footpaths, waterlogged crossings',
  },
  {
    category: 'Sanitation & Waste',
    department: 'Swachh Sanitation Cell',
    examples: 'Missed garbage van, blocked drains, overflowing community bins',
  },
  {
    category: 'Public Transport',
    department: 'City Bus & Traffic Authority',
    examples: 'Damaged bus shelters, broken signals, missing route boards',
  },
  {
    category: 'Civic Documents',
    department: 'Ward Seva Kendra',
    examples: 'Ration card update, birth certificate, property tax receipt',
  },
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [preferredLanguage, setPreferredLanguage] = useState<SupportedLanguage | 'Auto'>('Auto');
  const [grievances, setGrievances] = useState<GrievanceRecord[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);

      if (currentUser) {
        try {
          const profile = await ensureUserProfile(
            currentUser,
            preferredLanguage === 'Auto' ? 'Hindi' : preferredLanguage,
          );
          if (SUPPORTED_LANGUAGES.includes(profile.preferredLanguage)) {
            setPreferredLanguage(profile.preferredLanguage);
          }
        } catch (err) {
          setBannerError(err instanceof Error ? err.message : 'Could not load citizen profile.');
        }
      } else {
        setGrievances([]);
      }
    });

    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!authReady || !user) {
      setGrievances([]);
      setLoadingTickets(false);
      return;
    }

    setLoadingTickets(true);
    const unsub = subscribeToUserGrievances(
      user,
      (records) => {
        setGrievances(records);
        setLoadingTickets(false);
      },
      (err) => {
        setLoadingTickets(false);
        setBannerError(err.message);
      },
    );

    return () => unsub();
  }, [authReady, user]);

  const handleSignIn = useCallback(async (): Promise<User | null> => {
    setBannerError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      return cred.user;
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'Google sign-in was cancelled or blocked.',
      );
      return null;
    }
  }, []);

  const handleSignOut = async () => {
    setBannerError(null);
    await signOut(auth);
  };

  const handleLanguageChange = async (lang: SupportedLanguage | 'Auto') => {
    setPreferredLanguage(lang);
    if (user && lang !== 'Auto') {
      try {
        await updateUserLanguagePreference(user, lang);
      } catch {
        // Non-blocking preference sync
      }
    }
  };

  const handleSubmitTicket = async (
    analysis: VoiceAnalysisResult,
    overrides: { locationText: string; wardCode: string },
  ): Promise<{ ticketNumber: string } | null> => {
    setBannerError(null);
    let activeUser = user;
    if (!activeUser) {
      activeUser = await handleSignIn();
      if (!activeUser) {
        return null;
      }
      await ensureUserProfile(
        activeUser,
        preferredLanguage === 'Auto' ? 'Hindi' : preferredLanguage,
      );
    }

    const created = await createVoiceGrievance(activeUser, analysis, overrides);
    return { ticketNumber: created.ticketNumber };
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Three-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <a
            href="#voice-desk"
            className="text-xl font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-display"
          >
            JanVaani
          </a>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a
              href="#voice-desk"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Voice Desk
            </a>
            <a
              href="#my-tickets"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              My Tickets
            </a>
            <a
              href="#departments"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Departments
            </a>
          </nav>

          {/* Zone 3: Single primary auth action */}
          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign out ({user.displayName?.split(' ')[0] || 'Account'})
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="px-4 py-2 min-h-[40px] text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign in with Google
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-12">
        {bannerError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
          >
            <div className="flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{bannerError}</span>
            </div>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              className="p-1.5 rounded-lg hover:bg-red-100 cursor-pointer"
              aria-label="Dismiss error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div id="voice-desk" className="scroll-mt-20">
          <VoiceRecorderDesk
            preferredLanguage={preferredLanguage}
            onLanguageChange={handleLanguageChange}
            onSubmitTicket={handleSubmitTicket}
            isSignedIn={Boolean(user)}
          />
        </div>

        <div id="my-tickets" className="scroll-mt-20 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                Live Grievance Database
              </h2>
              <p className="text-sm text-slate-600">
                Synced in real time with Cloud Firestore. Track department routing, refine landmarks, or confirm resolution.
              </p>
            </div>
          </div>
          <TicketTracker
            user={user}
            grievances={grievances}
            loading={loadingTickets}
            onSignIn={handleSignIn}
            onError={(msg) => setBannerError(msg)}
          />
        </div>

        <section id="departments" className="scroll-mt-20 space-y-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              Automated Municipal Department Routing
            </h2>
            <p className="text-sm text-slate-600">
              Citizens never need to guess department codes or English form categories. Speaking naturally maps directly to the responsible civic cell.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200">
            {DEPARTMENT_ROUTING_GUIDE.map((item, idx) => (
              <div
                key={item.category}
                className={`p-5 space-y-1.5 ${idx >= 3 ? 'lg:border-t lg:border-slate-200' : ''} ${
                  idx >= 2 && idx < 3 ? 'md:border-t md:border-slate-200 lg:border-t-0' : ''
                }`}
              >
                <p className="text-xs font-medium text-blue-700">{item.department}</p>
                <h3 className="text-base font-semibold text-slate-900">{item.category}</h3>
                <p className="text-xs text-slate-600 leading-relaxed">{item.examples}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <span>JanVaani · Voice-First Civic Prototype for India</span>
          <span>Public Infrastructure &amp; Civic Services</span>
        </div>
      </footer>
    </div>
  );
}
