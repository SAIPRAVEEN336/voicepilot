import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  CIVIC_CATEGORIES,
  clampText,
  FIELD_LIMITS,
  generateTicketNumber,
  GrievanceRecord,
  GrievanceUpdateRecord,
  isValidFirestoreId,
  SUPPORTED_LANGUAGES,
  SupportedLanguage,
  TicketStatus,
  URGENCY_LEVELS,
  UserProfileRecord,
  VoiceAnalysisResult,
} from '../types/grievance';
import { handleFirestoreError, OperationType } from './firestoreError';

export const ADMIN_EMAIL = 'scc648778@gmail.com';

export function isAdminUser(user: User | null): boolean {
  return Boolean(user && user.emailVerified && user.email === ADMIN_EMAIL);
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) {
    return val.toMillis();
  }
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export async function ensureUserProfile(
  user: User,
  preferredLanguage: SupportedLanguage = 'Hindi',
): Promise<UserProfileRecord> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return {
        uid: user.uid,
        displayName: String(data.displayName || user.displayName || 'Citizen'),
        preferredLanguage: SUPPORTED_LANGUAGES.includes(data.preferredLanguage)
          ? data.preferredLanguage
          : preferredLanguage,
        defaultWard: typeof data.defaultWard === 'string' ? data.defaultWard : '',
      };
    }

    const safeName = clampText(user.displayName || user.email?.split('@')[0] || 'Citizen', 100, 'Citizen');
    const safeLang: SupportedLanguage = SUPPORTED_LANGUAGES.includes(preferredLanguage)
      ? preferredLanguage
      : 'Hindi';

    await setDoc(ref, {
      uid: user.uid,
      displayName: safeName,
      preferredLanguage: safeLang,
      defaultWard: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return {
      uid: user.uid,
      displayName: safeName,
      preferredLanguage: safeLang,
      defaultWard: '',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserLanguagePreference(
  user: User,
  preferredLanguage: SupportedLanguage,
): Promise<void> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    await updateDoc(ref, {
      preferredLanguage,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createVoiceGrievance(
  user: User,
  analysis: VoiceAnalysisResult,
  overrides?: { locationText?: string; wardCode?: string },
): Promise<GrievanceRecord> {
  const grievancesCol = collection(db, 'grievances');
  const grievanceRef = doc(grievancesCol);
  const grievanceId = grievanceRef.id;

  if (!isValidFirestoreId(grievanceId)) {
    throw new Error('Generated invalid grievance ID.');
  }

  const ticketNumber = generateTicketNumber();
  const safeCategory = CIVIC_CATEGORIES.includes(analysis.category)
    ? analysis.category
    : 'Roads & Potholes';
  const safeUrgency = URGENCY_LEVELS.includes(analysis.urgency) ? analysis.urgency : 'Normal';

  const payload = {
    ticketNumber,
    userId: user.uid,
    reporterName: clampText(user.displayName || user.email?.split('@')[0] || 'Citizen', FIELD_LIMITS.reporterName.max, 'Citizen'),
    title: clampText(analysis.title, FIELD_LIMITS.title.max, 'Civic Service Request'),
    transcript: clampText(analysis.transcript, FIELD_LIMITS.transcript.max, 'Voice grievance recorded.'),
    englishSummary: clampText(analysis.englishSummary, FIELD_LIMITS.englishSummary.max, 'Citizen reported a municipal issue by voice.'),
    spokenConfirmation: clampText(analysis.spokenConfirmation, FIELD_LIMITS.spokenConfirmation.max, 'Your grievance has been logged.'),
    detectedLanguage: clampText(analysis.detectedLanguage, FIELD_LIMITS.detectedLanguage.max, 'Hindi'),
    category: safeCategory,
    department: clampText(analysis.department, FIELD_LIMITS.department.max, 'Municipal Corporation Desk'),
    locationText: clampText(overrides?.locationText ?? analysis.locationText, FIELD_LIMITS.locationText.max, 'Ward locality'),
    wardCode: clampText(overrides?.wardCode ?? analysis.wardCode, FIELD_LIMITS.wardCode.max, 'General Ward'),
    urgency: safeUrgency,
    status: 'Submitted' as TicketStatus,
    resolutionNote: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const grievancePath = `grievances/${grievanceId}`;
  try {
    await setDoc(grievanceRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, grievancePath);
  }

  const updatesCol = collection(db, 'grievances', grievanceId, 'updates');
  const updateRef = doc(updatesCol);
  const updatePath = `grievances/${grievanceId}/updates/${updateRef.id}`;
  try {
    await setDoc(updateRef, {
      grievanceId,
      grievanceOwnerId: user.uid,
      authorId: user.uid,
      authorRole: 'Citizen',
      note: clampText(`Voice ticket filed in ${payload.detectedLanguage} and routed to ${payload.department}.`, FIELD_LIMITS.updateNote.max),
      statusSnapshot: 'Submitted',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, updatePath);
  }

  const now = Date.now();
  return {
    id: grievanceId,
    ...payload,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

export function subscribeToUserGrievances(
  user: User,
  onData: (records: GrievanceRecord[]) => void,
  onError: (err: Error) => void,
): () => void {
  const adminMode = isAdminUser(user);
  const grievancesRef = collection(db, 'grievances');
  const q = adminMode ? query(grievancesRef) : query(grievancesRef, where('userId', '==', user.uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: GrievanceRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ticketNumber: String(data.ticketNumber || ''),
          userId: String(data.userId || ''),
          reporterName: String(data.reporterName || 'Citizen'),
          title: String(data.title || 'Civic Ticket'),
          transcript: String(data.transcript || ''),
          englishSummary: String(data.englishSummary || ''),
          spokenConfirmation: String(data.spokenConfirmation || ''),
          detectedLanguage: String(data.detectedLanguage || 'Hindi'),
          category: CIVIC_CATEGORIES.includes(data.category) ? data.category : 'Roads & Potholes',
          department: String(data.department || 'Municipal Desk'),
          locationText: String(data.locationText || ''),
          wardCode: String(data.wardCode || 'General Ward'),
          urgency: URGENCY_LEVELS.includes(data.urgency) ? data.urgency : 'Normal',
          status: data.status || 'Submitted',
          resolutionNote: String(data.resolutionNote || ''),
          createdAtMs: toMillis(data.createdAt),
          updatedAtMs: toMillis(data.updatedAt),
        };
      });
      items.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'grievances');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export function subscribeToGrievanceUpdates(
  user: User,
  grievanceId: string,
  grievanceOwnerId: string,
  onData: (updates: GrievanceUpdateRecord[]) => void,
  onError: (err: Error) => void,
): () => void {
  const adminMode = isAdminUser(user);
  const updatesRef = collection(db, 'grievances', grievanceId, 'updates');
  const q = adminMode
    ? query(updatesRef, where('grievanceId', '==', grievanceId))
    : query(
        updatesRef,
        where('grievanceId', '==', grievanceId),
        where('grievanceOwnerId', '==', grievanceOwnerId),
      );

  return onSnapshot(
    q,
    (snapshot) => {
      const entries: GrievanceUpdateRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          grievanceId: String(data.grievanceId || grievanceId),
          grievanceOwnerId: String(data.grievanceOwnerId || grievanceOwnerId),
          authorId: String(data.authorId || ''),
          authorRole: data.authorRole === 'Ward Officer' ? 'Ward Officer' : 'Citizen',
          note: String(data.note || ''),
          statusSnapshot: data.statusSnapshot || 'Submitted',
          createdAtMs: toMillis(data.createdAt),
        };
      });
      entries.sort((a, b) => a.createdAtMs - b.createdAtMs);
      onData(entries);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, `grievances/${grievanceId}/updates`);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function updateGrievanceLocation(
  grievanceId: string,
  locationText: string,
  wardCode: string,
): Promise<void> {
  const path = `grievances/${grievanceId}`;
  try {
    await updateDoc(doc(db, 'grievances', grievanceId), {
      locationText: clampText(locationText, FIELD_LIMITS.locationText.max, 'Ward locality'),
      wardCode: clampText(wardCode, FIELD_LIMITS.wardCode.max, 'General Ward'),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function confirmCitizenResolution(
  user: User,
  grievance: GrievanceRecord,
  resolutionNote: string,
): Promise<void> {
  const path = `grievances/${grievance.id}`;
  const note = clampText(
    resolutionNote || 'Issue confirmed resolved by citizen.',
    FIELD_LIMITS.resolutionNote.max,
    'Confirmed resolved by citizen.',
  );

  try {
    await updateDoc(doc(db, 'grievances', grievance.id), {
      status: 'Resolved',
      resolutionNote: note,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  const updateRef = doc(collection(db, 'grievances', grievance.id, 'updates'));
  try {
    await setDoc(updateRef, {
      grievanceId: grievance.id,
      grievanceOwnerId: grievance.userId,
      authorId: user.uid,
      authorRole: 'Citizen',
      note: clampText(note, FIELD_LIMITS.updateNote.max, 'Confirmed resolved.'),
      statusSnapshot: 'Resolved',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `grievances/${grievance.id}/updates/${updateRef.id}`);
  }
}

export async function adminAdvanceGrievanceStatus(
  adminUser: User,
  grievance: GrievanceRecord,
  nextStatus: TicketStatus,
  officerNote: string,
): Promise<void> {
  const path = `grievances/${grievance.id}`;
  const safeNote = clampText(
    officerNote || `Status updated to ${nextStatus} by Ward Officer.`,
    FIELD_LIMITS.resolutionNote.max,
  );

  try {
    await updateDoc(doc(db, 'grievances', grievance.id), {
      status: nextStatus,
      resolutionNote: nextStatus === 'Resolved' ? safeNote : grievance.resolutionNote,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  const updateRef = doc(collection(db, 'grievances', grievance.id, 'updates'));
  try {
    await setDoc(updateRef, {
      grievanceId: grievance.id,
      grievanceOwnerId: grievance.userId,
      authorId: adminUser.uid,
      authorRole: 'Ward Officer',
      note: clampText(safeNote, FIELD_LIMITS.updateNote.max, `Marked ${nextStatus}.`),
      statusSnapshot: nextStatus,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `grievances/${grievance.id}/updates/${updateRef.id}`);
  }
}

export async function removeGrievance(grievanceId: string): Promise<void> {
  const path = `grievances/${grievanceId}`;
  try {
    await deleteDoc(doc(db, 'grievances', grievanceId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
