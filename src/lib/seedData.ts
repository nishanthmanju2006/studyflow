import type { CoverKey, DifficultyLevel, LectureSegment, MindMapData } from '../types';

export interface DemoPack {
  subject: {
    name: string;
    description: string;
    coverKey: CoverKey;
    examDate: string;
  };
  lecture: {
    title: string;
    sourceUrl: string;
    youtubeId: string;
    channelTitle: string;
    durationSec: number;
    summary: string;
    transcriptSource: 'demo';
    language: 'en';
    keyTerms: string[];
    segments: LectureSegment[];
    mindMap: MindMapData;
  };
  cards: Array<{
    topic: string;
    question: string;
    answer: string;
    difficulty: DifficultyLevel;
    timestampSec: number;
    misconception: string;
    distractors: string[];
  }>;
  resources: Array<{ title: string; note: string; url?: string }>;
}

const twoWeeks = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
const threeWeeks = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10);

export const DEMO_PACKS: DemoPack[] = [
  {
    subject: {
      name: 'Database Systems',
      description: 'Transactions, ACID properties, indexing, and query optimization.',
      coverKey: 'cs',
      examDate: twoWeeks,
    },
    lecture: {
      title: 'Transactions, ACID & B-Tree Indexing Explained',
      sourceUrl: 'https://www.youtube.com/watch?v=HXV3zeQKqGY',
      youtubeId: 'HXV3zeQKqGY',
      channelTitle: 'StudyFlow Starter Deck',
      durationSec: 1620,
      summary:
        'A concise walkthrough of how relational databases preserve correctness during crashes and concurrent updates. Covers ACID guarantees, write-ahead logging, isolation levels, and why B-Tree indexes turn full-table scans into logarithmic lookups.',
      transcriptSource: 'demo',
      language: 'en',
      keyTerms: [
        'Atomicity',
        'Consistency',
        'Isolation',
        'Durability',
        'Write-Ahead Log',
        'Dirty Read',
        'Serializable',
        'B-Tree Index',
        'Cardinality',
      ],
      segments: [
        {
          index: 0,
          title: 'ACID & Atomic Transfers',
          summary: 'Why banking transfers must execute completely or roll back cleanly.',
          startSec: 0,
          endSec: 420,
          text: 'Atomicity ensures that a transaction is all-or-nothing. Imagine transferring $100 from Account A to Account B. Deducting from A and crediting B must succeed as a single indivisible unit. If the server crashes between those two writes, rollback restores Account A to its original balance. Consistency guarantees every constraint and foreign key rule remains valid before and after the transaction.',
        },
        {
          index: 1,
          title: 'Write-Ahead Logging & Durability',
          summary: 'How committed data survives power loss using sequential logs.',
          startSec: 420,
          endSec: 840,
          text: 'Durability promises that once the database reports COMMIT, that change survives crashes or power outages. Databases achieve this efficiently through Write-Ahead Logging (WAL). Before modifying data pages on disk, the engine appends the intended change sequentially to the log and flushes it to durable storage. On recovery, the database replays committed log entries and undoes uncommitted ones.',
        },
        {
          index: 2,
          title: 'Isolation Levels & Anomalies',
          summary: 'Trade-offs between Read Committed, Repeatable Read, and Serializable.',
          startSec: 840,
          endSec: 1260,
          text: 'Isolation prevents concurrent transactions from corrupting each other. A dirty read happens when Transaction 2 reads an uncommitted write from Transaction 1 that later rolls back. Read Committed blocks dirty reads, Repeatable Read prevents non-repeatable reads using snapshots, and Serializable enforces equivalence to running transactions one by one—at the cost of higher lock contention or retry rates.',
        },
        {
          index: 3,
          title: 'B-Tree Indexing Basics',
          summary: 'Logarithmic lookups, range scans, and why over-indexing hurts writes.',
          startSec: 1260,
          endSec: 1620,
          text: 'Without an index, finding a row requires scanning every page sequentially in O(n) time. A B-Tree index keeps keys sorted in balanced multi-way nodes, shrinking lookup depth to O(log n) and accelerating range queries like BETWEEN or ORDER BY. However, every index adds maintenance overhead on INSERT, UPDATE, and DELETE, and low-cardinality boolean columns rarely benefit from indexing.',
        },
      ],
      mindMap: {
        nodes: [
          { id: 'root', label: 'DBMS Core', topic: 'ACID & Atomic Transfers', level: 0 },
          { id: 'acid', label: 'ACID', topic: 'Atomicity', level: 1 },
          { id: 'wal', label: 'WAL & Durability', topic: 'Durability', level: 1 },
          { id: 'iso', label: 'Isolation', topic: 'Isolation Levels', level: 1 },
          { id: 'btree', label: 'B-Tree Index', topic: 'B-Tree Indexing', level: 1 },
          { id: 'dirty', label: 'Dirty Reads', topic: 'Isolation Levels', level: 2 },
          { id: 'range', label: 'Range Scans', topic: 'B-Tree Indexing', level: 2 },
        ],
        edges: [
          { from: 'root', to: 'acid' },
          { from: 'root', to: 'wal' },
          { from: 'root', to: 'iso' },
          { from: 'root', to: 'btree' },
          { from: 'iso', to: 'dirty' },
          { from: 'btree', to: 'range' },
        ],
      },
    },
    cards: [
      {
        topic: 'Atomicity',
        question: 'What happens if a database crashes halfway through a multi-step atomic transaction?',
        answer: 'The entire transaction is rolled back so none of its partial writes remain visible.',
        difficulty: 'easy',
        timestampSec: 45,
        misconception: 'Thinking each SQL statement inside a transaction commits permanently as soon as it finishes.',
        distractors: [
          'Only the failed statement is retried automatically while earlier statements stay committed.',
          'The engine leaves the partial balance and notifies the client to repair it manually.',
          'Other transactions see half-updated data until the server restarts.',
        ],
      },
      {
        topic: 'Durability',
        question: 'Why does a Write-Ahead Log (WAL) flush changes to a log before updating the actual table pages?',
        answer: 'Appending sequentially to a log is fast and guarantees committed changes can be replayed after a crash.',
        difficulty: 'medium',
        timestampSec: 510,
        misconception: 'Believing WAL exists mainly to compress historical table backups.',
        distractors: [
          'To skip checking foreign key constraints during high-volume writes.',
          'To sort rows alphabetically before inserting them into disk blocks.',
          'To eliminate the need for indexes on primary keys.',
        ],
      },
      {
        topic: 'Isolation Levels',
        question: 'Which anomaly occurs when a transaction reads uncommitted changes that later get rolled back?',
        answer: 'A dirty read.',
        difficulty: 'easy',
        timestampSec: 910,
        misconception: 'Confusing a dirty read with a phantom read (new rows appearing in a range query).',
        distractors: [
          'A lost update anomaly.',
          'A phantom read anomaly.',
          'A write-skew deadlock.',
        ],
      },
      {
        topic: 'Isolation Levels',
        question: 'What is the main performance trade-off of enabling Serializable isolation?',
        answer: 'Higher lock contention or serialization-failure retries, reducing concurrent throughput.',
        difficulty: 'hard',
        timestampSec: 1120,
        misconception: 'Assuming Serializable always runs faster because it avoids snapshots.',
        distractors: [
          'It disables durability logs to make queries finish sooner.',
          'It forces every index to be rebuilt on each SELECT statement.',
          'It silently drops conflicting UPDATE statements without errors.',
        ],
      },
      {
        topic: 'B-Tree Indexing',
        question: 'Why are B-Tree indexes preferred over Hash indexes for ORDER BY and BETWEEN queries?',
        answer: 'B-Trees store keys in sorted order, allowing efficient sequential traversal of ranges.',
        difficulty: 'medium',
        timestampSec: 1380,
        misconception: 'Thinking Hash indexes keep keys in ascending numerical order.',
        distractors: [
          'Hash indexes cannot store numeric values or timestamps.',
          'B-Trees take zero extra disk space regardless of row count.',
          'Hash indexes require O(n) scans for exact equality lookups.',
        ],
      },
      {
        topic: 'B-Tree Indexing',
        question: 'Why should you avoid adding unnecessary indexes to write-heavy tables?',
        answer: 'Every INSERT, UPDATE, and DELETE must also update each matching index, slowing down writes.',
        difficulty: 'medium',
        timestampSec: 1510,
        misconception: 'Assuming indexes only affect disk storage and never slow down writes.',
        distractors: [
          'Databases allow only one index to be queried per hour.',
          'Indexes expire automatically and stop matching SELECT queries.',
          'Adding an index disables foreign key cascades.',
        ],
      },
    ],
    resources: [
      {
        title: 'CMU 15-445: Database Logging & Recovery Notes',
        note: 'Deep dive into ARIES recovery and checkpointing after crashes.',
        url: 'https://15445.courses.cs.cmu.edu/',
      },
      {
        title: 'Use The Index, Luke — B-Tree Guide',
        note: 'Visual explanation of composite indexes and index selectivity.',
        url: 'https://use-the-index-luke.com/',
      },
    ],
  },
  {
    subject: {
      name: 'Physics & Optics',
      description: 'Wave interference, refraction, pendulums, and thermodynamics.',
      coverKey: 'physics',
      examDate: threeWeeks,
    },
    lecture: {
      title: 'Refraction, Snell’s Law & Simple Harmonic Motion',
      sourceUrl: 'https://www.youtube.com/watch?v=95V-QJYZ2Vg',
      youtubeId: '95V-QJYZ2Vg',
      channelTitle: 'StudyFlow Starter Deck',
      durationSec: 1080,
      summary:
        'Connects optical refraction through glass prisms with the restoring-force mathematics of simple pendulums. Explains index of refraction, critical angle for total internal reflection, and small-angle approximation.',
      transcriptSource: 'demo',
      language: 'en',
      keyTerms: [
        'Refraction',
        'Snell’s Law',
        'Index of Refraction',
        'Total Internal Reflection',
        'Critical Angle',
        'Dispersion',
        'Simple Harmonic Motion',
        'Restoring Force',
      ],
      segments: [
        {
          index: 0,
          title: 'Refraction & Snell’s Law',
          summary: 'Why light bends when slowing down in denser optical media.',
          startSec: 0,
          endSec: 420,
          text: 'Light travels fastest in vacuum at speed c. When light enters glass or water, it slows to v = c/n, where n is the index of refraction. Because the wavefront changes speed at an angle, the beam bends according to Snell’s Law: n1 sin(theta1) = n2 sin(theta2). Going into a higher index medium bends light toward the normal.',
        },
        {
          index: 1,
          title: 'Total Internal Reflection & Prisms',
          summary: 'Critical angles for fiber optics and wavelength dispersion.',
          startSec: 420,
          endSec: 760,
          text: 'When light exits a denser medium toward air and strikes at an angle greater than the critical angle sin(theta_c) = n2/n1, no ray escapes—it undergoes total internal reflection. Prisms also demonstrate dispersion because shorter wavelengths like violet experience a slightly higher refractive index than red, splitting white light into a spectrum.',
        },
        {
          index: 2,
          title: 'Simple Pendulum Motion',
          summary: 'Restoring torque and why period depends on length, not mass.',
          startSec: 760,
          endSec: 1080,
          text: 'For small displacements (under about 15 degrees), sin(theta) approximately equals theta, giving a linear restoring force proportional to displacement. That produces Simple Harmonic Motion with period T = 2*pi*sqrt(L/g). Notably, mass cancels out, so doubling the bob mass leaves the period unchanged.',
        },
      ],
      mindMap: {
        nodes: [
          { id: 'opt', label: 'Waves & Optics', topic: 'Refraction', level: 0 },
          { id: 'snell', label: 'Snell’s Law', topic: 'Refraction', level: 1 },
          { id: 'tir', label: 'Total Reflection', topic: 'Total Internal Reflection', level: 1 },
          { id: 'shm', label: 'SHM Pendulum', topic: 'Simple Harmonic Motion', level: 1 },
        ],
        edges: [
          { from: 'opt', to: 'snell' },
          { from: 'opt', to: 'tir' },
          { from: 'opt', to: 'shm' },
        ],
      },
    },
    cards: [
      {
        topic: 'Refraction',
        question: 'Which way does a light ray bend when passing from air into a glass prism at an angle?',
        answer: 'Toward the normal line, because glass has a higher refractive index and slows the light down.',
        difficulty: 'easy',
        timestampSec: 140,
        misconception: 'Thinking higher refractive index means light speeds up in glass.',
        distractors: [
          'Away from the normal line because glass pushes light outward.',
          'It never changes direction regardless of incidence angle.',
          'It splits strictly perpendicular to the surface.',
        ],
      },
      {
        topic: 'Total Internal Reflection',
        question: 'What two conditions are required for total internal reflection to occur?',
        answer: 'Light must travel from a higher-index medium to a lower-index medium, and the angle of incidence must exceed the critical angle.',
        difficulty: 'medium',
        timestampSec: 520,
        misconception: 'Expecting total internal reflection when light travels from air into water.',
        distractors: [
          'Light must travel from air into glass below the critical angle.',
          'The light source must be monochromatic red laser light.',
          'Both media must have identical refractive indexes.',
        ],
      },
      {
        topic: 'Simple Harmonic Motion',
        question: 'If you double the mass of a simple pendulum bob while keeping length constant, how does its period change?',
        answer: 'It stays the same, because period T = 2π√(L/g) is independent of mass.',
        difficulty: 'medium',
        timestampSec: 890,
        misconception: 'Assuming heavier pendulums always swing significantly slower.',
        distractors: [
          'It doubles because heavier bobs accelerate more slowly.',
          'It halves because gravity pulls twice as hard.',
          'It increases by a factor of √2.',
        ],
      },
      {
        topic: 'Simple Harmonic Motion',
        question: 'Why does the simple pendulum formula only hold accurately for small angles?',
        answer: 'Because it relies on the approximation sin(θ) ≈ θ so the restoring force stays linear.',
        difficulty: 'hard',
        timestampSec: 810,
        misconception: 'Thinking air resistance only matters at small angles.',
        distractors: [
          'Because gravity disappears above 15 degrees.',
          'Because string tension becomes zero at large angles.',
          'Because mass stops canceling out at 30 degrees.',
        ],
      },
    ],
    resources: [
      {
        title: 'PhET Bending Light Simulation',
        note: 'Interactive ray sandbox to test Snell’s Law and critical angles.',
        url: 'https://phet.colorado.edu/',
      },
    ],
  },
];
