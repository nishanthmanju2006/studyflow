import React, { useEffect, useState } from 'react';
import { type User } from 'firebase/auth';
import {
  Check,
  Code2,
  Copy,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Zap,
} from 'lucide-react';
import { usePWAInstall } from '../lib/pwa';

type ApiScope = 'read' | 'explain' | 'visual' | 'ingest';

interface TokenMeta {
  id: string;
  label: string;
  prefix: string;
  scopes: ApiScope[];
  rateLimitPerMin: number;
  createdAt: number;
  expiresAt: number;
  lastUsedAt?: number;
  requestCount: number;
  revoked: boolean;
}

interface SecurityEvent {
  id: string;
  type: string;
  path: string;
  maskedIp: string;
  reason: string;
  timestamp: number;
}

interface SecurityStats {
  blockedAttacks: number;
  rateLimited: number;
  invalidTokens: number;
  malformedPayloads: number;
  activeTokens: number;
  revokedTokens: number;
  myActiveTokens: number;
}

const SCOPE_LABELS: Array<{ id: ApiScope; title: string; desc: string }> = [
  { id: 'read', title: 'read', desc: 'Verify token & preview YouTube URLs' },
  { id: 'explain', title: 'explain', desc: 'Real-time explanations & mind maps' },
  { id: 'visual', title: 'visual', desc: 'Labeled SVG study diagrams' },
  { id: 'ingest', title: 'ingest', desc: 'Create flashcards from video/text' },
];

