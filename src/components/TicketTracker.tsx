import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Play,
  Search,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  adminAdvanceGrievanceStatus,
  confirmCitizenResolution,
  isAdminUser,
  removeGrievance,
  subscribeToGrievanceUpdates,
  updateGrievanceLocation,
} from '../lib/grievanceService';
import {
  FIELD_LIMITS,
  GrievanceRecord,
  GrievanceUpdateRecord,
  TICKET_STATUSES,
  TicketStatus,
} from '../types/grievance';

interface TicketTrackerProps {
  user: User | null;
  grievances: GrievanceRecord[];
  loading: boolean;
  onSignIn: () => void;
  onError: (message: string) => void;
}

function StatusLabel({ status }: { status: TicketStatus }) {
  if (status === 'Resolved') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
        <CheckCircle2 className="w-3.5 h-3.5" />
        Resolved
      </span>
    );
  }
  if (status === 'In Progress') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
        <Wrench className="w-3.5 h-3.5" />
        In Progress
      </span>
    );
  }
  if (status === 'Assigned') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700">
        <ShieldCheck className="w-3.5 h-3.5" />
        Assigned
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
      <Clock className="w-3.5 h-3.5" />
      Submitted
    </span>
  );
}

export const TicketTracker: React.FC<TicketTrackerProps> = ({
  user,
  grievances,
  loading,
  onSignIn,
  onError,
}) => {
  const [statusFilter, setStatusFilter] = useState<'All' | TicketStatus>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [updates, setUpdates] = useState<GrievanceUpdateRecord[]>([]);
  const [loadingUpdates, setLoadingUpdates] = useState(false);

  const [editLocation, setEditLocation] = useState('');
  const [editWard, setEditWard] = useState('');
  const [officerNote, setOfficerNote] = useState('');
  const [citizenCloseNote, setCitizenCloseNote] = useState('');
  const [actionPending, setActionPending] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const adminMode = isAdminUser(user);

  const filteredGrievances = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return grievances.filter((item) => {
      if (statusFilter !== 'All' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.ticketNumber.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.locationText.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.transcript.toLowerCase().includes(q)
      );
    });
  }, [grievances, statusFilter, searchQuery]);

  const selectedTicket = useMemo(
    () => grievances.find((g) => g.id === selectedId) ?? filteredGrievances[0] ?? null,
    [grievances, filteredGrievances, selectedId],
  );

  useEffect(() => {
    if (selectedTicket) {
      setEditLocation(selectedTicket.locationText);
      setEditWard(selectedTicket.wardCode);
    }
  }, [selectedTicket]);

  useEffect(() => {
    if (!user || !selectedTicket) {
      setUpdates([]);
      return;
    }

    setLoadingUpdates(true);
    const unsub = subscribeToGrievanceUpdates(
      user,
      selectedTicket.id,
      selectedTicket.userId,
      (entries) => {
        setUpdates(entries);
        setLoadingUpdates(false);
      },
      (err) => {
        setLoadingUpdates(false);
        onError(err.message);
      },
    );

    return () => unsub();
  }, [user, selectedTicket?.id, selectedTicket?.userId, onError]);

  const counts = useMemo(() => {
    return {
      total: grievances.length,
      open: grievances.filter((g) => g.status === 'Submitted' || g.status === 'Assigned').length,
      inProgress: grievances.filter((g) => g.status === 'In Progress').length,
      resolved: grievances.filter((g) => g.status === 'Resolved').length,
    };
  }, [grievances]);

  const playSpokenConfirmation = async (ticket: GrievanceRecord) => {
    setPlayingId(ticket.id);
    try {
      const resp = await fetch('/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: ticket.spokenConfirmation, language: ticket.detectedLanguage }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.audioBase64) {
        throw new Error(data.error || 'Could not play voice reply.');
      }
      const audio = new Audio(`data:audio/wav;base64,${data.audioBase64}`);
      audio.onended = () => setPlayingId(null);
      audio.onerror = () => setPlayingId(null);
      await audio.play();
    } catch (err) {
      setPlayingId(null);
      onError(err instanceof Error ? err.message : 'Audio playback error.');
    }
  };

  const handleSaveLocation = async () => {
    if (!selectedTicket) return;
    setActionPending(true);
    try {
      await updateGrievanceLocation(selectedTicket.id, editLocation, editWard);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update location.');
    } finally {
      setActionPending(false);
    }
  };

  const handleCitizenResolve = async () => {
    if (!user || !selectedTicket) return;
    setActionPending(true);
    try {
      await confirmCitizenResolution(user, selectedTicket, citizenCloseNote);
      setCitizenCloseNote('');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to confirm resolution.');
    } finally {
      setActionPending(false);
    }
  };

  const handleAdminStatus = async (nextStatus: TicketStatus) => {
    if (!user || !selectedTicket) return;
    setActionPending(true);
    try {
      await adminAdvanceGrievanceStatus(user, selectedTicket, nextStatus, officerNote);
      setOfficerNote('');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update ticket status.');
    } finally {
      setActionPending(false);
    }
  };

  const handleDelete = async (ticketId: string) => {
    setActionPending(true);
    try {
      await removeGrievance(ticketId);
      if (selectedId === ticketId) {
        setSelectedId(null);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to delete ticket.');
    } finally {
      setActionPending(false);
    }
  };

  if (!user) {
    return (
      <section aria-label="Citizen Ticket Ledger" className="bg-white border border-slate-200 rounded-xl p-8">
        <div className="max-w-xl space-y-3">
          <h2 className="text-xl font-bold text-slate-900">Your Civic Ticket Ledger</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Sign in with Google to persist voice-filed complaints in Firestore, track department
            assignment updates in real time, and verify resolution across devices.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="px-4 py-2.5 min-h-[44px] rounded-lg bg-slate-900 hover:bg-slate-800 text-sm font-semibold text-white transition-colors cursor-pointer"
          >
            Sign in with Google to View Tickets
          </button>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Citizen Ticket Ledger" className="space-y-6">
      {/* 4-Column Metric Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">
            {adminMode ? 'Ward Queue Total' : 'Total Voice Tickets'}
          </p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">{counts.total}</p>
        </div>
        <div className="p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Submitted & Assigned</p>
          <p className="text-2xl font-bold text-blue-700 font-mono tabular-nums">{counts.open}</p>
        </div>
        <div className="p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Field Work In Progress</p>
          <p className="text-2xl font-bold text-amber-700 font-mono tabular-nums">{counts.inProgress}</p>
        </div>
        <div className="p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Resolved</p>
          <p className="text-2xl font-bold text-emerald-700 font-mono tabular-nums">{counts.resolved}</p>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(['All', ...TICKET_STATUSES] as const).map((status) => {
            const active = statusFilter === status;
            return (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {status}
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search ticket ID, ward, or issue..."
            className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
      </div>

      {/* Main Split: Ticket List + Detail Inspector */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 animate-pulse">
          <div className="h-10 bg-slate-100 rounded" />
          <div className="h-10 bg-slate-100 rounded" />
          <div className="h-10 bg-slate-100 rounded" />
        </div>
      ) : filteredGrievances.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <p className="text-base font-semibold text-slate-900">No civic tickets match this view</p>
          <p className="text-sm text-slate-600">
            Use the Voice Desk above to speak a new municipal complaint or clear your active filter.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Ticket Table / List */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="divide-y divide-slate-200">
              {filteredGrievances.map((ticket) => {
                const isSelected = selectedTicket?.id === ticket.id;
                return (
                  <button
                    key={ticket.id}
                    type="button"
                    onClick={() => setSelectedId(ticket.id)}
                    className={`w-full text-left p-4 transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono tabular-nums font-semibold text-slate-900">
                          {ticket.ticketNumber}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{ticket.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ticket.detectedLanguage}</span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 truncate">{ticket.title}</p>
                      <p className="text-xs text-slate-600 truncate">
                        {ticket.locationText} ({ticket.wardCode})
                      </p>
                    </div>

                    <div className="flex sm:flex-col sm:items-end justify-between gap-2 shrink-0">
                      <StatusLabel status={ticket.status} />
                      <span className="text-xs font-mono tabular-nums text-slate-500">
                        {new Date(ticket.createdAtMs).toLocaleDateString('en-IN', {
                          day: '2-digit',
                          month: 'short',
                        })}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Detail Inspector */}
          {selectedTicket && (
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {selectedTicket.ticketNumber}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedTicket.department}</span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{selectedTicket.title}</h3>
                  <div className="flex items-center gap-3 pt-1">
                    <StatusLabel status={selectedTicket.status} />
                    {selectedTicket.urgency !== 'Normal' && (
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold ${
                          selectedTicket.urgency === 'Emergency' ? 'text-red-700' : 'text-amber-700'
                        }`}
                      >
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {selectedTicket.urgency}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleDelete(selectedTicket.id)}
                  disabled={actionPending}
                  title="Delete ticket"
                  className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-500">
                  Citizen Transcript ({selectedTicket.detectedLanguage})
                </p>
                <p className="text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg p-3 leading-relaxed">
                  &ldquo;{selectedTicket.transcript}&rdquo;
                </p>
                <p className="text-xs text-slate-600">{selectedTicket.englishSummary}</p>
              </div>

              <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                <p className="text-xs text-slate-700 line-clamp-2">{selectedTicket.spokenConfirmation}</p>
                <button
                  type="button"
                  onClick={() => playSpokenConfirmation(selectedTicket)}
                  disabled={playingId === selectedTicket.id}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {playingId === selectedTicket.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  Listen
                </button>
              </div>

              {/* Location Editor (available while ticket is open) */}
              {selectedTicket.status !== 'Resolved' && (
                <div className="space-y-2.5 pt-2 border-t border-slate-200">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                    <MapPin className="w-3.5 h-3.5" />
                    Refine Location or Ward
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={editLocation}
                      onChange={(e) => setEditLocation(e.target.value)}
                      maxLength={FIELD_LIMITS.locationText.max}
                      className="sm:col-span-2 min-h-[38px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                    />
                    <input
                      type="text"
                      value={editWard}
                      onChange={(e) => setEditWard(e.target.value)}
                      maxLength={FIELD_LIMITS.wardCode.max}
                      className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveLocation}
                    disabled={actionPending}
                    className="px-3 py-2 min-h-[38px] rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                  >
                    Save Location Update
                  </button>
                </div>
              )}

              {/* Citizen Resolution Confirmation */}
              {selectedTicket.status !== 'Resolved' && selectedTicket.userId === user.uid && (
                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <label className="block text-xs font-medium text-slate-500">
                    Confirm Issue Resolved
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={citizenCloseNote}
                      onChange={(e) => setCitizenCloseNote(e.target.value)}
                      maxLength={FIELD_LIMITS.resolutionNote.max}
                      placeholder="Optional note (e.g. Pipe fixed today)"
                      className="flex-1 min-h-[40px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={handleCitizenResolve}
                      disabled={actionPending}
                      className="px-3.5 py-2 min-h-[40px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Mark Resolved
                    </button>
                  </div>
                </div>
              )}

              {/* Ward Officer Dispatch Controls (Admin only) */}
              {adminMode && (
                <div className="space-y-2.5 pt-3 border-t border-slate-200">
                  <p className="text-xs font-semibold text-blue-800">Ward Officer Dispatch Controls</p>
                  <input
                    type="text"
                    value={officerNote}
                    onChange={(e) => setOfficerNote(e.target.value)}
                    maxLength={FIELD_LIMITS.updateNote.max}
                    placeholder="Dispatch note (e.g. Junior Engineer assigned to Ward 14)..."
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
                  />
                  <div className="flex flex-wrap gap-2">
                    {(['Assigned', 'In Progress', 'Resolved'] as const).map((nextStatus) => (
                      <button
                        key={nextStatus}
                        type="button"
                        disabled={actionPending || selectedTicket.status === nextStatus}
                        onClick={() => handleAdminStatus(nextStatus)}
                        className="px-3 py-1.5 min-h-[36px] rounded-lg bg-slate-900 hover:bg-slate-800 text-xs font-medium text-white disabled:opacity-40 cursor-pointer whitespace-nowrap"
                      >
                        Set {nextStatus}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Activity Timeline */}
              <div className="space-y-2.5 pt-3 border-t border-slate-200">
                <p className="text-xs font-medium text-slate-500">Ticket Activity Log</p>
                {loadingUpdates ? (
                  <p className="text-xs text-slate-500">Loading timeline...</p>
                ) : updates.length === 0 ? (
                  <p className="text-xs text-slate-500">Initial ticket logged.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {updates.map((entry) => (
                      <li key={entry.id} className="text-xs space-y-0.5 pb-2 border-b border-slate-100 last:border-none">
                        <div className="flex items-center justify-between gap-2 text-slate-500">
                          <span className="font-semibold text-slate-800">
                            {entry.authorRole} · {entry.statusSnapshot}
                          </span>
                          <span className="font-mono tabular-nums">
                            {new Date(entry.createdAtMs).toLocaleTimeString('en-IN', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <p className="text-slate-700">{entry.note}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
