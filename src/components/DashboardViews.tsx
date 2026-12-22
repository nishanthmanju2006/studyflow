import React, { useState } from 'react';
import { Bell, Loader2, Play, Users } from 'lucide-react';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type {
  ExamPrediction,
  Flashcard,
  Lecture,
  ReviewEvent,
  StudyRoom,
  StudyRoomStat,
  Subject,
  UserProfile,
} from '../types';
import { computeTopicStats, isCardMastered, isCardWeak } from '../lib/sm2';

/* ---------- What to Recall Dashboard ---------- */
export function RecallDashboard({
  profile,
  subjects,
  lectures,
  cards,
  reviews,
  onStartDrill,
  onEnableReminders,
}: {
  profile: UserProfile | null;
  subjects: Subject[];
  lectures: Lecture[];
  cards: Flashcard[];
  reviews: ReviewEvent[];
  onStartDrill: (lectureId: string, topic?: string, onlyWeak?: boolean) => void;
  onEnableReminders: () => Promise<void>;
}) {
  const now = Date.now();
  const dueCards = cards.filter((c) => c.nextDueAt <= now);
  const weakCards = cards.filter((c) => isCardWeak(c));
  const masteredCards = cards.filter((c) => isCardMastered(c));
  const topicStats = computeTopicStats(cards).slice(0, 8);

  // Learn best study hour from real review logs
  const hourBuckets = new Array<number>(24).fill(0);
  const hourCorrect = new Array<number>(24).fill(0);
  for (const r of reviews) {
    const h = Math.max(0, Math.min(23, Number(r.hourOfDay || 0)));
    hourBuckets[h] += 1;
    if (r.quality >= 3) hourCorrect[h] += 1;
  }
  let bestHour = profile?.bestStudyHour ?? 19;
  let bestRate = -1;
  for (let h = 0; h < 24; h++) {
    if (hourBuckets[h] >= 2) {
      const rate = hourCorrect[h] / hourBuckets[h];
      if (rate > bestRate) {
        bestRate = rate;
        bestHour = h;
      }
    }
  }
  const bestHourFormatted = `${bestHour % 12 || 12}:00 ${bestHour >= 12 ? 'PM' : 'AM'}`;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-2xl bg-[#0F3542]/92 border border-[#2B6676] px-6 py-5 text-white">
        <div>
          <h1 className="font-display text-3xl font-semibold text-white">What to recall today</h1>
          <p className="mt-1 text-sm text-[#CDEAF0]">
            Spaced repetition highlights the cards due right now and the concepts you keep missing.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onEnableReminders()}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium border border-[#D8E7EA] bg-white text-[#101828] rounded-lg hover:bg-[#F2F4F7] transition-colors whitespace-nowrap"
        >
          <Bell className="w-4 h-4 text-[#0F4C5C]" />
          {profile?.remindersEnabled ? 'Reminders active' : 'Enable due reminders'}
        </button>
      </div>

      {/* KPI Row — clean single-level elevation with tabular figures */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-5">
          <p className="text-xs text-[#667085]">Due today</p>
          <p className="mt-1.5 font-display text-3xl font-semibold tabular-nums text-[#0F4C5C]">
            {dueCards.length}
          </p>
          <p className="mt-1 text-xs text-[#667085]">Cards ready to review</p>
        </div>
        <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-5">
          <p className="text-xs text-[#667085]">Weak spots</p>
          <p className="mt-1.5 font-display text-3xl font-semibold tabular-nums text-[#B91C1C]">
            {weakCards.length}
          </p>
          <p className="mt-1 text-xs text-[#667085]">Low ease or repeated lapses</p>
        </div>
        <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-5">
          <p className="text-xs text-[#667085]">Mastered</p>
          <p className="mt-1.5 font-display text-3xl font-semibold tabular-nums text-[#047857]">
            {masteredCards.length}
          </p>
          <p className="mt-1 text-xs text-[#667085]">of {cards.length} total cards</p>
        </div>
        <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-5">
          <p className="text-xs text-[#667085]">Study streak</p>
          <p className="mt-1.5 font-display text-3xl font-semibold tabular-nums text-[#101828]">
            {profile?.studyStreak ?? 0}d
          </p>
          <p className="mt-1 text-xs text-[#667085]">Peak hour: {bestHourFormatted}</p>
        </div>
      </div>

      {/* Mastery Chart + Weak Topics List */}
      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-[#101828]">Topic mastery breakdown</h2>
            <span className="text-xs text-[#667085]">{subjects.length} subjects · {lectures.length} lectures</span>
          </div>
          {topicStats.length === 0 ? (
            <p className="text-sm text-[#667085] py-10 text-center">
              Add a lecture and review cards to see your mastery chart populate.
            </p>
          ) : (
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topicStats} layout="vertical" margin={{ top: 4, right: 20, left: 10, bottom: 4 }}>
                  <XAxis type="number" domain={[0, 100]} unit="%" tick={{ fontSize: 12, fill: '#667085' }} />
                  <YAxis
                    type="category"
                    dataKey="topic"
                    width={130}
                    tick={{ fontSize: 12, fill: '#101828' }}
                    tickFormatter={(v: string) => (v.length > 18 ? `${v.slice(0, 17)}…` : v)}
                  />
                  <Tooltip
                    formatter={(val) => [`${val}% mastered`, 'Recall']}
                    contentStyle={{ borderRadius: 8, borderColor: '#E4E7EC', fontSize: 12 }}
                  />
                  <Bar dataKey="masteryPct" radius={[0, 6, 6, 0]} barSize={20}>
                    {topicStats.map((entry, idx) => (
                      <Cell
                        key={idx}
                        fill={
                          entry.status === 'mastered'
                            ? '#047857'
                            : entry.status === 'weak'
                              ? '#B91C1C'
                              : '#0F4C5C'
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-6 space-y-4">
          <h2 className="font-display text-lg font-semibold text-[#101828]">Priority weak cards</h2>
          {weakCards.length === 0 ? (
            <p className="text-sm text-[#475467]">
              No weak spots flagged yet. As you mark cards “Forgot it” or “Hard”, they’ll show up here for fast revision.
            </p>
          ) : (
            <div className="divide-y divide-[#E4E7EC]">
              {weakCards.slice(0, 5).map((c) => (
                <div key={c.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#101828] truncate">{c.topic}</p>
                    <p className="text-xs text-[#667085] line-clamp-2 mt-0.5">{c.question}</p>
                    <p className="text-xs text-[#B91C1C] mt-1 tabular-nums">
                      Lapses: {c.lapses} · Ease {c.ease.toFixed(2)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onStartDrill(c.lectureId, c.topic, true)}
                    className="p-2 text-[#0F4C5C] hover:bg-[#EBF3F5] rounded-lg shrink-0"
                    aria-label="Drill weak topic"
                  >
                    <Play className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------- Exam Predictor ---------- */
export function ExamPredictorView({
  lectures,
  cards,
}: {
  lectures: Lecture[];
  cards: Flashcard[];
}) {
  const [syllabus, setSyllabus] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [strategy, setStrategy] = useState('');
  const [predictions, setPredictions] = useState<ExamPrediction[]>([]);

  const runPredict = async () => {
    setLoading(true);
    setError('');
    try {
      const lectureTopics = Array.from(new Set(cards.map((c) => c.topic))).slice(0, 30);
      const weakTopics = computeTopicStats(cards)
        .filter((t) => t.status === 'weak')
        .map((t) => t.topic);
      const res = await fetch('/api/exam/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syllabus, lectureTopics, weakTopics }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Prediction failed.');
      setStrategy(data.overallStrategy || '');
      setPredictions(data.predictions || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to analyze syllabus.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="rounded-2xl bg-[#0F3542]/92 border border-[#2B6676] px-6 py-5 text-white">
        <h1 className="font-display text-3xl font-semibold text-white">Exam predictor</h1>
        <p className="mt-1 text-sm text-[#CDEAF0]">
          Paste your course syllabus or past exam questions to rank your {lectures.length} lecture decks by likely exam importance.
        </p>
      </div>

      <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-6 space-y-4">
        <textarea
          value={syllabus}
          onChange={(e) => setSyllabus(e.target.value)}
          rows={6}
          placeholder="Paste syllabus units, module weightages, or past exam questions here..."
          className="w-full px-3.5 py-2.5 text-sm border border-[#E4E7EC] rounded-lg resize-y"
        />
        <div className="flex items-center justify-between gap-4">
          {error ? <p className="text-xs text-[#B91C1C]">{error}</p> : <span />}
          <button
            type="button"
            disabled={loading || !syllabus.trim()}
            onClick={() => void runPredict()}
            className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] disabled:opacity-50 whitespace-nowrap"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            Rank likely exam topics
          </button>
        </div>
      </div>

      {strategy && (
        <div className="bg-[#EBF3F5] rounded-xl p-5 text-sm text-[#0F4C5C] leading-relaxed">
          {strategy}
        </div>
      )}

      {predictions.length > 0 && (
        <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl divide-y divide-[#E4E7EC]">
          {predictions.map((p, idx) => (
            <div key={idx} className="p-5 flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1 max-w-2xl">
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-semibold text-[#101828]">{p.topic}</span>
                  <span
                    className={`text-xs font-medium ${
                      p.priority === 'high'
                        ? 'text-[#B91C1C]'
                        : p.priority === 'medium'
                          ? 'text-[#B45309]'
                          : 'text-[#047857]'
                    }`}
                  >
                    · {p.priority === 'high' ? 'High priority' : p.priority === 'medium' ? 'Medium priority' : 'Lower priority'}
                  </span>
                </div>
                <p className="text-sm text-[#475467]">{p.rationale}</p>
              </div>
              <div className="text-right tabular-nums shrink-0">
                <p className="font-display text-xl font-semibold text-[#0F4C5C]">{p.likelihoodScore}%</p>
                <p className="text-xs text-[#667085]">{p.recommendedMinutes} min focus</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- Study Rooms & Mentor Mode ---------- */
export function StudyRoomsView({
  rooms,
  selectedRoom,
  roomStats,
  lectures,
  onCreateRoom,
  onJoinByCode,
  onSelectRoom,
  onSyncMyProgress,
}: {
  rooms: StudyRoom[];
  selectedRoom: StudyRoom | null;
  roomStats: StudyRoomStat[];
  lectures: Lecture[];
  onCreateRoom: (name: string, deckTitle: string) => Promise<void>;
  onJoinByCode: (code: string) => Promise<void>;
  onSelectRoom: (room: StudyRoom) => Promise<void>;
  onSyncMyProgress: (roomId: string) => Promise<void>;
}) {
  const [newName, setNewName] = useState('');
  const [deckTitle, setDeckTitle] = useState(lectures[0]?.title || 'Course Review');
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Aggregate hardest topics across room (Mentor Mode)
  const topicCounts = new Map<string, number>();
  for (const s of roomStats) {
    for (const t of s.weakTopics) {
      topicCounts.set(t, (topicCounts.get(t) || 0) + 1);
    }
  }
  const hardestTopics = Array.from(topicCounts.entries()).sort((a, b) => b[1] - a[1]);

  return (
    <div className="space-y-8">
      <div className="rounded-2xl bg-[#0F3542]/92 border border-[#2B6676] px-6 py-5 text-white">
        <h1 className="font-display text-3xl font-semibold text-white">Study rooms & mentor insights</h1>
        <p className="mt-1 text-sm text-[#CDEAF0]">
          Share a room code with classmates or students to see which topics the group struggles with most.
        </p>
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-6 space-y-3">
          <h2 className="font-display text-lg font-semibold text-[#101828]">Create a study room</h2>
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="e.g., DBMS Midterm Prep Group"
            className="w-full px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg"
          />
          <input
            type="text"
            value={deckTitle}
            onChange={(e) => setDeckTitle(e.target.value)}
            placeholder="Deck or course name"
            className="w-full px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg"
          />
          <button
            type="button"
            disabled={busy || !newName.trim()}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await onCreateRoom(newName.trim(), deckTitle.trim());
                setNewName('');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Failed to create room.');
              } finally {
                setBusy(false);
              }
            }}
            className="px-4 py-2 text-sm font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] disabled:opacity-50"
          >
            Create room
          </button>
        </div>

        <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-6 space-y-3">
          <h2 className="font-display text-lg font-semibold text-[#101828]">Join with room code</h2>
          <input
            type="text"
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            placeholder="e.g., SF-A1B2"
            className="w-full px-3 py-2 text-sm border border-[#E4E7EC] rounded-lg font-mono"
          />
          <button
            type="button"
            disabled={busy || joinCode.trim().length < 4}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await onJoinByCode(joinCode.trim());
                setJoinCode('');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Room not found.');
              } finally {
                setBusy(false);
              }
            }}
            className="px-4 py-2 text-sm font-medium border border-[#E4E7EC] bg-white text-[#101828] rounded-lg hover:bg-[#F2F4F7] disabled:opacity-50"
          >
            Join room
          </button>
          {error && <p className="text-xs text-[#B91C1C]">{error}</p>}
        </div>
      </div>

      {rooms.length > 0 && (
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl divide-y divide-[#E4E7EC]">
            {rooms.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => void onSelectRoom(r)}
                className={`w-full text-left p-4 hover:bg-[#F7F8FA] transition-colors ${
                  selectedRoom?.id === r.id ? 'bg-[#EBF3F5]' : ''
                }`}
              >
                <p className="text-sm font-semibold text-[#101828]">{r.name}</p>
                <p className="text-xs text-[#667085] mt-0.5 font-mono">Code: {r.code} · {r.deckTitle}</p>
              </button>
            ))}
          </div>

          <div className="lg:col-span-2 bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-6 space-y-5">
            {selectedRoom ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-lg font-semibold text-[#101828]">{selectedRoom.name}</h3>
                    <p className="text-xs text-[#667085] font-mono">Share code: {selectedRoom.code}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onSyncMyProgress(selectedRoom.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47]"
                  >
                    <Users className="w-3.5 h-3.5" />
                    Share my weak spots
                  </button>
                </div>

                <div>
                  <h4 className="text-xs font-medium text-[#667085] mb-2">Group hardest topics (Mentor view)</h4>
                  {hardestTopics.length === 0 ? (
                    <p className="text-sm text-[#475467]">No group weak topics synced yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {hardestTopics.map(([topic, count]) => (
                        <div key={topic} className="flex items-center justify-between text-sm py-1.5 border-b border-[#E4E7EC]">
                          <span className="text-[#101828]">{topic}</span>
                          <span className="text-xs font-medium text-[#B91C1C] tabular-nums">
                            {count} {count === 1 ? 'student finds hard' : 'students find hard'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-2">
                  <h4 className="text-xs font-medium text-[#667085] mb-2">Members ({roomStats.length})</h4>
                  <div className="divide-y divide-[#E4E7EC]">
                    {roomStats.map((st) => (
                      <div key={st.id} className="py-2 flex items-center justify-between text-sm">
                        <span className="text-[#101828]">{st.displayName}</span>
                        <span className="text-xs text-[#475467] tabular-nums">
                          {st.cardsMastered}/{st.cardsTotal} mastered
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <p className="text-sm text-[#667085]">Select a study room on the left to inspect group insights.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