export function MobileApiView({
  user,
  onNotify,
}: {
  user: User;
  onNotify: (msg: string) => void;
}) {
  const { isInstallable, isInstalled, isAndroid, install } = usePWAInstall();
  const baseUrl = typeof window !== 'undefined' ? `${window.location.origin}/api/v1` : '/api/v1';

  const [tokens, setTokens] = useState<TokenMeta[]>([]);
  const [stats, setStats] = useState<SecurityStats | null>(null);
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Token creation form
  const [label, setLabel] = useState('My Android Phone');
  const [selectedScopes, setSelectedScopes] = useState<ApiScope[]>(['read', 'explain', 'visual', 'ingest']);
  const [expiresInDays, setExpiresInDays] = useState(30);
  const [rateLimitPerMin, setRateLimitPerMin] = useState(60);
  const [creating, setCreating] = useState(false);
  const [justCreatedToken, setJustCreatedToken] = useState('');
  const [copiedId, setCopiedId] = useState('');

  // Code snippet selector
  const [langTab, setLangTab] = useState<'kotlin' | 'flutter' | 'sse' | 'curl'>('kotlin');

  // Live API test playground
  const [testConcept, setTestConcept] = useState('Newton Second Law');
  const [testToken, setTestToken] = useState('');
  const [testRunning, setTestRunning] = useState(false);
  const [testLog, setTestLog] = useState<string[]>([]);

  const copyText = async (value: string, id: string, note = 'Copied to clipboard.') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      onNotify(note);
      setTimeout(() => setCopiedId(''), 2000);
    } catch {
      onNotify('Select and copy the text manually.');
    }
  };

  const fetchConsoleData = async () => {
    setLoading(true);
    setError('');
    try {
      const idToken = await user.getIdToken();
      const headers = { Authorization: `Bearer ${idToken}` };
      const [tokRes, secRes] = await Promise.all([
        fetch('/api/v1/tokens', { headers }),
        fetch('/api/v1/security/events', { headers }),
      ]);
      const tokData = await tokRes.json();
      const secData = await secRes.json();
      if (!tokRes.ok) throw new Error(tokData.error || 'Unable to load API tokens.');
      setTokens(tokData.tokens || []);
      if (secRes.ok) {
        setStats(secData.stats || null);
        setEvents(secData.events || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach Mobile API console.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchConsoleData();
  }, [user.uid]);

  const toggleScope = (scope: ApiScope) => {
    setSelectedScopes((prev) =>
      prev.includes(scope)
        ? prev.length > 1
          ? prev.filter((s) => s !== scope)
          : prev
        : [...prev, scope],
    );
  };

  const handleCreateToken = async () => {
    setCreating(true);
    setError('');
    setJustCreatedToken('');
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/v1/tokens', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          label: label.trim() || 'Android Device',
          scopes: selectedScopes,
          expiresInDays,
          rateLimitPerMin,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not create token.');
      setJustCreatedToken(String(data.token || ''));
      setTestToken(String(data.token || ''));
      onNotify('Generated new Mobile API token — copy it now.');
      await fetchConsoleData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Token generation failed.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (tokenId: string) => {
    try {
      const idToken = await user.getIdToken();
      const res = await fetch(`/api/v1/tokens/${encodeURIComponent(tokenId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not revoke token.');
      onNotify('API token revoked immediately.');
      await fetchConsoleData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Revoke failed.');
    }
  };

  const handleLiveStreamTest = async () => {
    setTestRunning(true);
    setTestLog([]);
    const append = (line: string) => setTestLog((prev) => [...prev, line]);
    try {
      const credential = testToken.trim() || (await user.getIdToken());
      append('→ Connecting to POST /api/v1/stream/explain ...');
      const res = await fetch('/api/v1/stream/explain', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${credential}`,
        },
        body: JSON.stringify({ concept: testConcept.trim() || 'Ohm Law', language: 'en' }),
      });
      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        append(`✕ Rejected (${res.status}): ${errData.error || 'Request blocked'}`);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() || '';
        for (const chunk of parts) {
          const evLine = chunk.split('\n').find((l) => l.startsWith('event: '));
          const dataLine = chunk.split('\n').find((l) => l.startsWith('data: '));
          if (evLine && dataLine) {
            append(`✓ [${evLine.slice(7)}] ${dataLine.slice(6).slice(0, 180)}`);
          }
        }
      }
      await fetchConsoleData();
    } catch (err) {
      append(`✕ Error: ${err instanceof Error ? err.message : 'Stream failed'}`);
    } finally {
      setTestRunning(false);
    }
  };

  const tokenPlaceholder = justCreatedToken ? justCreatedToken : 'sf_live_YOUR_TOKEN_HERE';

  const snippets: Record<typeof langTab, string> = {
    kotlin: `// Android (Kotlin + OkHttp) — keep token in BuildConfig / EncryptedSharedPreferences
val client = OkHttpClient()
val json = """{"concept":"${testConcept}","language":"en"}"""
val body = json.toRequestBody("application/json".toMediaType())

val request = Request.Builder()
    .url("${baseUrl}/explain")
    .addHeader("Authorization", "Bearer ${tokenPlaceholder}")
    .post(body)
    .build()

client.newCall(request).enqueue(object : Callback {
    override fun onFailure(call: Call, e: IOException) { /* retry or offline fallback */ }
    override fun onResponse(call: Call, response: Response) {
        val resultJson = response.body?.string() // headline, analogy, formula, mind map nodes
    }
})`,
    flutter: `// Flutter / Dart (Android & iOS) — pass token via --dart-define
import 'dart:convert';
import 'package:http/http.dart' as http;

final res = await http.post(
  Uri.parse('${baseUrl}/explain'),
  headers: {
    'Authorization': 'Bearer ${tokenPlaceholder}',
    'Content-Type': 'application/json',
  },
  body: jsonEncode({'concept': '${testConcept}', 'language': 'en'}),
);
final data = jsonDecode(res.body); // simpleExplanation, formula, nodes, edges`,
    sse: `// Real-time Server-Sent Events (SSE) stream for instant mobile updates
const res = await fetch('${baseUrl}/stream/explain', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer ${tokenPlaceholder}',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ concept: '${testConcept}' }),
});
// Emits live events: status -> headline -> guide -> mindmap -> done`,
    curl: `curl -X POST "${baseUrl}/explain" \\
  -H "Authorization: Bearer ${tokenPlaceholder}" \\
  -H "Content-Type: application/json" \\
  -d '{"concept":"${testConcept}","language":"en"}'`,
  };

  return (
    <div className="space-y-8">
      {/* Header Banner */}
      <div className="rounded-2xl bg-[#0F3542]/92 border border-[#2B6676] px-6 py-5 text-white flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <h1 className="font-display text-3xl font-semibold text-white">
            Android App & Secure Mobile API
          </h1>
          <p className="text-sm text-[#CDEAF0]">
            Install StudyFlow on Android as a standalone app or connect your own Android app in real time using scoped, hashed, rate-limited API tokens.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void fetchConsoleData()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[#2B6676] rounded-lg text-[#CDEAF0] hover:text-white hover:bg-white/10"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh status
        </button>
      </div>

      {/* Section 1: Android Install Card */}
      <section className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-6 grid lg:grid-cols-12 gap-6 items-center">
        <div className="lg:col-span-8 space-y-2.5">
          <div className="flex items-center gap-2 text-[#0F4C5C] text-xs font-semibold uppercase tracking-wide">
            <Smartphone className="w-4 h-4" />
            Install on Android Mobile
          </div>
          <h2 className="font-display text-xl font-semibold text-[#101828]">
            Use StudyFlow full-screen on your phone with offline study packs
          </h2>
          <p className="text-sm text-[#475467] leading-relaxed">
            StudyFlow ships as an installable Progressive Web App with a custom Android launcher icon, adaptive status bar, bottom navigation bar, and safe offline shell caching for your saved downloads.
          </p>
          <div className="grid sm:grid-cols-3 gap-3 pt-2 text-xs text-[#344054]">
            <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] p-3">
              <strong className="text-[#0F4C5C]">1. Open in Chrome</strong>
              <p className="mt-0.5 text-[#667085]">Visit the app link on your Android phone.</p>
            </div>
            <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] p-3">
              <strong className="text-[#0F4C5C]">2. Tap Install App</strong>
              <p className="mt-0.5 text-[#667085]">Or tap Chrome menu (⋮) → Add to Home screen.</p>
            </div>
            <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] p-3">
              <strong className="text-[#0F4C5C]">3. Study Anywhere</strong>
              <p className="mt-0.5 text-[#667085]">Read downloaded packs & formulas even offline.</p>
            </div>
          </div>
        </div>
        <div className="lg:col-span-4 flex flex-col gap-2.5">
          {isInstalled ? (
            <div className="rounded-xl bg-[#ECFDF5] border border-[#6EE7B7] px-4 py-3 text-sm font-medium text-[#065F46] text-center">
              Running in installed app mode
            </div>
          ) : isInstallable ? (
            <button
              type="button"
              onClick={() => void install()}
              className="w-full py-3 px-4 rounded-xl bg-[#0F4C5C] text-white text-sm font-semibold hover:bg-[#0B3A47]"
            >
              Install StudyFlow on {isAndroid ? 'Android' : 'This Device'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void copyText(window.location.origin, 'app_url', 'App link copied — open it in Chrome on Android.')}
              className="w-full py-3 px-4 rounded-xl bg-[#0F4C5C] text-white text-sm font-semibold hover:bg-[#0B3A47] inline-flex items-center justify-center gap-2"
            >
              {copiedId === 'app_url' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              Copy Android App Link
            </button>
          )}
          <button
            type="button"
            onClick={() => void copyText(`${baseUrl}/docs`, 'docs_url', 'Copied Mobile API docs URL.')}
            className="w-full py-2.5 px-4 rounded-xl border border-[#D0D5DD] bg-white text-xs font-medium text-[#344054] hover:bg-[#F8FAFC]"
          >
            Copy API Documentation URL
          </button>
        </div>
      </section>

      {/* Section 2: Security Shield Status */}
      <section className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-4">
          <p className="text-xs text-[#667085]">Active API tokens</p>
          <p className="font-display text-2xl font-semibold text-[#0F4C5C] tabular-nums mt-1">
            {stats?.myActiveTokens ?? tokens.filter((t) => !t.revoked).length}
          </p>
          <p className="text-[11px] text-[#047857] mt-0.5">SHA-256 hashed storage</p>
        </div>
        <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-4">
          <p className="text-xs text-[#667085]">Attack probes blocked</p>
          <p className="font-display text-2xl font-semibold text-[#047857] tabular-nums mt-1">
            {stats?.blockedAttacks ?? 0}
          </p>
          <p className="text-[11px] text-[#667085] mt-0.5">Traversal, injection & payload caps</p>
        </div>
        <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-4">
          <p className="text-xs text-[#667085]">Rate limits triggered</p>
          <p className="font-display text-2xl font-semibold text-[#B45309] tabular-nums mt-1">
            {stats?.rateLimited ?? 0}
          </p>
          <p className="text-[11px] text-[#667085] mt-0.5">Per-IP & per-token sliding windows</p>
        </div>
        <div className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-xl p-4">
          <p className="text-xs text-[#667085]">Bad tokens rejected</p>
          <p className="font-display text-2xl font-semibold text-[#B91C1C] tabular-nums mt-1">
            {stats?.invalidTokens ?? 0}
          </p>
          <p className="text-[11px] text-[#667085] mt-0.5">Timing-safe verification</p>
        </div>
      </section>

      {/* Section 3: Generate & Manage Scoped Mobile API Tokens */}
      <section className="grid lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-6 space-y-4">
          <div className="space-y-0.5">
            <h2 className="font-display text-lg font-semibold text-[#101828] flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#0F4C5C]" />
              Generate Mobile API Token
            </h2>
            <p className="text-xs text-[#667085]">
              Tokens are shown once and stored strictly as SHA-256 hashes. Your main AI secret stays exclusively on the server.
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-[#344054] mb-1">Device / App label</label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                maxLength={60}
                placeholder="e.g., Pixel Android App"
                className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-lg focus:outline-none focus:border-[#0F4C5C]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#344054] mb-1.5">Allowed permissions (scopes)</label>
              <div className="grid grid-cols-2 gap-2">
                {SCOPE_LABELS.map((sc) => {
                  const active = selectedScopes.includes(sc.id);
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => toggleScope(sc.id)}
                      className={`text-left p-2.5 rounded-lg border text-xs transition-colors ${
                        active
                          ? 'bg-[#EBF3F5] border-[#0F4C5C] text-[#0F4C5C]'
                          : 'bg-white border-[#E4E7EC] text-[#475467]'
                      }`}
                    >
                      <p className="font-semibold font-mono">{sc.title}</p>
                      <p className="text-[10px] opacity-80 mt-0.5">{sc.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#344054] mb-1">Expires in</label>
                <select
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-lg bg-white"
                >
                  <option value={7}>7 days</option>
                  <option value={30}>30 days</option>
                  <option value={90}>90 days</option>
                  <option value={365}>1 year</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#344054] mb-1">Rate limit / min</label>
                <select
                  value={rateLimitPerMin}
                  onChange={(e) => setRateLimitPerMin(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-lg bg-white"
                >
                  <option value={30}>30 req/min</option>
                  <option value={60}>60 req/min</option>
                  <option value={120}>120 req/min</option>
                </select>
              </div>
            </div>

            {error && <p className="text-xs text-[#B91C1C]">{error}</p>}

            <button
              type="button"
              disabled={creating}
              onClick={() => void handleCreateToken()}
              className="w-full py-2.5 px-4 rounded-lg bg-[#0F4C5C] text-white text-sm font-semibold hover:bg-[#0B3A47] disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
              Generate secure API token
            </button>

            {justCreatedToken && (
              <div className="rounded-xl bg-[#ECFDF5] border border-[#6EE7B7] p-3.5 space-y-2">
                <p className="text-xs font-semibold text-[#065F46]">
                  Copy now — this token will not be displayed again
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 text-[11px] font-mono bg-white border border-[#A7F3D0] rounded px-2.5 py-1.5 break-all text-[#101828]">
                    {justCreatedToken}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText(justCreatedToken, 'new_tok', 'Copied API token securely.')}
                    className="p-2 rounded-lg bg-[#047857] text-white hover:bg-[#065F46] shrink-0"
                    aria-label="Copy new token"
                  >
                    {copiedId === 'new_tok' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Active Tokens List */}
        <div className="lg:col-span-7 bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-[#101828]">Your mobile API tokens</h2>
            <span className="text-xs text-[#667085] tabular-nums">{tokens.length} total</span>
          </div>

          {tokens.length === 0 ? (
            <p className="text-sm text-[#667085] py-6 text-center">
              No tokens generated yet. Create one on the left to connect an Android app or test the real-time stream.
            </p>
          ) : (
            <div className="divide-y divide-[#E4E7EC]">
              {tokens.map((t) => {
                const expired = t.expiresAt <= Date.now();
                const inactive = t.revoked || expired;
                return (
                  <div key={t.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#101828]">{t.label}</span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                            inactive ? 'bg-[#FEF2F2] text-[#991B1B]' : 'bg-[#ECFDF5] text-[#065F46]'
                          }`}
                        >
                          {t.revoked ? 'Revoked' : expired ? 'Expired' : 'Active'}
                        </span>
                      </div>
                      <p className="text-xs font-mono text-[#475467]">{t.prefix}</p>
                      <p className="text-[11px] text-[#667085] tabular-nums">
                        Scopes: {t.scopes.join(', ')} · {t.rateLimitPerMin}/min · {t.requestCount} calls · Exp{' '}
                        {new Date(t.expiresAt).toLocaleDateString()}
                      </p>
                    </div>
                    {!t.revoked && (
                      <button
                        type="button"
                        onClick={() => void handleRevoke(t.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#B91C1C] border border-[#FECACA] bg-[#FEF2F2] rounded-lg hover:bg-[#FEE2E2]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Revoke
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <p className="text-[11px] text-[#667085] pt-2 border-t border-[#E4E7EC]">
            Active tokens are kept in encrypted-free server memory as SHA-256 hashes. If the server restarts, simply generate a fresh token and revoke old ones anytime.
          </p>
        </div>
      </section>

      {/* Section 4: Android Integration Code + Live Real-Time Tester */}
      <section className="grid lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold text-[#101828] flex items-center gap-2">
              <Code2 className="w-4 h-4 text-[#0F4C5C]" />
              Android & Real-Time API Snippets
            </h2>
            <div className="flex items-center gap-1 p-1 bg-[#F2F4F7] rounded-lg text-xs">
              {(
                [
                  ['kotlin', 'Kotlin'],
                  ['flutter', 'Flutter'],
                  ['sse', 'Live SSE'],
                  ['curl', 'cURL'],
                ] as const
              ).map(([id, text]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLangTab(id)}
                  className={`px-2.5 py-1 rounded-md font-medium ${
                    langTab === id ? 'bg-white text-[#101828] shadow-xs' : 'text-[#475467]'
                  }`}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>

          <div className="relative rounded-xl bg-[#0B2430] text-[#E0F2F5] p-4 overflow-x-auto">
            <button
              type="button"
              onClick={() => void copyText(snippets[langTab], `code_${langTab}`, 'Copied integration snippet.')}
              className="absolute top-3 right-3 px-2.5 py-1 text-[11px] font-medium rounded bg-white/15 hover:bg-white/25 text-white inline-flex items-center gap-1"
            >
              {copiedId === `code_${langTab}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              Copy
            </button>
            <pre className="text-[11.5px] leading-relaxed font-mono pr-16 whitespace-pre">
              {snippets[langTab]}
            </pre>
          </div>
          <p className="text-xs text-[#667085]">
            Base endpoint: <code className="font-mono text-[#0F4C5C]">{baseUrl}</code> · Always store your token inside Android Keystore / BuildConfig rather than committing it to public repos.
          </p>
        </div>

        {/* Live SSE Stream Tester */}
        <div className="lg:col-span-5 bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-6 space-y-3">
          <h2 className="font-display text-lg font-semibold text-[#101828] flex items-center gap-2">
            <Zap className="w-4 h-4 text-[#D97706]" />
            Test Real-Time API Stream
          </h2>
          <p className="text-xs text-[#667085]">
            Verify <code className="font-mono">/api/v1/stream/explain</code> live right now using your session or a generated token.
          </p>
          <input
            type="text"
            value={testConcept}
            onChange={(e) => setTestConcept(e.target.value)}
            placeholder="Concept to stream..."
            className="w-full px-3 py-2 text-sm border border-[#D0D5DD] rounded-lg"
          />
          <input
            type="password"
            value={testToken}
            onChange={(e) => setTestToken(e.target.value)}
            placeholder="Optional sf_live_... token (blank uses sign-in)"
            className="w-full px-3 py-2 text-xs font-mono border border-[#D0D5DD] rounded-lg"
          />
          <button
            type="button"
            disabled={testRunning}
            onClick={() => void handleLiveStreamTest()}
            className="w-full py-2 px-4 rounded-lg bg-[#0F4C5C] text-white text-xs font-semibold hover:bg-[#0B3A47] disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
          >
            {testRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            Run live SSE test
          </button>
          {testLog.length > 0 && (
            <div className="rounded-xl bg-[#0B2430] text-[#7DD3D8] p-3 text-[11px] font-mono space-y-1 max-h-48 overflow-y-auto">
              {testLog.map((line, idx) => (
                <p key={idx} className="break-words">{line}</p>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Section 5: Verified Security Protections & Recent Audit Log */}
      <section className="bg-[rgba(255,255,255,0.96)] border border-[#D8E7EA] rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-[#101828] flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#047857]" />
            Active Security Protections & Recent Shield Activity
          </h2>
          <span className="text-xs font-medium text-[#047857]">All protections enabled</span>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs text-[#344054]">
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] p-3">
            <strong className="text-[#101828]">Server-only AI secret</strong>
            <p className="mt-0.5 text-[#667085]">The main AI key never leaves the backend or enters Android builds.</p>
          </div>
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] p-3">
            <strong className="text-[#101828]">Hashed, scoped tokens</strong>
            <p className="mt-0.5 text-[#667085]">SHA-256 digests with constant-time comparison, expiry, and instant revoke.</p>
          </div>
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] p-3">
            <strong className="text-[#101828]">Rate & payload limits</strong>
            <p className="mt-0.5 text-[#667085]">Sliding-window throttling and strict JSON size caps prevent abuse & flooding.</p>
          </div>
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] p-3">
            <strong className="text-[#101828]">Probe & injection filter</strong>
            <p className="mt-0.5 text-[#667085]">Blocks path traversal, malicious query bursts, null bytes & unsafe object keys.</p>
          </div>
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] p-3">
            <strong className="text-[#101828]">Safe URL & SVG rules</strong>
            <p className="mt-0.5 text-[#667085]">Allowlisted YouTube hosts only, plus sanitized SVG diagrams rendered as images.</p>
          </div>
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E7EC] p-3">
            <strong className="text-[#101828]">Clean error responses</strong>
            <p className="mt-0.5 text-[#667085]">Server fingerprinting disabled and internal error details never exposed.</p>
          </div>
        </div>

        {events.length > 0 && (
          <div className="pt-2 border-t border-[#E4E7EC] space-y-2">
            <p className="text-xs font-semibold text-[#475467]">Recent security events (masked IP)</p>
            <div className="divide-y divide-[#F2F4F7] max-h-52 overflow-y-auto">
              {events.slice(0, 12).map((ev) => (
                <div key={ev.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`px-2 py-0.5 text-[10px] font-semibold rounded font-mono ${
                        ev.type === 'blocked_attack' || ev.type === 'invalid_token'
                          ? 'bg-[#FEF2F2] text-[#991B1B]'
                          : ev.type === 'rate_limited'
                            ? 'bg-[#FFFBEB] text-[#92400E]'
                            : 'bg-[#EBF3F5] text-[#0F4C5C]'
                      }`}
                    >
                      {ev.type}
                    </span>
                    <span className="text-[#101828] truncate">{ev.reason}</span>
                  </div>
                  <span className="text-[11px] font-mono text-[#667085] shrink-0">
                    {ev.path} · {ev.maskedIp} · {new Date(ev.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
