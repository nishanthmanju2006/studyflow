import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  BookOpen,
  Calendar,
  FolderDown,
  Loader2,
  LogOut,
  Plus,
  Smartphone,
  Target,
  Trash2,
} from 'lucide-react';
import { auth, googleProvider, testConnection } from './lib/firebase';
import {
  addStudentResource,
  createSharedDeck,
  createStudyRoom,
  createSubject,
  deleteLectureDoc,
  deleteResourceDoc,
  deleteSubjectDoc,
  ensureUserProfile,
  fetchLectureCards,
  fetchLectureResources,
  fetchReviewEvents,
  fetchRoomStats,
  fetchSharedDeck,
  fetchStudyPlans,
  fetchUserLectures,
  fetchUserStudyRooms,
  fetchUserSubjects,
  findStudyRoomByCode,
  logReviewEvent,
  replaceStudyPlan,
  saveIngestedLecture,
  toggleStudyPlanBlock,
  updateCardReview,
  updateLectureMindMap,
  updateLectureTranslation,
  updateSubjectExamDate,
  updateUserProfilePrefs,
  upsertRoomStat,
} from './lib/store';
import { DEMO_PACKS } from './lib/seedData';
import { calculateSM2, computeTopicStats, isCardMastered, isCardWeak, type ReviewQuality } from './lib/sm2';
import type {
  CoverKey,
  Flashcard,
  Lecture,
  ReviewEvent,
  SharedDeck,
  StudyPlanBlock,
  StudyResource,
  StudyRoom,
  StudyRoomStat,
  Subject,
  SupportedLang,
  UserProfile,
} from './types';
import { AddLectureModal } from './components/AddLectureModal';
import { AppScene3D, type SceneTheme } from './components/AppScene3D';
import { LectureWorkspace } from './components/LectureWorkspace';
import { ExamPredictorView, RecallDashboard, StudyRoomsView } from './components/DashboardViews';
import { PlannerView } from './components/PlannerView';
import { DownloadsHubView } from './components/DownloadsHubView';
import { MobileApiView } from './components/MobileApiView';
import { OfflineIndicator, PWAInstallButton } from './lib/pwa';
import { YouTubePreviewCard } from './components/YouTubeQuickPreview';
import { extractYouTubeId } from './lib/sm2';

const HERO_IMG = '/src/assets/images/hero_study_desk_1797918904336.jpg';
const COVER_MAP: Record<CoverKey, string> = {
  physics: '/src/assets/images/subject_physics_cover_1797918903657.jpg',
  cs: '/src/assets/images/subject_cs_cover_1797918904429.jpg',
  bio: '/src/assets/images/subject_bio_cover_1797918904160.jpg',
  default: '/src/assets/images/hero_study_desk_1797918904336.jpg',
};

