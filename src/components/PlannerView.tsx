import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Calendar,
  CheckSquare,
  Compass,
  Eye,
  EyeOff,
  Lightbulb,
  Loader2,
  MapPin,
  Quote,
  RefreshCw,
  Route,
  Square,
  Sun,
  Target,
} from 'lucide-react';
import type { Flashcard, Lecture, StudyPlanBlock, Subject } from '../types';
import { computeTopicStats, isCardMastered, isCardWeak } from '../lib/sm2';

interface DailyQuote {
  text: string;
  author: string;
  theme: string;
}

const DAILY_QUOTES: DailyQuote[] = [
  { text: 'Small daily improvements over time lead to stunning results.', author: 'Robin Sharma', theme: 'Consistency' },
  { text: 'The expert in anything was once a beginner who refused to quit.', author: 'Helen Hayes', theme: 'Persistence' },
  { text: 'Success is the sum of small efforts, repeated day in and day out.', author: 'Robert Collier', theme: 'Daily Habits' },
  { text: 'Tell me and I forget. Teach me and I remember. Involve me and I learn.', author: 'Benjamin Franklin', theme: 'Active Recall' },
  { text: 'An investment in knowledge always pays the best interest.', author: 'Benjamin Franklin', theme: 'Long-term Focus' },
  { text: 'Discipline is choosing between what you want now and what you want most.', author: 'Abraham Lincoln', theme: 'Focus' },
  { text: 'If you cannot explain it simply, you do not understand it well enough.', author: 'Albert Einstein', theme: 'Feynman Method' },
  { text: 'Don’t watch the clock; do what it does. Keep going.', author: 'Sam Levenson', theme: 'Momentum' },
  { text: 'Energy and persistence conquer all things.', author: 'Benjamin Franklin', theme: 'Endurance' },
  { text: 'Live as if you were to die tomorrow. Learn as if you were to live forever.', author: 'Mahatma Gandhi', theme: 'Curiosity' },
  { text: 'You don’t have to be great to start, but you have to start to be great.', author: 'Zig Ziglar', theme: 'Starting Strong' },
  { text: 'The secret of getting ahead is getting started.', author: 'Mark Twain', theme: 'Action' },
  { text: 'Focus is a matter of deciding what things you are not going to do.', author: 'John Carmack', theme: 'Prioritization' },
  { text: 'We are what we repeatedly do. Excellence, then, is not an act, but a habit.', author: 'Will Durant', theme: 'Routine' },
  { text: 'Study while others are sleeping; work while others are loafing; prepare while others are playing.', author: 'William Arthur Ward', theme: 'Preparation' },
  { text: 'Fall seven times, stand up eight.', author: 'Japanese Proverb', theme: 'Resilience' },
  { text: 'One hour of deep, distraction-free study beats four hours of scrolling.', author: 'StudyFlow Principle', theme: 'Deep Work' },
  { text: 'A little progress each day adds up to big results.', author: 'Satya Nani', theme: 'Progress' },
  { text: 'Strive for progress, not perfection.', author: 'David Perlmutter', theme: 'Growth Mindset' },
  { text: 'Mistakes are proof that you are actively testing your memory.', author: 'StudyFlow Principle', theme: 'Spaced Repetition' },
  { text: 'The future depends on what you do today.', author: 'Mahatma Gandhi', theme: 'Ownership' },
  { text: 'Education is the most powerful weapon which you can use to change the world.', author: 'Nelson Mandela', theme: 'Purpose' },
  { text: 'Mastery is built in the quiet repetitions nobody sees.', author: 'StudyFlow Principle', theme: 'Mastery' },
  { text: 'Push yourself, because no one else is going to do it for you.', author: 'Anonymous', theme: 'Self-Drive' },
];

function getDayOfYear(): number {
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 0);
  const diff = now.getTime() - start.getTime();
  return Math.floor(diff / 86400000);
}

function getTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatHourLabel(hour24: number): string {
  const h = ((hour24 % 24) + 24) % 24;
  return `${h % 12 || 12}:00 ${h >= 12 ? 'PM' : 'AM'}`;
}

interface RoutineSlot {
  id: string;
  timeRange: string;
  title: string;
  detail: string;
  minutes: number;
  tag: 'warmup' | 'focus' | 'recall' | 'break' | 'teach' | 'wrap';
}

interface RouteNode {
  id: string;
  step: string;
  title: string;
  subtitle: string;
  status: 'done' | 'active' | 'weak' | 'upcoming';
  progressPct: number;
  guidance: string;
  lectureId?: string;
  topic?: string;
  onlyWeak?: boolean;
}

export function PlannerView({
  subjects,
  lectures,
  cards,
  plans,
  dailyHours,
  bestStudyHour,
  onSaveDailyHours,
  onUpdateExamDate,
  onGeneratePlan,
  onToggleBlock,
  onStartDrill,
}: {
  subjects: Subject[];
  lectures: Lecture[];
  cards: Flashcard[];
  plans: StudyPlanBlock[];
  dailyHours: number;
  bestStudyHour: number;
  onSaveDailyHours: (h: number) => Promise<void>;
  onUpdateExamDate: (subjectId: string, examDate: string) => Promise<void>;
  onGeneratePlan: (hours: number) => Promise<string>;
  onToggleBlock: (planId: string, completed: boolean) => Promise<void>;
  onStartDrill: (lectureId: string, topic?: string, onlyWeak?: boolean) => void;
}) {
  const [hoursInput, setHoursInput] = useState(dailyHours);
  const [loading, setLoading] = useState(false);
  const [advice, setAdvice] = useState('');
  const [error, setError] = useState('');
  const [zenMode, setZenMode] = useState(false);

  // Daily rotating motivational quote
  const baseQuoteIdx = useMemo(() => getDayOfYear() % DAILY_QUOTES.length, []);
  const [quoteOffset, setQuoteOffset] = useState(0);
  const currentQuote = DAILY_QUOTES[(baseQuoteIdx + quoteOffset) % DAILY_QUOTES.length];

  // Daily routine checklist persisted per day in localStorage
  const todayKey = useMemo(() => `studyflow_routine_${getTodayKey()}`, []);
  const [routineDone, setRoutineDone] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(todayKey);
      return saved ? (JSON.parse(saved) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  const toggleRoutineSlot = (id: string) => {
    setRoutineDone((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(todayKey, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  // Real student recall snapshot
  const now = Date.now();
  const dueCards = cards.filter((c) => c.nextDueAt <= now);
  const weakCards = cards.filter((c) => isCardWeak(c));
  const masteredCards = cards.filter((c) => isCardMastered(c));
  const topicStats = useMemo(() => computeTopicStats(cards), [cards]);
  const weakestTopic = useMemo(
    () => topicStats.filter((t) => t.status === 'weak').sort((a, b) => a.masteryPct - b.masteryPct)[0] || null,
    [topicStats],
  );
  const nearestSubject = useMemo(() => {
    const dated = subjects
      .filter((s) => s.examDate)
      .map((s) => ({
        subject: s,
        daysLeft: Math.ceil((new Date(s.examDate!).getTime() - now) / 86400000),
      }))
      .filter((x) => x.daysLeft >= 0)
      .sort((a, b) => a.daysLeft - b.daysLeft);
    return dated[0] || null;
  }, [subjects, now]);

  // Build adaptive daily routine timeline centered around bestStudyHour & dailyHours
  const dailyRoutine: RoutineSlot[] = useMemo(() => {
    const totalMin = Math.max(45, Math.round(hoursInput * 60));
    const focus1 = Math.max(25, Math.round(totalMin * 0.36));
    const recallMin = Math.max(15, Math.round(totalMin * 0.24));
    const teachMin = Math.max(15, Math.round(totalMin * 0.2));
    const wrapMin = Math.max(10, Math.round(totalMin * 0.1));
    const startH = bestStudyHour >= 5 && bestStudyHour <= 22 ? bestStudyHour : 18;
    const prioritySubject = nearestSubject?.subject.name || subjects[0]?.name || 'your main lecture';
    const weakLabel = weakestTopic?.topic || 'core concepts';

    return [
      {
        id: 'warmup',
        timeRange: formatHourLabel(Math.max(6, startH - 1)),
        title: 'Quick warm-up & goal setting',
        detail: `Silence notifications, pour water, and review today’s ${dueCards.length || 10} due cards target for ${prioritySubject}.`,
        minutes: 10,
        tag: 'warmup',
      },
      {
        id: 'focus1',
        timeRange: formatHourLabel(startH),
        title: `Deep focus: ${prioritySubject}`,
        detail:
          hoursInput >= 2
            ? 'Study in a 50/10 Pomodoro rhythm—pause the lecture to write 1-line takeaways in your own words.'
            : 'Use a crisp 25/5 focus sprint on the hardest new chapter while your energy peaks.',
        minutes: focus1,
        tag: 'focus',
      },
      {
        id: 'break',
        timeRange: formatHourLabel(startH + 1),
        title: 'Active reset & eye rest',
        detail: 'Step away from screens, stretch shoulders, and let the new concepts settle without scrolling.',
        minutes: 10,
        tag: 'break',
      },
      {
        id: 'recall',
        timeRange: formatHourLabel(startH + 1),
        title: 'Spaced repetition flashcard sprint',
        detail:
          dueCards.length > 0
            ? `Clear ${Math.min(25, dueCards.length)} due flashcards and re-watch timestamps for any card marked “Forgot it”.`
            : 'Review your lowest-ease cards aloud to lock concepts into long-term memory.',
        minutes: recallMin,
        tag: 'recall',
      },
      {
        id: 'teach',
        timeRange: formatHourLabel(startH + 2),
        title: `Teach-back & weak-spot drill: ${weakLabel}`,
        detail:
          weakCards.length > 0
            ? `Tackle ${weakCards.length} flagged weak card${weakCards.length === 1 ? '' : 's'} using Feynman Teach-Back or the Practice Quiz tab.`
            : 'Take a quick 5-question Practice Quiz to test application, not just recognition.',
        minutes: teachMin,
        tag: 'teach',
      },
      {
        id: 'wrap',
        timeRange: formatHourLabel(Math.min(23, startH + 3)),
        title: 'Evening wrap-up & tomorrow’s preview',
        detail: 'Write down 1 question to check tomorrow. Sleeping on freshly reviewed notes boosts overnight recall.',
        minutes: wrapMin,
        tag: 'wrap',
      },
    ];
  }, [hoursInput, bestStudyHour, nearestSubject, subjects, weakestTopic, dueCards.length, weakCards.length]);

  const completedRoutineCount = dailyRoutine.filter((r) => routineDone[r.id]).length;
  const completedPlanCount = plans.filter((p) => p.completed).length;

  // Interactive Study Route Map nodes derived from real student data
  const routeNodes: RouteNode[] = useMemo(() => {
    const nodes: RouteNode[] = [
      {
        id: 'start',
        step: '01',
        title: 'Foundation',
        subtitle: lectures.length > 0 ? `${lectures.length} lecture${lectures.length === 1 ? '' : 's'} ready` : 'Add your first link',
        status: lectures.length > 0 ? 'done' : 'active',
        progressPct: lectures.length > 0 ? 100 : 20,
        guidance:
          lectures.length > 0
            ? 'Your library is loaded. Skim each lecture summary before diving into deep recall.'
            : 'Paste a YouTube lecture link in Library to generate timestamped flashcards and start your route.',
      },
    ];

    const subNodes = subjects.slice(0, 3).map((sub, idx) => {
      const subCards = cards.filter((c) => c.subjectId === sub.id);
      const subMastered = subCards.filter((c) => isCardMastered(c)).length;
      const subWeak = subCards.filter((c) => isCardWeak(c)).length;
      const pct = subCards.length ? Math.round((subMastered / subCards.length) * 100) : 0;
      const firstLec = lectures.find((l) => l.subjectId === sub.id);
      const daysLeft = sub.examDate ? Math.ceil((new Date(sub.examDate).getTime() - now) / 86400000) : null;
      const status: RouteNode['status'] =
        pct >= 75 ? 'done' : subWeak > 0 && pct < 50 ? 'weak' : 'active';
      return {
        id: `sub_${sub.id}`,
        step: `0${idx + 2}`,
        title: sub.name.length > 18 ? `${sub.name.slice(0, 17)}…` : sub.name,
        subtitle: daysLeft !== null && daysLeft >= 0 ? `Exam in ${daysLeft}d · ${pct}%` : `${pct}% mastered`,
        status,
        progressPct: pct,
        guidance:
          subWeak > 0
            ? `Prioritize ${subWeak} weak cards in ${sub.name} first, then re-verify each concept with the video timestamp.`
            : pct >= 75
              ? `${sub.name} is well mastered. Keep a light 10-minute maintenance sprint every few days.`
              : `Work through ${sub.name} flashcards in short recall rounds until mastery reaches 75%+.`,
        lectureId: firstLec?.id,
        onlyWeak: subWeak > 0,
      };
    });

    nodes.push(...subNodes);

    const weakStepNum = String(nodes.length + 1).padStart(2, '0');
    const weakLec = weakestTopic?.cards[0]?.lectureId || lectures[0]?.id;
    nodes.push({
      id: 'checkpoint',
      step: weakStepNum,
      title: 'Weak-Spot Drill',
      subtitle: weakCards.length > 0 ? `${weakCards.length} cards to fix` : 'No weak spots',
      status: weakCards.length > 0 ? 'weak' : cards.length > 0 ? 'done' : 'upcoming',
      progressPct: weakCards.length === 0 && cards.length > 0 ? 100 : Math.max(10, 100 - weakCards.length * 10),
      guidance: weakestTopic
        ? `Focus on “${weakestTopic.topic}” (${weakestTopic.masteryPct}% mastered). Use “Explain This” or Teach-Back if anything feels fuzzy.`
        : 'Great retention so far. Use Practice Quiz mode to uncover subtle exam misconceptions.',
      lectureId: weakLec,
      topic: weakestTopic?.topic,
      onlyWeak: true,
    });

    const finalStepNum = String(nodes.length + 1).padStart(2, '0');
    const overallCardPct = cards.length ? Math.round((masteredCards.length / cards.length) * 100) : 0;
    nodes.push({
      id: 'exam_ready',
      step: finalStepNum,
      title: 'Exam Ready',
      subtitle: `${overallCardPct}% overall recall`,
      status: overallCardPct >= 80 ? 'done' : 'upcoming',
      progressPct: overallCardPct,
      guidance:
        overallCardPct >= 80
          ? 'You are ready! Switch to light review + Audio Podcast recap before exam day and protect your sleep.'
          : 'Aim for 80%+ mastered cards, finish your weekly timetable blocks, and export your Cheat Sheet PDF for final revision.',
      lectureId: lectures[0]?.id,
    });

    return nodes;
  }, [subjects, lectures, cards, weakCards.length, masteredCards.length, weakestTopic, now]);

  const [selectedRouteId, setSelectedRouteId] = useState<string>('checkpoint');
  const activeRouteNode = routeNodes.find((n) => n.id === selectedRouteId) || routeNodes[0];

  // Actionable guidance cards tailored to current study metrics
  const studyGuidance = useMemo(() => {
    const tips: Array<{ title: string; body: string; action?: string; onClick?: () => void }> = [];
    if (weakestTopic && weakestTopic.cards[0]) {
      tips.push({
        title: `Attack “${weakestTopic.topic}” first`,
        body: `This topic sits at ${weakestTopic.masteryPct}% mastery. Clear these cards early while your mind is fresh, then check the video timestamp.`,
        action: 'Drill weak topic',
        onClick: () => onStartDrill(weakestTopic.cards[0].lectureId, weakestTopic.topic, true),
      });
    } else if (dueCards.length > 0) {
      tips.push({
        title: `Clear ${dueCards.length} due cards today`,
        body: 'Reviewing cards right when SM-2 schedules them maximizes memory retention with the least total study time.',
        action: 'Open first deck',
        onClick: () => dueCards[0] && onStartDrill(dueCards[0].lectureId, undefined, false),
      });
    } else {
      tips.push({
        title: 'Build your active recall loop',
        body: 'Paste a lecture in Library, flip cards aloud before revealing answers, and use “Forgot it” honestly so weak items return sooner.',
      });
    }

    tips.push({
      title: `Peak rhythm: ${hoursInput >= 2.5 ? '50 min focus / 10 min break' : '25 min sprint / 5 min break'}`,
      body: `Start your heaviest topic around ${formatHourLabel(bestStudyHour)}. Close extra tabs and study in single-topic blocks.`,
    });

    tips.push({
      title: 'Interleave & teach it back',
      body: nearestSubject
        ? `${nearestSubject.subject.name} is coming up in ${nearestSubject.daysLeft} day${nearestSubject.daysLeft === 1 ? '' : 's'}. Mix flashcards with a 2-minute Teach-Back explanation.`
        : 'After flipping a difficult card, explain the idea in one simple sentence—this reveals gaps faster than re-reading notes.',
    });
    return tips;
  }, [weakestTopic, dueCards, hoursInput, bestStudyHour, nearestSubject, onStartDrill]);

  const handleBuild = async () => {
    setLoading(true);
    setError('');
    try {
      await onSaveDailyHours(hoursInput);
      const msg = await onGeneratePlan(hoursInput);
      setAdvice(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build study timetable.');
    } finally {
      setLoading(false);
    }
  };

  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const nodeBadgeColor = (status: RouteNode['status']) => {
    if (status === 'done') return 'bg-[#047857] text-white border-[#047857]';
    if (status === 'weak') return 'bg-[#B91C1C] text-white border-[#B91C1C]';
    if (status === 'active') return 'bg-[#0F4C5C] text-white border-[#0F4C5C]';
    return 'bg-[#E2E8F0] text-[#475467] border-[#CBD5E1]';
  };

  return (
    <div className="relative min-h-[calc(100vh-8rem)]">
      {/* Top right subtle toggle to admire the 3D scene clearly */}
      <div className="relative z-10 flex justify-end mb-4">
        <button
          type="button"
          onClick={() => setZenMode((z) => !z)}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#102E38] text-[#E6F4F6] border border-[#2C6473] hover:bg-[#17404E] transition-colors"
        >
          {zenMode ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          {zenMode ? 'Show Planner' : 'View 3D Background'}
        </button>
      </div>

      {zenMode ? (
        <div className="relative z-10 min-h-[55vh] flex flex-col justify-end items-center pb-8 text-center">
          <div className="max-w-lg px-6 py-4 rounded-xl bg-[#0D2B35]/90 border border-[#2C6473] text-[#F0F9FA]">
            <p className="font-display text-lg font-medium leading-snug">“{currentQuote.text}”</p>
            <p className="mt-1.5 text-xs text-[#9CD8DF]">— {currentQuote.author}</p>
          </div>
        </div>
      ) : (
        <div className="relative z-10 space-y-6 pb-8">
          {/* Hero Row: Title + Daily Controls + Daily Motivational Quote */}
          <section className="grid lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-7 rounded-2xl p-6 bg-[#0F3542]/90 border border-[#2B6676] text-white flex flex-col justify-between gap-4">
              <div>
                <p className="text-xs font-medium tracking-wide uppercase text-[#9AD9E0] flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5" />
                  Daily Study Command
                </p>
                <h1 className="mt-2 font-display text-3xl sm:text-4xl font-semibold leading-tight text-balance">
                  Your daily routine, study guidance & learning route
                </h1>
                <p className="mt-2 text-sm text-[#CDEAF0] max-w-[58ch]">
                  Balanced around your exam dates, {dueCards.length} cards due today, and your peak focus hour ({formatHourLabel(bestStudyHour)}).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-[#CDEAF0] bg-[#0B2832] border border-[#2B6676] rounded-lg px-3 py-2">
                  <span>Daily hours</span>
                  <input
                    type="number"
                    min={0.5}
                    max={12}
                    step={0.5}
                    value={hoursInput}
                    onChange={(e) => setHoursInput(Number(e.target.value) || 1)}
                    className="w-14 px-1.5 py-0.5 text-sm font-semibold text-white bg-transparent border-b border-[#5FA8B5] focus:outline-none tabular-nums text-center"
                  />
                </label>
                <button
                  type="button"
                  disabled={loading || subjects.length === 0}
                  onClick={() => void handleBuild()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-[#F59E0B] text-[#101828] rounded-lg hover:bg-[#FBBF24] disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Calendar className="w-4 h-4" />}
                  Generate Weekly Plan
                </button>
              </div>
            </div>

            {/* Daily Motivation Quote Card */}
            <div className="lg:col-span-5 rounded-2xl p-6 bg-[rgba(255,255,255,0.95)] border border-[#D8E7EA] flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F4C5C]">
                    <Sun className="w-4 h-4 text-[#D97706]" />
                    Quote of the day · {currentQuote.theme}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuoteOffset((o) => o + 1)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#475467] hover:text-[#0F4C5C]"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Another quote
                  </button>
                </div>
                <div className="flex gap-2.5 items-start">
                  <Quote className="w-5 h-5 text-[#0F4C5C]/40 shrink-0 mt-1" />
                  <p className="font-display text-xl font-medium text-[#101828] leading-snug">
                    {currentQuote.text}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-[#E4E7EC] text-xs">
                <span className="font-medium text-[#475467]">— {currentQuote.author}</span>
                <span className="font-mono tabular-nums text-[#0F4C5C]">
                  {completedRoutineCount}/{dailyRoutine.length} routine done
                </span>
              </div>
            </div>
          </section>

          {error && (
            <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] rounded-xl px-4 py-3 text-sm">
              {error}
            </div>
          )}
          {advice && (
            <div className="bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] rounded-xl px-5 py-3.5 text-sm">
              {advice}
            </div>
          )}

          {/* Study Route Map (Visual Journey) */}
          <section className="rounded-2xl p-6 bg-[rgba(255,255,255,0.95)] border border-[#D8E7EA] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Route className="w-5 h-5 text-[#0F4C5C]" />
                <h2 className="font-display text-xl font-semibold text-[#101828]">Your study route map</h2>
              </div>
              <span className="text-xs text-[#667085] tabular-nums">
                Tap any checkpoint for step-by-step guidance
              </span>
            </div>

            {/* Winding responsive horizontal path */}
            <div className="relative overflow-x-auto pb-2">
              <div className="flex items-start gap-2 min-w-[680px] relative">
                {routeNodes.map((node, idx) => {
                  const selected = node.id === activeRouteNode.id;
                  return (
                    <React.Fragment key={node.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedRouteId(node.id)}
                        className={`flex-1 min-w-[116px] text-left rounded-xl p-3 border transition-colors ${
                          selected
                            ? 'bg-[#EBF3F5] border-[#0F4C5C]'
                            : 'bg-[#F8FAFC] border-[#E4E7EC] hover:border-[#94A3B8]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`w-7 h-7 rounded-full border text-xs font-mono font-semibold inline-flex items-center justify-center shrink-0 ${nodeBadgeColor(node.status)}`}
                          >
                            {node.step}
                          </span>
                          <MapPin className={`w-3.5 h-3.5 ${selected ? 'text-[#0F4C5C]' : 'text-[#94A3B8]'}`} />
                        </div>
                        <p className="mt-2.5 text-sm font-semibold text-[#101828] truncate">{node.title}</p>
                        <p className="text-xs text-[#667085] tabular-nums mt-0.5 truncate">{node.subtitle}</p>
                        <div className="mt-2 h-1.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              node.status === 'done'
                                ? 'bg-[#047857]'
                                : node.status === 'weak'
                                  ? 'bg-[#B91C1C]'
                                  : 'bg-[#0F4C5C]'
                            }`}
                            style={{ width: `${Math.max(4, Math.min(100, node.progressPct))}%` }}
                          />
                        </div>
                      </button>
                      {idx < routeNodes.length - 1 && (
                        <div className="self-center shrink-0 text-[#94A3B8]">
                          <ArrowRight className="w-4 h-4" />
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            {/* Active Checkpoint Guidance Callout */}
            {activeRouteNode && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-[#F2F7F8] border border-[#CFE3E7] px-5 py-4">
                <div className="space-y-1 max-w-2xl">
                  <p className="text-xs font-semibold text-[#0F4C5C]">
                    Checkpoint {activeRouteNode.step}: {activeRouteNode.title}
                  </p>
                  <p className="text-sm text-[#334155] leading-relaxed">{activeRouteNode.guidance}</p>
                </div>
                {activeRouteNode.lectureId && (
                  <button
                    type="button"
                    onClick={() =>
                      onStartDrill(activeRouteNode.lectureId!, activeRouteNode.topic, activeRouteNode.onlyWeak)
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] whitespace-nowrap shrink-0"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    Start this step
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Daily Routine Timeline + Study Suggestions & Guidance */}
          <section className="grid lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 rounded-2xl p-6 bg-[rgba(255,255,255,0.95)] border border-[#D8E7EA] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Target className="w-5 h-5 text-[#0F4C5C]" />
                  <h2 className="font-display text-xl font-semibold text-[#101828]">Today’s daily routine</h2>
                </div>
                <span className="text-xs font-mono tabular-nums text-[#475467]">
                  {completedRoutineCount}/{dailyRoutine.length} checked
                </span>
              </div>

              <div className="h-1.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0F4C5C] rounded-full transition-all duration-300"
                  style={{ width: `${Math.round((completedRoutineCount / dailyRoutine.length) * 100)}%` }}
                />
              </div>

              <div className="divide-y divide-[#E4E7EC]">
                {dailyRoutine.map((slot) => {
                  const checked = Boolean(routineDone[slot.id]);
                  return (
                    <button
                      key={slot.id}
                      type="button"
                      onClick={() => toggleRoutineSlot(slot.id)}
                      className="w-full py-3.5 flex items-start gap-3 text-left group hover:bg-[#F8FAFC] px-2 -mx-2 rounded-lg transition-colors"
                    >
                      {checked ? (
                        <CheckSquare className="w-5 h-5 text-[#047857] shrink-0 mt-0.5" />
                      ) : (
                        <Square className="w-5 h-5 text-[#94A3B8] group-hover:text-[#0F4C5C] shrink-0 mt-0.5" />
                      )}
                      <div className={`flex-1 min-w-0 ${checked ? 'opacity-55 line-through' : ''}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[#101828]">{slot.title}</span>
                          <span className="text-xs font-mono tabular-nums text-[#0F4C5C] shrink-0">
                            {slot.timeRange} · {slot.minutes}m
                          </span>
                        </div>
                        <p className="text-xs text-[#475467] mt-1 leading-relaxed">{slot.detail}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Study Suggestions & Guidance + Exam Countdowns */}
            <div className="lg:col-span-5 space-y-6">
              <div className="rounded-2xl p-6 bg-[rgba(255,255,255,0.95)] border border-[#D8E7EA] space-y-4">
                <div className="flex items-center gap-2">
                  <Lightbulb className="w-5 h-5 text-[#D97706]" />
                  <h2 className="font-display text-xl font-semibold text-[#101828]">Study suggestions & guidance</h2>
                </div>
                <div className="space-y-3">
                  {studyGuidance.map((tip, i) => (
                    <div key={i} className="rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] p-4 space-y-1.5">
                      <p className="text-sm font-semibold text-[#101828]">{tip.title}</p>
                      <p className="text-xs text-[#475467] leading-relaxed">{tip.body}</p>
                      {tip.action && tip.onClick && (
                        <button
                          type="button"
                          onClick={tip.onClick}
                          className="pt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#0F4C5C] hover:underline"
                        >
                          {tip.action}
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Exam Countdowns */}
              <div className="rounded-2xl p-6 bg-[rgba(255,255,255,0.95)] border border-[#D8E7EA]">
                <h2 className="font-display text-lg font-semibold text-[#101828] mb-3">Exam countdowns</h2>
                {subjects.length === 0 ? (
                  <p className="text-sm text-[#667085]">Add a subject in Library to track exam dates here.</p>
                ) : (
                  <div className="divide-y divide-[#E4E7EC]">
                    {subjects.map((s) => {
                      const subCards = cards.filter((c) => c.subjectId === s.id);
                      const weakCount = subCards.filter((c) => isCardWeak(c)).length;
                      const daysLeft = s.examDate
                        ? Math.ceil((new Date(s.examDate).getTime() - now) / 86400000)
                        : null;
                      return (
                        <div key={s.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-medium text-[#101828]">{s.name}</p>
                            <p className="text-xs text-[#667085] tabular-nums">
                              {subCards.length} cards · {weakCount} weak
                              {daysLeft !== null ? ` · ${daysLeft >= 0 ? `${daysLeft}d left` : 'Passed'}` : ''}
                            </p>
                          </div>
                          <input
                            type="date"
                            value={s.examDate || ''}
                            onChange={(e) => void onUpdateExamDate(s.id, e.target.value)}
                            className="px-2.5 py-1 text-xs border border-[#E4E7EC] rounded-lg bg-white"
                            aria-label={`Exam date for ${s.name}`}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Weekly Timetable */}
          <section className="rounded-2xl p-6 bg-[rgba(255,255,255,0.95)] border border-[#D8E7EA] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl font-semibold text-[#101828]">Weekly timetable</h2>
              <span className="text-xs font-mono tabular-nums text-[#667085]">
                {plans.length > 0 ? `${completedPlanCount}/${plans.length} blocks finished` : 'Click “Generate Weekly Plan” above'}
              </span>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
              {days.map((day) => {
                const dayBlocks = plans.filter((p) => p.day === day);
                return (
                  <div key={day} className="bg-[#F8FAFC] border border-[#E4E7EC] rounded-xl p-3.5 space-y-2.5 min-h-[145px]">
                    <h3 className="font-display text-sm font-semibold text-[#101828]">{day}</h3>
                    {dayBlocks.length === 0 ? (
                      <p className="text-xs text-[#667085]">Rest / catch-up</p>
                    ) : (
                      <div className="space-y-2">
                        {dayBlocks.map((b) => (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => void onToggleBlock(b.id, !b.completed)}
                            className="w-full text-left flex items-start gap-2 text-xs group"
                          >
                            {b.completed ? (
                              <CheckSquare className="w-4 h-4 text-[#047857] shrink-0 mt-0.5" />
                            ) : (
                              <Square className="w-4 h-4 text-[#94A3B8] group-hover:text-[#0F4C5C] shrink-0 mt-0.5" />
                            )}
                            <div className={b.completed ? 'opacity-60 line-through' : ''}>
                              <p className="font-medium text-[#101828]">{b.subjectName}</p>
                              <p className="text-[#475467]">{b.focusTopic}</p>
                              <p className="text-[#667085] tabular-nums mt-0.5">
                                {b.hours}h · {b.cardsTarget} cards
                              </p>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
