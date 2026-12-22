import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  CoverKey,
  DownloadedPackRecord,
  DownloadFormatTag,
  Flashcard,
  Lecture,
  LectureVisual,
  ReviewEvent,
  SharedDeck,
  StudyPlanBlock,
  StudyResource,
  StudyRoom,
  StudyRoomStat,
  Subject,
  SupportedLang,
  UserProfile,
} from '../types';

export function makeId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export async function ensureUserProfile(
  uid: string,
  displayName: string,
  email: string,
): Promise<UserProfile> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return {
        uid,
        displayName: String(data.displayName || displayName || 'Student'),
        email: String(data.email || email),
        studyStreak: Number(data.studyStreak || 0),
        lastStudyDate: data.lastStudyDate ? String(data.lastStudyDate) : undefined,
        bestStudyHour: typeof data.bestStudyHour === 'number' ? data.bestStudyHour : 19,
        dailyHours: Number(data.dailyHours || 2),
        preferredLang: (['en', 'ta', 'hi'].includes(data.preferredLang)
          ? data.preferredLang
          : 'en') as SupportedLang,
        remindersEnabled: Boolean(data.remindersEnabled),
      };
    }

    const profile: UserProfile = {
      uid,
      displayName: (displayName || 'Student').slice(0, 120),
      email: email.slice(0, 200),
      studyStreak: 0,
      bestStudyHour: 19,
      dailyHours: 2,
      preferredLang: 'en',
      remindersEnabled: false,
    };

    await setDoc(ref, {
      ...profile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return profile;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserProfilePrefs(
  uid: string,
  patch: Partial<
    Pick<
      UserProfile,
      'displayName' | 'studyStreak' | 'lastStudyDate' | 'bestStudyHour' | 'dailyHours' | 'preferredLang' | 'remindersEnabled'
    >
  >,
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function fetchUserSubjects(uid: string): Promise<Subject[]> {
  const path = `users/${uid}/subjects`;
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(40));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Subject, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createSubject(
  uid: string,
  input: { name: string; description?: string; coverKey: CoverKey; examDate?: string },
): Promise<Subject> {
  const id = makeId('sub');
  const path = `users/${uid}/subjects/${id}`;
  const payload = {
    userId: uid,
    name: input.name.trim().slice(0, 80),
    description: (input.description || '').trim().slice(0, 300),
    coverKey: input.coverKey,
    examDate: (input.examDate || '').slice(0, 32),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, path), payload);
    return { id, ...payload };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateSubjectExamDate(
  uid: string,
  subjectId: string,
  examDate: string,
): Promise<void> {
  const path = `users/${uid}/subjects/${subjectId}`;
  try {
    await updateDoc(doc(db, path), {
      examDate: examDate.slice(0, 32),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteSubjectDoc(uid: string, subjectId: string): Promise<void> {
  const path = `users/${uid}/subjects/${subjectId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fetchUserLectures(uid: string): Promise<Lecture[]> {
  const path = `users/${uid}/lectures`;
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(60));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Lecture, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchLectureCards(uid: string, lectureId: string): Promise<Flashcard[]> {
  const path = `users/${uid}/lectures/${lectureId}/cards`;
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Flashcard, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

const utf8Encoder = new TextEncoder();

function truncateUtf8(value: string, maxBytes: number): string {
  const clean = String(value || '').trim();
  if (utf8Encoder.encode(clean).length <= maxBytes) return clean;
  let out = '';
  let used = 0;
  for (const ch of clean) {
    const size = utf8Encoder.encode(ch).length;
    if (used + size > maxBytes) break;
    out += ch;
    used += size;
  }
  return out.trim();
}

export async function saveIngestedLecture(
  uid: string,
  subjectId: string,
  lectureInput: Omit<Lecture, 'id' | 'userId' | 'subjectId' | 'cardCount' | 'masteredCount'>,
  cardsInput: Array<{
    topic: string;
    question: string;
    answer: string;
    difficulty: 'easy' | 'medium' | 'hard';
    timestampSec: number;
    misconception?: string;
    distractors?: string[];
  }>,
  resourcesInput: Array<{ title: string; note?: string; url?: string }>,
): Promise<{ lecture: Lecture; cards: Flashcard[]; resources: StudyResource[] }> {
  const lectureId = makeId('lec');
  const lecturePath = `users/${uid}/lectures/${lectureId}`;
  const now = Date.now();

  const safeCardsInput = (Array.isArray(cardsInput) ? cardsInput : [])
    .map((c) => {
      const topic = truncateUtf8(c?.topic || 'Core Concept', 110) || 'Core Concept';
      const question = truncateUtf8(c?.question || '', 560);
      const answer = truncateUtf8(c?.answer || '', 1400);
      const distractors = (Array.isArray(c?.distractors) ? c.distractors : [])
        .map((d) => truncateUtf8(String(d || ''), 260))
        .filter(Boolean)
        .slice(0, 4);
      return {
        topic,
        question,
        answer,
        difficulty: (['easy', 'medium', 'hard'].includes(c?.difficulty) ? c.difficulty : 'medium') as
          | 'easy'
          | 'medium'
          | 'hard',
        timestampSec: Math.max(0, Math.min(86400, Math.round(Number(c?.timestampSec) || 0))),
        misconception: truncateUtf8(c?.misconception || '', 460),
        distractors,
      };
    })
    .filter((c) => c.question.length > 0 && c.answer.length > 0)
    .slice(0, 50);

  if (safeCardsInput.length === 0) {
    throw new Error('No flashcards were returned for this video. Please try another link or paste a transcript.');
  }

  const safeResourcesInput = (Array.isArray(resourcesInput) ? resourcesInput : [])
    .map((r) => ({
      title: truncateUtf8(r?.title || '', 150),
      url: truncateUtf8(r?.url || '', 480),
      note: truncateUtf8(r?.note || '', 1100),
    }))
    .filter((r) => r.title.length > 0)
    .slice(0, 6);

  try {
    const batch = writeBatch(db);
    const lectureDoc = {
      userId: uid,
      subjectId,
      title: truncateUtf8(lectureInput.title || 'Untitled Lecture', 170) || 'Untitled Lecture',
      sourceUrl: truncateUtf8(lectureInput.sourceUrl || '', 480),
      youtubeId: truncateUtf8(lectureInput.youtubeId || '', 32),
      channelTitle: truncateUtf8(lectureInput.channelTitle || 'YouTube', 110),
      durationSec: Math.max(0, Math.min(86400, Math.round(Number(lectureInput.durationSec) || 0))),
      summary: truncateUtf8(lectureInput.summary || '', 3800),
      transcriptSource: (['captions', 'web_grounded', 'transcribe', 'manual', 'demo'].includes(
        lectureInput.transcriptSource,
      )
        ? lectureInput.transcriptSource
        : 'web_grounded') as Lecture['transcriptSource'],
      language: (['en', 'ta', 'hi'].includes(lectureInput.language) ? lectureInput.language : 'en') as SupportedLang,
      keyTerms: (Array.isArray(lectureInput.keyTerms) ? lectureInput.keyTerms : [])
        .map((t) => truncateUtf8(String(t || ''), 80))
        .filter(Boolean)
        .slice(0, 30),
      segments: (Array.isArray(lectureInput.segments) ? lectureInput.segments : [])
        .filter((s) => s && typeof s === 'object')
        .slice(0, 40),
      mindMap:
        lectureInput.mindMap && typeof lectureInput.mindMap === 'object'
          ? {
              nodes: Array.isArray(lectureInput.mindMap.nodes) ? lectureInput.mindMap.nodes.slice(0, 20) : [],
              edges: Array.isArray(lectureInput.mindMap.edges) ? lectureInput.mindMap.edges.slice(0, 30) : [],
            }
          : { nodes: [], edges: [] },
      cardCount: safeCardsInput.length,
      masteredCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    batch.set(doc(db, lecturePath), lectureDoc);

    const createdCards: Flashcard[] = [];
    for (const c of safeCardsInput) {
      const cardId = makeId('crd');
      const cardPayload = {
        userId: uid,
        lectureId,
        subjectId,
        topic: c.topic,
        question: c.question,
        answer: c.answer,
        difficulty: c.difficulty,
        timestampSec: c.timestampSec,
        misconception: c.misconception,
        distractors: c.distractors,
        ease: 2.5,
        interval: 0,
        reps: 0,
        lapses: 0,
        nextDueAt: now,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, `${lecturePath}/cards/${cardId}`), cardPayload);
      createdCards.push({ id: cardId, ...cardPayload });
    }

    const createdResources: StudyResource[] = [];
    for (const r of safeResourcesInput) {
      const resId = makeId('res');
      const resPayload = {
        userId: uid,
        lectureId,
        title: r.title,
        url: r.url,
        note: r.note,
        sourceType: 'ai' as const,
        createdAt: serverTimestamp(),
      };
      batch.set(doc(db, `${lecturePath}/resources/${resId}`), resPayload);
      createdResources.push({ id: resId, ...resPayload });
    }

    await batch.commit();
    return {
      lecture: { id: lectureId, ...lectureDoc },
      cards: createdCards,
      resources: createdResources,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, lecturePath);
  }
}

export async function deleteLectureDoc(uid: string, lectureId: string): Promise<void> {
  const path = `users/${uid}/lectures/${lectureId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function updateCardReview(
  uid: string,
  lectureId: string,
  cardId: string,
  patch: Partial<
    Pick<
      Flashcard,
      'ease' | 'interval' | 'reps' | 'lapses' | 'nextDueAt' | 'lastReviewedAt' | 'question' | 'answer' | 'topic' | 'difficulty' | 'rewrittenHint'
    >
  >,
  masteredCount?: number,
): Promise<void> {
  const cardPath = `users/${uid}/lectures/${lectureId}/cards/${cardId}`;
  try {
    await updateDoc(doc(db, cardPath), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
    if (typeof masteredCount === 'number') {
      await updateDoc(doc(db, `users/${uid}/lectures/${lectureId}`), {
        masteredCount,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, cardPath);
  }
}

export async function updateLectureTranslation(
  uid: string,
  lectureId: string,
  language: SupportedLang,
  summary: string,
  translatedCards: Array<{ id: string; topic: string; question: string; answer: string }>,
): Promise<void> {
  const path = `users/${uid}/lectures/${lectureId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, path), {
      language,
      summary: summary.slice(0, 4000),
      updatedAt: serverTimestamp(),
    });
    for (const c of translatedCards) {
      batch.update(doc(db, `${path}/cards/${c.id}`), {
        topic: c.topic.slice(0, 120),
        question: c.question.slice(0, 600),
        answer: c.answer.slice(0, 1500),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function logReviewEvent(
  uid: string,
  input: { lectureId: string; cardId: string; topic: string; quality: number },
): Promise<void> {
  const id = makeId('rev');
  const path = `users/${uid}/reviews/${id}`;
  try {
    await setDoc(doc(db, path), {
      userId: uid,
      lectureId: input.lectureId,
      cardId: input.cardId,
      topic: input.topic.slice(0, 120),
      quality: input.quality,
      hourOfDay: new Date().getHours(),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function fetchReviewEvents(uid: string): Promise<ReviewEvent[]> {
  const path = `users/${uid}/reviews`;
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReviewEvent, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchLectureResources(uid: string, lectureId: string): Promise<StudyResource[]> {
  const path = `users/${uid}/lectures/${lectureId}/resources`;
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudyResource, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function addStudentResource(
  uid: string,
  lectureId: string,
  input: { title: string; url?: string; note?: string },
): Promise<StudyResource> {
  const id = makeId('res');
  const path = `users/${uid}/lectures/${lectureId}/resources/${id}`;
  const payload = {
    userId: uid,
    lectureId,
    title: input.title.trim().slice(0, 160),
    url: (input.url || '').trim().slice(0, 500),
    note: (input.note || '').trim().slice(0, 1200),
    sourceType: 'student' as const,
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, path), payload);
    return { id, ...payload };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteResourceDoc(uid: string, lectureId: string, resourceId: string): Promise<void> {
  const path = `users/${uid}/lectures/${lectureId}/resources/${resourceId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fetchStudyPlans(uid: string): Promise<StudyPlanBlock[]> {
  const path = `users/${uid}/studyPlans`;
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(40));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudyPlanBlock, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function replaceStudyPlan(
  uid: string,
  existingIds: string[],
  blocks: Array<{
    day: string;
    subjectId?: string;
    subjectName: string;
    focusTopic?: string;
    hours: number;
    cardsTarget: number;
  }>,
): Promise<StudyPlanBlock[]> {
  const basePath = `users/${uid}/studyPlans`;
  try {
    const batch = writeBatch(db);
    for (const oldId of existingIds) {
      batch.delete(doc(db, `${basePath}/${oldId}`));
    }
    const created: StudyPlanBlock[] = [];
    for (const b of blocks.slice(0, 21)) {
      const id = makeId('pln');
      const payload = {
        userId: uid,
        day: b.day.slice(0, 20),
        subjectId: (b.subjectId || '').slice(0, 128),
        subjectName: b.subjectName.slice(0, 80),
        focusTopic: (b.focusTopic || '').slice(0, 160),
        hours: Math.max(0.25, Math.min(12, Number(b.hours) || 1)),
        cardsTarget: Math.max(0, Math.min(500, Math.round(Number(b.cardsTarget) || 10))),
        completed: false,
        createdAt: serverTimestamp(),
      };
      batch.set(doc(db, `${basePath}/${id}`), payload);
      created.push({ id, ...payload });
    }
    await batch.commit();
    return created;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, basePath);
  }
}

export async function toggleStudyPlanBlock(
  uid: string,
  planId: string,
  completed: boolean,
): Promise<void> {
  const path = `users/${uid}/studyPlans/${planId}`;
  try {
    await updateDoc(doc(db, path), { completed });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createSharedDeck(
  uid: string,
  ownerName: string,
  lecture: Lecture,
  subjectName: string,
  cards: Flashcard[],
): Promise<string> {
  const shareId = makeId('deck');
  const path = `sharedDecks/${shareId}`;
  try {
    await setDoc(doc(db, path), {
      ownerId: uid,
      ownerName: ownerName.slice(0, 80),
      title: lecture.title.slice(0, 180),
      subjectName: subjectName.slice(0, 80),
      youtubeId: (lecture.youtubeId || '').slice(0, 32),
      summary: lecture.summary.slice(0, 2000),
      cards: cards.slice(0, 45).map((c) => ({
        topic: c.topic.slice(0, 120),
        question: c.question.slice(0, 600),
        answer: c.answer.slice(0, 1500),
        difficulty: c.difficulty,
        timestampSec: c.timestampSec,
      })),
      createdAt: serverTimestamp(),
    });
    return shareId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function fetchSharedDeck(shareId: string): Promise<SharedDeck | null> {
  const path = `sharedDecks/${shareId}`;
  try {
    const snap = await getDoc(doc(db, path));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<SharedDeck, 'id'>) };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function createStudyRoom(
  uid: string,
  input: { name: string; deckTitle: string; shareId?: string },
): Promise<StudyRoom> {
  const code = `SF-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const id = code;
  const path = `studyRooms/${id}`;
  const payload = {
    ownerId: uid,
    name: input.name.trim().slice(0, 100),
    code,
    deckTitle: input.deckTitle.trim().slice(0, 160),
    shareId: (input.shareId || '').slice(0, 128),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, path), payload);
    return { id, ...payload };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function fetchUserStudyRooms(uid: string): Promise<StudyRoom[]> {
  const path = 'studyRooms';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudyRoom, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function findStudyRoomByCode(code: string): Promise<StudyRoom | null> {
  const clean = code.trim().toUpperCase();
  if (!/^[A-Z0-9\-]{4,16}$/.test(clean)) return null;
  const path = `studyRooms/${clean}`;
  try {
    const snap = await getDoc(doc(db, path));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<StudyRoom, 'id'>) };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function upsertRoomStat(
  roomId: string,
  uid: string,
  input: { displayName: string; weakTopics: string[]; cardsMastered: number; cardsTotal: number },
): Promise<void> {
  const path = `studyRooms/${roomId}/stats/${uid}`;
  try {
    await setDoc(doc(db, path), {
      userId: uid,
      roomId,
      displayName: input.displayName.slice(0, 80),
      weakTopics: input.weakTopics.slice(0, 20),
      cardsMastered: Math.max(0, input.cardsMastered),
      cardsTotal: Math.max(0, input.cardsTotal),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchRoomStats(roomId: string): Promise<StudyRoomStat[]> {
  const path = `studyRooms/${roomId}/stats`;
  try {
    const q = query(collection(db, path), where('roomId', '==', roomId), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudyRoomStat, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// Offline revision cache (localStorage)
export function saveDeckOffline(lecture: Lecture, cards: Flashcard[]): void {
  try {
    localStorage.setItem(
      `studyflow_offline_${lecture.id}`,
      JSON.stringify({ lecture, cards, savedAt: Date.now() }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function isDeckSavedOffline(lectureId: string): boolean {
  try {
    return Boolean(localStorage.getItem(`studyflow_offline_${lectureId}`));
  } catch {
    return false;
  }
}

export function removeDeckOffline(lectureId: string): void {
  try {
    localStorage.removeItem(`studyflow_offline_${lectureId}`);
  } catch {
    // ignore
  }
}

export async function updateLectureMindMap(
  uid: string,
  lectureId: string,
  mindMap: NonNullable<Lecture['mindMap']>,
): Promise<void> {
  const path = `users/${uid}/lectures/${lectureId}`;
  try {
    await updateDoc(doc(db, path), {
      mindMap: {
        nodes: Array.isArray(mindMap.nodes) ? mindMap.nodes.slice(0, 20) : [],
        edges: Array.isArray(mindMap.edges) ? mindMap.edges.slice(0, 30) : [],
      },
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function loadLectureVisuals<T = unknown>(lectureId: string): T[] {
  try {
    const raw = localStorage.getItem(`studyflow_visuals_${lectureId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function saveLectureVisuals<T = unknown>(lectureId: string, items: T[]): void {
  try {
    localStorage.setItem(`studyflow_visuals_${lectureId}`, JSON.stringify(items.slice(0, 20)));
  } catch {
    // Ignore storage quota errors
  }
}

const DOWNLOADS_INDEX_KEY = 'studyflow_downloads_index_v1';

function detectHasMath(lecture: Lecture, cards: Flashcard[]): boolean {
  const sample = [
    lecture.summary,
    ...lecture.segments.map((s) => `${s.summary} ${s.text}`),
    ...(lecture.mindMap?.nodes || []).map((n) => n.formula || ''),
    ...cards.map((c) => `${c.question} ${c.answer}`),
  ].join(' ');
  return /\$[^$\n]+\$|\\\(|\\\[|\\frac|\\sqrt|\\sum|\\int|\\alpha|\\beta|\\theta|\\partial|\\lim/.test(sample);
}

export function loadDownloadedPacks(): DownloadedPackRecord[] {
  try {
    const raw = localStorage.getItem(DOWNLOADS_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DownloadedPackRecord[]) : [];
  } catch {
    return [];
  }
}

export function recordDownloadedPack(
  lecture: Lecture,
  subjectName: string,
  cards: Flashcard[],
  visuals: LectureVisual[],
  format: DownloadFormatTag,
): DownloadedPackRecord[] {
  const current = loadDownloadedPacks();
  const existing = current.find((r) => r.lectureId === lecture.id);
  const nextFormats: DownloadFormatTag[] = Array.from(
    new Set([...(existing?.formats || []), format]),
  );
  // Keep lightweight offline snapshot (trim overly bulky images only if quota fails)
  const record: DownloadedPackRecord = {
    lectureId: lecture.id,
    title: lecture.title,
    subjectName: subjectName || existing?.subjectName || 'General',
    formats: nextFormats,
    lastDownloadedAt: Date.now(),
    downloadCount: (existing?.downloadCount || 0) + 1,
    cardCount: cards.length,
    segmentCount: lecture.segments.length,
    visualCount: visuals.length,
    hasMath: detectHasMath(lecture, cards),
    lecture,
    cards,
    visuals: visuals.slice(0, 16),
  };

  const next = [record, ...current.filter((r) => r.lectureId !== lecture.id)].slice(0, 25);
  try {
    localStorage.setItem(DOWNLOADS_INDEX_KEY, JSON.stringify(next));
  } catch {
    // Fallback without embedded large images if localStorage quota is tight
    const compactRecord: DownloadedPackRecord = {
      ...record,
      visuals: record.visuals.filter((v) => v.kind === 'svg').slice(0, 10),
    };
    const compactNext = [compactRecord, ...current.filter((r) => r.lectureId !== lecture.id)].slice(0, 20);
    try {
      localStorage.setItem(DOWNLOADS_INDEX_KEY, JSON.stringify(compactNext));
      return compactNext;
    } catch {
      return current;
    }
  }
  return next;
}

export function removeDownloadedPack(lectureId: string): DownloadedPackRecord[] {
  const next = loadDownloadedPacks().filter((r) => r.lectureId !== lectureId);
  try {
    localStorage.setItem(DOWNLOADS_INDEX_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}