type NavPage = 'library' | 'recall' | 'planner' | 'downloads' | 'mobile' | 'predict' | 'rooms';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState('');
  const [profile, setProfile] = useState<UserProfile | null>(null);

  const [page, setPage] = useState<NavPage>('library');
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [lectures, setLectures] = useState<Lecture[]>([]);
  const [cardsByLecture, setCardsByLecture] = useState<Record<string, Flashcard[]>>({});
  const [resourcesByLecture, setResourcesByLecture] = useState<Record<string, StudyResource[]>>({});
  const [reviews, setReviews] = useState<ReviewEvent[]>([]);
  const [plans, setPlans] = useState<StudyPlanBlock[]>([]);
  const [rooms, setRooms] = useState<StudyRoom[]>([]);
  const [selectedRoom, setSelectedRoom] = useState<StudyRoom | null>(null);
  const [roomStats, setRoomStats] = useState<StudyRoomStat[]>([]);

  const [activeLectureId, setActiveLectureId] = useState<string | null>(null);
  const [workspaceInit, setWorkspaceInit] = useState<{
    tab?: 'cards' | 'chat' | 'map' | 'visuals';
    topic?: string | null;
    onlyWeak?: boolean;
  }>({});
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState<string>('all');
  const [showAddModal, setShowAddModal] = useState(false);
  const [quickUrl, setQuickUrl] = useState('');
  const [dataLoading, setDataLoading] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [toast, setToast] = useState('');

  // Shared deck view (?share=...)
  const [sharedDeck, setSharedDeck] = useState<SharedDeck | null>(null);
  const [sharedIdx, setSharedIdx] = useState(0);
  const [sharedFlipped, setSharedFlipped] = useState(false);

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3200);
  };

  useEffect(() => {
    void testConnection();
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    if (tabParam && ['library', 'recall', 'planner', 'downloads', 'mobile', 'predict', 'rooms'].includes(tabParam)) {
      setPage(tabParam as NavPage);
    }
    const shareId = params.get('share');
    if (shareId) {
      fetchSharedDeck(shareId)
        .then((d) => {
          if (d) setSharedDeck(d);
        })
        .catch(() => {});
    }
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!authReady || !user) {
      setProfile(null);
      setSubjects([]);
      setLectures([]);
      setCardsByLecture({});
      setResourcesByLecture({});
      setReviews([]);
      setPlans([]);
      setRooms([]);
      setActiveLectureId(null);
      return;
    }

    let cancelled = false;
    const loadAll = async () => {
      setDataLoading(true);
      try {
        const [prof, subs, lecs, revs, plns, rms] = await Promise.all([
          ensureUserProfile(user.uid, user.displayName || 'Student', user.email || ''),
          fetchUserSubjects(user.uid),
          fetchUserLectures(user.uid),
          fetchReviewEvents(user.uid),
          fetchStudyPlans(user.uid),
          fetchUserStudyRooms(user.uid),
        ]);
        if (cancelled) return;
        setProfile(prof);
        setSubjects(subs);
        setLectures(lecs);
        setReviews(revs);
        setPlans(plns);
        setRooms(rms);

        const cardEntries = await Promise.all(
          lecs.map(async (l) => [l.id, await fetchLectureCards(user.uid, l.id)] as const),
        );
        if (cancelled) return;
        setCardsByLecture(Object.fromEntries(cardEntries));
      } catch (err) {
        console.error(err);
      } finally {
        if (!cancelled) setDataLoading(false);
      }
    };
    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  // Load lecture resources when opening a lecture
  useEffect(() => {
    if (!user || !activeLectureId || resourcesByLecture[activeLectureId]) return;
    fetchLectureResources(user.uid, activeLectureId)
      .then((res) => {
        setResourcesByLecture((prev) => ({ ...prev, [activeLectureId]: res }));
      })
      .catch(() => {});
  }, [user, activeLectureId, resourcesByLecture]);

  const allCards = useMemo(() => Object.values(cardsByLecture).flat(), [cardsByLecture]);

  const handleSignIn = async () => {
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Sign-in was canceled or blocked by the browser.',
      );
    }
  };

  const handleLoadStarterDecks = async () => {
    if (!user || seeding) return;
    setSeeding(true);
    try {
      const addedSubs: Subject[] = [];
      const addedLecs: Lecture[] = [];
      const newCardMap: Record<string, Flashcard[]> = {};
      const newResMap: Record<string, StudyResource[]> = {};

      for (const pack of DEMO_PACKS) {
        const sub = await createSubject(user.uid, pack.subject);
        addedSubs.push(sub);
        const res = await saveIngestedLecture(
          user.uid,
          sub.id,
          pack.lecture,
          pack.cards,
          pack.resources,
        );
        addedLecs.push(res.lecture);
        newCardMap[res.lecture.id] = res.cards;
        newResMap[res.lecture.id] = res.resources;
      }
      setSubjects((p) => [...p, ...addedSubs]);
      setLectures((p) => [...p, ...addedLecs]);
      setCardsByLecture((p) => ({ ...p, ...newCardMap }));
      setResourcesByLecture((p) => ({ ...p, ...newResMap }));
      flashToast('Loaded 2 starter lectures with flashcards and mind maps.');
    } finally {
      setSeeding(false);
    }
  };

  const handleCreateSubject = async (input: { name: string; coverKey: CoverKey; examDate?: string }) => {
    if (!user) throw new Error('Sign in required');
    const created = await createSubject(user.uid, input);
    setSubjects((p) => [...p, created]);
    return created;
  };

  const handleIngestComplete = async (payload: {
    subjectId: string;
    lecture: Omit<Lecture, 'id' | 'userId' | 'subjectId' | 'cardCount' | 'masteredCount'>;
    cards: Array<{
      topic: string;
      question: string;
      answer: string;
      difficulty: 'easy' | 'medium' | 'hard';
      timestampSec: number;
      misconception?: string;
      distractors?: string[];
    }>;
    suggestedResources: Array<{ title: string; note?: string }>;
  }) => {
    if (!user) return;
    const saved = await saveIngestedLecture(
      user.uid,
      payload.subjectId,
      payload.lecture,
      payload.cards,
      payload.suggestedResources,
    );
    setLectures((p) => [saved.lecture, ...p]);
    setCardsByLecture((p) => ({ ...p, [saved.lecture.id]: saved.cards }));
    setResourcesByLecture((p) => ({ ...p, [saved.lecture.id]: saved.resources }));
    setActiveLectureId(saved.lecture.id);
    setWorkspaceInit({ tab: 'cards', topic: null, onlyWeak: false });
    setPage('library');
    flashToast(`Created ${saved.cards.length} timestamped flashcards.`);
  };

  const handleReviewCard = async (card: Flashcard, quality: ReviewQuality) => {
    if (!user) return;
    const sm2 = calculateSM2(card, quality);
    const updatedCard: Flashcard = { ...card, ...sm2 };
    const list = (cardsByLecture[card.lectureId] || []).map((c) =>
      c.id === card.id ? updatedCard : c,
    );
    const masteredCount = list.filter((c) => isCardMastered(c)).length;

    setCardsByLecture((prev) => ({ ...prev, [card.lectureId]: list }));
    setLectures((prev) =>
      prev.map((l) => (l.id === card.lectureId ? { ...l, masteredCount } : l)),
    );

    await updateCardReview(user.uid, card.lectureId, card.id, sm2, masteredCount);
    await logReviewEvent(user.uid, {
      lectureId: card.lectureId,
      cardId: card.id,
      topic: card.topic,
      quality,
    });

    const newEvent: ReviewEvent = {
      id: `local_${Date.now()}`,
      userId: user.uid,
      lectureId: card.lectureId,
      cardId: card.id,
      topic: card.topic,
      quality,
      hourOfDay: new Date().getHours(),
    };
    setReviews((prev) => [...prev, newEvent]);

    // Update daily study streak
    const today = new Date().toISOString().slice(0, 10);
    if (profile && profile.lastStudyDate !== today) {
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const nextStreak = profile.lastStudyDate === yesterday ? profile.studyStreak + 1 : 1;
      setProfile({ ...profile, studyStreak: nextStreak, lastStudyDate: today });
      await updateUserProfilePrefs(user.uid, { studyStreak: nextStreak, lastStudyDate: today });
    }
  };

  const handleCardRewriteSaved = async (
    lectureId: string,
    cardId: string,
    patch: { rewrittenHint?: string; question?: string; answer?: string },
  ) => {
    if (!user) return;
    setCardsByLecture((prev) => ({
      ...prev,
      [lectureId]: (prev[lectureId] || []).map((c) =>
        c.id === cardId ? { ...c, ...patch } : c,
      ),
    }));
    await updateCardReview(user.uid, lectureId, cardId, patch);
  };

  const handleTranslateDeck = async (lecture: Lecture, targetLang: SupportedLang) => {
    if (!user) return;
    const deckCards = cardsByLecture[lecture.id] || [];
    const res = await fetch('/api/lecture/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetLang,
        summary: lecture.summary,
        cards: deckCards.map((c) => ({
          id: c.id,
          topic: c.topic,
          question: c.question,
          answer: c.answer,
        })),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      flashToast(data.error || 'Translation failed.');
      return;
    }
    const translatedCards = (data.cards || []) as Array<{
      id: string;
      topic: string;
      question: string;
      answer: string;
    }>;
    const nextSummary = String(data.summary || lecture.summary);

    setLectures((prev) =>
      prev.map((l) =>
        l.id === lecture.id ? { ...l, language: targetLang, summary: nextSummary } : l,
      ),
    );
    setCardsByLecture((prev) => ({
      ...prev,
      [lecture.id]: (prev[lecture.id] || []).map((c) => {
        const hit = translatedCards.find((tc) => tc.id === c.id);
        return hit ? { ...c, topic: hit.topic, question: hit.question, answer: hit.answer } : c;
      }),
    }));
    await updateLectureTranslation(user.uid, lecture.id, targetLang, nextSummary, translatedCards);
    flashToast(`Translated deck to ${targetLang === 'ta' ? 'Tamil' : targetLang === 'hi' ? 'Hindi' : 'English'}.`);
  };

  const handleEnableReminders = async () => {
    if (!user || !profile) return;
    const dueCount = allCards.filter((c) => c.nextDueAt <= Date.now()).length;
    if ('Notification' in window) {
      const perm = await Notification.requestPermission();
      if (perm === 'granted' && dueCount > 0) {
        new Notification('StudyFlow Reminder', {
          body: `${dueCount} flashcards are due for review today.`,
        });
      }
    }
    setProfile({ ...profile, remindersEnabled: true });
    await updateUserProfilePrefs(user.uid, { remindersEnabled: true });
    flashToast(`Reminders enabled (${dueCount} cards due today).`);
  };

  const handleGeneratePlan = async (dailyHours: number): Promise<string> => {
    if (!user) throw new Error('Sign in required');
    const now = Date.now();
    const subjectPayload = subjects.map((s) => {
      const subCards = allCards.filter((c) => c.subjectId === s.id);
      return {
        id: s.id,
        name: s.name,
        examDate: s.examDate || undefined,
        weakCount: subCards.filter((c) => isCardWeak(c)).length,
        dueCount: subCards.filter((c) => c.nextDueAt <= now).length,
      };
    });
    const res = await fetch('/api/planner/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subjects: subjectPayload,
        dailyHours,
        bestStudyHour: profile?.bestStudyHour ?? 19,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not generate plan.');
    const saved = await replaceStudyPlan(
      user.uid,
      plans.map((p) => p.id),
      data.blocks || [],
    );
    setPlans(saved);
    return data.advice || 'Weekly plan updated.';
  };

  const activeLecture = lectures.find((l) => l.id === activeLectureId) || null;
  const activeSubject = activeLecture
    ? subjects.find((s) => s.id === activeLecture.subjectId)
    : undefined;

  const filteredLectures =
    selectedSubjectFilter === 'all'
      ? lectures
      : lectures.filter((l) => l.subjectId === selectedSubjectFilter);

  const dueTotal = allCards.filter((c) => c.nextDueAt <= Date.now()).length;
  const masteredTotal = allCards.filter((c) => isCardMastered(c)).length;
  const overallProgress = allCards.length ? masteredTotal / allCards.length : 0.25;
  const sceneTheme: SceneTheme = !user
    ? 'landing'
    : activeLecture
      ? 'workspace'
      : page;

  return (
    <div className="min-h-screen bg-[#0b252e] text-[#101828] flex flex-col relative">
      {/* Persistent unified 3D background across every page */}
      <AppScene3D theme={sceneTheme} progressRatio={overallProgress} />

      {/* Top Bar Contract: 3 clean zones, single line (no backdrop-blur over WebGL) */}
      <header className="sticky top-0 z-30 border-b border-[#E4E7EC] bg-white/95">
        <div className="max-w-[1280px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand wordmark */}
          <button
            type="button"
            onClick={() => {
              setActiveLectureId(null);
              setPage('library');
            }}
            className="font-display text-xl font-bold tracking-tight text-[#101828] whitespace-nowrap shrink-0"
          >
            StudyFlow
          </button>

          {/* Zone 2: 5 concise single-line nav links */}
          {user ? (
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#475467]">
              {(
                [
                  ['library', 'Library'],
                  ['recall', 'Recall'],
                  ['planner', 'Planner'],
                  ['downloads', 'Downloads'],
                  ['mobile', 'App & API'],
                  ['predict', 'Predict'],
                  ['rooms', 'Rooms'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setActiveLectureId(null);
                    setPage(id);
                  }}
                  className={`whitespace-nowrap shrink-0 transition-colors pb-0.5 ${
                    page === id && !activeLectureId
                      ? 'text-[#0F4C5C] border-b-2 border-[#0F4C5C]'
                      : 'hover:text-[#101828]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </nav>
          ) : (
            <div className="hidden md:flex items-center gap-6 text-sm text-[#667085]">
              <span className="whitespace-nowrap">YouTube to Flashcards</span>
              <span className="whitespace-nowrap">Grounded Chat</span>
              <span className="whitespace-nowrap">Voice Recall</span>
              <span className="whitespace-nowrap">Exam Planner</span>
            </div>
          )}

          {/* Zone 3: Install & 1 primary action */}
          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton
              compact
              onOpenMobilePage={user ? () => {
                setActiveLectureId(null);
                setPage('mobile');
              } : undefined}
            />
            {user ? (
              <button
                type="button"
                onClick={() => setShowAddModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span className="hidden sm:inline">Add Lecture</span>
                <span className="sm:hidden">Add</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="px-4 py-2 text-xs sm:text-sm font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] transition-colors whitespace-nowrap shrink-0"
              >
                Sign in with Google
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile compact nav strip when signed in */}
      {user && (
        <div className="relative z-20 md:hidden border-b border-[#E4E7EC] bg-white px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium">
          {(
            [
              ['library', 'Library'],
              ['recall', 'Recall'],
              ['planner', 'Planner'],
              ['downloads', 'Downloads'],
              ['mobile', 'App & API'],
              ['predict', 'Predict'],
              ['rooms', 'Rooms'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setActiveLectureId(null);
                setPage(id);
              }}
              className={`whitespace-nowrap shrink-0 ${
                page === id && !activeLectureId ? 'text-[#0F4C5C] font-semibold' : 'text-[#475467]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Offline indicator */}
      <OfflineIndicator />

      {/* Toast feedback */}
      {toast && (
        <div className="fixed bottom-20 md:bottom-5 right-5 z-50 bg-[#101828] text-white text-sm px-4 py-2.5 rounded-lg shadow-md">
          {toast}
        </div>
      )}

      {/* Main Content (extra bottom padding on mobile for native bottom tab bar) */}
      <main className="relative z-10 flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-24 md:pb-8">
        {/* Shared deck link viewer (works signed in or out!) */}
        {sharedDeck && !activeLectureId && (
          <div className="mb-8 bg-[rgba(255,255,255,0.96)] border border-[#E4E7EC] rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs text-[#667085]">Shared deck by {sharedDeck.ownerName} · {sharedDeck.subjectName || 'StudyFlow'}</p>
                <h2 className="font-display text-2xl font-semibold text-[#101828] mt-0.5">{sharedDeck.title}</h2>
                <p className="text-sm text-[#475467] mt-1 max-w-2xl">{sharedDeck.summary}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSharedDeck(null);
                  window.history.replaceState({}, '', window.location.pathname);
                }}
                className="text-xs font-medium text-[#667085] hover:text-[#101828]"
              >
                Close shared view
              </button>
            </div>
            {sharedDeck.cards[sharedIdx] && (
              <div
                onClick={() => setSharedFlipped((f) => !f)}
                className="border border-[#E4E7EC] rounded-xl p-6 bg-[#F7F8FA] cursor-pointer space-y-2"
              >
                <p className="text-xs text-[#667085] tabular-nums">
                  Card {sharedIdx + 1} of {sharedDeck.cards.length} · {sharedDeck.cards[sharedIdx].topic} · Tap to flip
                </p>
                <p className="font-display text-xl font-semibold text-[#101828]">
                  {sharedFlipped ? sharedDeck.cards[sharedIdx].answer : sharedDeck.cards[sharedIdx].question}
                </p>
              </div>
            )}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setSharedFlipped(false);
                  setSharedIdx((i) => (i - 1 + sharedDeck.cards.length) % sharedDeck.cards.length);
                }}
                className="px-3 py-1.5 text-xs border border-[#E4E7EC] rounded-lg"
              >
                Previous
              </button>
              <button
                type="button"
                onClick={() => {
                  setSharedFlipped(false);
                  setSharedIdx((i) => (i + 1) % sharedDeck.cards.length);
                }}
                className="px-3 py-1.5 text-xs bg-[#0F4C5C] text-white rounded-lg"
              >
                Next card
              </button>
            </div>
          </div>
        )}

        {!authReady ? (
          <div className="py-24 flex items-center justify-center">
            <div className="inline-flex items-center gap-2 text-sm text-white bg-[#0F3542]/92 border border-[#2B6676] px-5 py-3 rounded-xl">
              <Loader2 className="w-4 h-4 animate-spin text-[#7DD3D8]" />
              Loading StudyFlow...
            </div>
          </div>
        ) : !user ? (
          /* Signed-out Landing Hero */
          <div className="space-y-10">
            <section className="grid lg:grid-cols-12 gap-8 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-center space-y-6 rounded-2xl p-6 sm:p-8 bg-[#0F3542]/92 border border-[#2B6676] text-white">
                <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-tight text-white leading-[1.08] text-balance">
                  Turn any YouTube lecture into a study plan in 60 seconds.
                </h1>
                <p className="text-base sm:text-lg text-[#CDEAF0] leading-relaxed max-w-[54ch]">
                  Paste a lecture link or upload audio to generate timestamp-linked flashcards, exact LaTeX math notes, visual diagrams, grounded transcript chat, voice recall, and SM-2 spaced repetition.
                </p>
                <div className="flex flex-col sm:flex-row gap-2 pt-1 max-w-xl">
                  <input
                    type="text"
                    value={quickUrl}
                    onChange={(e) => setQuickUrl(e.target.value)}
                    placeholder="Paste any YouTube lecture URL to preview live..."
                    className="flex-1 px-3.5 py-2.5 text-sm bg-white text-[#101828] placeholder:text-[#667085] border border-[#D0D5DD] rounded-lg focus:outline-none focus:border-[#7DD3D8]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSignIn()}
                    className="px-5 py-2.5 text-sm font-semibold bg-[#F59E0B] text-[#0B2430] rounded-lg hover:bg-[#FBBF24] transition-colors whitespace-nowrap shrink-0"
                  >
                    Continue with Google
                  </button>
                </div>
                <p className="text-xs text-[#A5D4DE]">
                  Paste a link to watch & verify the lecture immediately. Sign in with Google to generate and save your study pack.
                </p>
                {authError && <p className="text-sm text-[#FECACA]">{authError}</p>}
              </div>

              <div className="lg:col-span-6 rounded-2xl overflow-hidden border border-[#2B6676] bg-[#0F3542]/80 min-h-[320px]">
                {extractYouTubeId(quickUrl) ? (
                  <iframe
                    key={extractYouTubeId(quickUrl)!}
                    src={`https://www.youtube-nocookie.com/embed/${extractYouTubeId(quickUrl)!}?rel=0`}
                    title="YouTube lecture preview"
                    className="w-full h-full min-h-[320px] bg-black"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                  />
                ) : (
                  <img
                    src={HERO_IMG}
                    alt="Calm university study desk with lecture notes and laptop"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                )}
              </div>
            </section>

            {/* Full-width 4-column capability strip */}
            <section className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6 bg-[rgba(255,255,255,0.95)] border border-[#D8E7EA] rounded-2xl p-6 sm:p-7">
              <div className="space-y-1.5">
                <h2 className="font-display text-base font-semibold text-[#101828]">Timestamped flashcards</h2>
                <p className="text-sm text-[#475467] leading-relaxed">
                  Every generated card links straight back to the exact moment in the video, with SM-2 spaced repetition scheduling.
                </p>
              </div>
              <div className="space-y-1.5">
                <h2 className="font-display text-base font-semibold text-[#101828]">Exact math & study packs</h2>
                <p className="text-sm text-[#475467] leading-relaxed">
                  Equations render cleanly with KaTeX across cards, theory notes, mind maps, and downloadable PDF, HTML, or Markdown study packs.
                </p>
              </div>
              <div className="space-y-1.5">
                <h2 className="font-display text-base font-semibold text-[#101828]">Visual diagrams & chat</h2>
                <p className="text-sm text-[#475467] leading-relaxed">
                  Generate labeled study diagrams, attach reference images, and ask questions strictly grounded in the lecture transcript.
                </p>
              </div>
              <div className="space-y-1.5">
                <h2 className="font-display text-base font-semibold text-[#101828]">Rich mind map & recall</h2>
                <p className="text-sm text-[#475467] leading-relaxed">
                  Explore concept nodes with theory takeaways, formulas, exam tips, Feynman teach-back, voice recall, and daily study routines.
                </p>
              </div>
            </section>
          </div>
        ) : activeLecture ? (
          <LectureWorkspace
            lecture={activeLecture}
            subjectName={activeSubject?.name || 'Subject'}
            cards={cardsByLecture[activeLecture.id] || []}
            resources={resourcesByLecture[activeLecture.id] || []}
            initialTab={workspaceInit.tab || 'cards'}
            initialFilterTopic={workspaceInit.topic || null}
            initialOnlyWeak={Boolean(workspaceInit.onlyWeak)}
            onBack={() => setActiveLectureId(null)}
            onOpenDownloads={() => {
              setActiveLectureId(null);
              setPage('downloads');
            }}
            onReviewCard={handleReviewCard}
            onCardRewriteSaved={(cardId, patch) =>
              handleCardRewriteSaved(activeLecture.id, cardId, patch)
            }
            onTranslateDeck={(lang) => handleTranslateDeck(activeLecture, lang)}
            onMindMapUpdated={async (nextMap) => {
              setLectures((prev) =>
                prev.map((l) =>
                  l.id === activeLecture.id ? { ...l, mindMap: nextMap } : l,
                ),
              );
              await updateLectureMindMap(user.uid, activeLecture.id, nextMap);
              flashToast('Mind map enriched with theory & formulas.');
            }}
            onShareDeck={async () => {
              const shareId = await createSharedDeck(
                user.uid,
                profile?.displayName || 'Student',
                activeLecture,
                activeSubject?.name || 'Course',
                cardsByLecture[activeLecture.id] || [],
              );
              return shareId;
            }}
            onAddResource={async (input) => {
              const created = await addStudentResource(user.uid, activeLecture.id, input);
              setResourcesByLecture((prev) => ({
                ...prev,
                [activeLecture.id]: [created, ...(prev[activeLecture.id] || [])],
              }));
            }}
            onDeleteResource={async (resId) => {
              await deleteResourceDoc(user.uid, activeLecture.id, resId);
              setResourcesByLecture((prev) => ({
                ...prev,
                [activeLecture.id]: (prev[activeLecture.id] || []).filter((r) => r.id !== resId),
              }));
            }}
          />
        ) : dataLoading ? (
          <div className="py-24 flex items-center justify-center">
            <div className="inline-flex items-center gap-2 text-sm text-white bg-[#0F3542]/92 border border-[#2B6676] px-5 py-3 rounded-xl">
              <Loader2 className="w-4 h-4 animate-spin text-[#7DD3D8]" />
              Syncing your study library...
            </div>
          </div>
        ) : page === 'library' ? (
          <div className="space-y-8">
            <div className="flex flex-wrap items-end justify-between gap-4 rounded-2xl bg-[#0F3542]/92 border border-[#2B6676] px-6 py-5 text-white">
              <div>
                <h1 className="font-display text-3xl font-semibold text-white">
                  Welcome back, {(profile?.displayName || 'Student').split(' ')[0]}
                </h1>
                <p className="mt-1 text-sm text-[#CDEAF0] tabular-nums">
                  {dueTotal} cards due today · {profile?.studyStreak ?? 0}-day streak · {subjects.length} subjects
                </p>
              </div>
              <button
                type="button"
                onClick={() => void signOut(auth)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#CDEAF0] hover:text-white border border-[#2B6676] px-3 py-1.5 rounded-lg hover:bg-white/10 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>

            {/* Real-time YouTube quick paste & live preview bar */}
            <section className="space-y-3">
              <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-4 flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  value={quickUrl}
                  onChange={(e) => setQuickUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && extractYouTubeId(quickUrl)) {
                      e.preventDefault();
                      setShowAddModal(true);
                    }
                  }}
                  placeholder="Paste any YouTube lecture link here for instant preview & deck generation..."
                  className="flex-1 px-3.5 py-2.5 text-sm border border-[#E4E7EC] rounded-lg focus:outline-none focus:border-[#0F4C5C]"
                />
                <button
                  type="button"
                  onClick={() => setShowAddModal(true)}
                  className="px-5 py-2.5 text-sm font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] transition-colors whitespace-nowrap shrink-0"
                >
                  {extractYouTubeId(quickUrl) ? 'Generate Study Deck' : 'Add Lecture'}
                </button>
              </div>
              {extractYouTubeId(quickUrl) && (
                <YouTubePreviewCard
                  url={quickUrl}
                  actionLabel="Generate flashcards & summary"
                  onAction={() => setShowAddModal(true)}
                />
              )}
            </section>

            {subjects.length === 0 ? (
              <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-10 text-center space-y-4">
                <BookOpen className="w-8 h-8 mx-auto text-[#0F4C5C]" />
                <div className="max-w-md mx-auto space-y-1.5">
                  <h2 className="font-display text-xl font-semibold text-[#101828]">Your study library is ready</h2>
                  <p className="text-sm text-[#475467]">
                    Paste a YouTube lecture URL to create your first deck, or load two pre-processed starter lectures to explore every feature right away.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAddModal(true)}
                    className="px-5 py-2.5 text-sm font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47]"
                  >
                    Add YouTube Lecture
                  </button>
                  <button
                    type="button"
                    disabled={seeding}
                    onClick={() => void handleLoadStarterDecks()}
                    className="px-5 py-2.5 text-sm font-medium border border-[#E4E7EC] bg-white text-[#101828] rounded-lg hover:bg-[#F2F4F7] disabled:opacity-50"
                  >
                    {seeding ? 'Loading starters...' : 'Load starter lectures'}
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Subjects Grid */}
                <section className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-lg font-semibold text-white bg-[#0D2B35]/85 border border-[#2B6676] px-3.5 py-1.5 rounded-lg">
                      Subjects
                    </h2>
                    {selectedSubjectFilter !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setSelectedSubjectFilter('all')}
                        className="text-xs font-medium text-[#0B2430] bg-[#7DD3D8] px-3 py-1.5 rounded-lg hover:bg-[#99E2E6]"
                      >
                        Show all lectures
                      </button>
                    )}
                  </div>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {subjects.map((sub) => {
                      const subLecs = lectures.filter((l) => l.subjectId === sub.id);
                      const subCards = allCards.filter((c) => c.subjectId === sub.id);
                      const subMastered = subCards.filter((c) => isCardMastered(c)).length;
                      const pct = subCards.length ? Math.round((subMastered / subCards.length) * 100) : 0;
                      const isSelected = selectedSubjectFilter === sub.id;

                      return (
                        <div
                          key={sub.id}
                          onClick={() =>
                            setSelectedSubjectFilter(isSelected ? 'all' : sub.id)
                          }
                          className={`bg-white border rounded-xl overflow-hidden cursor-pointer transition-colors ${
                            isSelected ? 'border-[#0F4C5C]' : 'border-[#E4E7EC] hover:border-[#CBD5E1]'
                          }`}
                        >
                          <div className="h-32 bg-[#EBF3F5] overflow-hidden">
                            <img
                              src={COVER_MAP[sub.coverKey] || COVER_MAP.default}
                              alt={sub.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="p-5 space-y-3">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <h3 className="font-display text-lg font-semibold text-[#101828]">{sub.name}</h3>
                                <p className="text-xs text-[#667085] tabular-nums mt-0.5">
                                  {subLecs.length} lectures · {subCards.length} cards
                                  {sub.examDate ? ` · Exam ${sub.examDate}` : ''}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  await deleteSubjectDoc(user.uid, sub.id);
                                  setSubjects((p) => p.filter((s) => s.id !== sub.id));
                                }}
                                className="p-1.5 text-[#98A2B3] hover:text-[#B91C1C]"
                                aria-label={`Delete subject ${sub.name}`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-xs text-[#475467] tabular-nums">
                                <span>Mastery</span>
                                <span>{pct}%</span>
                              </div>
                              <div className="h-1.5 bg-[#F2F4F7] rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-[#0F4C5C] rounded-full transition-all"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Lecture Decks */}
                <section className="space-y-4">
                  <h2 className="inline-block font-display text-lg font-semibold text-white bg-[#0D2B35]/85 border border-[#2B6676] px-3.5 py-1.5 rounded-lg">
                    {selectedSubjectFilter === 'all'
                      ? 'All lecture decks'
                      : `${subjects.find((s) => s.id === selectedSubjectFilter)?.name || ''} lectures`}
                  </h2>
                  <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl divide-y divide-[#E4E7EC]">
                    {filteredLectures.length === 0 ? (
                      <p className="p-6 text-sm text-[#667085]">No lectures in this subject yet.</p>
                    ) : (
                      filteredLectures.map((lec) => {
                        const sub = subjects.find((s) => s.id === lec.subjectId);
                        const lecCards = cardsByLecture[lec.id] || [];
                        const due = lecCards.filter((c) => c.nextDueAt <= Date.now()).length;
                        const weak = lecCards.filter((c) => isCardWeak(c)).length;

                        return (
                          <div
                            key={lec.id}
                            className="p-5 flex flex-wrap items-center justify-between gap-4 hover:bg-[#F7F8FA] transition-colors"
                          >
                            <div
                              className="min-w-0 flex-1 cursor-pointer"
                              onClick={() => {
                                setWorkspaceInit({ tab: 'cards', topic: null, onlyWeak: false });
                                setActiveLectureId(lec.id);
                              }}
                            >
                              <h3 className="font-display text-base font-semibold text-[#101828] truncate">
                                {lec.title}
                              </h3>
                              <p className="text-xs text-[#667085] tabular-nums mt-1">
                                {sub?.name || 'Subject'} · {lecCards.length} cards · {due} due
                                {weak > 0 ? ` · ${weak} weak` : ''} · {lec.language.toUpperCase()}
                              </p>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setWorkspaceInit({ tab: 'chat', topic: null, onlyWeak: false });
                                  setActiveLectureId(lec.id);
                                }}
                                className="text-xs font-medium text-[#475467] hover:text-[#101828] whitespace-nowrap"
                              >
                                Chat
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setWorkspaceInit({ tab: 'cards', topic: null, onlyWeak: false });
                                  setActiveLectureId(lec.id);
                                }}
                                className="px-3.5 py-1.5 text-xs font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] whitespace-nowrap"
                              >
                                Study deck
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await deleteLectureDoc(user.uid, lec.id);
                                  setLectures((p) => p.filter((x) => x.id !== lec.id));
                                }}
                                className="p-1.5 text-[#98A2B3] hover:text-[#B91C1C]"
                                aria-label={`Delete lecture ${lec.title}`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </section>
              </>
            )}
          </div>
        ) : page === 'recall' ? (
          <RecallDashboard
            profile={profile}
            subjects={subjects}
            lectures={lectures}
            cards={allCards}
            reviews={reviews}
            onStartDrill={(lectureId, topic, onlyWeak) => {
              setWorkspaceInit({ tab: 'cards', topic: topic || null, onlyWeak });
              setActiveLectureId(lectureId);
            }}
            onEnableReminders={handleEnableReminders}
          />
        ) : page === 'planner' ? (
          <PlannerView
            subjects={subjects}
            lectures={lectures}
            cards={allCards}
            plans={plans}
            dailyHours={profile?.dailyHours ?? 2}
            bestStudyHour={profile?.bestStudyHour ?? 19}
            onSaveDailyHours={async (hours) => {
              setProfile((p) => (p ? { ...p, dailyHours: hours } : p));
              await updateUserProfilePrefs(user.uid, { dailyHours: hours });
            }}
            onUpdateExamDate={async (subjectId, examDate) => {
              setSubjects((prev) =>
                prev.map((s) => (s.id === subjectId ? { ...s, examDate } : s)),
              );
              await updateSubjectExamDate(user.uid, subjectId, examDate);
            }}
            onGeneratePlan={handleGeneratePlan}
            onToggleBlock={async (planId, completed) => {
              setPlans((prev) => prev.map((p) => (p.id === planId ? { ...p, completed } : p)));
              await toggleStudyPlanBlock(user.uid, planId, completed);
            }}
            onStartDrill={(lectureId, topic, onlyWeak) => {
              setWorkspaceInit({ tab: 'cards', topic: topic || null, onlyWeak });
              setActiveLectureId(lectureId);
            }}
          />
        ) : page === 'downloads' ? (
          <DownloadsHubView
            subjects={subjects}
            lectures={lectures}
            cardsByLecture={cardsByLecture}
            onOpenLecture={(lectureId, targetTab) => {
              setWorkspaceInit({ tab: targetTab || 'cards', topic: null, onlyWeak: false });
              setActiveLectureId(lectureId);
            }}
            onNotify={flashToast}
          />
        ) : page === 'mobile' ? (
          <MobileApiView user={user} onNotify={flashToast} />
        ) : page === 'predict' ? (
          <ExamPredictorView lectures={lectures} cards={allCards} />
        ) : (
          <StudyRoomsView
            rooms={rooms}
            selectedRoom={selectedRoom}
            roomStats={roomStats}
            lectures={lectures}
            onCreateRoom={async (name, deckTitle) => {
              const room = await createStudyRoom(user.uid, { name, deckTitle });
              setRooms((p) => [room, ...p]);
              setSelectedRoom(room);
              const stats = await fetchRoomStats(room.id);
              setRoomStats(stats);
              flashToast(`Room created! Share code: ${room.code}`);
            }}
            onJoinByCode={async (code) => {
              const found = await findStudyRoomByCode(code);
              if (!found) throw new Error('No room found with that code.');
              setRooms((p) => (p.some((r) => r.id === found.id) ? p : [found, ...p]));
              setSelectedRoom(found);
              const stats = await fetchRoomStats(found.id);
              setRoomStats(stats);
            }}
            onSelectRoom={async (room) => {
              setSelectedRoom(room);
              const stats = await fetchRoomStats(room.id);
              setRoomStats(stats);
            }}
            onSyncMyProgress={async (roomId) => {
              const weakTopics = computeTopicStats(allCards)
                .filter((t) => t.status === 'weak')
                .map((t) => t.topic);
              const mastered = allCards.filter((c) => isCardMastered(c)).length;
              await upsertRoomStat(roomId, user.uid, {
                displayName: profile?.displayName || 'Student',
                weakTopics,
                cardsMastered: mastered,
                cardsTotal: allCards.length,
              });
              const stats = await fetchRoomStats(roomId);
              setRoomStats(stats);
              flashToast('Synced your progress with the study room.');
            }}
          />
        )}
      </main>

      <footer className="relative z-10 border-t border-[#E4E7EC] bg-white/95 mb-16 md:mb-0">
        <div className="max-w-[1280px] mx-auto px-6 py-5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#667085]">
          <span>StudyFlow · Turn any YouTube lecture into lasting recall</span>
          <span>Android PWA · Secured Real-Time Mobile API v1</span>
        </div>
      </footer>

      {/* Native-feeling Android Bottom Navigation Bar */}
      {user && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 border-t border-[#E4E7EC] grid grid-cols-5 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        >
          {(
            [
              ['library', 'Library', BookOpen],
              ['recall', 'Recall', Target],
              ['planner', 'Planner', Calendar],
              ['downloads', 'Downloads', FolderDown],
              ['mobile', 'App & API', Smartphone],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = page === id && !activeLectureId;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setActiveLectureId(null);
                  setPage(id);
                }}
                className={`flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium ${
                  active ? 'text-[#0F4C5C]' : 'text-[#667085]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {user && (
        <AddLectureModal
          open={showAddModal}
          onClose={() => setShowAddModal(false)}
          subjects={subjects}
          initialUrl={quickUrl}
          onCreateSubject={handleCreateSubject}
          onIngestComplete={async (payload) => {
            await handleIngestComplete(payload);
            setQuickUrl('');
          }}
        />
      )}
    </div>
  );
}
