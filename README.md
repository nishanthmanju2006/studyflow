# StudyFlow — AI Study Companion for Every Course

StudyFlow is a full-stack, mobile-ready AI study companion designed for students across **all disciplines**—Medicine/MBBS, MBA, Law, Engineering, Science, Commerce, Arts, and Competitive Exams. Turn YouTube lectures, audio, PDFs, PPTX slides, and photos into flashcards, math-ready theory notes, interactive concept maps, adaptive quizzes, daily life & study plans, and study-hour analytics.

---

## Features

- **Lecture & Document Ingestion:** Paste any YouTube link or upload PDFs, PPTX decks, and study photos to generate structured summaries, LaTeX formulas (KaTeX), key terms, and timestamp-linked flashcards.
- **Interactive Concept Maps & Visual Notes:** Explore connected topic maps enriched with theory and formulas, plus concept-explainer visuals saved for offline review.
- **Universal AI Quiz Studio:** Generate MCQs, case scenarios (clinical, business, legal, technical), and short-answer quizzes for any course field or learned deck.
- **Personal Life & Study Coach:** Ask structured questions with clear definitions and formulas, and build a balanced full-day routine covering wake-up, meals, exercise, deep study, breaks, recall, and sleep.
- **Progress & Study Hours Analytics:** Track daily focus hours with a live Pomodoro timer, 7/14-day area/bar charts, subject & activity pie charts, quiz history, and SM-2 spaced repetition.
- **Downloads Hub (Offline Packs):** Separate access to downloaded lecture theory, math formulas, flashcards, and mind maps saved locally for offline study.
- **Collaborative Study Rooms:** Create or join study rooms with a share code and sync progress in real time across users and devices via Cloud Firestore.
- **3D Aurora Interface & Android PWA:** Responsive bottom-tab mobile layout, WebGL 3D background scenes, service worker app-shell caching, and home-screen install support.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4, Three.js, Recharts, KaTeX, Lucide Icons, jsPDF, JSZip
- **Backend:** Node.js, Express 4 (`server.ts`), TypeScript (`tsx`)
- **AI (Server-Side Only):** `@google/genai` (Gemini API key stays strictly on the server—never exposed in frontend bundles or Android packages)
- **Database & Auth:** Firebase Authentication (Google Sign-In) & Cloud Firestore with real-time `onSnapshot` listeners
- **Deployment:** Docker + Google Cloud Run + installable Android PWA (optional Play Store TWA via Bubblewrap)

---

## Project Structure

```text
.
├── public/                 # PWA manifest, service worker (sw.js), icons
├── src/
│   ├── components/         # Feature views (Library, Quiz, Progress, Planner, Predict, Coach, Downloads, Rooms)
│   ├── lib/                # Firebase setup, Firestore store, SM-2 algorithm, course tracks, PDF/doc helpers
│   ├── App.tsx             # Main shell, navigation, auth gate, real-time sync
│   └── types.ts            # Shared TypeScript types
├── server.ts               # Express API server & Vite/static hosting
├── server-security.ts      # Security headers, rate limiting, input sanitization, auth checks
├── firestore.rules         # Cloud Firestore security rules
├── firebase-blueprint.json # Firestore collection schema documentation
├── firebase-applet-config.json # Public Firebase web app config
├── Dockerfile              # Multi-stage production build for Cloud Run
├── DEPLOYMENT.md           # Full Cloud Run, Firebase & Android deployment guide
└── .env.example            # Required server environment variables template
```

---

## Local Development

### Prerequisites
- Node.js 20+ (Node 22 recommended)
- A Google Gemini API key
- A Firebase project with Google Sign-In and Cloud Firestore enabled

### Setup
1. Install dependencies:
   ```bash
   npm install
   ```
2. Create a `.env` file based on `.env.example`:
   ```env
   GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
   APP_URL="http://localhost:3000"
   ```
3. Configure `firebase-applet-config.json` with your Firebase web app config and deploy `firestore.rules`.
4. Start the development server:
   ```bash
   npm run dev
   ```
5. Open `http://localhost:3000`.

### Scripts
- `npm run dev` — Start Express + Vite dev server on port 3000
- `npm run build` — Build production frontend bundle to `dist/`
- `npm run lint` — Run TypeScript type checking (`tsc --noEmit`)

---

## Security Notes

- **API Key Safety:** Never place `GEMINI_API_KEY` in `VITE_*` variables, frontend source files, or Git commits. All AI calls go through server routes in `server.ts`.
- **Server Hardening:** Includes security headers (`nosniff`, `Referrer-Policy`, `Permissions-Policy`), path-traversal/query attack filtering, prototype-pollution sanitization, and sliding-window rate limits in `server-security.ts`.
- **Firestore Security:** User data is isolated by `request.auth.uid` with default-deny rules in `firestore.rules`. Review and tighten rules before launching broadly to a large public audience.

---

## Deployment (Google Cloud Run & Android)

See **[DEPLOYMENT.md](./DEPLOYMENT.md)** for full instructions on:
1. Storing `GEMINI_API_KEY` in Google Cloud Secret Manager.
2. Building and deploying the `Dockerfile` to Google Cloud Run.
3. Adding your live Cloud Run domain to **Firebase Authentication → Authorized domains**.
4. Deploying `firestore.rules`.
5. Installing StudyFlow on Android via Chrome (**Install App**) or packaging it for the Google Play Store using Bubblewrap (TWA).
