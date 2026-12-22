import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

export type ApiScope = 'read' | 'explain' | 'visual' | 'ingest';

export interface MobileApiTokenRecord {
  id: string;
  ownerUid: string;
  label: string;
  prefix: string;
  tokenHash: string; // SHA-256 hex digest ONLY (plaintext is never stored)
  scopes: ApiScope[];
  rateLimitPerMin: number;
  createdAt: number;
  expiresAt: number;
  lastUsedAt?: number;
  requestCount: number;
  revoked: boolean;
}

export interface PublicTokenMeta {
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

export type SecurityEventType =
  | 'blocked_attack'
  | 'rate_limited'
  | 'invalid_token'
  | 'auth_rejected'
  | 'malformed_payload'
  | 'token_created'
  | 'token_revoked'
  | 'invalid_url';

export interface SecurityEvent {
  id: string;
  type: SecurityEventType;
  path: string;
  maskedIp: string;
  reason: string;
  timestamp: number;
}

export interface SecurityStats {
  blockedAttacks: number;
  rateLimited: number;
  invalidTokens: number;
  malformedPayloads: number;
  activeTokens: number;
  revokedTokens: number;
  totalEvents: number;
}

export const ALLOWED_SCOPES: ApiScope[] = ['read', 'explain', 'visual', 'ingest'];

const FIREBASE_PROJECT_ID = (() => {
  if (process.env.FIREBASE_PROJECT_ID) return process.env.FIREBASE_PROJECT_ID;
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    return parsed.projectId || '';
  } catch {
    return '';
  }
})();

// In-memory hashed token store (zero plaintext tokens ever stored on disk or logged)
const apiTokens = new Map<string, MobileApiTokenRecord>();

// In-memory security audit ring buffer
const securityEvents: SecurityEvent[] = [];
const MAX_SECURITY_EVENTS = 80;
const counters = {
  blockedAttacks: 0,
  rateLimited: 0,
  invalidTokens: 0,
  malformedPayloads: 0,
};

// Sliding-window rate limit buckets
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function cleanupRateBuckets(): void {
  const now = Date.now();
  if (rateBuckets.size < 1000) return;
  for (const [key, entry] of rateBuckets.entries()) {
    if (now > entry.resetAt) rateBuckets.delete(key);
  }
}

export function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  const raw = typeof xff === 'string' ? xff.split(',')[0].trim() : req.socket.remoteAddress || 'unknown';
  return raw.slice(0, 64);
}

export function maskIp(ip: string): string {
  if (ip === 'unknown' || ip === '::1' || ip === '127.0.0.1') return 'local';
  if (ip.includes('.')) {
    const parts = ip.split('.');
    return parts.length === 4 ? `${parts[0]}.${parts[1]}.x.x` : 'masked';
  }
  return ip.slice(0, 8) + '…';
}

export function logSecurityEvent(
  type: SecurityEventType,
  reqPath: string,
  ip: string,
  reason: string,
): void {
  if (type === 'blocked_attack') counters.blockedAttacks += 1;
  else if (type === 'rate_limited') counters.rateLimited += 1;
  else if (type === 'invalid_token' || type === 'auth_rejected') counters.invalidTokens += 1;
  else if (type === 'malformed_payload') counters.malformedPayloads += 1;

  securityEvents.unshift({
    id: `sec_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    type,
    path: reqPath.slice(0, 120),
    maskedIp: maskIp(ip),
    reason: reason.slice(0, 160),
    timestamp: Date.now(),
  });
  if (securityEvents.length > MAX_SECURITY_EVENTS) {
    securityEvents.length = MAX_SECURITY_EVENTS;
  }
}

export function getSecuritySummary(): { stats: SecurityStats; events: SecurityEvent[] } {
  let activeTokens = 0;
  let revokedTokens = 0;
  const now = Date.now();
  for (const t of apiTokens.values()) {
    if (t.revoked || t.expiresAt <= now) revokedTokens += 1;
    else activeTokens += 1;
  }
  return {
    stats: {
      ...counters,
      activeTokens,
      revokedTokens,
      totalEvents: securityEvents.length,
    },
    events: securityEvents.slice(0, 30),
  };
}

// Security Headers Middleware (safe for iframe preview — omits X-Frame-Options: DENY)
export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  // Keep microphone allowed for StudyFlow Voice Recall; disable unnecessary sensors
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=(), usb=()');
  res.setHeader(
    'Cross-Origin-Resource-Policy',
    req.path.startsWith('/pwa-') || req.path === '/manifest.webmanifest' || req.path === '/icon.svg'
      ? 'cross-origin'
      : 'same-site',
  );
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
}

// Recursive sanitizer to strip prototype-pollution keys and null bytes
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeValue(value: unknown, depth: number, flagged: { hit: boolean }): unknown {
  if (depth > 8) return undefined;
  if (typeof value === 'string') {
    if (value.includes('\0')) {
      flagged.hit = true;
      return value.replace(/\0/g, '');
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1, flagged));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = Object.create(null);
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) {
        flagged.hit = true;
        continue;
      }
      out[k] = sanitizeValue(v, depth + 1, flagged);
    }
    return out;
  }
  return value;
}

// Attack probe detection patterns (focused on query string & header/API abuse, safe for normal study text/math)
const PATH_TRAVERSAL_RE = /(\.\.[/\\]|%2e%2e|%252e%252e|\\x00|\0)/i;
const QUERY_ATTACK_RE =
  /(union\s+(?:all\s+)?select|drop\s+table|insert\s+into|delete\s+from|<script\b|javascript:|onerror\s*=|onload\s*=|\$\(\s*cat\b)/i;

export function attackProtectionMiddleware(req: Request, res: Response, next: NextFunction): void {
  const ip = getClientIp(req);
  const rawUrl = req.originalUrl || req.url || '';

  // Block path traversal probes across all routes
  if (PATH_TRAVERSAL_RE.test(rawUrl)) {
    logSecurityEvent('blocked_attack', req.path, ip, 'Blocked path traversal or null-byte probe');
    res.status(400).json({ error: 'Blocked unsafe request path.' });
    return;
  }

  // Block obvious SQLi / XSS / command probes in query parameters
  const qIndex = rawUrl.indexOf('?');
  if (qIndex !== -1) {
    let decodedQuery = '';
    try {
      decodedQuery = decodeURIComponent(rawUrl.slice(qIndex + 1));
    } catch {
      decodedQuery = rawUrl.slice(qIndex + 1);
    }
    if (QUERY_ATTACK_RE.test(decodedQuery)) {
      logSecurityEvent('blocked_attack', req.path, ip, 'Blocked suspicious query pattern');
      res.status(400).json({ error: 'Request rejected by security filter.' });
      return;
    }
  }

  // Sanitize request body against prototype pollution & null bytes
  if (req.body && typeof req.body === 'object') {
    const flagged = { hit: false };
    req.body = sanitizeValue(req.body, 0, flagged);
    if (flagged.hit) {
      logSecurityEvent('blocked_attack', req.path, ip, 'Stripped forbidden object key or null byte');
    }
  }

  next();
}

// Strict CORS for Mobile API v1 (supports native Android OkHttp/Retrofit with no Origin header; never wildcard + credentials)
export function mobileApiCorsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const appUrl = process.env.APP_URL || '';

  let originAllowed = false;
  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      const allowedHost = typeof host === 'string' ? host.split(',')[0].trim() : '';
      const appHost = appUrl ? new URL(appUrl).host : '';
      if (
        (allowedHost && parsedOrigin.host === allowedHost) ||
        (appHost && parsedOrigin.host === appHost) ||
        parsedOrigin.hostname === 'localhost' ||
        parsedOrigin.hostname === '127.0.0.1'
      ) {
        originAllowed = true;
      }
    } catch {
      originAllowed = false;
    }
  }

  if (originAllowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-API-Key');
  res.setHeader('Access-Control-Max-Age', '600');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

export function createRateLimiter(options: {
  name: string;
  windowMs: number;
  max: number;
  keyFn?: (req: Request) => string;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    cleanupRateBuckets();
    const ip = getClientIp(req);
    const id = options.keyFn ? options.keyFn(req) : ip;
    const bucketKey = `${options.name}:${id}`;
    const now = Date.now();
    let bucket = rateBuckets.get(bucketKey);

    if (!bucket || now > bucket.resetAt) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      rateBuckets.set(bucketKey, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.max - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      logSecurityEvent('rate_limited', req.path, ip, `Exceeded ${options.name} limit (${options.max}/${Math.round(options.windowMs / 1000)}s)`);
      res.status(429).json({
        error: `Too many requests. Please retry in ${retryAfterSec} seconds.`,
        retryAfterSec,
      });
      return;
    }

    next();
  };
}

// Strict YouTube URL validator (SSRF defense: allowlist hosts + exact video ID)
const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
]);

export function parseSafeYouTubeId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!ALLOWED_YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    if (parsed.hostname.toLowerCase() === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    const v = parsed.searchParams.get('v');
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
    const match = parsed.pathname.match(/\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

// Cryptographic Firebase ID token verifier using Google's official public x509 certificates
let certCache: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  if (certCache && Date.now() < certCache.expiresAt) {
    return certCache.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
  );
  if (!resp.ok) throw new Error('Unable to fetch Firebase public verification certificates.');
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;
  const certs = (await resp.json()) as Record<string, string>;
  certCache = { certs, expiresAt: Date.now() + ttlMs };
  return certs;
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export async function verifyFirebaseIdToken(
  token: string,
): Promise<{ uid: string; email?: string; name?: string } | null> {
  if (!FIREBASE_PROJECT_ID || !token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8')) as {
      iss?: string;
      aud?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      name?: string;
    };

    if (header.alg !== 'RS256' || !header.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp <= nowSec) return null;
    if (payload.iat && payload.iat > nowSec + 300) return null;
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) return null;

    const certs = await getFirebasePublicCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
    const signature = base64UrlDecode(parts[2]);
    const valid = crypto.verify('RSA-SHA256', signingInput, cert, signature);
    if (!valid) return null;

    return { uid: payload.sub, email: payload.email, name: payload.name };
  } catch {
    return null;
  }
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function toPublicMeta(rec: MobileApiTokenRecord): PublicTokenMeta {
  return {
    id: rec.id,
    label: rec.label,
    prefix: rec.prefix,
    scopes: rec.scopes,
    rateLimitPerMin: rec.rateLimitPerMin,
    createdAt: rec.createdAt,
    expiresAt: rec.expiresAt,
    lastUsedAt: rec.lastUsedAt,
    requestCount: rec.requestCount,
    revoked: rec.revoked,
  };
}

export function createMobileApiToken(params: {
  ownerUid: string;
  label: string;
  scopes: ApiScope[];
  expiresInDays: number;
  rateLimitPerMin: number;
}): { token: string; meta: PublicTokenMeta } {
  // Limit active tokens per user to prevent spam
  const userActive = Array.from(apiTokens.values()).filter(
    (t) => t.ownerUid === params.ownerUid && !t.revoked && t.expiresAt > Date.now(),
  );
  if (userActive.length >= 10) {
    throw new Error('Maximum of 10 active mobile API tokens reached. Revoke an unused token first.');
  }

  const secretPart = crypto.randomBytes(24).toString('hex');
  const rawToken = `sf_live_${secretPart}`;
  const id = `tok_${crypto.randomBytes(8).toString('hex')}`;
  const now = Date.now();
  const safeDays = Math.max(1, Math.min(365, Math.round(params.expiresInDays || 30)));
  const safeRpm = Math.max(10, Math.min(180, Math.round(params.rateLimitPerMin || 60)));
  const safeScopes = params.scopes.filter((s): s is ApiScope => ALLOWED_SCOPES.includes(s));

  const record: MobileApiTokenRecord = {
    id,
    ownerUid: params.ownerUid,
    label: (params.label || 'Android App').trim().slice(0, 60),
    prefix: `${rawToken.slice(0, 14)}…${rawToken.slice(-4)}`,
    tokenHash: hashToken(rawToken),
    scopes: safeScopes.length > 0 ? safeScopes : ['read', 'explain', 'visual'],
    rateLimitPerMin: safeRpm,
    createdAt: now,
    expiresAt: now + safeDays * 86400 * 1000,
    requestCount: 0,
    revoked: false,
  };

  apiTokens.set(id, record);
  return { token: rawToken, meta: toPublicMeta(record) };
}

export function listUserTokens(ownerUid: string): PublicTokenMeta[] {
  return Array.from(apiTokens.values())
    .filter((t) => t.ownerUid === ownerUid)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(toPublicMeta);
}

export function revokeUserToken(ownerUid: string, tokenId: string): boolean {
  const rec = apiTokens.get(tokenId);
  if (!rec || rec.ownerUid !== ownerUid) return false;
  rec.revoked = true;
  return true;
}

export function verifyMobileApiToken(rawToken: string): MobileApiTokenRecord | null {
  if (!rawToken || !rawToken.startsWith('sf_live_') || rawToken.length < 24 || rawToken.length > 128) {
    return null;
  }
  const incomingHashBuf = Buffer.from(hashToken(rawToken), 'hex');
  const now = Date.now();

  for (const rec of apiTokens.values()) {
    if (rec.revoked || rec.expiresAt <= now) continue;
    const storedBuf = Buffer.from(rec.tokenHash, 'hex');
    if (
      storedBuf.length === incomingHashBuf.length &&
      crypto.timingSafeEqual(storedBuf, incomingHashBuf)
    ) {
      rec.lastUsedAt = now;
      rec.requestCount += 1;
      return rec;
    }
  }
  return null;
}

export function extractBearerOrApiKey(req: Request): string {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const xKey = req.headers['x-api-key'];
  if (typeof xKey === 'string') return xKey.trim();
  return '';
}

export interface AuthedApiContext {
  kind: 'mobile_token' | 'firebase';
  uid: string;
  scopes: ApiScope[];
  tokenId?: string;
  rateLimitPerMin: number;
  expiresAt?: number;
  requestCount?: number;
  label?: string;
  prefix?: string;
}

// Middleware requiring valid Firebase ID token (for managing Mobile API tokens & security logs)
export async function requireFirebaseAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractBearerOrApiKey(req);
  const ip = getClientIp(req);
  if (!token || token.startsWith('sf_live_')) {
    logSecurityEvent('auth_rejected', req.path, ip, 'Missing Firebase user token');
    res.status(401).json({ error: 'Please sign in with Google to manage Mobile API tokens.' });
    return;
  }
  const verified = await verifyFirebaseIdToken(token);
  if (!verified) {
    logSecurityEvent('auth_rejected', req.path, ip, 'Invalid or expired Firebase ID token');
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  (req as Request & { authUser?: { uid: string; email?: string; name?: string } }).authUser = verified;
  next();
}

// Middleware for Mobile API v1 routes: accepts scoped StudyFlow API token OR Firebase ID token + enforces per-token rate limit
export function requireMobileApiScope(requiredScope: ApiScope) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const raw = extractBearerOrApiKey(req);
    const ip = getClientIp(req);

    if (!raw) {
      logSecurityEvent('invalid_token', req.path, ip, 'Missing Authorization header or X-API-Key');
      res.status(401).json({
        error: 'Missing API token. Send Authorization: Bearer sf_live_... or X-API-Key.',
      });
      return;
    }

    let ctx: AuthedApiContext | null = null;
    if (raw.startsWith('sf_live_')) {
      const rec = verifyMobileApiToken(raw);
      if (!rec) {
        logSecurityEvent('invalid_token', req.path, ip, 'Rejected invalid, expired, or revoked API token');
        res.status(401).json({ error: 'Invalid, expired, or revoked API token.' });
        return;
      }
      ctx = {
        kind: 'mobile_token',
        uid: rec.ownerUid,
        scopes: rec.scopes,
        tokenId: rec.id,
        rateLimitPerMin: rec.rateLimitPerMin,
        expiresAt: rec.expiresAt,
        requestCount: rec.requestCount,
        label: rec.label,
        prefix: rec.prefix,
      };
    } else {
      const fb = await verifyFirebaseIdToken(raw);
      if (!fb) {
        logSecurityEvent('invalid_token', req.path, ip, 'Rejected unrecognized bearer credential');
        res.status(401).json({ error: 'Invalid API credential.' });
        return;
      }
      ctx = {
        kind: 'firebase',
        uid: fb.uid,
        scopes: ALLOWED_SCOPES,
        rateLimitPerMin: 60,
      };
    }

    if (!ctx.scopes.includes(requiredScope)) {
      logSecurityEvent('auth_rejected', req.path, ip, `Token missing required scope: ${requiredScope}`);
      res.status(403).json({ error: `This API token does not have the "${requiredScope}" permission.` });
      return;
    }

    // Per-token or per-user sliding window rate limit
    const limiter = createRateLimiter({
      name: `v1_${ctx.tokenId || ctx.uid}`,
      windowMs: 60_000,
      max: ctx.rateLimitPerMin,
      keyFn: () => ctx!.tokenId || ctx!.uid,
    });
    (req as Request & { apiCtx?: AuthedApiContext }).apiCtx = ctx;
    limiter(req, res, next);
  };
}
